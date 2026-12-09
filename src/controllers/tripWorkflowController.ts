import type { Request, Response } from 'express';
import type { ApiResponse } from '../types/auth.js';
import {
  generateNextCode,
  getTenantControls,
  logAudit,
  withTransaction,
} from '../utils/tmsHelpers.js';

export class TripWorkflowController {
  /**
   * GET /api/trips/lookups
   */
  public static async getLookups(req: Request, res: Response<ApiResponse>): Promise<void> {
    if (!req.tenantContext) {
      res.status(401).json({ success: false, message: 'Tenant context is missing' });
      return;
    }

    try {
      const pool = req.tenantContext.db;
      const [
        branches,
        regions,
        routes,
        restrictedRoutes,
        companyVehicles,
        vendors,
        vendorVehicles,
        internalDrivers,
        externalDrivers,
        pendingShipments,
      ] = await Promise.all([
        pool.query(`SELECT id, branch_name, region_id FROM tbl_branch_mst WHERE is_active=TRUE ORDER BY branch_name`),
        pool.query(`SELECT id, region_name FROM tbl_region_mst WHERE is_active=TRUE ORDER BY region_name`),
        pool.query(`SELECT id, route_code, route_name, total_distance_km, estimated_duration_hrs, origin_branch_id FROM tbl_route_mst WHERE is_active=TRUE ORDER BY route_name`),
        pool.query(`SELECT id, route_id, vehicle_type_id, restriction_type, max_weight_tons, restricted_start_time, restricted_end_time FROM tbl_restricted_route_mst WHERE is_active=TRUE`),
        pool.query(`
          SELECT v.id, v.vehicle_number, v.vehicle_name, v.vehicle_type_id, v.load_capacity_tons, v.volume_capacity_cft,
                 v.current_odometer, av.status_code AS availability_code, av.status_name AS availability_name
          FROM tbl_vehicle_mst v
          LEFT JOIN tbl_vehicle_availability_mst av ON v.availability_id = av.id
          WHERE v.is_active = TRUE
          ORDER BY v.vehicle_number
        `),
        pool.query(`SELECT id, vendor_code, vendor_name FROM tbl_vendor_mst WHERE is_active=TRUE ORDER BY vendor_name`),
        pool.query(`SELECT id, vendor_id, vehicle_number, vehicle_type_id, load_capacity_tons, volume_capacity_cft, rate_per_km, availability_status FROM tbl_vendor_vehicle_mst WHERE is_active=TRUE ORDER BY vehicle_number`),
        pool.query(`
          SELECT e.id, e.employee_code, TRIM(CONCAT(e.first_name, ' ', COALESCE(e.last_name, ''))) AS driver_name,
                 COALESCE(da.availability_status, 'AVAILABLE') AS availability_status, e.branch_id
          FROM tbl_employee_master e
          LEFT JOIN tbl_driver_availability_mst da ON da.driver_source='INTERNAL' AND da.employee_id=e.id
          WHERE e.is_active = TRUE
          ORDER BY e.first_name
        `),
        pool.query(`SELECT id, vendor_id, driver_code, driver_name, availability_status FROM tbl_external_driver_mst WHERE is_active=TRUE ORDER BY driver_name`),
        pool.query(`
          SELECT s.id, s.shipment_number, s.order_id, o.order_number, c.customer_name,
                 s.item_description, s.weight_tons, s.volume_cft, s.shipment_status
          FROM tbl_shipment s
          JOIN tbl_transport_order o ON s.order_id = o.id
          LEFT JOIN tbl_customer_mst c ON o.customer_id = c.id
          WHERE s.trip_id IS NULL AND s.shipment_status IN ('PENDING', 'PLANNED') AND o.order_status <> 'CANCELLED'
          ORDER BY s.id DESC
        `),
      ]);

      res.status(200).json({
        success: true,
        data: {
          branches: branches.rows,
          regions: regions.rows,
          routes: routes.rows,
          restrictedRoutes: restrictedRoutes.rows,
          companyVehicles: companyVehicles.rows,
          vendors: vendors.rows,
          vendorVehicles: vendorVehicles.rows,
          internalDrivers: internalDrivers.rows,
          externalDrivers: externalDrivers.rows,
          pendingShipments: pendingShipments.rows,
        },
      });
    } catch (err: unknown) {
      res.status(500).json({ success: false, message: err instanceof Error ? err.message : String(err) });
    }
  }

