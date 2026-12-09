import type { Request, Response } from 'express';
import type { ApiResponse } from '../types/auth.js';
import {
  generateNextCode,
  getTenantControls,
  logAudit,
  withTransaction,
} from '../utils/tmsHelpers.js';

export class FuelExpenseController {
  /**
   * GET /api/fuel-expenses/overview
   */
  public static async getOverview(req: Request, res: Response<ApiResponse>): Promise<void> {
    if (!req.tenantContext) {
      res.status(401).json({ success: false, message: 'Tenant context is missing' });
      return;
    }

    try {
      const pool = req.tenantContext.db;
      const [
        fuelEntries,
        advances,
        expenses,
        tripCosting,
        vehicles,
        trips,
        fuelCards,
        fuelTypes,
        suppliers,
        internalDrivers,
        externalDrivers,
      ] = await Promise.all([
        pool.query(`
          SELECT fe.*, COALESCE(cv.vehicle_number, vv.vehicle_number) AS vehicle_number,
                 t.trip_number, fc.card_number, ft.fuel_name, s.supplier_name
          FROM public.tbl_fuel_entry fe
          LEFT JOIN public.tbl_vehicle_mst cv ON fe.vehicle_id = cv.id
          LEFT JOIN public.tbl_vendor_vehicle_mst vv ON fe.vendor_vehicle_id = vv.id
          LEFT JOIN public.tbl_trip t ON fe.trip_id = t.id
          LEFT JOIN public.tbl_fuel_card_mst fc ON fe.fuel_card_id = fc.id
          LEFT JOIN public.tbl_fuel_type_mst ft ON fe.fuel_type_id = ft.id
          LEFT JOIN public.tbl_supplier_mst s ON fe.supplier_id = s.id
          ORDER BY fe.fill_date DESC, fe.id DESC;
        `),
        pool.query(`
          SELECT da.*, t.trip_number,
                 CASE WHEN da.driver_source='INTERNAL' THEN TRIM(CONCAT(e.first_name, ' ', COALESCE(e.last_name, '')))
                      ELSE ed.driver_name END AS driver_name
          FROM public.tbl_driver_advance da
          LEFT JOIN public.tbl_trip t ON da.trip_id = t.id
          LEFT JOIN public.tbl_employee_master e ON da.employee_id = e.id
          LEFT JOIN public.tbl_external_driver_mst ed ON da.external_driver_id = ed.id
          ORDER BY da.id DESC;
        `),
        pool.query(`
          SELECT te.*, t.trip_number, v.vehicle_number
          FROM public.tbl_trip_expense te
          LEFT JOIN public.tbl_trip t ON te.trip_id = t.id
          LEFT JOIN public.tbl_vehicle_mst v ON te.vehicle_id = v.id
          ORDER BY te.id DESC;
        `),
        pool.query(`
          SELECT
            t.id AS trip_id,
            t.trip_number,
            t.trip_date,
            t.ownership_mode,
            t.trip_status,
            t.planned_distance_km,
            COALESCE(cv.vehicle_number, vv.vehicle_number) AS vehicle_number,
            COALESCE((
              SELECT SUM(o.quoted_freight_amount)
              FROM public.tbl_trip_shipment_map m
              JOIN public.tbl_transport_order o ON m.order_id = o.id
              WHERE m.trip_id = t.id
            ), 0) AS freight_revenue,
            COALESCE((SELECT SUM(fe.total_amount) FROM public.tbl_fuel_entry fe WHERE fe.trip_id = t.id), 0) AS fuel_cost,
            COALESCE((SELECT SUM(te.amount) FROM public.tbl_trip_expense te WHERE te.trip_id = t.id AND te.expense_category = 'TOLL' AND te.approval_status <> 'REJECTED'), 0) AS toll_cost,
            COALESCE((SELECT SUM(te.amount) FROM public.tbl_trip_expense te WHERE te.trip_id = t.id AND te.expense_category = 'PARKING' AND te.approval_status <> 'REJECTED'), 0) AS parking_cost,
            COALESCE((SELECT SUM(te.amount) FROM public.tbl_trip_expense te WHERE te.trip_id = t.id AND te.expense_category NOT IN ('TOLL','PARKING') AND te.approval_status <> 'REJECTED'), 0) AS other_expense_cost,
            COALESCE(t.vendor_freight_cost, 0) AS vendor_freight_cost
          FROM public.tbl_trip t
          LEFT JOIN public.tbl_vehicle_mst cv ON t.vehicle_id = cv.id
          LEFT JOIN public.tbl_vendor_vehicle_mst vv ON t.vendor_vehicle_id = vv.id
          ORDER BY t.id DESC;
        `),
        pool.query(`SELECT id, vehicle_number, current_odometer, fuel_type_id FROM public.tbl_vehicle_mst WHERE is_active=TRUE ORDER BY vehicle_number`),
        pool.query(`SELECT id, trip_number, vehicle_id FROM public.tbl_trip ORDER BY id DESC LIMIT 100`),
        pool.query(`SELECT id, card_number, provider_name, vehicle_id FROM public.tbl_fuel_card_mst WHERE is_active=TRUE ORDER BY card_number`),
        pool.query(`SELECT id, fuel_name FROM public.tbl_fuel_type_mst WHERE is_active=TRUE ORDER BY fuel_name`),
        pool.query(`SELECT id, supplier_name FROM public.tbl_supplier_mst WHERE is_active=TRUE ORDER BY supplier_name`),
        pool.query(`SELECT id, TRIM(CONCAT(first_name, ' ', COALESCE(last_name, ''))) AS driver_name FROM public.tbl_employee_master WHERE is_active=TRUE ORDER BY first_name`),
        pool.query(`SELECT id, driver_name FROM public.tbl_external_driver_mst WHERE is_active=TRUE ORDER BY driver_name`),
      ]);

      res.status(200).json({
        success: true,
        data: {
          fuelEntries: fuelEntries.rows,
          advances: advances.rows,
          expenses: expenses.rows,
          tripCosting: tripCosting.rows.map((tc: any) => {
            const totalCost =
              Number(tc.fuel_cost) +
              Number(tc.toll_cost) +
              Number(tc.parking_cost) +
              Number(tc.other_expense_cost) +
              Number(tc.vendor_freight_cost);
            const rev = Number(tc.freight_revenue);
            return {
              ...tc,
              total_cost: totalCost,
              net_margin: rev - totalCost,
            };
          }),
          lookups: {
            vehicles: vehicles.rows,
            trips: trips.rows,
            fuelCards: fuelCards.rows,
            fuelTypes: fuelTypes.rows,
            suppliers: suppliers.rows,
            internalDrivers: internalDrivers.rows,
            externalDrivers: externalDrivers.rows,
          },
        },
      });
    } catch (err: unknown) {
      res.status(500).json({ success: false, message: err instanceof Error ? err.message : String(err) });
    }
  }

