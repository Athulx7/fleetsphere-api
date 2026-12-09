import type { Request, Response } from 'express';
import type { ApiResponse } from '../types/auth.js';
import {
  generateNextCode,
  getTenantControls,
  logAudit,
  withTransaction,
} from '../utils/tmsHelpers.js';

export class DispatchController {
  /**
   * GET /api/dispatch
   * Returns pending dispatches, approved trips ready for planning, and dispatch history.
   */
  public static async getDispatches(req: Request, res: Response<ApiResponse>): Promise<void> {
    if (!req.tenantContext) {
      res.status(401).json({ success: false, message: 'Tenant context is missing' });
      return;
    }

    try {
      const pool = req.tenantContext.db;
      const status = String(req.query['status'] || '').trim().toUpperCase();

      const sql = `
        SELECT
          d.*,
          t.trip_number,
          t.trip_date,
          t.ownership_mode,
          t.trip_status,
          t.approval_status,
          t.planned_start_at,
          t.total_load_tons,
          t.planned_distance_km,
          b.branch_name,
          rt.route_name,
          COALESCE(cv.vehicle_number, vv.vehicle_number) AS vehicle_number,
          COALESCE(cv.insurance_expiry_date, vv.insurance_expiry_date) AS insurance_expiry_date,
          COALESCE(cv.fitness_expiry_date, vv.fitness_expiry_date) AS fitness_expiry_date,
          CASE
            WHEN t.driver_source = 'INTERNAL' THEN TRIM(CONCAT(emp.first_name, ' ', COALESCE(emp.last_name, '')))
            ELSE ed.driver_name
          END AS driver_name,
          (SELECT COUNT(*)::int FROM tbl_trip_shipment_map m WHERE m.trip_id = t.id) AS shipment_count
        FROM public.tbl_dispatch_record d
        JOIN public.tbl_trip t ON d.trip_id = t.id
        LEFT JOIN public.tbl_branch_mst b ON COALESCE(d.branch_id, t.branch_id) = b.id
        LEFT JOIN public.tbl_route_mst rt ON t.route_id = rt.id
        LEFT JOIN public.tbl_vehicle_mst cv ON t.vehicle_id = cv.id
        LEFT JOIN public.tbl_vendor_vehicle_mst vv ON t.vendor_vehicle_id = vv.id
        LEFT JOIN public.tbl_employee_master emp ON t.internal_driver_id = emp.id
        LEFT JOIN public.tbl_external_driver_mst ed ON t.external_driver_id = ed.id
        ORDER BY d.id DESC;
      `;

      const result = await pool.query(sql);
      let rows = result.rows;
      if (status && status !== 'ALL') {
        rows = rows.filter((r) => String(r.dispatch_status).toUpperCase() === status);
      }

      // Also fetch any APPROVED trips that don't yet have a dispatch record
      const unqueued = await pool.query(`
        SELECT t.id AS trip_id, t.trip_number, t.trip_date, t.ownership_mode, t.planned_start_at, t.branch_id,
               b.branch_name, rt.route_name, COALESCE(cv.vehicle_number, vv.vehicle_number) AS vehicle_number
        FROM public.tbl_trip t
        LEFT JOIN public.tbl_branch_mst b ON t.branch_id = b.id
        LEFT JOIN public.tbl_route_mst rt ON t.route_id = rt.id
        LEFT JOIN public.tbl_vehicle_mst cv ON t.vehicle_id = cv.id
        LEFT JOIN public.tbl_vendor_vehicle_mst vv ON t.vendor_vehicle_id = vv.id
        WHERE t.trip_status = 'APPROVED'
          AND NOT EXISTS (SELECT 1 FROM public.tbl_dispatch_record d WHERE d.trip_id = t.id)
        ORDER BY t.id DESC;
      `);

      res.status(200).json({
        success: true,
        data: { dispatches: rows, unqueuedApprovedTrips: unqueued.rows },
      });
    } catch (err: unknown) {
      res.status(500).json({ success: false, message: err instanceof Error ? err.message : String(err) });
    }
  }

