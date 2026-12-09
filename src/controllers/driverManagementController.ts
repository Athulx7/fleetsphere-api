import type { Request, Response } from 'express';
import type { ApiResponse } from '../types/auth.js';
import { logAudit, withTransaction } from '../utils/tmsHelpers.js';

export class DriverManagementController {
  /**
   * GET /api/drivers/profiles
   * Unified list of Internal Drivers (reusing tbl_employee_master) and External Transporter Drivers.
   */
  public static async getProfiles(req: Request, res: Response<ApiResponse>): Promise<void> {
    if (!req.tenantContext) {
      res.status(401).json({ success: false, message: 'Tenant context is missing' });
      return;
    }

    try {
      const pool = req.tenantContext.db;
      const source = String(req.query['source'] || '').toUpperCase();
      const search = String(req.query['search'] || '').trim().toLowerCase();

      const internalSql = `
        SELECT
          'INTERNAL' AS driver_source,
          e.id AS driver_id,
          e.employee_code AS driver_code,
          TRIM(CONCAT(e.first_name, ' ', COALESCE(e.last_name, ''))) AS driver_name,
          e.phone_number AS phone,
          e.email,
          d.designation_name,
          b.branch_name,
          r.region_name,
          s.shift_name,
          NULL::text AS vendor_name,
          COALESCE(da.availability_status, 'AVAILABLE') AS availability_status,
          dl.licence_number,
          lt.licence_name AS licence_type,
          dl.expiry_date AS licence_expiry_date,
          e.is_active,
          e.joining_date AS joined_on
        FROM public.tbl_employee_master e
        LEFT JOIN public.tbl_designation_master d ON e.designation_id = d.id
        LEFT JOIN public.tbl_branch_mst b ON e.branch_id = b.id
        LEFT JOIN public.tbl_region_mst r ON e.region_id = r.id
        LEFT JOIN public.tbl_shift_mst s ON e.shift_id = s.id
        LEFT JOIN public.tbl_driver_availability_mst da
          ON da.driver_source = 'INTERNAL' AND da.employee_id = e.id
        LEFT JOIN LATERAL (
          SELECT licence_number, licence_type_id, expiry_date
          FROM public.tbl_driver_licence_mst
          WHERE driver_source = 'INTERNAL' AND employee_id = e.id AND is_active = TRUE
          ORDER BY expiry_date DESC NULLS LAST LIMIT 1
        ) dl ON TRUE
        LEFT JOIN public.tbl_licence_type_mst lt ON dl.licence_type_id = lt.id
        WHERE e.is_active = TRUE
      `;

      const externalSql = `
        SELECT
          'EXTERNAL' AS driver_source,
          ed.id AS driver_id,
          ed.driver_code,
          ed.driver_name,
          ed.phone,
          NULL::text AS email,
          'Transporter Driver' AS designation_name,
          NULL::text AS branch_name,
          NULL::text AS region_name,
          NULL::text AS shift_name,
          v.vendor_name,
          COALESCE(ed.availability_status, 'AVAILABLE') AS availability_status,
          ed.licence_number,
          lt.licence_name AS licence_type,
          ed.licence_expiry_date,
          ed.is_active,
          ed.created_at::date AS joined_on
        FROM public.tbl_external_driver_mst ed
        LEFT JOIN public.tbl_vendor_mst v ON ed.vendor_id = v.id
        LEFT JOIN public.tbl_licence_type_mst lt ON ed.licence_type_id = lt.id
        WHERE ed.is_active = TRUE
      `;

      let rows: any[] = [];
      if (!source || source === 'ALL') {
        const resAll = await pool.query(`(${internalSql}) UNION ALL (${externalSql}) ORDER BY driver_source ASC, driver_code ASC;`);
        rows = resAll.rows;
      } else if (source === 'INTERNAL') {
        const resInt = await pool.query(`${internalSql} ORDER BY e.employee_code ASC;`);
        rows = resInt.rows;
      } else if (source === 'EXTERNAL') {
        const resExt = await pool.query(`${externalSql} ORDER BY ed.driver_code ASC;`);
        rows = resExt.rows;
      }

      if (search) {
        rows = rows.filter(
          (r) =>
            String(r.driver_name || '').toLowerCase().includes(search) ||
            String(r.driver_code || '').toLowerCase().includes(search) ||
            String(r.licence_number || '').toLowerCase().includes(search) ||
            String(r.vendor_name || '').toLowerCase().includes(search)
        );
      }

      res.status(200).json({ success: true, data: rows });
    } catch (err: unknown) {
      res.status(500).json({ success: false, message: err instanceof Error ? err.message : String(err) });
    }
  }