  /**
   * GET /api/trips
   */
  public static async getTrips(req: Request, res: Response<ApiResponse>): Promise<void> {
    if (!req.tenantContext) {
      res.status(401).json({ success: false, message: 'Tenant context is missing' });
      return;
    }

    try {
      const pool = req.tenantContext.db;
      const status = String(req.query['status'] || '').trim().toUpperCase();
      const search = String(req.query['search'] || '').trim().toLowerCase();

      const sql = `
        SELECT
          t.*,
          b.branch_name,
          rg.region_name,
          rt.route_code,
          rt.route_name,
          COALESCE(cv.vehicle_number, vv.vehicle_number) AS vehicle_number,
          COALESCE(cv.vehicle_name, vnd.vendor_name) AS vehicle_or_vendor_label,
          vnd.vendor_name,
          CASE
            WHEN t.driver_source = 'INTERNAL' THEN TRIM(CONCAT(emp.first_name, ' ', COALESCE(emp.last_name, '')))
            ELSE ed.driver_name
          END AS driver_name,
          (SELECT COUNT(*)::int FROM tbl_trip_shipment_map m WHERE m.trip_id = t.id) AS shipment_count
        FROM public.tbl_trip t
        LEFT JOIN public.tbl_branch_mst b ON t.branch_id = b.id
        LEFT JOIN public.tbl_region_mst rg ON t.region_id = rg.id
        LEFT JOIN public.tbl_route_mst rt ON t.route_id = rt.id
        LEFT JOIN public.tbl_vehicle_mst cv ON t.vehicle_id = cv.id
        LEFT JOIN public.tbl_vendor_mst vnd ON t.vendor_id = vnd.id
        LEFT JOIN public.tbl_vendor_vehicle_mst vv ON t.vendor_vehicle_id = vv.id
        LEFT JOIN public.tbl_employee_master emp ON t.internal_driver_id = emp.id
        LEFT JOIN public.tbl_external_driver_mst ed ON t.external_driver_id = ed.id
        ORDER BY t.id DESC;
      `;

      const result = await pool.query(sql);
      let rows = result.rows;
      if (status && status !== 'ALL') {
        rows = rows.filter((r) => String(r.trip_status).toUpperCase() === status);
      }
      if (search) {
        rows = rows.filter(
          (r) =>
            String(r.trip_number || '').toLowerCase().includes(search) ||
            String(r.route_name || '').toLowerCase().includes(search) ||
            String(r.vehicle_number || '').toLowerCase().includes(search) ||
            String(r.driver_name || '').toLowerCase().includes(search)
        );
      }

      res.status(200).json({ success: true, data: rows });
    } catch (err: unknown) {
      res.status(500).json({ success: false, message: err instanceof Error ? err.message : String(err) });
    }
  }