  /**
   * POST /api/fuel-expenses/fuel
   * Logs fuel refilling and automatically computes distance_covered & mileage_kmpl from previous odometer.
   */
  public static async addFuelEntry(req: Request, res: Response<ApiResponse>): Promise<void> {
    if (!req.tenantContext) {
      res.status(401).json({ success: false, message: 'Tenant context is missing' });
      return;
    }

    try {
      const pool = req.tenantContext.db;
      const body = req.body || {};
      const qty = Number(body.quantity_litres || 0);
      const rate = Number(body.rate_per_litre || 0);
      if (qty <= 0 || rate <= 0) {
        res.status(400).json({ success: false, message: 'Quantity and Rate per litre must be greater than zero.' });
        return;
      }

      const entry = await withTransaction(pool, async (client) => {
        const entryNum = await generateNextCode(client, 'public.tbl_fuel_entry', 'FUL-2026-', 3);
        const totalAmount = Number(body.total_amount || qty * rate);

        let prevOdo = Number(body.previous_odometer || 0);
        const curOdo = Number(body.odometer_reading || 0);

        if (!prevOdo && body.vehicle_id) {
          const prevRes = await client.query(
            `SELECT odometer_reading FROM public.tbl_fuel_entry WHERE vehicle_id=$1 ORDER BY id DESC LIMIT 1`,
            [body.vehicle_id]
          );
          if (prevRes.rows.length > 0) {
            prevOdo = Number(prevRes.rows[0].odometer_reading || 0);
          } else {
            const vRes = await client.query(`SELECT current_odometer FROM public.tbl_vehicle_mst WHERE id=$1`, [body.vehicle_id]);
            prevOdo = Number(vRes.rows[0]?.current_odometer || 0);
          }
        }

        const distance = curOdo > prevOdo ? curOdo - prevOdo : 0;
        const mileage = distance > 0 && qty > 0 ? Math.round((distance / qty) * 100) / 100 : 0;

        const ins = await client.query(
          `INSERT INTO public.tbl_fuel_entry (
             entry_number, vehicle_id, vendor_vehicle_id, trip_id, fuel_card_id, fuel_type_id, supplier_id,
             fill_date, quantity_litres, rate_per_litre, total_amount, odometer_reading, previous_odometer,
             distance_covered, mileage_kmpl, payment_mode, receipt_number, remarks, created_by
           ) VALUES (
             $1, $2, $3, $4, $5, $6, $7,
             COALESCE($8::date, CURRENT_DATE), $9, $10, $11, $12, $13,
             $14, $15, $16, $17, $18, $19
           ) RETURNING *;`,
          [
            entryNum,
            body.vehicle_id || null,
            body.vendor_vehicle_id || null,
            body.trip_id || null,
            body.fuel_card_id || null,
            body.fuel_type_id || null,
            body.supplier_id || null,
            body.fill_date || null,
            qty,
            rate,
            totalAmount,
            curOdo,
            prevOdo,
            distance,
            mileage,
            body.payment_mode || 'Fuel Card',
            body.receipt_number || null,
            body.remarks || null,
            req.tenantContext!.user.email,
          ]
        );

        if (body.vehicle_id && curOdo > 0) {
          await client.query(`UPDATE public.tbl_vehicle_mst SET current_odometer=GREATEST(current_odometer, $1) WHERE id=$2`, [curOdo, body.vehicle_id]);
        }

        return ins.rows[0];
      });

      res.status(201).json({ success: true, message: 'Fuel entry recorded.', data: entry });
    } catch (err: unknown) {
      res.status(500).json({ success: false, message: err instanceof Error ? err.message : String(err) });
    }
  }

