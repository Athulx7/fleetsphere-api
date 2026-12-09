import type { Request, Response } from 'express';
import type { ApiResponse } from '../types/auth.js';
import {
  generateNextCode,
  getTenantControls,
  logAudit,
  withTransaction,
} from '../utils/tmsHelpers.js';

export class MaintenanceController {
  /**
   * GET /api/maintenance/overview
   */
  public static async getOverview(req: Request, res: Response<ApiResponse>): Promise<void> {
    if (!req.tenantContext) {
      res.status(401).json({ success: false, message: 'Tenant context is missing' });
      return;
    }

    try {
      const pool = req.tenantContext.db;
      const [schedules, requests, workOrders, inspections, vehicles, providers, trips] = await Promise.all([
        pool.query(`
          SELECT ms.*, v.vehicle_number, v.current_odometer, sp.provider_name
          FROM public.tbl_maintenance_schedule ms
          JOIN public.tbl_vehicle_mst v ON ms.vehicle_id = v.id
          LEFT JOIN public.tbl_service_provider_mst sp ON ms.service_provider_id = sp.id
          ORDER BY ms.next_due_date ASC NULLS LAST;
        `),
        pool.query(`
          SELECT mr.*, v.vehicle_number, v.vehicle_name
          FROM public.tbl_maintenance_request mr
          JOIN public.tbl_vehicle_mst v ON mr.vehicle_id = v.id
          ORDER BY mr.id DESC;
        `),
        pool.query(`
          SELECT wo.*, v.vehicle_number, sp.provider_name, mr.request_number
          FROM public.tbl_maintenance_work_order wo
          JOIN public.tbl_vehicle_mst v ON wo.vehicle_id = v.id
          LEFT JOIN public.tbl_service_provider_mst sp ON wo.service_provider_id = sp.id
          LEFT JOIN public.tbl_maintenance_request mr ON wo.request_id = mr.id
          ORDER BY wo.id DESC;
        `),
        pool.query(`
          SELECT vi.*, v.vehicle_number, t.trip_number
          FROM public.tbl_vehicle_inspection vi
          JOIN public.tbl_vehicle_mst v ON vi.vehicle_id = v.id
          LEFT JOIN public.tbl_trip t ON vi.trip_id = t.id
          ORDER BY vi.id DESC;
        `),
        pool.query(`SELECT id, vehicle_number, vehicle_name, current_odometer FROM public.tbl_vehicle_mst WHERE is_active=TRUE ORDER BY vehicle_number`),
        pool.query(`SELECT id, provider_code, provider_name, provider_type FROM public.tbl_service_provider_mst WHERE is_active=TRUE ORDER BY provider_name`),
        pool.query(`SELECT id, trip_number FROM public.tbl_trip ORDER BY id DESC LIMIT 50`),
      ]);

      res.status(200).json({
        success: true,
        data: {
          schedules: schedules.rows,
          requests: requests.rows,
          workOrders: workOrders.rows,
          inspections: inspections.rows,
          vehicles: vehicles.rows,
          providers: providers.rows,
          trips: trips.rows,
        },
      });
    } catch (err: unknown) {
      res.status(500).json({ success: false, message: err instanceof Error ? err.message : String(err) });
    }
  }

  /**
   * POST /api/maintenance/schedules
   */
  public static async createSchedule(req: Request, res: Response<ApiResponse>): Promise<void> {
    if (!req.tenantContext) {
      res.status(401).json({ success: false, message: 'Tenant context is missing' });
      return;
    }

    try {
      const pool = req.tenantContext.db;
      const body = req.body || {};
      if (!body.vehicle_id || !body.service_type) {
        res.status(400).json({ success: false, message: 'Vehicle and Service Type are required.' });
        return;
      }

      const code = await generateNextCode(pool, 'public.tbl_maintenance_schedule', 'MSCH', 3);
      const ins = await pool.query(
        `INSERT INTO public.tbl_maintenance_schedule
           (schedule_code, vehicle_id, service_type, interval_km, interval_days, last_service_date, last_service_odometer, next_due_date, next_due_odometer, service_provider_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING *;`,
        [
          code,
          body.vehicle_id,
          body.service_type,
          Number(body.interval_km || 10000),
          Number(body.interval_days || 180),
          body.last_service_date || null,
          Number(body.last_service_odometer || 0),
          body.next_due_date || null,
          body.next_due_odometer ? Number(body.next_due_odometer) : null,
          body.service_provider_id || null,
        ]
      );

      res.status(201).json({ success: true, message: 'Maintenance schedule created.', data: ins.rows[0] });
    } catch (err: unknown) {
      res.status(500).json({ success: false, message: err instanceof Error ? err.message : String(err) });
    }
  }