  /**
   * POST /api/trips
   * Creates a Trip (Company or Third-Party Transporter), assigns shipments, checks capacity/restrictions,
   * and integrates with Approval Workflow & Dispatch Queue according to tenant Control Panel config.
   */
  public static async createTrip(req: Request, res: Response<ApiResponse>): Promise<void> {
    if (!req.tenantContext) {
      res.status(401).json({ success: false, message: 'Tenant context is missing' });
      return;
    }

    try {
      const pool = req.tenantContext.db;
      const userEmail = req.tenantContext.user.email;
      const body = req.body || {};

      const ownershipMode = String(body.ownership_mode || 'COMPANY').toUpperCase();
      if (!['COMPANY', 'TRANSPORTER'].includes(ownershipMode)) {
        res.status(400).json({ success: false, message: 'ownership_mode must be COMPANY or TRANSPORTER.' });
        return;
      }

      if (ownershipMode === 'COMPANY' && !body.vehicle_id) {
        res.status(400).json({ success: false, message: 'Company Vehicle is required for COMPANY trips.' });
        return;
      }
      if (ownershipMode === 'TRANSPORTER' && (!body.vendor_id || !body.vendor_vehicle_id)) {
        res.status(400).json({ success: false, message: 'Transporter Vendor and Vendor Vehicle are required for TRANSPORTER trips.' });
        return;
      }

      const controls = await getTenantControls(pool, 'orders_trips');
      const requireTripApproval = Boolean(controls.require_trip_approval ?? true);
      const autoApproveCompany = Boolean(controls.auto_approve_company_trips ?? false);
      const allowOverweight = Boolean(controls.allow_overweight_load ?? false);
      const allowRestrictedOverride = Boolean(controls.allow_restricted_route_override ?? true);

      const tripCreated = await withTransaction(pool, async (client) => {
        // Determine vehicle capacity & type
        let vehCapTons = 0;
        let vehTypeId: number | null = null;
        let startOdo = 0;

        if (ownershipMode === 'COMPANY') {
          const vRes = await client.query(
            `SELECT v.vehicle_type_id, v.load_capacity_tons, v.current_odometer, av.status_code
             FROM tbl_vehicle_mst v
             LEFT JOIN tbl_vehicle_availability_mst av ON v.availability_id = av.id
             WHERE v.id=$1`,
            [body.vehicle_id]
          );
          if (vRes.rows.length === 0) throw new Error('Selected company vehicle not found.');
          if (vRes.rows[0].status_code === 'AVL003' || vRes.rows[0].status_code === 'AVL004') {
            throw new Error('Selected company vehicle is currently under maintenance or out of service.');
          }
          vehCapTons = Number(vRes.rows[0].load_capacity_tons || 0);
          vehTypeId = vRes.rows[0].vehicle_type_id;
          startOdo = Number(vRes.rows[0].current_odometer || 0);
        } else {
          const vvRes = await client.query(
            `SELECT vehicle_type_id, load_capacity_tons FROM tbl_vendor_vehicle_mst WHERE id=$1`,
            [body.vendor_vehicle_id]
          );
          if (vvRes.rows.length === 0) throw new Error('Selected vendor vehicle not found.');
          vehCapTons = Number(vvRes.rows[0].load_capacity_tons || 0);
          vehTypeId = vvRes.rows[0].vehicle_type_id;
        }

        // Compute shipment weights if provided
        const shipmentIds: number[] = Array.isArray(body.shipment_ids) ? body.shipment_ids.map(Number) : [];
        let totalTons = 0;
        let totalVol = 0;

        if (shipmentIds.length > 0) {
          const shpSum = await client.query(
            `SELECT COALESCE(SUM(weight_tons), 0) AS w, COALESCE(SUM(volume_cft), 0) AS v FROM tbl_shipment WHERE id = ANY($1::int[])`,
            [shipmentIds]
          );
          totalTons = Number(shpSum.rows[0]?.w || 0);
          totalVol = Number(shpSum.rows[0]?.v || 0);

          if (!allowOverweight && vehCapTons > 0 && totalTons > vehCapTons) {
            throw new Error(`Load (${totalTons} MT) exceeds vehicle capacity (${vehCapTons} MT). Policy prohibits overweight planning.`);
          }
        }

        // Restricted route validation
        if (body.route_id && vehTypeId && !allowRestrictedOverride) {
          const restRes = await client.query(
            `SELECT restriction_type, max_weight_tons FROM tbl_restricted_route_mst WHERE route_id=$1 AND (vehicle_type_id IS NULL OR vehicle_type_id=$2) AND is_active=TRUE`,
            [body.route_id, vehTypeId]
          );
          if (restRes.rows.length > 0) {
            throw new Error(`Route restriction active (${restRes.rows[0].restriction_type}) and tenant override is disabled.`);
          }
        }

        // Planned distance from route if omitted
        let plannedDistance = Number(body.planned_distance_km || 0);
        if (!plannedDistance && body.route_id) {
          const rRes = await client.query(`SELECT total_distance_km FROM tbl_route_mst WHERE id=$1`, [body.route_id]);
          plannedDistance = Number(rRes.rows[0]?.total_distance_km || 0);
        }

        // Determine approval requirement
        const shouldAutoApprove = !requireTripApproval || (ownershipMode === 'COMPANY' && autoApproveCompany);
        const tripStatus = body.submit_for_approval === false
          ? 'PLANNED'
          : shouldAutoApprove
            ? 'APPROVED'
            : 'PENDING_APPROVAL';
        const approvalStatus = body.submit_for_approval === false
          ? 'PENDING'
          : shouldAutoApprove
            ? 'AUTO_APPROVED'
            : 'PENDING';

        const tripNumber =
          body.trip_number?.trim() || (await generateNextCode(client, 'public.tbl_trip', 'TRP-2026-', 3));

        const driverSource = ownershipMode === 'TRANSPORTER'
          ? (body.driver_source || 'EXTERNAL')
          : (body.driver_source || 'INTERNAL');

        const trpRes = await client.query(
          `INSERT INTO public.tbl_trip (
             trip_number, trip_date, branch_id, region_id, route_id,
             ownership_mode, vehicle_id, vendor_id, vendor_vehicle_id,
             driver_source, internal_driver_id, external_driver_id,
             planned_start_at, planned_end_at, planned_distance_km, start_odometer,
             total_load_tons, total_volume_cft, vendor_freight_cost,
             trip_status, approval_status, remarks, created_by
           ) VALUES (
             $1, COALESCE($2::date, CURRENT_DATE), $3, $4, $5,
             $6, $7, $8, $9,
             $10, $11, $12,
             $13, $14, $15, $16,
             $17, $18, $19,
             $20, $21, $22, $23
           ) RETURNING *;`,
          [
            tripNumber,
            body.trip_date || null,
            body.branch_id || null,
            body.region_id || null,
            body.route_id || null,
            ownershipMode,
            ownershipMode === 'COMPANY' ? body.vehicle_id : null,
            ownershipMode === 'TRANSPORTER' ? body.vendor_id : null,
            ownershipMode === 'TRANSPORTER' ? body.vendor_vehicle_id : null,
            driverSource,
            driverSource === 'INTERNAL' ? (body.internal_driver_id || null) : null,
            driverSource === 'EXTERNAL' ? (body.external_driver_id || null) : null,
            body.planned_start_at || null,
            body.planned_end_at || null,
            plannedDistance,
            startOdo,
            totalTons,
            totalVol,
            Number(body.vendor_freight_cost || 0),
            tripStatus,
            approvalStatus,
            body.remarks || null,
            userEmail,
          ]
        );

        const trip = trpRes.rows[0];

        // Map shipments
        if (shipmentIds.length > 0) {
          let seq = 1;
          for (const shpId of shipmentIds) {
            const sRow = await client.query(`SELECT order_id FROM tbl_shipment WHERE id=$1`, [shpId]);
            if (sRow.rows.length > 0) {
              await client.query(
                `INSERT INTO public.tbl_trip_shipment_map (trip_id, shipment_id, order_id, sequence_no)
                 VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING;`,
                [trip.id, shpId, sRow.rows[0].order_id, seq++]
              );
              await client.query(
                `UPDATE public.tbl_shipment SET trip_id=$1, shipment_status='ASSIGNED', updated_at=NOW() WHERE id=$2;`,
                [trip.id, shpId]
              );
              await client.query(
                `UPDATE public.tbl_transport_order SET order_status='SCHEDULED', updated_at=NOW() WHERE id=$1 AND order_status IN ('DRAFT','CONFIRMED','ALLOCATED');`,
                [sRow.rows[0].order_id]
              );
            }
          }
        }

        // Populate route stop logs from tbl_route_stop_mst if route selected
        if (body.route_id) {
          const stops = await client.query(
            `SELECT stop_sequence, stop_name, city_id FROM tbl_route_stop_mst WHERE route_id=$1 AND is_active=TRUE ORDER BY stop_sequence ASC`,
            [body.route_id]
          );
          for (const st of stops.rows) {
            await client.query(
              `INSERT INTO public.tbl_trip_stop_log (trip_id, stop_sequence, stop_name, city_id, stop_status)
               VALUES ($1, $2, $3, $4, 'PENDING');`,
              [trip.id, st.stop_sequence, st.stop_name, st.city_id]
            );
          }
        }

        // Create Approval Request or Pending Dispatch automatically
        if (tripStatus === 'PENDING_APPROVAL') {
          const aprNum = await generateNextCode(client, 'public.tbl_approval_request', 'APR-2026-', 3);
          const wfRes = await client.query(`SELECT id FROM tbl_approval_workflow_config WHERE module_type='TRIP' AND is_active=TRUE LIMIT 1`);
          const aprRes = await client.query(
            `INSERT INTO public.tbl_approval_request (request_number, workflow_id, module_type, entity_id, entity_code, requested_by, amount, summary, status)
             VALUES ($1, $2, 'TRIP', $3, $4, $5, $6, $7, 'PENDING') RETURNING id;`,
            [aprNum, wfRes.rows[0]?.id || null, trip.id, trip.trip_number, userEmail, Number(body.vendor_freight_cost || 0), `Trip approval for ${trip.trip_number} (${ownershipMode})`]
          );
          await client.query(
            `INSERT INTO public.tbl_approval_history (request_id, level_order, action, acted_by, comments)
             VALUES ($1, 1, 'SUBMITTED', $2, 'Trip submitted for approval');`,
            [aprRes.rows[0].id, userEmail]
          );
        } else if (tripStatus === 'APPROVED') {
          const dspNum = await generateNextCode(client, 'public.tbl_dispatch_record', 'DSP-2026-', 3);
          await client.query(
            `INSERT INTO public.tbl_dispatch_record (dispatch_number, trip_id, dispatch_planned_at, branch_id, dispatch_status)
             VALUES ($1, $2, $3, $4, 'PENDING') ON CONFLICT (trip_id) DO NOTHING;`,
            [dspNum, trip.id, body.planned_start_at || null, body.branch_id || null]
          );
        }

        await logAudit(client, {
          entityType: 'TRIP',
          entityId: trip.id,
          action: 'CREATED',
          newStatus: trip.trip_status,
          details: { trip_number: trip.trip_number, ownership_mode: ownershipMode, shipments: shipmentIds.length },
          performedBy: userEmail,
        });

        return trip;
      });

      res.status(201).json({ success: true, message: 'Trip created successfully.', data: tripCreated });
    } catch (err: unknown) {
      res.status(400).json({ success: false, message: err instanceof Error ? err.message : String(err) });
    }
  }

