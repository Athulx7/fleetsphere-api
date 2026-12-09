import type { Request, Response } from 'express';
import type { ApiResponse } from '../types/auth.js';
import { generateNextCode, logAudit, withTransaction } from '../utils/tmsHelpers.js';

export class TripExecutionController {
  /**
   * GET /api/execution/overview
   * Returns active/dispatched trips plus tracking logs, stops, PODs, incidents, delays, and linked shipments.
   */
  public static async getOverview(req: Request, res: Response<ApiResponse>): Promise<void> {
    if (!req.tenantContext) {
      res.status(401).json({ success: false, message: 'Tenant context is missing' });
      return;
    }

    try {
      const pool = req.tenantContext.db;
      const tripIdFilter = req.query['trip_id'] ? Number(req.query['trip_id']) : null;

      const tripsSql = `
        SELECT
          t.*,
          b.branch_name,
          rt.route_name,
          COALESCE(cv.vehicle_number, vv.vehicle_number) AS vehicle_number,
          CASE
            WHEN t.driver_source = 'INTERNAL' THEN TRIM(CONCAT(emp.first_name, ' ', COALESCE(emp.last_name, '')))
            ELSE ed.driver_name
          END AS driver_name
        FROM public.tbl_trip t
        LEFT JOIN public.tbl_branch_mst b ON t.branch_id = b.id
        LEFT JOIN public.tbl_route_mst rt ON t.route_id = rt.id
        LEFT JOIN public.tbl_vehicle_mst cv ON t.vehicle_id = cv.id
        LEFT JOIN public.tbl_vendor_vehicle_mst vv ON t.vendor_vehicle_id = vv.id
        LEFT JOIN public.tbl_employee_master emp ON t.internal_driver_id = emp.id
        LEFT JOIN public.tbl_external_driver_mst ed ON t.external_driver_id = ed.id
        WHERE t.trip_status IN ('APPROVED', 'DISPATCHED', 'IN_TRANSIT', 'COMPLETED', 'CLOSED')
        ORDER BY t.id DESC;
      `;

      const [trips, stops, tracking, shipments, pods, incidents, delays] = await Promise.all([
        pool.query(tripsSql),
        pool.query(
          `SELECT st.*, t.trip_number FROM public.tbl_trip_stop_log st JOIN public.tbl_trip t ON st.trip_id=t.id ${tripIdFilter ? 'WHERE st.trip_id=$1' : ''} ORDER BY st.trip_id DESC, st.stop_sequence ASC`,
          tripIdFilter ? [tripIdFilter] : []
        ),
        pool.query(
          `SELECT tr.*, t.trip_number FROM public.tbl_trip_tracking_log tr JOIN public.tbl_trip t ON tr.trip_id=t.id ${tripIdFilter ? 'WHERE tr.trip_id=$1' : ''} ORDER BY tr.recorded_at DESC`,
          tripIdFilter ? [tripIdFilter] : []
        ),
        pool.query(
          `SELECT s.*, o.order_number, c.customer_name, t.trip_number
           FROM public.tbl_shipment s
           JOIN public.tbl_transport_order o ON s.order_id=o.id
           LEFT JOIN public.tbl_customer_mst c ON o.customer_id=c.id
           LEFT JOIN public.tbl_trip t ON s.trip_id=t.id
           WHERE s.trip_id IS NOT NULL ${tripIdFilter ? 'AND s.trip_id=$1' : ''}
           ORDER BY s.id DESC`,
          tripIdFilter ? [tripIdFilter] : []
        ),
        pool.query(
          `SELECT p.*, s.shipment_number, o.order_number, t.trip_number
           FROM public.tbl_proof_of_delivery p
           JOIN public.tbl_shipment s ON p.shipment_id=s.id
           JOIN public.tbl_transport_order o ON p.order_id=o.id
           JOIN public.tbl_trip t ON p.trip_id=t.id
           ${tripIdFilter ? 'WHERE p.trip_id=$1' : ''}
           ORDER BY p.delivered_at DESC`,
          tripIdFilter ? [tripIdFilter] : []
        ),
        pool.query(
          `SELECT i.*, t.trip_number FROM public.tbl_trip_incident i JOIN public.tbl_trip t ON i.trip_id=t.id ${tripIdFilter ? 'WHERE i.trip_id=$1' : ''} ORDER BY i.reported_at DESC`,
          tripIdFilter ? [tripIdFilter] : []
        ),
        pool.query(
          `SELECT d.*, t.trip_number FROM public.tbl_trip_delay d JOIN public.tbl_trip t ON d.trip_id=t.id ${tripIdFilter ? 'WHERE d.trip_id=$1' : ''} ORDER BY d.logged_at DESC`,
          tripIdFilter ? [tripIdFilter] : []
        ),
      ]);

      res.status(200).json({
        success: true,
        data: {
          trips: trips.rows,
          stops: stops.rows,
          tracking: tracking.rows,
          shipments: shipments.rows,
          pods: pods.rows,
          incidents: incidents.rows,
          delays: delays.rows,
        },
      });
    } catch (err: unknown) {
      res.status(500).json({ success: false, message: err instanceof Error ? err.message : String(err) });
    }
  }