  /**
   * POST /api/maintenance/requests
   */
  public static async createRequest(req: Request, res: Response<ApiResponse>): Promise<void> {
    if (!req.tenantContext) {
      res.status(401).json({ success: false, message: 'Tenant context is missing' });
      return;
    }

    try {
      const pool = req.tenantContext.db;
      const userEmail = req.tenantContext.user.email;
      const body = req.body || {};
      if (!body.vehicle_id || !body.issue_description) {
        res.status(400).json({ success: false, message: 'Vehicle and issue description are required.' });
        return;
      }

      const controls = await getTenantControls(pool, 'maintenance_fuel');
      const requireApproval = Boolean(controls.require_maintenance_approval ?? true);

      const created = await withTransaction(pool, async (client) => {
        const reqNum = await generateNextCode(client, 'public.tbl_maintenance_request', 'MREQ-2026-', 3);
        const approvalStatus = requireApproval ? 'PENDING' : 'APPROVED';
        const status = requireApproval ? 'OPEN' : 'APPROVED';

        const ins = await client.query(
          `INSERT INTO public.tbl_maintenance_request
             (request_number, vehicle_id, request_type, priority, odometer_at_request, issue_description, estimated_cost, requested_by, approval_status, status)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING *;`,
          [
            reqNum,
            body.vehicle_id,
            body.request_type || 'Preventive',
            body.priority || 'Medium',
            Number(body.odometer_at_request || 0),
            body.issue_description,
            Number(body.estimated_cost || 0),
            userEmail,
            approvalStatus,
            status,
          ]
        );

        const mr = ins.rows[0];

        if (requireApproval) {
          const aprNum = await generateNextCode(client, 'public.tbl_approval_request', 'APR-2026-', 3);
          const wf = await client.query(`SELECT id FROM tbl_approval_workflow_config WHERE module_type='MAINTENANCE' AND is_active=TRUE LIMIT 1`);
          const aprRes = await client.query(
            `INSERT INTO public.tbl_approval_request (request_number, workflow_id, module_type, entity_id, entity_code, requested_by, amount, summary, status)
             VALUES ($1, $2, 'MAINTENANCE', $3, $4, $5, $6, $7, 'PENDING') RETURNING id;`,
            [aprNum, wf.rows[0]?.id || null, mr.id, mr.request_number, userEmail, Number(body.estimated_cost || 0), `Maintenance: ${body.issue_description}`]
          );
          await client.query(
            `INSERT INTO public.tbl_approval_history (request_id, level_order, action, acted_by, comments) VALUES ($1, 1, 'SUBMITTED', $2, 'Maintenance request submitted')`,
            [aprRes.rows[0].id, userEmail]
          );
        }

        await logAudit(client, {
          entityType: 'MAINTENANCE_REQUEST',
          entityId: mr.id,
          action: 'CREATED',
          newStatus: status,
          performedBy: userEmail,
        });

        return mr;
      });

      res.status(201).json({ success: true, message: 'Maintenance request submitted.', data: created });
    } catch (err: unknown) {
      res.status(500).json({ success: false, message: err instanceof Error ? err.message : String(err) });
    }
  }

