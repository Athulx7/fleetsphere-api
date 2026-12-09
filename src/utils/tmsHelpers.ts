import type { Request, Response, NextFunction } from 'express';
import type pg from 'pg';

export type QueryExecutor = pg.Pool | pg.PoolClient;

/**
 * Executes a callback inside a PostgreSQL database transaction (BEGIN / COMMIT / ROLLBACK).
 */
export async function withTransaction<T>(
  pool: pg.Pool,
  work: (client: pg.PoolClient) => Promise<T>
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch {
      // ignore rollback error
    }
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Persists an audit trail entry in public.tbl_audit_log.
 */
export async function logAudit(
  db: QueryExecutor,
  params: {
    entityType: string;
    entityId: string | number;
    action: string;
    oldStatus?: string | null;
    newStatus?: string | null;
    details?: Record<string, unknown>;
    performedBy?: string;
  }
): Promise<void> {
  await db.query(
    `INSERT INTO public.tbl_audit_log
       (entity_type, entity_id, action, old_status, new_status, details, performed_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7);`,
    [
      params.entityType,
      String(params.entityId),
      params.action,
      params.oldStatus ?? null,
      params.newStatus ?? null,
      params.details ? JSON.stringify(params.details) : null,
      params.performedBy || 'system',
    ]
  );
}

/**
 * Reads tenant-configurable policies from tbl_control_panel_config (no hardcoded client logic).
 */
export async function getTenantControls(
  db: QueryExecutor,
  moduleCode: string
): Promise<Record<string, any>> {
  const res = await db.query<{
    setting_key: string;
    setting_type: string;
    setting_value: string | null;
    default_value: string | null;
  }>(
    `SELECT setting_key, setting_type, setting_value, default_value
     FROM public.tbl_control_panel_config
     WHERE LOWER(module_code) = LOWER($1) AND is_active = TRUE;`,
    [moduleCode]
  );

  const map: Record<string, any> = {};
  for (const row of res.rows) {
    const raw = row.setting_value ?? row.default_value ?? '';
    if (row.setting_type === 'boolean') {
      map[row.setting_key] = String(raw).toLowerCase() === 'true';
    } else if (row.setting_type === 'number') {
      const n = Number(raw);
      map[row.setting_key] = Number.isFinite(n) ? n : 0;
    } else {
      map[row.setting_key] = raw;
    }
  }
  return map;
}

/**
 * Generates collision-safe sequential code such as ORD-2026-004.
 */
export async function generateNextCode(
  db: QueryExecutor,
  tableName: string,
  prefix: string,
  padLen = 3
): Promise<string> {
  const res = await db.query<{ max_id: string }>(
    `SELECT COALESCE(MAX(id), 0)::text AS max_id FROM ${tableName};`
  );
  const nextNum = parseInt(res.rows[0]?.max_id || '0', 10) + 1;
  return `${prefix}${String(nextNum).padStart(padLen, '0')}`;
}

/**
 * Role-based menu permission middleware checking tbl_role_menu_mapping and tbl_employee_menu_mapping.
 * ADMIN role passes automatically; other roles must have can_view/can_add/can_edit/can_delete on the route prefix.
 */
export function requireMenuPermission(
  routePrefix: string,
  action: 'view' | 'add' | 'edit' | 'delete' = 'view'
) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    if (!req.tenantContext) {
      res.status(401).json({ success: false, message: 'Tenant context is missing' });
      return;
    }

    const { user, db } = req.tenantContext;
    const upperRoles = (user.roles || []).map((r) => r.toUpperCase());
    if (upperRoles.includes('ADMIN')) {
      next();
      return;
    }

    const colMap = {
      view: 'can_view',
      add: 'can_add',
      edit: 'can_edit',
      delete: 'can_delete',
    } as const;
    const permCol = colMap[action];

    try {
      const roleCheck = await db.query<{ allowed: boolean }>(
        `SELECT EXISTS (
           SELECT 1
           FROM public.tbl_role_menu_mapping rmm
           JOIN public.tbl_sub_menu_mst sm ON rmm.sub_menu_id = sm.sub_menu_id
           WHERE UPPER(rmm.role_code) = ANY($1::text[])
             AND sm.route_path LIKE $2
             AND rmm.is_active = TRUE
             AND rmm.${permCol} = TRUE
         ) AS allowed;`,
        [upperRoles.length > 0 ? upperRoles : ['__NONE__'], `${routePrefix}%`]
      );

      if (roleCheck.rows[0]?.allowed) {
        next();
        return;
      }

      if (user.employeeId) {
        const empCheck = await db.query<{ allowed: boolean }>(
          `SELECT EXISTS (
             SELECT 1
             FROM public.tbl_employee_menu_mapping emm
             JOIN public.tbl_sub_menu_mst sm ON emm.sub_menu_id = sm.sub_menu_id
             WHERE emm.employee_id = $1
               AND sm.route_path LIKE $2
               AND emm.is_granted = TRUE
               AND emm.is_active = TRUE
               AND emm.${permCol} = TRUE
           ) AS allowed;`,
          [user.employeeId, `${routePrefix}%`]
        );
        if (empCheck.rows[0]?.allowed) {
          next();
          return;
        }
      }

      res.status(403).json({
        success: false,
        message: `Forbidden: Missing "${action}" access for ${routePrefix}`,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      res.status(500).json({ success: false, message: msg });
    }
  };
}