  /**
   * PUT /api/drivers/availability
   * Updates real-time availability for an internal or external driver with audit log.
   */
  public static async updateAvailability(req: Request, res: Response<ApiResponse>): Promise<void> {
    if (!req.tenantContext) {
      res.status(401).json({ success: false, message: 'Tenant context is missing' });
      return;
    }

    try {
      const pool = req.tenantContext.db;
      const userEmail = req.tenantContext.user.email;
      const { driver_source, driver_id, availability_status, current_branch_id, remarks } = req.body || {};

      const src = String(driver_source || '').toUpperCase();
      const allowedStatuses = ['AVAILABLE', 'ON_TRIP', 'OFF_DUTY', 'ON_LEAVE', 'SUSPENDED'];
      if (!['INTERNAL', 'EXTERNAL'].includes(src) || !driver_id || !allowedStatuses.includes(availability_status)) {
        res.status(400).json({ success: false, message: 'Valid driver_source, driver_id, and availability_status are required.' });
        return;
      }

      await withTransaction(pool, async (client) => {
        let oldStatus = 'AVAILABLE';
        if (src === 'INTERNAL') {
          const existing = await client.query(
            `SELECT id, availability_status FROM public.tbl_driver_availability_mst WHERE driver_source='INTERNAL' AND employee_id=$1 LIMIT 1`,
            [driver_id]
          );
          if (existing.rows.length > 0) {
            oldStatus = existing.rows[0].availability_status;
            await client.query(
              `UPDATE public.tbl_driver_availability_mst
               SET availability_status=$1, current_branch_id=$2, remarks=$3, updated_at=NOW()
               WHERE id=$4`,
              [availability_status, current_branch_id || null, remarks || null, existing.rows[0].id]
            );
          } else {
            await client.query(
              `INSERT INTO public.tbl_driver_availability_mst (driver_source, employee_id, availability_status, current_branch_id, remarks)
               VALUES ('INTERNAL', $1, $2, $3, $4)`,
              [driver_id, availability_status, current_branch_id || null, remarks || null]
            );
          }
        } else {
          const existing = await client.query(
            `SELECT availability_status FROM public.tbl_external_driver_mst WHERE id=$1`,
            [driver_id]
          );
          if (existing.rows.length === 0) throw new Error('External driver not found');
          oldStatus = existing.rows[0].availability_status;
          await client.query(
            `UPDATE public.tbl_external_driver_mst SET availability_status=$1, updated_at=NOW() WHERE id=$2`,
            [availability_status, driver_id]
          );
        }

        await logAudit(client, {
          entityType: `DRIVER_${src}`,
          entityId: driver_id,
          action: 'AVAILABILITY_UPDATED',
          oldStatus,
          newStatus: availability_status,
          details: { remarks, current_branch_id },
          performedBy: userEmail,
        });
      });

      res.status(200).json({ success: true, message: 'Driver availability updated successfully.' });
    } catch (err: unknown) {
      res.status(500).json({ success: false, message: err instanceof Error ? err.message : String(err) });
    }
  }

  /**
   * GET /api/drivers/assignment-history
   * Returns driver trip & vehicle assignment history across internal & external drivers.
   */
  public static async getAssignmentHistory(req: Request, res: Response<ApiResponse>): Promise<void> {
    if (!req.tenantContext) {
      res.status(401).json({ success: false, message: 'Tenant context is missing' });
      return;
    }

    try {
      const pool = req.tenantContext.db;
      const sql = `
        SELECT
          'TRIP' AS assignment_origin,
          t.trip_number AS reference_code,
          t.driver_source,
          COALESCE(t.internal_driver_id, t.external_driver_id) AS driver_id,
          CASE
            WHEN t.driver_source = 'INTERNAL' THEN TRIM(CONCAT(e.first_name, ' ', COALESCE(e.last_name, '')))
            ELSE ed.driver_name
          END AS driver_name,
          COALESCE(v.vehicle_number, vv.vehicle_number) AS vehicle_number,
          t.ownership_mode,
          b.branch_name,
          r.route_name,
          t.trip_date AS assigned_date,
          t.trip_status AS status,
          t.planned_distance_km
        FROM public.tbl_trip t
        LEFT JOIN public.tbl_employee_master e ON t.internal_driver_id = e.id
        LEFT JOIN public.tbl_external_driver_mst ed ON t.external_driver_id = ed.id
        LEFT JOIN public.tbl_vehicle_mst v ON t.vehicle_id = v.id
        LEFT JOIN public.tbl_vendor_vehicle_mst vv ON t.vendor_vehicle_id = vv.id
        LEFT JOIN public.tbl_branch_mst b ON t.branch_id = b.id
        LEFT JOIN public.tbl_route_mst r ON t.route_id = r.id
        WHERE t.internal_driver_id IS NOT NULL OR t.external_driver_id IS NOT NULL

        UNION ALL

        SELECT
          'VEHICLE_ALLOCATION' AS assignment_origin,
          va.assignment_code AS reference_code,
          'INTERNAL' AS driver_source,
          va.driver_id,
          TRIM(CONCAT(e.first_name, ' ', COALESCE(e.last_name, ''))) AS driver_name,
          v.vehicle_number,
          'COMPANY' AS ownership_mode,
          b.branch_name,
          va.purpose AS route_name,
          va.assigned_date,
          va.assignment_status AS status,
          NULL::numeric AS planned_distance_km
        FROM public.tbl_vehicle_assignment_mst va
        JOIN public.tbl_employee_master e ON va.driver_id = e.id
        JOIN public.tbl_vehicle_mst v ON va.vehicle_id = v.id
        LEFT JOIN public.tbl_branch_mst b ON va.branch_id = b.id
        ORDER BY assigned_date DESC;
      `;

      const result = await pool.query(sql);
      res.status(200).json({ success: true, data: result.rows });
    } catch (err: unknown) {
      res.status(500).json({ success: false, message: err instanceof Error ? err.message : String(err) });
    }
  }