  /**
   * POST /api/execution/trips/:id/start
   */
  public static async startTrip(req: Request, res: Response<ApiResponse>): Promise<void> {
    if (!req.tenantContext) {
      res.status(401).json({ success: false, message: 'Tenant context is missing' });
      return;
    }

    try {
      const pool = req.tenantContext.db;
      const userEmail = req.tenantContext.user.email;
      const id = Number(req.params['id']);
      const { start_odometer, checkpoint_location } = req.body || {};

      const started = await withTransaction(pool, async (client) => {
        const cur = await client.query(`SELECT * FROM tbl_trip WHERE id=$1`, [id]);
        if (cur.rows.length === 0) throw new Error('Trip not found.');
        const trip = cur.rows[0];
        if (!['APPROVED', 'DISPATCHED'].includes(trip.trip_status)) {
          throw new Error(`Trip cannot start from status ${trip.trip_status}.`);
        }

        const odo = start_odometer !== undefined && start_odometer !== '' ? Number(start_odometer) : Number(trip.start_odometer || 0);
        const upd = await client.query(
          `UPDATE public.tbl_trip
           SET trip_status='IN_TRANSIT', actual_start_at=NOW(), start_odometer=$1, updated_at=NOW()
           WHERE id=$2 RETURNING *;`,
          [odo, id]
        );

        // Lock Vehicle & Driver availability -> ON_TRIP
        if (trip.ownership_mode === 'COMPANY' && trip.vehicle_id) {
          const avl = await client.query(`SELECT id FROM tbl_vehicle_availability_mst WHERE status_code='AVL002' LIMIT 1`);
          if (avl.rows.length > 0) {
            await client.query(`UPDATE tbl_vehicle_mst SET availability_id=$1, current_odometer=GREATEST(current_odometer, $2) WHERE id=$3`, [avl.rows[0].id, odo, trip.vehicle_id]);
          }
        } else if (trip.ownership_mode === 'TRANSPORTER' && trip.vendor_vehicle_id) {
          await client.query(`UPDATE tbl_vendor_vehicle_mst SET availability_status='ON_TRIP' WHERE id=$1`, [trip.vendor_vehicle_id]);
        }

        if (trip.driver_source === 'INTERNAL' && trip.internal_driver_id) {
          const da = await client.query(`SELECT id FROM tbl_driver_availability_mst WHERE driver_source='INTERNAL' AND employee_id=$1`, [trip.internal_driver_id]);
          if (da.rows.length > 0) {
            await client.query(`UPDATE tbl_driver_availability_mst SET availability_status='ON_TRIP', updated_at=NOW() WHERE id=$1`, [da.rows[0].id]);
          } else {
            await client.query(`INSERT INTO tbl_driver_availability_mst (driver_source, employee_id, availability_status) VALUES ('INTERNAL', $1, 'ON_TRIP')`, [trip.internal_driver_id]);
          }
        } else if (trip.driver_source === 'EXTERNAL' && trip.external_driver_id) {
          await client.query(`UPDATE tbl_external_driver_mst SET availability_status='ON_TRIP' WHERE id=$1`, [trip.external_driver_id]);
        }

        // Update linked shipments & orders -> IN_TRANSIT
        await client.query(`UPDATE tbl_shipment SET shipment_status='IN_TRANSIT', updated_at=NOW() WHERE trip_id=$1 AND shipment_status <> 'DELIVERED'`, [id]);
        await client.query(
          `UPDATE tbl_transport_order SET order_status='IN_TRANSIT', updated_at=NOW()
           WHERE id IN (SELECT order_id FROM tbl_trip_shipment_map WHERE trip_id=$1) AND order_status <> 'DELIVERED'`,
          [id]
        );

        await client.query(
          `INSERT INTO public.tbl_trip_tracking_log (trip_id, checkpoint_location, odometer_km, status_note, recorded_by)
           VALUES ($1, $2, $3, 'Trip started from origin depot', $4);`,
          [id, checkpoint_location || 'Origin Depot', odo, userEmail]
        );

        await logAudit(client, {
          entityType: 'TRIP',
          entityId: id,
          action: 'TRIP_STARTED',
          oldStatus: trip.trip_status,
          newStatus: 'IN_TRANSIT',
          details: { start_odometer: odo },
          performedBy: userEmail,
        });

        return upd.rows[0];
      });

      res.status(200).json({ success: true, message: 'Trip started. Vehicle and Driver marked IN_TRANSIT.', data: started });
    } catch (err: unknown) {
      res.status(400).json({ success: false, message: err instanceof Error ? err.message : String(err) });
    }
  }