  /**
   * POST /api/dispatch/plan
   * Queues an approved trip into Dispatch Management.
   */
  public static async planDispatch(req: Request, res: Response<ApiResponse>): Promise<void> {
    if (!req.tenantContext) {
      res.status(401).json({ success: false, message: 'Tenant context is missing' });
      return;
    }

    try {
      const pool = req.tenantContext.db;
      const userEmail = req.tenantContext.user.email;
      const { trip_id, dispatch_planned_at, vehicle_checklist_notes, remarks } = req.body || {};

      if (!trip_id) {
        res.status(400).json({ success: false, message: 'trip_id is required.' });
        return;
      }

      const record = await withTransaction(pool, async (client) => {
        const tRes = await client.query(`SELECT branch_id, trip_status FROM tbl_trip WHERE id=$1`, [trip_id]);
        if (tRes.rows.length === 0) throw new Error('Trip not found.');
        if (!['APPROVED', 'PLANNED'].includes(tRes.rows[0].trip_status)) {
          throw new Error(`Trip status is ${tRes.rows[0].trip_status}. Must be APPROVED before dispatch.`);
        }

        const dspNum = await generateNextCode(client, 'public.tbl_dispatch_record', 'DSP-2026-', 3);
        const ins = await client.query(
          `INSERT INTO public.tbl_dispatch_record
             (dispatch_number, trip_id, dispatch_planned_at, branch_id, vehicle_checklist_notes, dispatch_status, remarks)
           VALUES ($1, $2, COALESCE($3, NOW()), $4, $5, 'PENDING', $6)
           ON CONFLICT (trip_id) DO UPDATE SET
             dispatch_planned_at = COALESCE(EXCLUDED.dispatch_planned_at, tbl_dispatch_record.dispatch_planned_at),
             vehicle_checklist_notes = COALESCE(EXCLUDED.vehicle_checklist_notes, tbl_dispatch_record.vehicle_checklist_notes),
             updated_at = NOW()
           RETURNING *;`,
          [dspNum, trip_id, dispatch_planned_at || null, tRes.rows[0].branch_id, vehicle_checklist_notes || null, remarks || null]
        );

        await logAudit(client, {
          entityType: 'DISPATCH',
          entityId: ins.rows[0].id,
          action: 'PLANNED',
          newStatus: 'PENDING',
          details: { trip_id },
          performedBy: userEmail,
        });

        return ins.rows[0];
      });

      res.status(201).json({ success: true, message: 'Dispatch planned.', data: record });
    } catch (err: unknown) {
      res.status(400).json({ success: false, message: err instanceof Error ? err.message : String(err) });
    }
  }