  /**
   * PUT /api/trips/:id/assign-vehicle
   */
  public static async assignVehicle(req: Request, res: Response<ApiResponse>): Promise<void> {
    if (!req.tenantContext) {
      res.status(401).json({ success: false, message: 'Tenant context is missing' });
      return;
    }

    try {
      const pool = req.tenantContext.db;
      const userEmail = req.tenantContext.user.email;
      const id = Number(req.params['id']);
      const { ownership_mode, vehicle_id, vendor_id, vendor_vehicle_id, vendor_freight_cost } = req.body || {};

      const updated = await withTransaction(pool, async (client) => {
        const mode = String(ownership_mode || 'COMPANY').toUpperCase();
        if (mode === 'COMPANY' && !vehicle_id) throw new Error('Company Vehicle is required.');
        if (mode === 'TRANSPORTER' && (!vendor_id || !vendor_vehicle_id)) {
          throw new Error('Vendor and Vendor Vehicle are required.');
        }

        const upd = await client.query(
          `UPDATE public.tbl_trip
           SET ownership_mode=$1, vehicle_id=$2, vendor_id=$3, vendor_vehicle_id=$4,
               vendor_freight_cost=COALESCE($5, vendor_freight_cost), updated_at=NOW()
           WHERE id=$6 RETURNING *;`,
          [
            mode,
            mode === 'COMPANY' ? vehicle_id : null,
            mode === 'TRANSPORTER' ? vendor_id : null,
            mode === 'TRANSPORTER' ? vendor_vehicle_id : null,
            vendor_freight_cost !== undefined ? Number(vendor_freight_cost) : null,
            id,
          ]
        );
        if (upd.rows.length === 0) throw new Error('Trip not found.');

        await logAudit(client, {
          entityType: 'TRIP',
          entityId: id,
          action: 'VEHICLE_ASSIGNED',
          details: { mode, vehicle_id, vendor_id, vendor_vehicle_id },
          performedBy: userEmail,
        });

        return upd.rows[0];
      });

      res.status(200).json({ success: true, message: 'Vehicle assigned to trip.', data: updated });
    } catch (err: unknown) {
      res.status(400).json({ success: false, message: err instanceof Error ? err.message : String(err) });
    }
  }