  /**
   * POST /api/execution/tracking
   */
  public static async logTracking(req: Request, res: Response<ApiResponse>): Promise<void> {
    if (!req.tenantContext) {
      res.status(401).json({ success: false, message: 'Tenant context is missing' });
      return;
    }

    try {
      const pool = req.tenantContext.db;
      const { trip_id, checkpoint_location, latitude, longitude, speed_kmph, odometer_km, status_note } = req.body || {};
      if (!trip_id || !checkpoint_location) {
        res.status(400).json({ success: false, message: 'Trip and checkpoint location are required.' });
        return;
      }

      const ins = await pool.query(
        `INSERT INTO public.tbl_trip_tracking_log
           (trip_id, checkpoint_location, latitude, longitude, speed_kmph, odometer_km, status_note, recorded_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING *;`,
        [
          trip_id,
          checkpoint_location,
          latitude || null,
          longitude || null,
          Number(speed_kmph || 0),
          odometer_km ? Number(odometer_km) : null,
          status_note || null,
          req.tenantContext.user.email,
        ]
      );

      res.status(201).json({ success: true, message: 'Tracking checkpoint logged.', data: ins.rows[0] });
    } catch (err: unknown) {
      res.status(500).json({ success: false, message: err instanceof Error ? err.message : String(err) });
    }
  }

  /**
   * PUT /api/execution/stops/:stopId
   */
  public static async updateStop(req: Request, res: Response<ApiResponse>): Promise<void> {
    if (!req.tenantContext) {
      res.status(401).json({ success: false, message: 'Tenant context is missing' });
      return;
    }

    try {
      const pool = req.tenantContext.db;
      const stopId = Number(req.params['stopId']);
      const { action, odometer_at_stop, remarks } = req.body || {};

      let sql = '';
      if (action === 'ARRIVE') {
        sql = `UPDATE public.tbl_trip_stop_log SET stop_status='ARRIVED', actual_arrival=NOW(), odometer_at_stop=COALESCE($1, odometer_at_stop), remarks=COALESCE($2, remarks) WHERE id=$3 RETURNING *;`;
      } else {
        sql = `UPDATE public.tbl_trip_stop_log SET stop_status='DEPARTED', actual_arrival=COALESCE(actual_arrival, NOW()), actual_departure=NOW(), odometer_at_stop=COALESCE($1, odometer_at_stop), remarks=COALESCE($2, remarks) WHERE id=$3 RETURNING *;`;
      }

      const upd = await pool.query(sql, [odometer_at_stop ? Number(odometer_at_stop) : null, remarks || null, stopId]);
      if (upd.rows.length === 0) {
        res.status(404).json({ success: false, message: 'Stop record not found.' });
        return;
      }

      res.status(200).json({ success: true, message: `Stop marked ${upd.rows[0].stop_status}.`, data: upd.rows[0] });
    } catch (err: unknown) {
      res.status(500).json({ success: false, message: err instanceof Error ? err.message : String(err) });
    }
  }

