import type { Request, Response } from 'express';
import type { ApiResponse } from '../types/auth.js';
import {
  generateNextCode,
  getTenantControls,
  logAudit,
  withTransaction,
} from '../utils/tmsHelpers.js';

export class OrderShipmentController {
  /**
   * GET /api/orders/lookups
   */
  public static async getLookups(req: Request, res: Response<ApiResponse>): Promise<void> {
    if (!req.tenantContext) {
      res.status(401).json({ success: false, message: 'Tenant context is missing' });
      return;
    }

    try {
      const pool = req.tenantContext.db;
      const [
        customers,
        locations,
        cities,
        branches,
        regions,
        vendors,
        cargoTypes,
        uoms,
        companyVehicles,
        vendorVehicles,
      ] = await Promise.all([
        pool.query(`SELECT id, customer_code, customer_name, customer_type FROM tbl_customer_mst WHERE is_active=TRUE ORDER BY customer_name`),
        pool.query(`SELECT id, customer_id, location_name, location_type, city_id FROM tbl_customer_location_mst WHERE is_active=TRUE ORDER BY location_name`),
        pool.query(`SELECT id, city_name FROM tbl_city_mst WHERE is_active=TRUE ORDER BY city_name`),
        pool.query(`SELECT id, branch_name, region_id FROM tbl_branch_mst WHERE is_active=TRUE ORDER BY branch_name`),
        pool.query(`SELECT id, region_name FROM tbl_region_mst WHERE is_active=TRUE ORDER BY region_name`),
        pool.query(`SELECT id, vendor_name, vendor_type FROM tbl_vendor_mst WHERE is_active=TRUE ORDER BY vendor_name`),
        pool.query(`SELECT id, cargo_name, requires_temperature_control, is_hazardous FROM tbl_cargo_type_mst WHERE is_active=TRUE ORDER BY cargo_name`),
        pool.query(`SELECT id, uom_code, uom_name FROM tbl_uom_mst WHERE is_active=TRUE ORDER BY uom_name`),
        pool.query(`SELECT id, vehicle_number, vehicle_name, load_capacity_tons, volume_capacity_cft FROM tbl_vehicle_mst WHERE is_active=TRUE ORDER BY vehicle_number`),
        pool.query(`SELECT id, vendor_id, vehicle_number, load_capacity_tons, volume_capacity_cft FROM tbl_vendor_vehicle_mst WHERE is_active=TRUE ORDER BY vehicle_number`),
      ]);

      res.status(200).json({
        success: true,
        data: {
          customers: customers.rows,
          locations: locations.rows,
          cities: cities.rows,
          branches: branches.rows,
          regions: regions.rows,
          vendors: vendors.rows,
          cargoTypes: cargoTypes.rows,
          uoms: uoms.rows,
          companyVehicles: companyVehicles.rows,
          vendorVehicles: vendorVehicles.rows,
        },
      });
    } catch (err: unknown) {
      res.status(500).json({ success: false, message: err instanceof Error ? err.message : String(err) });
    }
  }