  /**
   * PUT /api/trips/:id/assign-driver
   */
  public static async assignDriver(req: Request, res: Response<ApiResponse>): Promise<void> {
    if (!req.tenantContext) {
      res.status(401).json({ success: false, message: 'Tenant context is missing' });
      return;
    }

    try {
      const pool = req.tenantContext.db;
      const userEmail = req.tenantContext.user.email;
      const id = Number(req.params['id']);
      const { driver_source, internal_driver_id, external_driver_id } = req.body || {};

      const src = String(driver_source || 'INTERNAL').toUpperCase();
      if (src === 'INTERNAL' && !internal_driver_id) {
        res.status(400).json({ success: false, message: 'Internal Employee Driver is required.' });
        return;
      }
      if (src === 'EXTERNAL' && !external_driver_id) {
        res.status(400).json({ success: false, message: 'External Vendor Driver is required.' });
        return;
      }

      const upd = await pool.query(
        `UPDATE public.tbl_trip
         SET driver_source=$1, internal_driver_id=$2, external_driver_id=$3, updated_at=NOW()
         WHERE id=$4 RETURNING *;`,
        [
          src,
          src === 'INTERNAL' ? internal_driver_id : null,
          src === 'EXTERNAL' ? external_driver_id : null,
          id,
        ]
      );
      if (upd.rows.length === 0) {
        res.status(404).json({ success: false, message: 'Trip not found.' });
        return;
      }

      await logAudit(pool, {
        entityType: 'TRIP',
        entityId: id,
        action: 'DRIVER_ASSIGNED',
        details: { driver_source: src, internal_driver_id, external_driver_id },
        performedBy: userEmail,
      });

      res.status(200).json({ success: true, message: 'Driver assigned to trip.', data: upd.rows[0] });
    } catch (err: unknown) {
      res.status(500).json({ success: false, message: err instanceof Error ? err.message : String(err) });
    }
  }