  /**
   * POST /api/execution/shipments/:shipmentId/pickup
   */
  public static async confirmPickup(req: Request, res: Response<ApiResponse>): Promise<void> {
    if (!req.tenantContext) {
      res.status(401).json({ success: false, message: 'Tenant context is missing' });
      return;
    }

    try {
      const pool = req.tenantContext.db;
      const shipmentId = Number(req.params['shipmentId']);
      const { notes } = req.body || {};

      const upd = await pool.query(
        `UPDATE public.tbl_shipment
         SET shipment_status='PICKED_UP', actual_pickup_at=NOW(), notes=COALESCE($1, notes), updated_at=NOW()
         WHERE id=$2 RETURNING *;`,
        [notes || null, shipmentId]
      );
      if (upd.rows.length === 0) {
        res.status(404).json({ success: false, message: 'Shipment not found.' });
        return;
      }

      await logAudit(pool, {
        entityType: 'SHIPMENT',
        entityId: shipmentId,
        action: 'PICKUP_CONFIRMED',
        newStatus: 'PICKED_UP',
        performedBy: req.tenantContext.user.email,
      });

      res.status(200).json({ success: true, message: 'Pickup confirmed.', data: upd.rows[0] });
    } catch (err: unknown) {
      res.status(500).json({ success: false, message: err instanceof Error ? err.message : String(err) });
    }
  }

  /**
   * POST /api/execution/pod
   * Captures Delivery Confirmation and Proof of Delivery (POD), updating shipment & parent order status.
   */
  public static async recordPod(req: Request, res: Response<ApiResponse>): Promise<void> {
    if (!req.tenantContext) {
      res.status(401).json({ success: false, message: 'Tenant context is missing' });
      return;
    }

    try {
      const pool = req.tenantContext.db;
      const userEmail = req.tenantContext.user.email;
      const body = req.body || {};

      if (!body.trip_id || !body.shipment_id || !body.receiver_name) {
        res.status(400).json({ success: false, message: 'Trip, Shipment, and Receiver Name are required for POD.' });
        return;
      }

      const pod = await withTransaction(pool, async (client) => {
        const sRes = await client.query(`SELECT order_id FROM tbl_shipment WHERE id=$1`, [body.shipment_id]);
        if (sRes.rows.length === 0) throw new Error('Shipment not found.');
        const orderId = sRes.rows[0].order_id;

        const podNum = await generateNextCode(client, 'public.tbl_proof_of_delivery', 'POD-2026-', 3);
        const deliveryStatus = String(body.delivery_status || 'DELIVERED').toUpperCase();

        const ins = await client.query(
          `INSERT INTO public.tbl_proof_of_delivery (
             pod_number, trip_id, shipment_id, order_id, delivery_status,
             receiver_name, receiver_phone, otp_or_signature_ref,
             damage_reported, failure_reason, remarks, created_by
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) RETURNING *;`,
          [
            podNum,
            body.trip_id,
            body.shipment_id,
            orderId,
            deliveryStatus,
            body.receiver_name,
            body.receiver_phone || null,
            body.otp_or_signature_ref || null,
            Boolean(body.damage_reported),
            body.failure_reason || null,
            body.remarks || null,
            userEmail,
          ]
        );

        const nextShpStatus = deliveryStatus === 'FAILED' ? 'FAILED' : 'DELIVERED';
        await client.query(
          `UPDATE public.tbl_shipment
           SET shipment_status=$1, actual_delivery_at=NOW(), updated_at=NOW()
           WHERE id=$2;`,
          [nextShpStatus, body.shipment_id]
        );

        if (nextShpStatus === 'DELIVERED') {
          const pendingCheck = await client.query(
            `SELECT COUNT(*)::int AS rem FROM tbl_shipment WHERE order_id=$1 AND shipment_status NOT IN ('DELIVERED','CANCELLED')`,
            [orderId]
          );
          if (pendingCheck.rows[0]?.rem === 0) {
            await client.query(`UPDATE public.tbl_transport_order SET order_status='DELIVERED', updated_at=NOW() WHERE id=$1`, [orderId]);
          }
        }

        await logAudit(client, {
          entityType: 'POD',
          entityId: ins.rows[0].id,
          action: deliveryStatus,
          newStatus: nextShpStatus,
          details: { pod_number: podNum, shipment_id: body.shipment_id, receiver_name: body.receiver_name },
          performedBy: userEmail,
        });

        return ins.rows[0];
      });

      res.status(201).json({ success: true, message: 'Proof of Delivery recorded.', data: pod });
    } catch (err: unknown) {
      res.status(400).json({ success: false, message: err instanceof Error ? err.message : String(err) });
    }
  }

