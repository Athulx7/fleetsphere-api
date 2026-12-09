import type { Request, Response } from 'express';
import type { ApiResponse } from '../types/auth.js';
import { generateNextCode, logAudit, withTransaction } from '../utils/tmsHelpers.js';

export class ApprovalController {
  /**
   * GET /api/approvals/configs
   */
  public static async getConfigs(req: Request, res: Response<ApiResponse>): Promise<void> {
    if (!req.tenantContext) {
      res.status(401).json({ success: false, message: 'Tenant context is missing' });
      return;
    }

    try {
      const pool = req.tenantContext.db;
      const [workflows, assignments, levels, roles, employees, branches] = await Promise.all([
        pool.query(`
          SELECT w.*, b.branch_name
          FROM public.tbl_approval_workflow_config w
          LEFT JOIN public.tbl_branch_mst b ON w.branch_id = b.id
          ORDER BY w.module_type ASC, w.id ASC
        `),
        pool.query(`
          SELECT a.*, w.workflow_name, w.module_type, l.level_name, l.level_order,
                 TRIM(CONCAT(e.first_name, ' ', COALESCE(e.last_name, ''))) AS employee_name
          FROM public.tbl_approval_assignment a
          JOIN public.tbl_approval_workflow_config w ON a.workflow_id = w.id
          JOIN public.tbl_approval_level_mst l ON a.level_id = l.id
          LEFT JOIN public.tbl_employee_master e ON a.employee_id = e.id
          WHERE a.is_active = TRUE
          ORDER BY w.module_type, l.level_order ASC
        `),
        pool.query(`SELECT id, level_code, level_name, level_order FROM tbl_approval_level_mst WHERE is_active=TRUE ORDER BY level_order`),
        pool.query(`SELECT c_role_code, c_role_name FROM tbl_role_mst WHERE b_is_active=TRUE ORDER BY c_role_name`),
        pool.query(`SELECT id, employee_code, TRIM(CONCAT(first_name, ' ', COALESCE(last_name, ''))) AS full_name FROM tbl_employee_master WHERE is_active=TRUE ORDER BY first_name`),
        pool.query(`SELECT id, branch_name FROM tbl_branch_mst WHERE is_active=TRUE ORDER BY branch_name`),
      ]);

      res.status(200).json({
        success: true,
        data: {
          workflows: workflows.rows,
          assignments: assignments.rows,
          levels: levels.rows,
          roles: roles.rows,
          employees: employees.rows,
          branches: branches.rows,
        },
      });
    } catch (err: unknown) {
      res.status(500).json({ success: false, message: err instanceof Error ? err.message : String(err) });
    }
  }

  /**
   * POST /api/approvals/configs
   */
  public static async saveConfig(req: Request, res: Response<ApiResponse>): Promise<void> {
    if (!req.tenantContext) {
      res.status(401).json({ success: false, message: 'Tenant context is missing' });
      return;
    }

    try {
      const pool = req.tenantContext.db;
      const body = req.body || {};
      if (!body.module_type || !body.workflow_name) {
        res.status(400).json({ success: false, message: 'Module type and workflow name are required.' });
        return;
      }

      const code = body.workflow_code?.trim() || (await generateNextCode(pool, 'public.tbl_approval_workflow_config', 'WF-', 3));
      const resWf = await pool.query(
        `INSERT INTO public.tbl_approval_workflow_config
           (workflow_code, module_type, workflow_name, branch_id, min_amount, max_amount, total_levels, auto_approve_below_amount, is_active)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, COALESCE($9, true))
         ON CONFLICT (workflow_code) DO UPDATE SET
           module_type = EXCLUDED.module_type,
           workflow_name = EXCLUDED.workflow_name,
           branch_id = EXCLUDED.branch_id,
           min_amount = EXCLUDED.min_amount,
           max_amount = EXCLUDED.max_amount,
           total_levels = EXCLUDED.total_levels,
           auto_approve_below_amount = EXCLUDED.auto_approve_below_amount,
           is_active = EXCLUDED.is_active,
           updated_at = NOW()
         RETURNING *;`,
        [
          code,
          String(body.module_type).toUpperCase(),
          body.workflow_name,
          body.branch_id || null,
          Number(body.min_amount || 0),
          body.max_amount ? Number(body.max_amount) : null,
          Number(body.total_levels || 1),
          Number(body.auto_approve_below_amount || 0),
          body.is_active,
        ]
      );

      res.status(200).json({ success: true, message: 'Approval workflow saved.', data: resWf.rows[0] });
    } catch (err: unknown) {
      res.status(500).json({ success: false, message: err instanceof Error ? err.message : String(err) });
    }
  }