  /**
   * PUT /api/trips/:id/assign-shipments
   */
  public static async assignShipments(req: Request, res: Response<ApiResponse>): Promise<void> {
    if (!req.tenantContext) {
      res.status(401).json({ success: false, message: 'Tenant context is missing' });
      return;
    }

    try {
      const pool = req.tenantContext.db;
      const userEmail = req.tenantContext.user.email;
      const id = Number(req.params['id']);
      const { shipment_ids } = req.body || {};

      if (!Array.isArray(shipment_ids) || shipment_ids.length === 0) {
        res.status(400).json({ success: false, message: 'Select at least one shipment.' });
        return;
      }

      const updated = await withTransaction(pool, async (client) => {
        let seqRes = await client.query(`SELECT COALESCE(MAX(sequence_no), 0)::int AS seq FROM tbl_trip_shipment_map WHERE trip_id=$1`, [id]);
        let seq = (seqRes.rows[0]?.seq || 0) + 1;

        for (const shpId of shipment_ids.map(Number)) {
          const sRow = await client.query(`SELECT order_id FROM tbl_shipment WHERE id=$1`, [shpId]);
          if (sRow.rows.length > 0) {
            await client.query(
              `INSERT INTO public.tbl_trip_shipment_map (trip_id, shipment_id, order_id, sequence_no)
               VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING;`,
              [id, shpId, sRow.rows[0].order_id, seq++]
            );
            await client.query(
              `UPDATE public.tbl_shipment SET trip_id=$1, shipment_status='ASSIGNED', updated_at=NOW() WHERE id=$2;`,
              [id, shpId]
            );
          }
        }

        const totals = await client.query(
          `SELECT COALESCE(SUM(weight_tons), 0) AS w, COALESCE(SUM(volume_cft), 0) AS v FROM tbl_shipment WHERE trip_id=$1`,
          [id]
        );
        const upd = await client.query(
          `UPDATE public.tbl_trip SET total_load_tons=$1, total_volume_cft=$2, updated_at=NOW() WHERE id=$3 RETURNING *;`,
          [totals.rows[0].w, totals.rows[0].v, id]
        );

        await logAudit(client, {
          entityType: 'TRIP',
          entityId: id,
          action: 'SHIPMENTS_ASSIGNED',
          details: { shipment_ids },
          performedBy: userEmail,
        });

        return upd.rows[0];
      });

      res.status(200).json({ success: true, message: 'Shipments assigned to trip.', data: updated });
    } catch (err: unknown) {
      res.status(500).json({ success: false, message: err instanceof Error ? err.message : String(err) });
    }
  }