  /**
   * GET /api/orders
   */
  public static async getOrders(req: Request, res: Response<ApiResponse>): Promise<void> {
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
          o.*,
          c.customer_name,
          c.customer_code,
          pl.location_name AS pickup_location_name,
          dl.location_name AS delivery_location_name,
          oc.city_name AS origin_city_name,
          dc.city_name AS destination_city_name,
          b.branch_name AS allocated_branch_name,
          r.region_name AS allocated_region_name,
          v.vendor_name AS preferred_vendor_name,
          (SELECT COUNT(*)::int FROM tbl_shipment s WHERE s.order_id = o.id) AS shipment_count
        FROM public.tbl_transport_order o
        LEFT JOIN public.tbl_customer_mst c ON o.customer_id = c.id
        LEFT JOIN public.tbl_customer_location_mst pl ON o.pickup_location_id = pl.id
        LEFT JOIN public.tbl_customer_location_mst dl ON o.delivery_location_id = dl.id
        LEFT JOIN public.tbl_city_mst oc ON o.origin_city_id = oc.id
        LEFT JOIN public.tbl_city_mst dc ON o.destination_city_id = dc.id
        LEFT JOIN public.tbl_branch_mst b ON o.allocated_branch_id = b.id
        LEFT JOIN public.tbl_region_mst r ON o.allocated_region_id = r.id
        LEFT JOIN public.tbl_vendor_mst v ON o.preferred_vendor_id = v.id
        ORDER BY o.id DESC;
      `;

      const result = await pool.query(sql);
      let rows = result.rows;
      if (status && status !== 'ALL') {
        rows = rows.filter((r) => String(r.order_status).toUpperCase() === status);
      }
      if (search) {
        rows = rows.filter(
          (r) =>
            String(r.order_number || '').toLowerCase().includes(search) ||
            String(r.customer_name || '').toLowerCase().includes(search) ||
            String(r.origin_city_name || '').toLowerCase().includes(search) ||
            String(r.destination_city_name || '').toLowerCase().includes(search)
        );
      }

      res.status(200).json({ success: true, data: rows });
    } catch (err: unknown) {
      res.status(500).json({ success: false, message: err instanceof Error ? err.message : String(err) });
    }
  }

  /**
   * POST /api/orders
   * Creates a Transport Order and one or more Shipments transactionally.
   */
  public static async createOrder(req: Request, res: Response<ApiResponse>): Promise<void> {
    if (!req.tenantContext) {
      res.status(401).json({ success: false, message: 'Tenant context is missing' });
      return;
    }

    try {
      const pool = req.tenantContext.db;
      const userEmail = req.tenantContext.user.email;
      const body = req.body || {};

      if (!body.customer_id) {
        res.status(400).json({ success: false, message: 'Customer is required.' });
        return;
      }

      const created = await withTransaction(pool, async (client) => {
        const orderNumber =
          body.order_number?.trim() ||
          (await generateNextCode(client, 'public.tbl_transport_order', 'ORD-2026-', 3));

        const shipmentsInput = Array.isArray(body.shipments) && body.shipments.length > 0
          ? body.shipments
          : [
              {
                cargo_type_id: body.cargo_type_id || null,
                uom_id: body.uom_id || null,
                item_description: body.item_description || 'General Consignment',
                quantity: Number(body.quantity || 1),
                weight_tons: Number(body.total_weight || 1),
                volume_cft: Number(body.total_volume || 100),
                package_count: Number(body.package_count || 1),
              },
            ];

        const totalWeight = shipmentsInput.reduce((s: number, it: any) => s + Number(it.weight_tons || 0), 0);
        const totalVolume = shipmentsInput.reduce((s: number, it: any) => s + Number(it.volume_cft || 0), 0);

        const initialStatus = body.allocated_branch_id ? 'ALLOCATED' : 'CONFIRMED';

        const ordRes = await client.query(
          `INSERT INTO public.tbl_transport_order (
             order_number, order_date, customer_id, pickup_location_id, delivery_location_id,
             origin_city_id, destination_city_id, allocated_branch_id, allocated_region_id,
             service_mode, preferred_vendor_id, priority,
             requested_pickup_date, requested_delivery_date,
             total_weight, total_volume, quoted_freight_amount, order_status,
             special_instructions, created_by
           ) VALUES (
             $1, COALESCE($2::date, CURRENT_DATE), $3, $4, $5,
             $6, $7, $8, $9,
             $10, $11, $12,
             $13, $14,
             $15, $16, $17, $18,
             $19, $20
           ) RETURNING *;`,
          [
            orderNumber,
            body.order_date || null,
            body.customer_id,
            body.pickup_location_id || null,
            body.delivery_location_id || null,
            body.origin_city_id || null,
            body.destination_city_id || null,
            body.allocated_branch_id || null,
            body.allocated_region_id || null,
            body.service_mode || 'OWN_FLEET',
            body.preferred_vendor_id || null,
            body.priority || 'Normal',
            body.requested_pickup_date || null,
            body.requested_delivery_date || null,
            totalWeight,
            totalVolume,
            Number(body.quoted_freight_amount || 0),
            initialStatus,
            body.special_instructions || null,
            userEmail,
          ]
        );

        const order = ordRes.rows[0];
        const createdShipments: any[] = [];

        for (const item of shipmentsInput) {
          const shpNum = await generateNextCode(client, 'public.tbl_shipment', 'SHP-2026-', 3);
          const shpRes = await client.query(
            `INSERT INTO public.tbl_shipment (
               shipment_number, order_id, cargo_type_id, uom_id, item_description,
               quantity, weight_tons, volume_cft, package_count,
               pickup_scheduled_at, delivery_scheduled_at, shipment_status, notes
             ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 'PENDING', $12)
             RETURNING *;`,
            [
              shpNum,
              order.id,
              item.cargo_type_id || null,
              item.uom_id || null,
              item.item_description || 'Consignment',
              Number(item.quantity || 1),
              Number(item.weight_tons || 0),
              Number(item.volume_cft || 0),
              Number(item.package_count || 1),
              body.requested_pickup_date || null,
              body.requested_delivery_date || null,
              item.notes || null,
            ]
          );
          createdShipments.push(shpRes.rows[0]);
        }

        await logAudit(client, {
          entityType: 'TRANSPORT_ORDER',
          entityId: order.id,
          action: 'CREATED',
          newStatus: order.order_status,
          details: { order_number: order.order_number, shipment_count: createdShipments.length },
          performedBy: userEmail,
        });

        return { order, shipments: createdShipments };
      });

      res.status(201).json({ success: true, message: 'Transport Order created successfully.', data: created });
    } catch (err: unknown) {
      res.status(500).json({ success: false, message: err instanceof Error ? err.message : String(err) });
    }
  }

  /**
   * PUT /api/orders/:id/allocate
   */
  public static async allocateOrder(req: Request, res: Response<ApiResponse>): Promise<void> {
    if (!req.tenantContext) {
      res.status(401).json({ success: false, message: 'Tenant context is missing' });
      return;
    }

    try {
      const pool = req.tenantContext.db;
      const userEmail = req.tenantContext.user.email;
      const id = Number(req.params['id']);
      const { allocated_branch_id, allocated_region_id, service_mode, preferred_vendor_id } = req.body || {};

      if (!id || !allocated_branch_id) {
        res.status(400).json({ success: false, message: 'Order ID and Branch are required for allocation.' });
        return;
      }

      if (service_mode === 'TRANSPORTER' && !preferred_vendor_id) {
        res.status(400).json({ success: false, message: 'Transporter Vendor must be selected when service mode is TRANSPORTER.' });
        return;
      }

      const updated = await withTransaction(pool, async (client) => {
        const cur = await client.query(`SELECT order_status FROM tbl_transport_order WHERE id=$1`, [id]);
        if (cur.rows.length === 0) throw new Error('Order not found');
        if (cur.rows[0].order_status === 'CANCELLED') throw new Error('Cannot allocate a cancelled order.');

        const upd = await client.query(
          `UPDATE public.tbl_transport_order
           SET allocated_branch_id=$1, allocated_region_id=$2, service_mode=$3,
               preferred_vendor_id=$4, order_status='ALLOCATED', updated_at=NOW()
           WHERE id=$5 RETURNING *;`,
          [
            allocated_branch_id,
            allocated_region_id || null,
            service_mode || 'OWN_FLEET',
            service_mode === 'TRANSPORTER' ? preferred_vendor_id : null,
            id,
          ]
        );

        await logAudit(client, {
          entityType: 'TRANSPORT_ORDER',
          entityId: id,
          action: 'ALLOCATED',
          oldStatus: cur.rows[0].order_status,
          newStatus: 'ALLOCATED',
          details: { allocated_branch_id, service_mode, preferred_vendor_id },
          performedBy: userEmail,
        });

        return upd.rows[0];
      });

      res.status(200).json({ success: true, message: 'Order allocated successfully.', data: updated });
    } catch (err: unknown) {
      res.status(500).json({ success: false, message: err instanceof Error ? err.message : String(err) });
    }
  }

  /**
   * PUT /api/orders/:id/schedule
   * Handles both Pickup Scheduling and Delivery Scheduling.
   */
  public static async scheduleOrder(req: Request, res: Response<ApiResponse>): Promise<void> {
    if (!req.tenantContext) {
      res.status(401).json({ success: false, message: 'Tenant context is missing' });
      return;
    }

    try {
      const pool = req.tenantContext.db;
      const userEmail = req.tenantContext.user.email;
      const id = Number(req.params['id']);
      const { requested_pickup_date, requested_delivery_date } = req.body || {};

      if (requested_pickup_date && requested_delivery_date) {
        if (new Date(requested_delivery_date) < new Date(requested_pickup_date)) {
          res.status(400).json({ success: false, message: 'Delivery date cannot be earlier than Pickup date.' });
          return;
        }
      }

      const updated = await withTransaction(pool, async (client) => {
        const cur = await client.query(`SELECT order_status FROM tbl_transport_order WHERE id=$1`, [id]);
        if (cur.rows.length === 0) throw new Error('Order not found');
        if (cur.rows[0].order_status === 'CANCELLED') throw new Error('Cannot schedule a cancelled order.');

        const nextStatus = ['DRAFT', 'CONFIRMED', 'ALLOCATED'].includes(cur.rows[0].order_status)
          ? 'SCHEDULED'
          : cur.rows[0].order_status;

        const upd = await client.query(
          `UPDATE public.tbl_transport_order
           SET requested_pickup_date = COALESCE($1, requested_pickup_date),
               requested_delivery_date = COALESCE($2, requested_delivery_date),
               order_status = $3,
               updated_at = NOW()
           WHERE id=$4 RETURNING *;`,
          [requested_pickup_date || null, requested_delivery_date || null, nextStatus, id]
        );

        await client.query(
          `UPDATE public.tbl_shipment
           SET pickup_scheduled_at = COALESCE($1, pickup_scheduled_at),
               delivery_scheduled_at = COALESCE($2, delivery_scheduled_at),
               updated_at = NOW()
           WHERE order_id=$3;`,
          [requested_pickup_date || null, requested_delivery_date || null, id]
        );

        await logAudit(client, {
          entityType: 'TRANSPORT_ORDER',
          entityId: id,
          action: 'SCHEDULED',
          oldStatus: cur.rows[0].order_status,
          newStatus: nextStatus,
          details: { requested_pickup_date, requested_delivery_date },
          performedBy: userEmail,
        });

        return upd.rows[0];
      });

      res.status(200).json({ success: true, message: 'Pickup & Delivery schedule updated.', data: updated });
    } catch (err: unknown) {
      res.status(500).json({ success: false, message: err instanceof Error ? err.message : String(err) });
    }
  }

  /**
   * PUT /api/orders/:id/cancel
   */
  public static async cancelOrder(req: Request, res: Response<ApiResponse>): Promise<void> {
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
        const cur = await client.query(`SELECT order_status FROM tbl_transport_order WHERE id=$1`, [id]);
        if (cur.rows.length === 0) throw new Error('Order not found');
        if (['IN_TRANSIT', 'DELIVERED'].includes(cur.rows[0].order_status)) {
          throw new Error(`Cannot cancel order in status ${cur.rows[0].order_status}`);
        }

        const upd = await client.query(
          `UPDATE public.tbl_transport_order
           SET order_status='CANCELLED', cancellation_reason=$1, cancelled_by=$2, cancelled_at=NOW(), updated_at=NOW()
           WHERE id=$3 RETURNING *;`,
          [String(cancellation_reason).trim(), userEmail, id]
        );

        await client.query(
          `UPDATE public.tbl_shipment SET shipment_status='CANCELLED', updated_at=NOW() WHERE order_id=$1`,
          [id]
        );

        await client.query(`DELETE FROM public.tbl_trip_shipment_map WHERE order_id=$1`, [id]);

        await logAudit(client, {
          entityType: 'TRANSPORT_ORDER',
          entityId: id,
          action: 'CANCELLED',
          oldStatus: cur.rows[0].order_status,
          newStatus: 'CANCELLED',
          details: { cancellation_reason },
          performedBy: userEmail,
        });

        return upd.rows[0];
      });

      res.status(200).json({ success: true, message: 'Order cancelled successfully.', data: updated });
    } catch (err: unknown) {
      res.status(400).json({ success: false, message: err instanceof Error ? err.message : String(err) });
    }
  }

  /**
   * GET /api/shipments
   */
  public static async getShipments(req: Request, res: Response<ApiResponse>): Promise<void> {
    if (!req.tenantContext) {
      res.status(401).json({ success: false, message: 'Tenant context is missing' });
      return;
    }

    try {
      const pool = req.tenantContext.db;
      const status = String(req.query['status'] || '').trim().toUpperCase();

      const sql = `
        SELECT
          s.*,
          o.order_number,
          o.order_status,
          o.priority,
          o.service_mode,
          c.customer_name,
          ct.cargo_name,
          ct.requires_temperature_control,
          ct.is_hazardous,
          u.uom_name,
          t.trip_number
        FROM public.tbl_shipment s
        JOIN public.tbl_transport_order o ON s.order_id = o.id
        LEFT JOIN public.tbl_customer_mst c ON o.customer_id = c.id
        LEFT JOIN public.tbl_cargo_type_mst ct ON s.cargo_type_id = ct.id
        LEFT JOIN public.tbl_uom_mst u ON s.uom_id = u.id
        LEFT JOIN public.tbl_trip t ON s.trip_id = t.id
        ORDER BY s.id DESC;
      `;

      const result = await pool.query(sql);
      let rows = result.rows;
      if (status && status !== 'ALL') {
        rows = rows.filter((r) => String(r.shipment_status).toUpperCase() === status);
      }

      res.status(200).json({ success: true, data: rows });
    } catch (err: unknown) {
      res.status(500).json({ success: false, message: err instanceof Error ? err.message : String(err) });
    }
  }

  /**
   * POST /api/shipments
   */
  public static async createShipment(req: Request, res: Response<ApiResponse>): Promise<void> {
    if (!req.tenantContext) {
      res.status(401).json({ success: false, message: 'Tenant context is missing' });
      return;
    }

    try {
      const pool = req.tenantContext.db;
      const body = req.body || {};
      if (!body.order_id || !body.item_description) {
        res.status(400).json({ success: false, message: 'Order and item description are required.' });
        return;
      }

      const shipment = await withTransaction(pool, async (client) => {
        const shpNum = await generateNextCode(client, 'public.tbl_shipment', 'SHP-2026-', 3);
        const ins = await client.query(
          `INSERT INTO public.tbl_shipment (
             shipment_number, order_id, cargo_type_id, uom_id, item_description,
             quantity, weight_tons, volume_cft, package_count,
             pickup_scheduled_at, delivery_scheduled_at, shipment_status, notes
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 'PENDING', $12)
           RETURNING *;`,
          [
            shpNum,
            body.order_id,
            body.cargo_type_id || null,
            body.uom_id || null,
            body.item_description,
            Number(body.quantity || 1),
            Number(body.weight_tons || 0),
            Number(body.volume_cft || 0),
            Number(body.package_count || 1),
            body.pickup_scheduled_at || null,
            body.delivery_scheduled_at || null,
            body.notes || null,
          ]
        );

        await client.query(
          `UPDATE public.tbl_transport_order
           SET total_weight = COALESCE((SELECT SUM(weight_tons) FROM tbl_shipment WHERE order_id=$1 AND shipment_status <> 'CANCELLED'), 0),
               total_volume = COALESCE((SELECT SUM(volume_cft) FROM tbl_shipment WHERE order_id=$1 AND shipment_status <> 'CANCELLED'), 0),
               updated_at = NOW()
           WHERE id=$1;`,
          [body.order_id]
        );

        return ins.rows[0];
      });

      res.status(201).json({ success: true, message: 'Shipment added to order.', data: shipment });
    } catch (err: unknown) {
      res.status(500).json({ success: false, message: err instanceof Error ? err.message : String(err) });
    }
  }

  /**
   * POST /api/orders/load-plan-check
   * Evaluates combined shipment payload against vehicle capacity using tenant control policy.
   */
  public static async checkLoadPlan(req: Request, res: Response<ApiResponse>): Promise<void> {
    if (!req.tenantContext) {
      res.status(401).json({ success: false, message: 'Tenant context is missing' });
      return;
    }

    try {
      const pool = req.tenantContext.db;
      const { ownership_mode, vehicle_id, vendor_vehicle_id, shipment_ids } = req.body || {};

      if (!Array.isArray(shipment_ids) || shipment_ids.length === 0) {
        res.status(400).json({ success: false, message: 'Select at least one shipment for load planning.' });
        return;
      }

      const controls = await getTenantControls(pool, 'orders_trips');
      const allowOverweight = Boolean(controls.allow_overweight_load);

      let vehCapacityTons = 0;
      let vehVolumeCft = 0;
      let vehicleLabel = '';

      if (ownership_mode === 'TRANSPORTER' && vendor_vehicle_id) {
        const vv = await pool.query(`SELECT vehicle_number, load_capacity_tons, volume_capacity_cft FROM tbl_vendor_vehicle_mst WHERE id=$1`, [vendor_vehicle_id]);
        if (vv.rows.length > 0) {
          vehCapacityTons = Number(vv.rows[0].load_capacity_tons || 0);
          vehVolumeCft = Number(vv.rows[0].volume_capacity_cft || 0);
          vehicleLabel = vv.rows[0].vehicle_number;
        }
      } else if (vehicle_id) {
        const cv = await pool.query(`SELECT vehicle_number, load_capacity_tons, volume_capacity_cft FROM tbl_vehicle_mst WHERE id=$1`, [vehicle_id]);
        if (cv.rows.length > 0) {
          vehCapacityTons = Number(cv.rows[0].load_capacity_tons || 0);
          vehVolumeCft = Number(cv.rows[0].volume_capacity_cft || 0);
          vehicleLabel = cv.rows[0].vehicle_number;
        }
      }

      const shpRes = await pool.query(
        `SELECT COALESCE(SUM(weight_tons), 0) AS total_weight, COALESCE(SUM(volume_cft), 0) AS total_volume
         FROM public.tbl_shipment WHERE id = ANY($1::int[]);`,
        [shipment_ids]
      );

      const loadTons = Number(shpRes.rows[0]?.total_weight || 0);
      const loadVol = Number(shpRes.rows[0]?.total_volume || 0);
      const weightUtilPct = vehCapacityTons > 0 ? Math.round((loadTons / vehCapacityTons) * 1000) / 10 : 0;
      const volumeUtilPct = vehVolumeCft > 0 ? Math.round((loadVol / vehVolumeCft) * 1000) / 10 : 0;
      const isOverweight = vehCapacityTons > 0 && loadTons > vehCapacityTons;

      res.status(200).json({
        success: true,
        data: {
          vehicleLabel,
          vehCapacityTons,
          vehVolumeCft,
          loadTons,
          loadVol,
          weightUtilPct,
          volumeUtilPct,
          isOverweight,
          allowedByPolicy: !isOverweight || allowOverweight,
        },
      });
    } catch (err: unknown) {
      res.status(500).json({ success: false, message: err instanceof Error ? err.message : String(err) });
    }
  }
}