  /**
   * POST /api/approvals/assignments
   */
  public static async saveAssignment(req: Request, res: Response<ApiResponse>): Promise<void> {
    if (!req.tenantContext) {
      res.status(401).json({ success: false, message: 'Tenant context is missing' });
      return;
    }

    try {
      const pool = req.tenantContext.db;
      const body = req.body || {};
      if (!body.workflow_id || !body.level_id) {
        res.status(400).json({ success: false, message: 'Workflow and Approval Level are required.' });
        return;
      }

      const ins = await pool.query(
        `INSERT INTO public.tbl_approval_assignment
           (workflow_id, level_id, approver_type, role_code, employee_id, sla_hours, is_active)
         VALUES ($1, $2, $3, $4, $5, $6, true) RETURNING *;`,
        [
          body.workflow_id,
          body.level_id,
          body.approver_type || 'ROLE',
          body.role_code || null,
          body.employee_id || null,
          Number(body.sla_hours || 24),
        ]
      );

      res.status(201).json({ success: true, message: 'Approver assigned to workflow level.', data: ins.rows[0] });
    } catch (err: unknown) {
      res.status(500).json({ success: false, message: err instanceof Error ? err.message : String(err) });
    }
  }

  /**
   * DELETE /api/approvals/assignments/:id
   */
  public static async deleteAssignment(req: Request, res: Response<ApiResponse>): Promise<void> {
    if (!req.tenantContext) {
      res.status(401).json({ success: false, message: 'Tenant context is missing' });
      return;
    }
    try {
      await req.tenantContext.db.query(`DELETE FROM public.tbl_approval_assignment WHERE id=$1`, [Number(req.params['id'])]);
      res.status(200).json({ success: true, message: 'Assignment removed.' });
    } catch (err: unknown) {
      res.status(500).json({ success: false, message: err instanceof Error ? err.message : String(err) });
    }
  }

  /**
   * GET /api/approvals/pending
   */
  public static async getPending(req: Request, res: Response<ApiResponse>): Promise<void> {
    if (!req.tenantContext) {
      res.status(401).json({ success: false, message: 'Tenant context is missing' });
      return;
    }

    try {
      const pool = req.tenantContext.db;
      const resPending = await pool.query(`
        SELECT r.*, w.workflow_name
        FROM public.tbl_approval_request r
        LEFT JOIN public.tbl_approval_workflow_config w ON r.workflow_id = w.id
        WHERE r.status = 'PENDING'
        ORDER BY r.requested_at DESC;
      `);
      res.status(200).json({ success: true, data: resPending.rows });
    } catch (err: unknown) {
      res.status(500).json({ success: false, message: err instanceof Error ? err.message : String(err) });
    }
  }

  /**
   * GET /api/approvals/history
   */
  public static async getHistory(req: Request, res: Response<ApiResponse>): Promise<void> {
    if (!req.tenantContext) {
      res.status(401).json({ success: false, message: 'Tenant context is missing' });
      return;
    }

    try {
      const pool = req.tenantContext.db;
      const resHist = await pool.query(`
        SELECT r.*, w.workflow_name
        FROM public.tbl_approval_request r
        LEFT JOIN public.tbl_approval_workflow_config w ON r.workflow_id = w.id
        ORDER BY r.requested_at DESC;
      `);
      res.status(200).json({ success: true, data: resHist.rows });
    } catch (err: unknown) {
      res.status(500).json({ success: false, message: err instanceof Error ? err.message : String(err) });
    }
  }