  /**
   * POST /api/fuel-expenses/advance
   */
  public static async issueAdvance(req: Request, res: Response<ApiResponse>): Promise<void> {
    if (!req.tenantContext) {
      res.status(401).json({ success: false, message: 'Tenant context is missing' });
      return;
    }

    try {
      const pool = req.tenantContext.db;
      const body = req.body || {};
      const amount = Number(body.amount || 0);
      if (amount <= 0) {
        res.status(400).json({ success: false, message: 'Advance amount must be greater than zero.' });
        return;
      }

      const advNum = await generateNextCode(pool, 'public.tbl_driver_advance', 'ADV-2026-', 3);
      const src = String(body.driver_source || 'INTERNAL').toUpperCase();
      const ins = await pool.query(
        `INSERT INTO public.tbl_driver_advance
           (advance_number, trip_id, driver_source, employee_id, external_driver_id, advance_date, amount, payment_mode, settled_amount, status, remarks, created_by)
         VALUES ($1, $2, $3, $4, $5, COALESCE($6::date, CURRENT_DATE), $7, $8, 0, 'ISSUED', $9, $10) RETURNING *;`,
        [
          advNum,
          body.trip_id || null,
          src,
          src === 'INTERNAL' ? (body.employee_id || null) : null,
          src === 'EXTERNAL' ? (body.external_driver_id || null) : null,
          body.advance_date || null,
          amount,
          body.payment_mode || 'UPI',
          body.remarks || null,
          req.tenantContext.user.email,
        ]
      );

      res.status(201).json({ success: true, message: 'Driver advance issued.', data: ins.rows[0] });
    } catch (err: unknown) {
      res.status(500).json({ success: false, message: err instanceof Error ? err.message : String(err) });
    }
  }

  /**
   * PUT /api/fuel-expenses/advance/:id/settle
   */
  public static async settleAdvance(req: Request, res: Response<ApiResponse>): Promise<void> {
    if (!req.tenantContext) {
      res.status(401).json({ success: false, message: 'Tenant context is missing' });
      return;
    }

    try {
      const pool = req.tenantContext.db;
      const id = Number(req.params['id']);
      const settledAmt = Number(req.body?.settled_amount || 0);

      const cur = await pool.query(`SELECT amount FROM tbl_driver_advance WHERE id=$1`, [id]);
      if (cur.rows.length === 0) {
        res.status(404).json({ success: false, message: 'Advance record not found.' });
        return;
      }
      const origAmt = Number(cur.rows[0].amount);
      const status = settledAmt >= origAmt ? 'SETTLED' : settledAmt > 0 ? 'PARTIAL_SETTLED' : 'ISSUED';

      const upd = await pool.query(
        `UPDATE public.tbl_driver_advance SET settled_amount=$1, status=$2 WHERE id=$3 RETURNING *;`,
        [settledAmt, status, id]
      );
      res.status(200).json({ success: true, message: 'Driver advance updated.', data: upd.rows[0] });
    } catch (err: unknown) {
      res.status(500).json({ success: false, message: err instanceof Error ? err.message : String(err) });
    }
  }