  /**
   * PUT /api/trips/:id/approve
   */
  public static async approveTrip(req: Request, res: Response<ApiResponse>): Promise<void> {
    if (!req.tenantContext) {
      res.status(401).json({ success: false, message: 'Tenant context is missing' });
      return;
    }

    try {
      const pool = req.tenantContext.db;
      const userEmail = req.tenantContext.user.email;
      const id = Number(req.params['id']);
      const { remarks } = req.body || {};

      const updated = await withTransaction(pool, async (client) => {
        const cur = await client.query(`SELECT * FROM tbl_trip WHERE id=$1`, [id]);
        if (cur.rows.length === 0) throw new Error('Trip not found.');
        const trip = cur.rows[0];

        const upd = await client.query(
          `UPDATE public.tbl_trip SET trip_status='APPROVED', approval_status='APPROVED', updated_at=NOW() WHERE id=$1 RETURNING *;`,
          [id]
        );

        // Close matching pending approval request if any
        const reqRes = await client.query(
          `UPDATE public.tbl_approval_request
           SET status='APPROVED', decided_by=$1, decided_at=NOW(), remarks=$2
           WHERE module_type='TRIP' AND entity_id=$3 AND status='PENDING' RETURNING id;`,
          [userEmail, remarks || 'Approved via Trip Approval', id]
        );
        if (reqRes.rows.length > 0) {
          await client.query(
            `INSERT INTO public.tbl_approval_history (request_id, level_order, action, acted_by, comments)
             VALUES ($1, 1, 'APPROVED', $2, $3);`,
            [reqRes.rows[0].id, userEmail, remarks || 'Approved']
          );
        }

        // Ensure dispatch record exists
        const dspNum = await generateNextCode(client, 'public.tbl_dispatch_record', 'DSP-2026-', 3);
        await client.query(
          `INSERT INTO public.tbl_dispatch_record (dispatch_number, trip_id, dispatch_planned_at, branch_id, dispatch_status)
           VALUES ($1, $2, $3, $4, 'PENDING') ON CONFLICT (trip_id) DO NOTHING;`,
          [dspNum, id, trip.planned_start_at || null, trip.branch_id || null]
        );

        await logAudit(client, {
          entityType: 'TRIP',
          entityId: id,
          action: 'APPROVED',
          oldStatus: trip.trip_status,
          newStatus: 'APPROVED',
          details: { remarks },
          performedBy: userEmail,
        });

        return upd.rows[0];
      });

      res.status(200).json({ success: true, message: 'Trip approved and queued for Dispatch.', data: updated });
    } catch (err: unknown) {
      res.status(400).json({ success: false, message: err instanceof Error ? err.message : String(err) });
    }
  }