  /**
   * PUT /api/maintenance/requests/:id/approve
   */
  public static async approveRequest(req: Request, res: Response<ApiResponse>): Promise<void> {
    if (!req.tenantContext) {
      res.status(401).json({ success: false, message: 'Tenant context is missing' });
      return;
    }

    try {
      const pool = req.tenantContext.db;
      const userEmail = req.tenantContext.user.email;
      const id = Number(req.params['id']);
      const decision = String(req.body?.decision || 'APPROVED').toUpperCase();

      const updated = await withTransaction(pool, async (client) => {
        const upd = await client.query(
          `UPDATE public.tbl_maintenance_request
           SET approval_status=$1, status=$2, updated_at=NOW()
           WHERE id=$3 RETURNING *;`,
          [decision, decision === 'APPROVED' ? 'APPROVED' : 'CANCELLED', id]
        );
        if (upd.rows.length === 0) throw new Error('Maintenance request not found.');

        await client.query(
          `UPDATE public.tbl_approval_request SET status=$1, decided_by=$2, decided_at=NOW() WHERE module_type='MAINTENANCE' AND entity_id=$3 AND status='PENDING'`,
          [decision, userEmail, id]
        );

        await logAudit(client, {
          entityType: 'MAINTENANCE_REQUEST',
          entityId: id,
          action: decision,
          newStatus: decision,
          performedBy: userEmail,
        });

        return upd.rows[0];
      });

      res.status(200).json({ success: true, message: `Maintenance request ${decision.toLowerCase()}.`, data: updated });
    } catch (err: unknown) {
      res.status(400).json({ success: false, message: err instanceof Error ? err.message : String(err) });
    }
  }

  /**
   * POST /api/maintenance/work-orders
   * Creates Work Order and places Vehicle availability into UNDER_MAINTENANCE (AVL003).
   */
  public static async createWorkOrder(req: Request, res: Response<ApiResponse>): Promise<void> {
    if (!req.tenantContext) {
      res.status(401).json({ success: false, message: 'Tenant context is missing' });
      return;
    }

    try {
      const pool = req.tenantContext.db;
      const userEmail = req.tenantContext.user.email;
      const body = req.body || {};
      if (!body.vehicle_id) {
        res.status(400).json({ success: false, message: 'Vehicle is required.' });
        return;
      }

      const wo = await withTransaction(pool, async (client) => {
        const woNum = await generateNextCode(client, 'public.tbl_maintenance_work_order', 'MWO-2026-', 3);
        const partsCost = Number(body.parts_cost || 0);
        const laborCost = Number(body.labor_cost || 0);
        const totalCost = partsCost + laborCost;

        const ins = await client.query(
          `INSERT INTO public.tbl_maintenance_work_order
             (work_order_number, request_id, vehicle_id, service_provider_id, start_date, expected_completion_date, parts_cost, labor_cost, total_cost, work_performed, work_order_status)
           VALUES ($1, $2, $3, $4, COALESCE($5::date, CURRENT_DATE), $6, $7, $8, $9, $10, 'IN_PROGRESS')
           RETURNING *;`,
          [
            woNum,
            body.request_id || null,
            body.vehicle_id,
            body.service_provider_id || null,
            body.start_date || null,
            body.expected_completion_date || null,
            partsCost,
            laborCost,
            totalCost,
            body.work_performed || null,
          ]
        );

        if (body.request_id) {
          await client.query(`UPDATE public.tbl_maintenance_request SET status='IN_WORKSHOP', updated_at=NOW() WHERE id=$1`, [body.request_id]);
        }

        // Automatically set vehicle availability to Under Maintenance (AVL003)
        const avl = await client.query(`SELECT id FROM tbl_vehicle_availability_mst WHERE status_code='AVL003' LIMIT 1`);
        if (avl.rows.length > 0) {
          await client.query(`UPDATE tbl_vehicle_mst SET availability_id=$1, updated_at=NOW() WHERE id=$2`, [avl.rows[0].id, body.vehicle_id]);
        }

        await logAudit(client, {
          entityType: 'WORK_ORDER',
          entityId: ins.rows[0].id,
          action: 'CREATED_IN_WORKSHOP',
          newStatus: 'IN_PROGRESS',
          details: { vehicle_id: body.vehicle_id, total_cost: totalCost },
          performedBy: userEmail,
        });

        return ins.rows[0];
      });

      res.status(201).json({ success: true, message: 'Work order opened and vehicle marked Under Maintenance.', data: wo });
    } catch (err: unknown) {
      res.status(400).json({ success: false, message: err instanceof Error ? err.message : String(err) });
    }
  }