  /**
   * POST /api/execution/incidents
   */
  public static async reportIncident(req: Request, res: Response<ApiResponse>): Promise<void> {
    if (!req.tenantContext) {
      res.status(401).json({ success: false, message: 'Tenant context is missing' });
      return;
    }

    try {
      const pool = req.tenantContext.db;
      const body = req.body || {};
      if (!body.trip_id || !body.incident_type || !body.description) {
        res.status(400).json({ success: false, message: 'Trip, incident type, and description are required.' });
        return;
      }

      const code = await generateNextCode(pool, 'public.tbl_trip_incident', 'INC-2026-', 3);
      const ins = await pool.query(
        `INSERT INTO public.tbl_trip_incident
           (incident_code, trip_id, incident_type, severity, location, description, status, reported_by)
         VALUES ($1, $2, $3, $4, $5, $6, 'OPEN', $7) RETURNING *;`,
        [code, body.trip_id, body.incident_type, body.severity || 'Medium', body.location || null, body.description, req.tenantContext.user.email]
      );

      res.status(201).json({ success: true, message: 'Trip incident logged.', data: ins.rows[0] });
    } catch (err: unknown) {
      res.status(500).json({ success: false, message: err instanceof Error ? err.message : String(err) });
    }
  }

  /**
   * PUT /api/execution/incidents/:id/resolve
   */
  public static async resolveIncident(req: Request, res: Response<ApiResponse>): Promise<void> {
    if (!req.tenantContext) {
      res.status(401).json({ success: false, message: 'Tenant context is missing' });
      return;
    }

    try {
      const upd = await req.tenantContext.db.query(
        `UPDATE public.tbl_trip_incident
         SET status='RESOLVED', resolution_notes=$1, resolved_at=NOW()
         WHERE id=$2 RETURNING *;`,
        [req.body?.resolution_notes || 'Resolved', Number(req.params['id'])]
      );
      if (upd.rows.length === 0) {
        res.status(404).json({ success: false, message: 'Incident not found.' });
        return;
      }
      res.status(200).json({ success: true, message: 'Incident resolved.', data: upd.rows[0] });
    } catch (err: unknown) {
      res.status(500).json({ success: false, message: err instanceof Error ? err.message : String(err) });
    }
  }

  /**
   * POST /api/execution/delays
   */
  public static async logDelay(req: Request, res: Response<ApiResponse>): Promise<void> {
    if (!req.tenantContext) {
      res.status(401).json({ success: false, message: 'Tenant context is missing' });
      return;
    }

    try {
      const pool = req.tenantContext.db;
      const body = req.body || {};
      if (!body.trip_id || !body.delay_reason) {
        res.status(400).json({ success: false, message: 'Trip and delay reason are required.' });
        return;
      }

      const code = await generateNextCode(pool, 'public.tbl_trip_delay', 'DLY-2026-', 3);
      const ins = await pool.query(
        `INSERT INTO public.tbl_trip_delay
           (delay_code, trip_id, delay_reason, delay_minutes, impact_level, revised_eta, notes, logged_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING *;`,
        [code, body.trip_id, body.delay_reason, Number(body.delay_minutes || 30), body.impact_level || 'Medium', body.revised_eta || null, body.notes || null, req.tenantContext.user.email]
      );

      res.status(201).json({ success: true, message: 'Trip delay logged.', data: ins.rows[0] });
    } catch (err: unknown) {
      res.status(500).json({ success: false, message: err instanceof Error ? err.message : String(err) });
    }
  }