  /**
   * POST /api/fuel-expenses/expense
   * Handles Toll, Parking, and Misc Trip Expenses, applying tenant auto-approve limit dynamically!
   */
  public static async addExpense(req: Request, res: Response<ApiResponse>): Promise<void> {
    if (!req.tenantContext) {
      res.status(401).json({ success: false, message: 'Tenant context is missing' });
      return;
    }

    try {
      const pool = req.tenantContext.db;
      const userEmail = req.tenantContext.user.email;
      const body = req.body || {};
      const amount = Number(body.amount || 0);
      if (!body.expense_category || amount <= 0) {
        res.status(400).json({ success: false, message: 'Expense category and positive amount are required.' });
        return;
      }

      const controls = await getTenantControls(pool, 'maintenance_fuel');
      const autoLimit = Number(controls.expense_auto_approve_limit ?? 500);
      const isAutoApproved = amount <= autoLimit;

      const created = await withTransaction(pool, async (client) => {
        const expNum = await generateNextCode(client, 'public.tbl_trip_expense', 'EXP-2026-', 3);
        const ins = await client.query(
          `INSERT INTO public.tbl_trip_expense
             (expense_number, trip_id, vehicle_id, expense_category, expense_date, amount, location_or_plaza, receipt_reference, paid_by, approval_status, approved_by, approved_at, remarks, created_by)
           VALUES ($1, $2, $3, $4, COALESCE($5::date, CURRENT_DATE), $6, $7, $8, $9, $10, $11, $12, $13, $14) RETURNING *;`,
          [
            expNum,
            body.trip_id || null,
            body.vehicle_id || null,
            String(body.expense_category).toUpperCase(),
            body.expense_date || null,
            amount,
            body.location_or_plaza || null,
            body.receipt_reference || null,
            body.paid_by || 'DRIVER_ADVANCE',
            isAutoApproved ? 'APPROVED' : 'PENDING',
            isAutoApproved ? 'AUTO_POLICY' : null,
            isAutoApproved ? new Date() : null,
            body.remarks || null,
            userEmail,
          ]
        );

        const exp = ins.rows[0];

        if (!isAutoApproved) {
          const aprNum = await generateNextCode(client, 'public.tbl_approval_request', 'APR-2026-', 3);
          const wf = await client.query(`SELECT id FROM tbl_approval_workflow_config WHERE module_type='EXPENSE' AND is_active=TRUE LIMIT 1`);
          const aprRes = await client.query(
            `INSERT INTO public.tbl_approval_request (request_number, workflow_id, module_type, entity_id, entity_code, requested_by, amount, summary, status)
             VALUES ($1, $2, 'EXPENSE', $3, $4, $5, $6, $7, 'PENDING') RETURNING id;`,
            [aprNum, wf.rows[0]?.id || null, exp.id, exp.expense_number, userEmail, amount, `${exp.expense_category} expense claim (${exp.location_or_plaza || 'Route'})`]
          );
          await client.query(
            `INSERT INTO public.tbl_approval_history (request_id, level_order, action, acted_by, comments) VALUES ($1, 1, 'SUBMITTED', $2, 'Expense submitted for approval')`,
            [aprRes.rows[0].id, userEmail]
          );
        }

        return exp;
      });

      res.status(201).json({
        success: true,
        message: isAutoApproved
          ? `Expense recorded and auto-approved (within tenant limit ${autoLimit}).`
          : 'Expense recorded and queued for approval.',
        data: created,
      });
    } catch (err: unknown) {
      res.status(500).json({ success: false, message: err instanceof Error ? err.message : String(err) });
    }
  }

  /**
   * PUT /api/fuel-expenses/expense/:id/approve
   */
  public static async approveExpense(req: Request, res: Response<ApiResponse>): Promise<void> {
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
          `UPDATE public.tbl_trip_expense SET approval_status=$1, approved_by=$2, approved_at=NOW() WHERE id=$3 RETURNING *;`,
          [decision, userEmail, id]
        );
        if (upd.rows.length === 0) throw new Error('Expense record not found.');

        await client.query(
          `UPDATE public.tbl_approval_request SET status=$1, decided_by=$2, decided_at=NOW() WHERE module_type='EXPENSE' AND entity_id=$3 AND status='PENDING'`,
          [decision, userEmail, id]
        );

        await logAudit(client, {
          entityType: 'TRIP_EXPENSE',
          entityId: id,
          action: decision,
          newStatus: decision,
          performedBy: userEmail,
        });

        return upd.rows[0];
      });

      res.status(200).json({ success: true, message: `Expense ${decision.toLowerCase()}.`, data: updated });
    } catch (err: unknown) {
      res.status(400).json({ success: false, message: err instanceof Error ? err.message : String(err) });
    }
  }
}
