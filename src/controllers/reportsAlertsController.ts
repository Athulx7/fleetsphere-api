import type { Request, Response } from 'express';
import type { ApiResponse } from '../types/auth.js';
import { getTenantControls } from '../utils/tmsHelpers.js';

export class ReportsAlertsController {
  /**
   * GET /api/reports/filters
   */
  public static async getFilterLookups(req: Request, res: Response<ApiResponse>): Promise<void> {
    if (!req.tenantContext) {
      res.status(401).json({ success: false, message: 'Tenant context is missing' });
      return;
    }
    try {
      const pool = req.tenantContext.db;
      const [branches, regions] = await Promise.all([
        pool.query(`SELECT id, branch_name FROM tbl_branch_mst WHERE is_active=TRUE ORDER BY branch_name`),
        pool.query(`SELECT id, region_name FROM tbl_region_mst WHERE is_active=TRUE ORDER BY region_name`),
      ]);
      res.status(200).json({ success: true, data: { branches: branches.rows, regions: regions.rows } });
    } catch (err: unknown) {
      res.status(500).json({ success: false, message: err instanceof Error ? err.message : String(err) });
    }
  }

  /**
   * GET /api/reports/:reportType
   * Executes one of the 11 enterprise analytical reports.
   */
  public static async getReport(req: Request, res: Response<ApiResponse>): Promise<void> {
    if (!req.tenantContext) {
      res.status(401).json({ success: false, message: 'Tenant context is missing' });
      return;
    }

    try {
      const pool = req.tenantContext.db;
      const reportType = String(req.params['reportType'] || '').trim().toLowerCase();
      const fromDate = String(req.query['fromDate'] || '').trim() || null;
      const toDate = String(req.query['toDate'] || '').trim() || null;
      const branchId = req.query['branchId'] ? Number(req.query['branchId']) : null;
      const regionId = req.query['regionId'] ? Number(req.query['regionId']) : null;

      let rows: any[] = [];
      let summary: Record<string, any> = {};

      switch (reportType) {
        case 'vehicle-utilization': {
          const r = await pool.query(`
            SELECT
              v.vehicle_number,
              v.vehicle_name,
              vt.type_name AS vehicle_type,
              b.branch_name,
              COUNT(t.id)::int AS total_trips,
              COALESCE(SUM(t.planned_distance_km), 0) AS total_km,
              COALESCE(SUM(t.total_load_tons), 0) AS total_load_tons,
              v.load_capacity_tons,
              ROUND(AVG(CASE WHEN v.load_capacity_tons > 0 THEN (t.total_load_tons / v.load_capacity_tons) * 100 ELSE 0 END), 1) AS avg_load_util_pct
            FROM public.tbl_vehicle_mst v
            LEFT JOIN public.tbl_vehicle_type_mst vt ON v.vehicle_type_id = vt.id
            LEFT JOIN public.tbl_branch_mst b ON v.branch_id = b.id
            LEFT JOIN public.tbl_trip t ON t.vehicle_id = v.id
              AND ($1::date IS NULL OR t.trip_date >= $1::date)
              AND ($2::date IS NULL OR t.trip_date <= $2::date)
            WHERE v.is_active = TRUE
              AND ($3::int IS NULL OR v.branch_id = $3::int)
              AND ($4::int IS NULL OR v.region_id = $4::int)
            GROUP BY v.id, vt.type_name, b.branch_name
            ORDER BY total_trips DESC, v.vehicle_number ASC;
          `, [fromDate, toDate, branchId, regionId]);
          rows = r.rows;
          summary = {
            vehiclesTracked: rows.length,
            totalTrips: rows.reduce((s, x) => s + Number(x.total_trips), 0),
            totalKm: rows.reduce((s, x) => s + Number(x.total_km), 0),
          };
          break;
        }

        case 'vehicle-availability': {
          const r = await pool.query(`
            SELECT
              v.vehicle_number,
              v.vehicle_name,
              vt.type_name AS vehicle_type,
              b.branch_name,
              rg.region_name,
              COALESCE(av.status_name, 'Unknown') AS availability_status,
              v.current_odometer,
              v.insurance_expiry_date,
              v.fitness_expiry_date,
              v.is_active
            FROM public.tbl_vehicle_mst v
            LEFT JOIN public.tbl_vehicle_type_mst vt ON v.vehicle_type_id = vt.id
            LEFT JOIN public.tbl_branch_mst b ON v.branch_id = b.id
            LEFT JOIN public.tbl_region_mst rg ON v.region_id = rg.id
            LEFT JOIN public.tbl_vehicle_availability_mst av ON v.availability_id = av.id
            WHERE ($1::int IS NULL OR v.branch_id = $1::int)
              AND ($2::int IS NULL OR v.region_id = $2::int)
            ORDER BY v.is_active DESC, av.status_name ASC;
          `, [branchId, regionId]);
          rows = r.rows;
          summary = {
            totalAssets: rows.length,
            activeAssets: rows.filter((x) => x.is_active).length,
            availableCount: rows.filter((x) => String(x.availability_status).toLowerCase().includes('available')).length,
          };
          break;
        }

        case 'driver-performance': {
          const r = await pool.query(`
            SELECT
              dp.driver_source,
              CASE WHEN dp.driver_source='INTERNAL' THEN e.employee_code ELSE ed.driver_code END AS driver_code,
              CASE WHEN dp.driver_source='INTERNAL' THEN TRIM(CONCAT(e.first_name, ' ', COALESCE(e.last_name, ''))) ELSE ed.driver_name END AS driver_name,
              COUNT(dp.id)::int AS evaluations,
              ROUND(AVG(dp.on_time_score), 1) AS avg_on_time_score,
              ROUND(AVG(dp.safety_score), 1) AS avg_safety_score,
              ROUND(AVG(dp.fuel_efficiency_score), 1) AS avg_fuel_score,
              ROUND(AVG(dp.customer_rating), 2) AS avg_rating,
              SUM(dp.incidents_count)::int AS total_incidents,
              SUM(dp.delays_count)::int AS total_delays
            FROM public.tbl_driver_performance_log dp
            LEFT JOIN public.tbl_employee_master e ON dp.employee_id = e.id
            LEFT JOIN public.tbl_external_driver_mst ed ON dp.external_driver_id = ed.id
            GROUP BY dp.driver_source, e.employee_code, e.first_name, e.last_name, ed.driver_code, ed.driver_name
            ORDER BY avg_safety_score DESC;
          `);
          rows = r.rows;
          summary = { driversEvaluated: rows.length };
          break;
        }

        case 'trip-summary': {
          const r = await pool.query(`
            SELECT
              t.trip_number, t.trip_date, t.ownership_mode, t.trip_status, t.approval_status,
              b.branch_name, rt.route_name,
              COALESCE(cv.vehicle_number, vv.vehicle_number) AS vehicle_number,
              t.total_load_tons, t.planned_distance_km,
              COALESCE(t.end_odometer - t.start_odometer, 0) AS actual_km
            FROM public.tbl_trip t
            LEFT JOIN public.tbl_branch_mst b ON t.branch_id = b.id
            LEFT JOIN public.tbl_route_mst rt ON t.route_id = rt.id
            LEFT JOIN public.tbl_vehicle_mst cv ON t.vehicle_id = cv.id
            LEFT JOIN public.tbl_vendor_vehicle_mst vv ON t.vendor_vehicle_id = vv.id
            WHERE ($1::date IS NULL OR t.trip_date >= $1::date)
              AND ($2::date IS NULL OR t.trip_date <= $2::date)
              AND ($3::int IS NULL OR t.branch_id = $3::int)
              AND ($4::int IS NULL OR t.region_id = $4::int)
            ORDER BY t.id DESC;
          `, [fromDate, toDate, branchId, regionId]);
          rows = r.rows;
          summary = {
            totalTrips: rows.length,
            companyTrips: rows.filter((x) => x.ownership_mode === 'COMPANY').length,
            transporterTrips: rows.filter((x) => x.ownership_mode === 'TRANSPORTER').length,
          };
          break;
        }

        case 'trip-delay': {
          const r = await pool.query(`
            SELECT
              d.delay_code, d.delay_reason, d.delay_minutes, d.impact_level, d.revised_eta, d.logged_at,
              t.trip_number, rt.route_name, b.branch_name
            FROM public.tbl_trip_delay d
            JOIN public.tbl_trip t ON d.trip_id = t.id
            LEFT JOIN public.tbl_route_mst rt ON t.route_id = rt.id
            LEFT JOIN public.tbl_branch_mst b ON t.branch_id = b.id
            WHERE ($1::int IS NULL OR t.branch_id = $1::int)
            ORDER BY d.logged_at DESC;
          `, [branchId]);
          rows = r.rows;
          summary = {
            totalDelayEvents: rows.length,
            totalMinutesLost: rows.reduce((s, x) => s + Number(x.delay_minutes || 0), 0),
          };
          break;
        }

        case 'delivery-performance': {
          const r = await pool.query(`
            SELECT
              p.pod_number, p.delivery_status, p.delivered_at, p.receiver_name, p.damage_reported,
              s.shipment_number, o.order_number, c.customer_name, t.trip_number
            FROM public.tbl_proof_of_delivery p
            JOIN public.tbl_shipment s ON p.shipment_id = s.id
            JOIN public.tbl_transport_order o ON p.order_id = o.id
            LEFT JOIN public.tbl_customer_mst c ON o.customer_id = c.id
            JOIN public.tbl_trip t ON p.trip_id = t.id
            ORDER BY p.delivered_at DESC;
          `);
          rows = r.rows;
          const total = rows.length;
          const delivered = rows.filter((x) => x.delivery_status === 'DELIVERED' && !x.damage_reported).length;
          summary = {
            totalDeliveries: total,
            cleanDelivered: delivered,
            otdRatePct: total > 0 ? Math.round((delivered / total) * 1000) / 10 : 100,
          };
          break;
        }

        case 'fuel-consumption': {
          const r = await pool.query(`
            SELECT
              COALESCE(cv.vehicle_number, vv.vehicle_number, 'Unassigned') AS vehicle_number,
              COUNT(fe.id)::int AS fill_count,
              SUM(fe.quantity_litres) AS total_litres,
              SUM(fe.total_amount) AS total_fuel_cost,
              SUM(fe.distance_covered) AS total_distance_km,
              ROUND(AVG(NULLIF(fe.mileage_kmpl, 0)), 2) AS avg_mileage_kmpl
            FROM public.tbl_fuel_entry fe
            LEFT JOIN public.tbl_vehicle_mst cv ON fe.vehicle_id = cv.id
            LEFT JOIN public.tbl_vendor_vehicle_mst vv ON fe.vendor_vehicle_id = vv.id
            WHERE ($1::date IS NULL OR fe.fill_date >= $1::date)
              AND ($2::date IS NULL OR fe.fill_date <= $2::date)
            GROUP BY COALESCE(cv.vehicle_number, vv.vehicle_number, 'Unassigned')
            ORDER BY total_fuel_cost DESC;
          `, [fromDate, toDate]);
          rows = r.rows;
          summary = {
            totalLitres: rows.reduce((s, x) => s + Number(x.total_litres || 0), 0),
            totalFuelSpend: rows.reduce((s, x) => s + Number(x.total_fuel_cost || 0), 0),
          };
          break;
        }

        case 'maintenance': {
          const r = await pool.query(`
            SELECT
              wo.work_order_number, v.vehicle_number, sp.provider_name,
              mr.request_type, wo.start_date, wo.actual_completion_date,
              wo.parts_cost, wo.labor_cost, wo.total_cost, wo.work_order_status
            FROM public.tbl_maintenance_work_order wo
            JOIN public.tbl_vehicle_mst v ON wo.vehicle_id = v.id
            LEFT JOIN public.tbl_service_provider_mst sp ON wo.service_provider_id = sp.id
            LEFT JOIN public.tbl_maintenance_request mr ON wo.request_id = mr.id
            ORDER BY wo.id DESC;
          `);
          rows = r.rows;
          summary = {
            workOrders: rows.length,
            totalMaintenanceCost: rows.reduce((s, x) => s + Number(x.total_cost || 0), 0),
          };
          break;
        }

        case 'trip-cost': {
          const r = await pool.query(`
            SELECT
              t.trip_number, t.trip_date, t.ownership_mode, t.trip_status,
              COALESCE(cv.vehicle_number, vv.vehicle_number) AS vehicle_number,
              COALESCE((SELECT SUM(o.quoted_freight_amount) FROM tbl_trip_shipment_map m JOIN tbl_transport_order o ON m.order_id=o.id WHERE m.trip_id=t.id), 0) AS freight_revenue,
              COALESCE((SELECT SUM(fe.total_amount) FROM tbl_fuel_entry fe WHERE fe.trip_id=t.id), 0) AS fuel_cost,
              COALESCE((SELECT SUM(te.amount) FROM tbl_trip_expense te WHERE te.trip_id=t.id AND te.approval_status<>'REJECTED'), 0) AS trip_expenses,
              COALESCE(t.vendor_freight_cost, 0) AS vendor_freight_cost
            FROM public.tbl_trip t
            LEFT JOIN public.tbl_vehicle_mst cv ON t.vehicle_id = cv.id
            LEFT JOIN public.tbl_vendor_vehicle_mst vv ON t.vendor_vehicle_id = vv.id
            WHERE ($1::int IS NULL OR t.branch_id = $1::int)
            ORDER BY t.id DESC;
          `, [branchId]);
          rows = r.rows.map((x: any) => {
            const totalCost = Number(x.fuel_cost) + Number(x.trip_expenses) + Number(x.vendor_freight_cost);
            const rev = Number(x.freight_revenue);
            return { ...x, total_cost: totalCost, net_margin: rev - totalCost };
          });
          summary = {
            totalRevenue: rows.reduce((s, x) => s + Number(x.freight_revenue || 0), 0),
            totalCost: rows.reduce((s, x) => s + Number(x.total_cost || 0), 0),
            netMargin: rows.reduce((s, x) => s + Number(x.net_margin || 0), 0),
          };
          break;
        }

        case 'branch-region': {
          const r = await pool.query(`
            SELECT
              b.branch_name,
              rg.region_name,
              COUNT(DISTINCT o.id)::int AS total_orders,
              COUNT(DISTINCT t.id)::int AS total_trips,
              COALESCE(SUM(o.quoted_freight_amount), 0) AS total_order_value
            FROM public.tbl_branch_mst b
            LEFT JOIN public.tbl_region_mst rg ON b.region_id = rg.id
            LEFT JOIN public.tbl_transport_order o ON o.allocated_branch_id = b.id
            LEFT JOIN public.tbl_trip t ON t.branch_id = b.id
            WHERE b.is_active = TRUE
            GROUP BY b.id, b.branch_name, rg.region_name
            ORDER BY total_order_value DESC;
          `);
          rows = r.rows;
          summary = { branchesCount: rows.length };
          break;
        }

        case 'expense': {
          const r = await pool.query(`
            SELECT
              te.expense_number, te.expense_date, te.expense_category, te.amount,
              te.location_or_plaza, te.paid_by, te.approval_status, t.trip_number, v.vehicle_number
            FROM public.tbl_trip_expense te
            LEFT JOIN public.tbl_trip t ON te.trip_id = t.id
            LEFT JOIN public.tbl_vehicle_mst v ON te.vehicle_id = v.id
            WHERE ($1::date IS NULL OR te.expense_date >= $1::date)
              AND ($2::date IS NULL OR te.expense_date <= $2::date)
            ORDER BY te.expense_date DESC, te.id DESC;
          `, [fromDate, toDate]);
          rows = r.rows;
          summary = {
            totalExpenseClaims: rows.length,
            totalExpenseAmount: rows.reduce((s, x) => s + Number(x.amount || 0), 0),
          };
          break;
        }

        default:
          res.status(400).json({ success: false, message: `Unsupported report type: ${reportType}` });
          return;
      }

      res.status(200).json({ success: true, data: { reportType, summary, rows } });
    } catch (err: unknown) {
      res.status(500).json({ success: false, message: err instanceof Error ? err.message : String(err) });
    }
  }