  /**
   * POST /api/execution/trips/:id/close
   * Closes trip, updates vehicle current_odometer, and releases vehicle & driver back to AVAILABLE.
   */
  public static async closeTrip(req: Request, res: Response<ApiResponse>): Promise<void> {
    if (!req.tenantContext) {
      res.status(401).json({ success: false, message: 'Tenant context is missing' });
      return;
    }

    try {
      const pool = req.tenantContext.db;
      const userEmail = req.tenantContext.user.email;
      const id = Number(req.params['id']);
      const { end_odometer, remarks } = req.body || {};

      const closed = await withTransaction(pool, async (client) => {
        const cur = await client.query(`SELECT * FROM tbl_trip WHERE id=$1`, [id]);
        if (cur.rows.length === 0) throw new Error('Trip not found.');
        const trip = cur.rows[0];
        if (trip.trip_status === 'CLOSED') throw new Error('Trip is already closed.');

        const endOdo = end_odometer !== undefined && end_odometer !== ''
          ? Number(end_odometer)
          : Number(trip.start_odometer || 0) + Number(trip.planned_distance_km || 0);

        if (endOdo < Number(trip.start_odometer || 0)) {
          throw new Error('End odometer cannot be less than Start odometer.');
        }

        const upd = await client.query(
          `UPDATE public.tbl_trip
           SET trip_status='CLOSED', actual_end_at=NOW(), end_odometer=$1,
               remarks=COALESCE($2, remarks), updated_at=NOW()
           WHERE id=$3 RETURNING *;`,
          [endOdo, remarks || null, id]
        );

        // Release Vehicle -> AVAILABLE and sync odometer
        if (trip.ownership_mode === 'COMPANY' && trip.vehicle_id) {
          const avl = await client.query(`SELECT id FROM tbl_vehicle_availability_mst WHERE status_code='AVL001' LIMIT 1`);
          await client.query(
            `UPDATE tbl_vehicle_mst SET availability_id=COALESCE($1, availability_id), current_odometer=GREATEST(current_odometer, $2), updated_at=NOW() WHERE id=$3`,
            [avl.rows[0]?.id || null, endOdo, trip.vehicle_id]
          );
        } else if (trip.ownership_mode === 'TRANSPORTER' && trip.vendor_vehicle_id) {
          await client.query(`UPDATE tbl_vendor_vehicle_mst SET availability_status='AVAILABLE', updated_at=NOW() WHERE id=$1`, [trip.vendor_vehicle_id]);
        }

        // Release Driver -> AVAILABLE
        if (trip.driver_source === 'INTERNAL' && trip.internal_driver_id) {
          await client.query(
            `UPDATE tbl_driver_availability_mst SET availability_status='AVAILABLE', last_trip_end_at=NOW(), updated_at=NOW() WHERE driver_source='INTERNAL' AND employee_id=$1`,
            [trip.internal_driver_id]
          );
        } else if (trip.driver_source === 'EXTERNAL' && trip.external_driver_id) {
          await client.query(`UPDATE tbl_external_driver_mst SET availability_status='AVAILABLE', updated_at=NOW() WHERE id=$1`, [trip.external_driver_id]);
        }

        await logAudit(client, {
          entityType: 'TRIP',
          entityId: id,
          action: 'TRIP_CLOSED',
          oldStatus: trip.trip_status,
          newStatus: 'CLOSED',
          details: { end_odometer: endOdo },
          performedBy: userEmail,
        });

        return upd.rows[0];
      });

      res.status(200).json({ success: true, message: 'Trip closed successfully. Vehicle & driver returned to AVAILABLE.', data: closed });
    } catch (err: unknown) {
      res.status(400).json({ success: false, message: err instanceof Error ? err.message : String(err) });
    }
  }
}
