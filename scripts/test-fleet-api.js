import pg from 'pg';
const { Pool } = pg;

const targetDb = process.argv[2] || process.env.TENANT_DB_NAME || 'fleetsphere_clineta';

const pool = new Pool({
  host: process.env.TENANT_DB_HOST || 'localhost',
  port: Number(process.env.TENANT_DB_PORT) || 5432,
  user: process.env.TENANT_DB_USER || 'postgres',
  password: process.env.TENANT_DB_PASSWORD || process.env.ADMIN_DB_PASSWORD || 'athul@2004',
  database: targetDb,
});

async function test() {
  console.log(`=== TESTING FLEET MASTERS & CASCADING IN [${targetDb}] ===\n`);

  // 1. Verify dynamic master header and setup for 'vehicle'
  const headerRes = await pool.query(`SELECT * FROM tbl_dynamicmaster_header WHERE master_code = 'vehicle';`);
  console.log('Dynamic Master Header:', headerRes.rows[0]?.header_name);

  const setupFields = await pool.query(`
    SELECT column_name, label, field_type, priority, show_in_list, dropdown_table, depends_on, depends_on_field
    FROM tbl_dynamicmaster_setup 
    WHERE master_id = $1
    ORDER BY priority ASC;
  `, [headerRes.rows[0].master_id]);
  console.log(`Setup Fields Count: ${setupFields.rows.length}`);
  console.table(setupFields.rows);

  // 2. Test Cascading: Select Make = Tata Motors -> fetch Models
  const tataRes = await pool.query(`SELECT id, make_name FROM tbl_vehicle_make_mst WHERE make_code = 'VMK001';`);
  const tataId = tataRes.rows[0]?.id;
  const tataModels = await pool.query(`
    SELECT id AS value, model_name AS label 
    FROM tbl_vehicle_model_mst 
    WHERE make_id = $1 
    ORDER BY model_name ASC;
  `, [tataId]);
  console.log(`\nModels for Make [${tataRes.rows[0]?.make_name} (ID: ${tataId})]:`);
  console.table(tataModels.rows);

  // 3. Test Cascading: Select Make = Ashok Leyland -> fetch Models
  const alRes = await pool.query(`SELECT id, make_name FROM tbl_vehicle_make_mst WHERE make_code = 'VMK002';`);
  const alId = alRes.rows[0]?.id;
  const alModels = await pool.query(`
    SELECT id AS value, model_name AS label 
    FROM tbl_vehicle_model_mst 
    WHERE make_id = $1 
    ORDER BY model_name ASC;
  `, [alId]);
  console.log(`\nModels for Make [${alRes.rows[0]?.make_name} (ID: ${alId})]:`);
  console.table(alModels.rows);

  // 4. Test Vehicle List with Dynamic Joins (mirroring DynamicMasterController.getList)
  const vehicleList = await pool.query(`
    SELECT 
      m.id,
      m.vehicle_number,
      m.vehicle_name,
      join_1.type_name AS vehicle_type_id_display,
      join_2.make_name AS make_id_display,
      join_3.model_name AS model_id_display,
      join_4.fuel_name AS fuel_type_id_display,
      join_5.ownership_name AS ownership_type_id_display,
      join_6.branch_name AS branch_id_display,
      join_7.status_name AS availability_id_display,
      m.current_odometer,
      m.is_active
    FROM tbl_vehicle_mst m
    LEFT JOIN tbl_vehicle_type_mst join_1 ON m.vehicle_type_id::text = join_1.id::text
    LEFT JOIN tbl_vehicle_make_mst join_2 ON m.make_id::text = join_2.id::text
    LEFT JOIN tbl_vehicle_model_mst join_3 ON m.model_id::text = join_3.id::text
    LEFT JOIN tbl_fuel_type_mst join_4 ON m.fuel_type_id::text = join_4.id::text
    LEFT JOIN tbl_ownership_type_mst join_5 ON m.ownership_type_id::text = join_5.id::text
    LEFT JOIN tbl_branch_mst join_6 ON m.branch_id::text = join_6.id::text
    LEFT JOIN tbl_vehicle_availability_mst join_7 ON m.availability_id::text = join_7.id::text
    ORDER BY m.id DESC;
  `);

  console.log('\nDynamic Master Query Result (as rendered on frontend list):');
  console.table(vehicleList.rows);

  // 5. Verify Menu Hierarchy & Visibility
  const menus = await pool.query(`
    SELECT h.header_name, sm.sub_menu_name, sm.route_path, sm.is_sidebar_visible, sm.display_order
    FROM tbl_sub_menu_mst sm
    JOIN tbl_menu_mst_header h ON sm.header_id = h.header_id
    WHERE h.header_code = 'fleet'
    ORDER BY sm.display_order ASC;
  `);
  console.log('\nFleet Sub-Menus in Database:');
  console.table(menus.rows);

  await pool.end();
}

test().catch(console.error);