  /**
   * GET /api/drivers/performance
   * Returns driver performance KPIs and evaluation logs.
   */
  public static async getPerformance(req: Request, res: Response<ApiResponse>): Promise<void> {
    if (!req.tenantContext) {
      res.status(401).json({ success: false, message: 'Tenant context is missing' });
      return;
    }

    try {
      const pool = req.tenantContext.db;
      const sql = `
        SELECT
          dp.id,
          dp.driver_source,
          COALESCE(dp.employee_id, dp.external_driver_id) AS driver_id,
          CASE
            WHEN dp.driver_source = 'INTERNAL' THEN TRIM(CONCAT(e.first_name, ' ', COALESCE(e.last_name, '')))
            ELSE ed.driver_name
          END AS driver_name,
          CASE
            WHEN dp.driver_source = 'INTERNAL' THEN e.employee_code
            ELSE ed.driver_code
          END AS driver_code,
          t.trip_number,
          dp.on_time_score,
          dp.safety_score,
          dp.fuel_efficiency_score,
          dp.customer_rating,
          dp.incidents_count,
          dp.delays_count,
          dp.remarks,
          dp.evaluated_at
        FROM public.tbl_driver_performance_log dp
        LEFT JOIN public.tbl_employee_master e ON dp.employee_id = e.id
        LEFT JOIN public.tbl_external_driver_mst ed ON dp.external_driver_id = ed.id
        LEFT JOIN public.tbl_trip t ON dp.trip_id = t.id
        ORDER BY dp.evaluated_at DESC;
      `;
      const result = await pool.query(sql);
      res.status(200).json({ success: true, data: result.rows });
    } catch (err: unknown) {
      res.status(500).json({ success: false, message: err instanceof Error ? err.message : String(err) });
    }
  }

  /**
   * POST /api/drivers/performance
   */
  public static async addPerformanceLog(req: Request, res: Response<ApiResponse>): Promise<void> {
    if (!req.tenantContext) {
      res.status(401).json({ success: false, message: 'Tenant context is missing' });
      return;
    }

    try {
      const pool = req.tenantContext.db;
      const {
        driver_source,
        driver_id,
        trip_id,
        on_time_score,
        safety_score,
        fuel_efficiency_score,
        customer_rating,
        incidents_count,
        delays_count,
        remarks,
      } = req.body || {};

      const src = String(driver_source || 'INTERNAL').toUpperCase();
      if (!driver_id || !['INTERNAL', 'EXTERNAL'].includes(src)) {
        res.status(400).json({ success: false, message: 'driver_source and driver_id are required.' });
        return;
      }

      const ins = await pool.query(
        `INSERT INTO public.tbl_driver_performance_log
           (driver_source, employee_id, external_driver_id, trip_id, on_time_score, safety_score, fuel_efficiency_score, customer_rating, incidents_count, delays_count, remarks)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
         RETURNING *;`,
        [
          src,
          src === 'INTERNAL' ? driver_id : null,
          src === 'EXTERNAL' ? driver_id : null,
          trip_id || null,
          Number(on_time_score ?? 95),
          Number(safety_score ?? 98),
          Number(fuel_efficiency_score ?? 90),
          Number(customer_rating ?? 4.5),
          Number(incidents_count ?? 0),
          Number(delays_count ?? 0),
          remarks || null,
        ]
      );

      res.status(201).json({ success: true, message: 'Driver evaluation recorded.', data: ins.rows[0] });
    } catch (err: unknown) {
      res.status(500).json({ success: false, message: err instanceof Error ? err.message : String(err) });
    }
  }
}