  /**
   * POST /api/approvals/:id/decide
   * Executes unified approval/rejection across TRIP, MAINTENANCE, EXPENSE, ORDER inside a transaction.
   */
  public static async decide(req: Request, res: Response<ApiResponse>): Promise<void> {
    if (!req.tenantContext) {
      res.status(401).json({ success: false, message: 'Tenant context is missing' });
      return;
    }

    try {
      const pool = req.tenantContext.db;
      const userEmail = req.tenantContext.user.email;
      const id = Number(req.params['id']);
      const { decision, remarks } = req.body || {};

      const action = String(decision || '').toUpperCase();
      if (!['APPROVED', 'REJECTED'].includes(action)) {
        res.status(400).json({ success: false, message: 'decision must be APPROVED or REJECTED.' });
        return;
      }

      const result = await withTransaction(pool, async (client) => {
        const cur = await client.query(`SELECT * FROM tbl_approval_request WHERE id=$1`, [id]);
        if (cur.rows.length === 0) throw new Error('Approval request not found.');
        const apr = cur.rows[0];
        if (apr.status !== 'PENDING') throw new Error(`Request is already ${apr.status}.`);

        await client.query(
          `UPDATE public.tbl_approval_request
           SET status=$1, decided_by=$2, decided_at=NOW(), remarks=$3
           WHERE id=$4;`,
          [action, userEmail, remarks || null, id]
        );

        await client.query(
          `INSERT INTO public.tbl_approval_history (request_id, level_order, action, acted_by, comments)
           VALUES ($1, $2, $3, $4, $5);`,
          [id, apr.current_level_order || 1, action, userEmail, remarks || action]
        );

        // Sync target module record!
        if (apr.module_type === 'TRIP') {
          if (action === 'APPROVED') {
            const trp = await client.query(
              `UPDATE public.tbl_trip SET trip_status='APPROVED', approval_status='APPROVED', updated_at=NOW() WHERE id=$1 RETURNING branch_id, planned_start_at;`,
              [apr.entity_id]
            );
            const dspNum = await generateNextCode(client, 'public.tbl_dispatch_record', 'DSP-2026-', 3);
            await client.query(
              `INSERT INTO public.tbl_dispatch_record (dispatch_number, trip_id, dispatch_planned_at, branch_id, dispatch_status)
               VALUES ($1, $2, $3, $4, 'PENDING') ON CONFLICT (trip_id) DO NOTHING;`,
              [dspNum, apr.entity_id, trp.rows[0]?.planned_start_at || null, trp.rows[0]?.branch_id || null]
            );
          } else {
            await client.query(
              `UPDATE public.tbl_trip SET trip_status='REJECTED', approval_status='REJECTED', updated_at=NOW() WHERE id=$1;`,
              [apr.entity_id]
            );
          }
        } else if (apr.module_type === 'MAINTENANCE') {
          await client.query(
            `UPDATE public.tbl_maintenance_request
             SET approval_status=$1, status=$2, updated_at=NOW() WHERE id=$3;`,
            [action, action === 'APPROVED' ? 'APPROVED' : 'CANCELLED', apr.entity_id]
          );
        } else if (apr.module_type === 'EXPENSE') {
          await client.query(
            `UPDATE public.tbl_trip_expense
             SET approval_status=$1, approved_by=$2, approved_at=NOW() WHERE id=$3;`,
            [action, userEmail, apr.entity_id]
          );
        }

        await logAudit(client, {
          entityType: `APPROVAL_${apr.module_type}`,
          entityId: apr.entity_id,
          action,
          oldStatus: 'PENDING',
          newStatus: action,
          details: { request_number: apr.request_number, remarks },
          performedBy: userEmail,
        });

        return { id, status: action };
      });

      res.status(200).json({ success: true, message: `Request ${action.toLowerCase()} successfully.`, data: result });
    } catch (err: unknown) {
      res.status(400).json({ success: false, message: err instanceof Error ? err.message : String(err) });
    }
  }
}