  /**
   * PUT /api/trips/:id/cancel
   */
  public static async cancelTrip(req: Request, res: Response<ApiResponse>): Promise<void> {
    if (!req.tenantContext) {
      res.status(401).json({ success: false, message: 'Tenant context is missing' });
      return;
    }

    try {
      const pool = req.tenantContext.db;
      const userEmail = req.tenantContext.user.email;
      const id = Number(req.params['id']);
      const { cancellation_reason } = req.body || {};

      if (!cancellation_reason || !String(cancellation_reason).trim()) {
        res.status(400).json({ success: false, message: 'Cancellation reason is mandatory.' });
        return;
      }

      const updated = await withTransaction(pool, async (client) => {
        const cur = await client.query(`SELECT * FROM tbl_trip WHERE id=$1`, [id]);
        if (cur.rows.length === 0) throw new Error('Trip not found.');
        const trip = cur.rows[0];
        if (['COMPLETED', 'CLOSED'].includes(trip.trip_status)) {
          throw new Error(`Cannot cancel trip already in ${trip.trip_status} status.`);
        }

        const upd = await client.query(
          `UPDATE public.tbl_trip SET trip_status='CANCELLED', cancellation_reason=$1, updated_at=NOW() WHERE id=$2 RETURNING *;`,
          [String(cancellation_reason).trim(), id]
        );

        // Release shipments
        await client.query(
          `UPDATE public.tbl_shipment SET trip_id=NULL, shipment_status='PENDING', updated_at=NOW() WHERE trip_id=$1;`,
          [id]
        );
        await client.query(`DELETE FROM public.tbl_trip_shipment_map WHERE trip_id=$1;`, [id]);

        // Cancel dispatch record & approval request
        await client.query(`UPDATE public.tbl_dispatch_record SET dispatch_status='CANCELLED', updated_at=NOW() WHERE trip_id=$1;`, [id]);
        await client.query(`UPDATE public.tbl_approval_request SET status='CANCELLED', remarks=$1 WHERE module_type='TRIP' AND entity_id=$2 AND status='PENDING';`, [cancellation_reason, id]);

        // Release vehicle & driver if already set ON_TRIP
        if (trip.ownership_mode === 'COMPANY' && trip.vehicle_id) {
          const avlRes = await client.query(`SELECT id FROM tbl_vehicle_availability_mst WHERE status_code='AVL001' LIMIT 1`);
          if (avlRes.rows.length > 0) {
            await client.query(`UPDATE tbl_vehicle_mst SET availability_id=$1 WHERE id=$2`, [avlRes.rows[0].id, trip.vehicle_id]);
          }
        }
        if (trip.driver_source === 'INTERNAL' && trip.internal_driver_id) {
          await client.query(`UPDATE tbl_driver_availability_mst SET availability_status='AVAILABLE', updated_at=NOW() WHERE driver_source='INTERNAL' AND employee_id=$1`, [trip.internal_driver_id]);
        } else if (trip.driver_source === 'EXTERNAL' && trip.external_driver_id) {
          await client.query(`UPDATE tbl_external_driver_mst SET availability_status='AVAILABLE', updated_at=NOW() WHERE id=$1`, [trip.external_driver_id]);
        }

        await logAudit(client, {
          entityType: 'TRIP',
          entityId: id,
          action: 'CANCELLED',
          oldStatus: trip.trip_status,
          newStatus: 'CANCELLED',
          details: { cancellation_reason },
          performedBy: userEmail,
        });

        return upd.rows[0];
      });

      res.status(200).json({ success: true, message: 'Trip cancelled and linked resources released.', data: updated });
    } catch (err: unknown) {
      res.status(400).json({ success: false, message: err instanceof Error ? err.message : String(err) });
    }
  }
}