  /**
   * POST /api/dispatch/:id/confirm
   * Verifies vehicle document expiry & driver licence expiry against tenant Control Panel policies before confirming gate-out dispatch.
   */
  public static async confirmDispatch(req: Request, res: Response<ApiResponse>): Promise<void> {
    if (!req.tenantContext) {
      res.status(401).json({ success: false, message: 'Tenant context is missing' });
      return;
    }

    try {
      const pool = req.tenantContext.db;
      const userEmail = req.tenantContext.user.email;
      const id = Number(req.params['id']);
      const { seal_number, vehicle_checklist_notes, remarks, force_override } = req.body || {};

      const controls = await getTenantControls(pool, 'orders_trips');
      const blockExpiredDocs = Boolean(controls.block_expired_vehicle_doc_dispatch ?? true);
      const blockExpiredLicence = Boolean(controls.block_expired_driver_licence_dispatch ?? true);

      const confirmed = await withTransaction(pool, async (client) => {
        const dRes = await client.query(`SELECT * FROM tbl_dispatch_record WHERE id=$1`, [id]);
        if (dRes.rows.length === 0) throw new Error('Dispatch record not found.');
        const dsp = dRes.rows[0];
        if (dsp.dispatch_status === 'CONFIRMED') throw new Error('Dispatch is already confirmed.');

        const tRes = await client.query(`SELECT * FROM tbl_trip WHERE id=$1`, [dsp.trip_id]);
        const trip = tRes.rows[0];
        if (!['APPROVED', 'DISPATCHED'].includes(trip.trip_status)) {
          throw new Error(`Trip ${trip.trip_number} must be APPROVED before confirming dispatch (current: ${trip.trip_status}).`);
        }

        let docCheckPassed = true;
        let licenceCheckPassed = true;

        // Check Vehicle Document Expiries
        if (trip.ownership_mode === 'COMPANY' && trip.vehicle_id) {
          const v = await client.query(
            `SELECT insurance_expiry_date, fitness_expiry_date, permit_expiry_date FROM tbl_vehicle_mst WHERE id=$1`,
            [trip.vehicle_id]
          );
          if (v.rows.length > 0) {
            const now = new Date();
            const row = v.rows[0];
            if (
              (row.insurance_expiry_date && new Date(row.insurance_expiry_date) < now) ||
              (row.fitness_expiry_date && new Date(row.fitness_expiry_date) < now) ||
              (row.permit_expiry_date && new Date(row.permit_expiry_date) < now)
            ) {
              docCheckPassed = false;
            }
          }
        } else if (trip.ownership_mode === 'TRANSPORTER' && trip.vendor_vehicle_id) {
          const vv = await client.query(
            `SELECT insurance_expiry_date, fitness_expiry_date, permit_expiry_date FROM tbl_vendor_vehicle_mst WHERE id=$1`,
            [trip.vendor_vehicle_id]
          );
          if (vv.rows.length > 0) {
            const now = new Date();
            const row = vv.rows[0];
            if (
              (row.insurance_expiry_date && new Date(row.insurance_expiry_date) < now) ||
              (row.fitness_expiry_date && new Date(row.fitness_expiry_date) < now) ||
              (row.permit_expiry_date && new Date(row.permit_expiry_date) < now)
            ) {
              docCheckPassed = false;
            }
          }
        }

        if (!docCheckPassed && blockExpiredDocs && !force_override) {
          throw new Error('Dispatch blocked by tenant safety policy: Assigned vehicle has expired Insurance, Fitness, or Permit.');
        }

        // Check Driver Licence Expiry
        if (trip.driver_source === 'INTERNAL' && trip.internal_driver_id) {
          const dl = await client.query(
            `SELECT expiry_date FROM tbl_driver_licence_mst WHERE driver_source='INTERNAL' AND employee_id=$1 AND is_active=TRUE ORDER BY expiry_date DESC LIMIT 1`,
            [trip.internal_driver_id]
          );
          if (dl.rows.length > 0 && dl.rows[0].expiry_date && new Date(dl.rows[0].expiry_date) < new Date()) {
            licenceCheckPassed = false;
          }
        } else if (trip.driver_source === 'EXTERNAL' && trip.external_driver_id) {
          const ed = await client.query(`SELECT licence_expiry_date FROM tbl_external_driver_mst WHERE id=$1`, [trip.external_driver_id]);
          if (ed.rows.length > 0 && ed.rows[0].licence_expiry_date && new Date(ed.rows[0].licence_expiry_date) < new Date()) {
            licenceCheckPassed = false;
          }
        }

        if (!licenceCheckPassed && blockExpiredLicence && !force_override) {
          throw new Error('Dispatch blocked by tenant safety policy: Assigned driver licence has expired.');
        }

        const upd = await client.query(
          `UPDATE public.tbl_dispatch_record
           SET dispatch_status='CONFIRMED', dispatched_at=NOW(), dispatched_by=$1,
               doc_check_passed=$2, licence_check_passed=$3,
               seal_number=COALESCE($4, seal_number),
               vehicle_checklist_notes=COALESCE($5, vehicle_checklist_notes),
               remarks=COALESCE($6, remarks), updated_at=NOW()
           WHERE id=$7 RETURNING *;`,
          [userEmail, docCheckPassed, licenceCheckPassed, seal_number || null, vehicle_checklist_notes || null, remarks || null, id]
        );

        await client.query(`UPDATE public.tbl_trip SET trip_status='DISPATCHED', updated_at=NOW() WHERE id=$1`, [dsp.trip_id]);

        await logAudit(client, {
          entityType: 'DISPATCH',
          entityId: id,
          action: 'CONFIRMED',
          oldStatus: dsp.dispatch_status,
          newStatus: 'CONFIRMED',
          details: { trip_id: dsp.trip_id, seal_number, docCheckPassed, licenceCheckPassed },
          performedBy: userEmail,
        });

        return upd.rows[0];
      });

      res.status(200).json({ success: true, message: 'Dispatch confirmed. Ready for Trip Start.', data: confirmed });
    } catch (err: unknown) {
      res.status(400).json({ success: false, message: err instanceof Error ? err.message : String(err) });
    }
  }
}