  /**
   * GET /api/alerts
   * Real-time alerts aggregator reading tenant-configured thresholds from Control Panel.
   */
  public static async getAlerts(req: Request, res: Response<ApiResponse>): Promise<void> {
    if (!req.tenantContext) {
      res.status(401).json({ success: false, message: 'Tenant context is missing' });
      return;
    }

    try {
      const pool = req.tenantContext.db;
      const controls = await getTenantControls(pool, 'maintenance_fuel');
      const docWindow = Number(controls.doc_expiry_alert_days ?? 30);
      const licWindow = Number(controls.licence_expiry_alert_days ?? 30);
      const maintWindow = Number(controls.maintenance_due_alert_days ?? 15);

      const [
        vehDocExpiry,
        driverLicExpiry,
        maintDue,
        tripApprovals,
        tripDelays,
        deliveryFailures,
        incidents,
        pendingApprovals,
        ackRows,
      ] = await Promise.all([
        pool.query(`
          SELECT id, vehicle_number, vehicle_name, insurance_expiry_date, fitness_expiry_date, permit_expiry_date, puc_expiry_date
          FROM public.tbl_vehicle_mst
          WHERE is_active = TRUE AND (
            insurance_expiry_date <= CURRENT_DATE + ($1 || ' days')::interval OR
            fitness_expiry_date <= CURRENT_DATE + ($1 || ' days')::interval OR
            permit_expiry_date <= CURRENT_DATE + ($1 || ' days')::interval OR
            puc_expiry_date <= CURRENT_DATE + ($1 || ' days')::interval
          )
          ORDER BY LEAST(insurance_expiry_date, fitness_expiry_date, permit_expiry_date, puc_expiry_date) ASC;
        `, [docWindow]),

        pool.query(`
          SELECT
            'INTERNAL' AS driver_source,
            dl.id,
            TRIM(CONCAT(e.first_name, ' ', COALESCE(e.last_name, ''))) AS driver_name,
            dl.licence_number,
            lt.licence_name,
            dl.expiry_date
          FROM public.tbl_driver_licence_mst dl
          JOIN public.tbl_employee_master e ON dl.employee_id = e.id
          LEFT JOIN public.tbl_licence_type_mst lt ON dl.licence_type_id = lt.id
          WHERE dl.is_active = TRUE AND dl.expiry_date <= CURRENT_DATE + ($1 || ' days')::interval
          UNION ALL
          SELECT
            'EXTERNAL' AS driver_source,
            ed.id,
            ed.driver_name,
            ed.licence_number,
            lt.licence_name,
            ed.licence_expiry_date AS expiry_date
          FROM public.tbl_external_driver_mst ed
          LEFT JOIN public.tbl_licence_type_mst lt ON ed.licence_type_id = lt.id
          WHERE ed.is_active = TRUE AND ed.licence_expiry_date <= CURRENT_DATE + ($1 || ' days')::interval
          ORDER BY expiry_date ASC;
        `, [licWindow]),

        pool.query(`
          SELECT ms.id, ms.schedule_code, ms.service_type, ms.next_due_date, ms.next_due_odometer,
                 v.vehicle_number, v.current_odometer
          FROM public.tbl_maintenance_schedule ms
          JOIN public.tbl_vehicle_mst v ON ms.vehicle_id = v.id
          WHERE ms.is_active = TRUE AND (
            ms.next_due_date <= CURRENT_DATE + ($1 || ' days')::interval OR
            (ms.next_due_odometer IS NOT NULL AND v.current_odometer >= ms.next_due_odometer - 1000)
          )
          ORDER BY ms.next_due_date ASC NULLS LAST;
        `, [maintWindow]),

        pool.query(`
          SELECT t.id, t.trip_number, t.trip_date, t.ownership_mode, rt.route_name, b.branch_name, t.created_at
          FROM public.tbl_trip t
          LEFT JOIN public.tbl_route_mst rt ON t.route_id = rt.id
          LEFT JOIN public.tbl_branch_mst b ON t.branch_id = b.id
          WHERE t.trip_status = 'PENDING_APPROVAL'
          ORDER BY t.created_at DESC;
        `),

        pool.query(`
          SELECT d.id, d.delay_code, d.delay_reason, d.delay_minutes, d.impact_level, d.revised_eta, d.logged_at, t.trip_number
          FROM public.tbl_trip_delay d
          JOIN public.tbl_trip t ON d.trip_id = t.id
          ORDER BY d.logged_at DESC LIMIT 50;
        `),

        pool.query(`
          SELECT p.id, p.pod_number, p.delivery_status, p.failure_reason, p.damage_reported, p.delivered_at,
                 s.shipment_number, o.order_number, t.trip_number
          FROM public.tbl_proof_of_delivery p
          JOIN public.tbl_shipment s ON p.shipment_id = s.id
          JOIN public.tbl_transport_order o ON p.order_id = o.id
          JOIN public.tbl_trip t ON p.trip_id = t.id
          WHERE p.delivery_status IN ('FAILED', 'PARTIAL') OR p.damage_reported = TRUE
          ORDER BY p.delivered_at DESC;
        `),

        pool.query(`
          SELECT i.id, i.incident_code, i.incident_type, i.severity, i.location, i.description, i.status, i.reported_at, t.trip_number
          FROM public.tbl_trip_incident i
          JOIN public.tbl_trip t ON i.trip_id = t.id
          WHERE i.status <> 'RESOLVED'
          ORDER BY i.reported_at DESC;
        `),

        pool.query(`
          SELECT r.id, r.request_number, r.module_type, r.entity_code, r.amount, r.summary, r.requested_by, r.requested_at
          FROM public.tbl_approval_request r
          WHERE r.status = 'PENDING'
          ORDER BY r.requested_at DESC;
        `),

        pool.query(`SELECT alert_code, is_read, is_resolved FROM public.tbl_alert_notification;`),
      ]);

      res.status(200).json({
        success: true,
        data: {
          thresholds: { docWindow, licWindow, maintWindow },
          counts: {
            vehicleDocs: vehDocExpiry.rows.length,
            driverLicences: driverLicExpiry.rows.length,
            maintenanceDue: maintDue.rows.length,
            tripApprovals: tripApprovals.rows.length,
            tripDelays: tripDelays.rows.length,
            deliveryFailures: deliveryFailures.rows.length,
            incidents: incidents.rows.length,
            pendingApprovals: pendingApprovals.rows.length,
          },
          categories: {
            'vehicle-docs': vehDocExpiry.rows,
            'driver-licences': driverLicExpiry.rows,
            maintenance: maintDue.rows,
            'trip-approvals': tripApprovals.rows,
            'trip-delays': tripDelays.rows,
            'delivery-failures': deliveryFailures.rows,
            incidents: incidents.rows,
            'pending-approvals': pendingApprovals.rows,
          },
          acknowledgements: ackRows.rows,
        },
      });
    } catch (err: unknown) {
      res.status(500).json({ success: false, message: err instanceof Error ? err.message : String(err) });
    }
  }
}