  /**
   * PUT /api/maintenance/work-orders/:id/complete
   * Finalizes costs, completes linked request, and restores vehicle availability to AVAILABLE (AVL001).
   */
  public static async completeWorkOrder(req: Request, res: Response<ApiResponse>): Promise<void> {
    if (!req.tenantContext) {
      res.status(401).json({ success: false, message: 'Tenant context is missing' });
      return;
    }

    try {
      const pool = req.tenantContext.db;
      const userEmail = req.tenantContext.user.email;
      const id = Number(req.params['id']);
      const { parts_cost, labor_cost, work_performed, odometer_out } = req.body || {};

      const completed = await withTransaction(pool, async (client) => {
        const cur = await client.query(`SELECT * FROM tbl_maintenance_work_order WHERE id=$1`, [id]);
        if (cur.rows.length === 0) throw new Error('Work order not found.');
        const wo = cur.rows[0];

        const pCost = parts_cost !== undefined ? Number(parts_cost) : Number(wo.parts_cost || 0);
        const lCost = labor_cost !== undefined ? Number(labor_cost) : Number(wo.labor_cost || 0);
        const totCost = pCost + lCost;

        const upd = await client.query(
          `UPDATE public.tbl_maintenance_work_order
           SET work_order_status='COMPLETED', actual_completion_date=CURRENT_DATE,
               parts_cost=$1, labor_cost=$2, total_cost=$3,
               work_performed=COALESCE($4, work_performed),
               odometer_out=COALESCE($5, odometer_out), updated_at=NOW()
           WHERE id=$6 RETURNING *;`,
          [pCost, lCost, totCost, work_performed || null, odometer_out ? Number(odometer_out) : null, id]
        );

        if (wo.request_id) {
          await client.query(`UPDATE public.tbl_maintenance_request SET status='COMPLETED', updated_at=NOW() WHERE id=$1`, [wo.request_id]);
        }

        // Release vehicle back to AVAILABLE
        const avl = await client.query(`SELECT id FROM tbl_vehicle_availability_mst WHERE status_code='AVL001' LIMIT 1`);
        if (avl.rows.length > 0) {
          await client.query(
            `UPDATE tbl_vehicle_mst
             SET availability_id=$1, current_odometer=GREATEST(current_odometer, COALESCE($2, 0)), updated_at=NOW()
             WHERE id=$3`,
            [avl.rows[0].id, odometer_out ? Number(odometer_out) : 0, wo.vehicle_id]
          );
        }

        await logAudit(client, {
          entityType: 'WORK_ORDER',
          entityId: id,
          action: 'COMPLETED',
          oldStatus: wo.work_order_status,
          newStatus: 'COMPLETED',
          details: { total_cost: totCost },
          performedBy: userEmail,
        });

        return upd.rows[0];
      });

      res.status(200).json({ success: true, message: 'Work order completed and vehicle returned to Available.', data: completed });
    } catch (err: unknown) {
      res.status(400).json({ success: false, message: err instanceof Error ? err.message : String(err) });
    }
  }

  /**
   * POST /api/maintenance/inspections
   */
  public static async recordInspection(req: Request, res: Response<ApiResponse>): Promise<void> {
    if (!req.tenantContext) {
      res.status(401).json({ success: false, message: 'Tenant context is missing' });
      return;
    }

    try {
      const pool = req.tenantContext.db;
      const body = req.body || {};
      if (!body.vehicle_id) {
        res.status(400).json({ success: false, message: 'Vehicle is required.' });
        return;
      }

      const code = await generateNextCode(pool, 'public.tbl_vehicle_inspection', 'INSP-2026-', 3);
      const ins = await pool.query(
        `INSERT INTO public.tbl_vehicle_inspection
           (inspection_code, vehicle_id, trip_id, inspection_type, inspection_date, inspector_name, odometer_reading, brakes_ok, tyres_ok, lights_ok, fluids_ok, overall_result, remarks)
         VALUES ($1, $2, $3, $4, COALESCE($5::date, CURRENT_DATE), $6, $7, $8, $9, $10, $11, $12, $13) RETURNING *;`,
        [
          code,
          body.vehicle_id,
          body.trip_id || null,
          body.inspection_type || 'Pre-Trip',
          body.inspection_date || null,
          body.inspector_name || req.tenantContext.user.email,
          body.odometer_reading ? Number(body.odometer_reading) : null,
          body.brakes_ok !== false,
          body.tyres_ok !== false,
          body.lights_ok !== false,
          body.fluids_ok !== false,
          body.overall_result || 'PASS',
          body.remarks || null,
        ]
      );

      res.status(201).json({ success: true, message: 'Vehicle inspection recorded.', data: ins.rows[0] });
    } catch (err: unknown) {
      res.status(500).json({ success: false, message: err instanceof Error ? err.message : String(err) });
    }
  }
}
