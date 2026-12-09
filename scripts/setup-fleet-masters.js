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

async function setup() {
  console.log(`=== STARTING FLEET & VEHICLE MANAGEMENT SETUP FOR [${targetDb}] ===\n`);

  // ==========================================================================
  // SECTION 1: PHYSICAL TABLES CREATION
  // ==========================================================================
  console.log('--- 1. Creating Physical Database Tables ---');

  // 1. Vehicle Type Master
  await pool.query(`
    CREATE TABLE IF NOT EXISTS public.tbl_vehicle_type_mst (
      id              SERIAL PRIMARY KEY,
      type_code       VARCHAR(20) NOT NULL UNIQUE,
      type_name       VARCHAR(100) NOT NULL UNIQUE,
      category        VARCHAR(50),
      description     TEXT,
      is_active       BOOLEAN DEFAULT TRUE,
      created_at      TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
      updated_at      TIMESTAMP WITH TIME ZONE DEFAULT NOW()
    );
  `);

  // 2. Vehicle Make Master
  await pool.query(`
    CREATE TABLE IF NOT EXISTS public.tbl_vehicle_make_mst (
      id              SERIAL PRIMARY KEY,
      make_code       VARCHAR(20) NOT NULL UNIQUE,
      make_name       VARCHAR(100) NOT NULL UNIQUE,
      country_origin  VARCHAR(100),
      website         VARCHAR(200),
      description     TEXT,
      is_active       BOOLEAN DEFAULT TRUE,
      created_at      TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
      updated_at      TIMESTAMP WITH TIME ZONE DEFAULT NOW()
    );
  `);

  // 3. Vehicle Model Master (Cascading from Make)
  await pool.query(`
    CREATE TABLE IF NOT EXISTS public.tbl_vehicle_model_mst (
      id                    SERIAL PRIMARY KEY,
      model_code            VARCHAR(20) NOT NULL UNIQUE,
      model_name            VARCHAR(100) NOT NULL,
      make_id               INTEGER NOT NULL REFERENCES public.tbl_vehicle_make_mst(id) ON DELETE CASCADE,
      vehicle_type_id       INTEGER REFERENCES public.tbl_vehicle_type_mst(id) ON DELETE SET NULL,
      gross_vehicle_weight  VARCHAR(50),
      engine_capacity       VARCHAR(100),
      description           TEXT,
      is_active             BOOLEAN DEFAULT TRUE,
      created_at            TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
      updated_at            TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
      CONSTRAINT uq_model_make UNIQUE (make_id, model_name)
    );
  `);

  // 4. Fuel Type Master
  await pool.query(`
    CREATE TABLE IF NOT EXISTS public.tbl_fuel_type_mst (
      id              SERIAL PRIMARY KEY,
      fuel_code       VARCHAR(20) NOT NULL UNIQUE,
      fuel_name       VARCHAR(50) NOT NULL UNIQUE,
      unit_of_measure VARCHAR(20) DEFAULT 'Litre',
      description     TEXT,
      is_active       BOOLEAN DEFAULT TRUE,
      created_at      TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
      updated_at      TIMESTAMP WITH TIME ZONE DEFAULT NOW()
    );
  `);

  // 5. Ownership Type Master
  await pool.query(`
    CREATE TABLE IF NOT EXISTS public.tbl_ownership_type_mst (
      id              SERIAL PRIMARY KEY,
      ownership_code  VARCHAR(20) NOT NULL UNIQUE,
      ownership_name  VARCHAR(50) NOT NULL UNIQUE,
      description     TEXT,
      is_active       BOOLEAN DEFAULT TRUE,
      created_at      TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
      updated_at      TIMESTAMP WITH TIME ZONE DEFAULT NOW()
    );
  `);

  // 6. Vehicle Availability Status Master
  // (Separating real-time operational availability from is_active lifecycle status!)
  await pool.query(`
    CREATE TABLE IF NOT EXISTS public.tbl_vehicle_availability_mst (
      id              SERIAL PRIMARY KEY,
      status_code     VARCHAR(20) NOT NULL UNIQUE,
      status_name     VARCHAR(50) NOT NULL UNIQUE,
      badge_color     VARCHAR(30) DEFAULT 'success',
      description     TEXT,
      is_active       BOOLEAN DEFAULT TRUE,
      created_at      TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
      updated_at      TIMESTAMP WITH TIME ZONE DEFAULT NOW()
    );
  `);

  // 7. Vehicle Master (Central Registry with Cascading Make -> Model and Region -> Branch)
  await pool.query(`
    CREATE TABLE IF NOT EXISTS public.tbl_vehicle_mst (
      id                    SERIAL PRIMARY KEY,
      vehicle_number        VARCHAR(30) NOT NULL UNIQUE,
      vehicle_name          VARCHAR(100) NOT NULL,
      vehicle_type_id       INTEGER NOT NULL REFERENCES public.tbl_vehicle_type_mst(id),
      make_id               INTEGER NOT NULL REFERENCES public.tbl_vehicle_make_mst(id),
      model_id              INTEGER NOT NULL REFERENCES public.tbl_vehicle_model_mst(id),
      manufacturing_year    INTEGER,
      fuel_type_id          INTEGER REFERENCES public.tbl_fuel_type_mst(id),
      ownership_type_id     INTEGER REFERENCES public.tbl_ownership_type_mst(id),
      load_capacity_tons    NUMERIC(10, 2),
      volume_capacity_cft   NUMERIC(10, 2),
      region_id             INTEGER REFERENCES public.tbl_region_mst(id) ON DELETE SET NULL,
      branch_id             INTEGER REFERENCES public.tbl_branch_mst(id) ON DELETE SET NULL,
      current_odometer      NUMERIC(12, 2) DEFAULT 0,
      registration_date     DATE,
      insurance_expiry_date DATE,
      fitness_expiry_date   DATE,
      permit_expiry_date    DATE,
      puc_expiry_date       DATE,
      availability_id       INTEGER REFERENCES public.tbl_vehicle_availability_mst(id) ON DELETE SET NULL,
      is_active             BOOLEAN DEFAULT TRUE,
      notes                 TEXT,
      created_at            TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
      updated_at            TIMESTAMP WITH TIME ZONE DEFAULT NOW()
    );
  `);

  // 8. Vehicle Document Management
  await pool.query(`
    CREATE TABLE IF NOT EXISTS public.tbl_vehicle_document_mst (
      id                    SERIAL PRIMARY KEY,
      doc_code              VARCHAR(20) NOT NULL UNIQUE,
      vehicle_id            INTEGER NOT NULL REFERENCES public.tbl_vehicle_mst(id) ON DELETE CASCADE,
      document_type_id      INTEGER NOT NULL REFERENCES public.tbl_document_type_mst(id) ON DELETE CASCADE,
      document_number       VARCHAR(100) NOT NULL,
      issue_date            DATE,
      expiry_date           DATE,
      issuing_authority     VARCHAR(150),
      verification_status   VARCHAR(50) DEFAULT 'Valid',
      remarks               TEXT,
      is_active             BOOLEAN DEFAULT TRUE,
      created_at            TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
      updated_at            TIMESTAMP WITH TIME ZONE DEFAULT NOW()
    );
  `);

  // 9. Vehicle Assignment
  await pool.query(`
    CREATE TABLE IF NOT EXISTS public.tbl_vehicle_assignment_mst (
      id                    SERIAL PRIMARY KEY,
      assignment_code       VARCHAR(20) NOT NULL UNIQUE,
      vehicle_id            INTEGER NOT NULL REFERENCES public.tbl_vehicle_mst(id) ON DELETE CASCADE,
      driver_id             INTEGER REFERENCES public.tbl_employee_master(id) ON DELETE SET NULL,
      branch_id             INTEGER REFERENCES public.tbl_branch_mst(id) ON DELETE SET NULL,
      assigned_date         DATE NOT NULL,
      expected_return_date  DATE,
      purpose               VARCHAR(150),
      assignment_status     VARCHAR(50) DEFAULT 'Active',
      odometer_at_assignment NUMERIC(12, 2),
      remarks               TEXT,
      is_active             BOOLEAN DEFAULT TRUE,
      created_at            TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
      updated_at            TIMESTAMP WITH TIME ZONE DEFAULT NOW()
    );
  `);

  console.log('✓ All 9 physical tables created successfully.');

  // ==========================================================================
  // SECTION 2: SEED SAMPLE DATA
  // ==========================================================================
  console.log('\n--- 2. Seeding Realistic Reference & Master Data ---');

  // 1. Vehicle Types
  await pool.query(`
    INSERT INTO public.tbl_vehicle_type_mst (type_code, type_name, category, description)
    VALUES 
      ('VTY001', 'Heavy Commercial Truck', 'HCV', 'Multi-axle rigid trucks for long-haul national freight'),
      ('VTY002', 'Medium Commercial Truck', 'MCV', 'Intermediate capacity cargo carriers for regional distribution'),
      ('VTY003', 'Light Commercial Vehicle (LCV)', 'LCV', 'Last-mile urban delivery vans and pickups'),
      ('VTY004', 'Trailer / Tractor Unit', 'Articulated', 'Prime movers paired with inter-modal container trailers'),
      ('VTY005', 'Refrigerated Cold-Chain Van', 'Specialized', 'Temperature-controlled cargo trucks for perishables and pharma'),
      ('VTY006', 'Tipper / Dumper', 'Heavy Duty', 'Hydraulic tipper trucks for construction aggregates and mining')
    ON CONFLICT (type_code) DO NOTHING;
  `);

  // 2. Vehicle Makes
  await pool.query(`
    INSERT INTO public.tbl_vehicle_make_mst (make_code, make_name, country_origin, website, description)
    VALUES 
      ('VMK001', 'Tata Motors', 'India', 'https://tatamotors.com', 'Leading commercial vehicle brand in India (Signa, Prima, Ultra series)'),
      ('VMK002', 'Ashok Leyland', 'India', 'https://ashokleyland.com', 'Major commercial vehicle manufacturer (Ecomet, AVTR, Boss series)'),
      ('VMK003', 'Eicher Motors (VECV)', 'India', 'https://eicher.in', 'Joint venture with Volvo Group (Pro series commercial vehicles)'),
      ('VMK004', 'BharatBenz', 'Germany/India', 'https://bharatbenz.com', 'Daimler Truck division engineered for demanding haulage'),
      ('VMK005', 'Mahindra & Mahindra', 'India', 'https://mahindra.com', 'Blazo, Furio, and Bolero commercial vehicle platforms')
    ON CONFLICT (make_code) DO NOTHING;
  `);

  // 3. Vehicle Models (linked to Makes)
  const tataRes = await pool.query(`SELECT id FROM public.tbl_vehicle_make_mst WHERE make_code = 'VMK001' LIMIT 1;`);
  const alRes = await pool.query(`SELECT id FROM public.tbl_vehicle_make_mst WHERE make_code = 'VMK002' LIMIT 1;`);
  const eicherRes = await pool.query(`SELECT id FROM public.tbl_vehicle_make_mst WHERE make_code = 'VMK003' LIMIT 1;`);
  const benzRes = await pool.query(`SELECT id FROM public.tbl_vehicle_make_mst WHERE make_code = 'VMK004' LIMIT 1;`);
  const mahRes = await pool.query(`SELECT id FROM public.tbl_vehicle_make_mst WHERE make_code = 'VMK005' LIMIT 1;`);

  const hcvTypeRes = await pool.query(`SELECT id FROM public.tbl_vehicle_type_mst WHERE type_code = 'VTY001' LIMIT 1;`);
  const mcvTypeRes = await pool.query(`SELECT id FROM public.tbl_vehicle_type_mst WHERE type_code = 'VTY002' LIMIT 1;`);
  const lcvTypeRes = await pool.query(`SELECT id FROM public.tbl_vehicle_type_mst WHERE type_code = 'VTY003' LIMIT 1;`);

  const tataId = tataRes.rows[0]?.id;
  const alId = alRes.rows[0]?.id;
  const eicherId = eicherRes.rows[0]?.id;
  const benzId = benzRes.rows[0]?.id;
  const mahId = mahRes.rows[0]?.id;
  const hcvId = hcvTypeRes.rows[0]?.id;
  const mcvId = mcvTypeRes.rows[0]?.id;
  const lcvId = lcvTypeRes.rows[0]?.id;

  if (tataId) {
    await pool.query(`
      INSERT INTO public.tbl_vehicle_model_mst (model_code, model_name, make_id, vehicle_type_id, gross_vehicle_weight, engine_capacity, description)
      VALUES 
        ('VMD001', 'Signa 4825.TK', $1, $2, '47.5 Tonnes', 'Cummins ISBe 6.7L 250hp', 'Heavy multi-axle freight carrier'),
        ('VMD002', 'Prima 2830.K', $1, $2, '28 Tonnes', 'Cummins ISBe 6.7L 300hp', 'Premium tipper and container mover'),
        ('VMD003', 'Ultra 1918.T', $1, $3, '18.5 Tonnes', 'Turbotronn 5.0L 180hp', 'Medium haul intra-state express cargo'),
        ('VMD004', 'Ace Gold EV', $1, $4, '1.8 Tonnes', 'EV 27kW / 102Nm', 'Electric last-mile urban logistics mini-truck')
      ON CONFLICT (model_code) DO NOTHING;
    `, [tataId, hcvId, mcvId, lcvId]);
  }

  if (alId) {
    await pool.query(`
      INSERT INTO public.tbl_vehicle_model_mst (model_code, model_name, make_id, vehicle_type_id, gross_vehicle_weight, engine_capacity, description)
      VALUES 
        ('VMD005', 'AVTR 4220', $1, $2, '42 Tonnes', 'H Series 6-Cyl 200hp', 'Configurable modular 5-axle haulage truck'),
        ('VMD006', 'Ecomet 1615 HE', $1, $3, '16.1 Tonnes', 'H Series 4-Cyl 150hp', 'Reliable medium freight delivery carrier'),
        ('VMD007', 'Bada Dost i4', $1, $4, '3.5 Tonnes', '1.5L 3-Cyl Turbo Diesel', 'Spacious cabin city pickup truck')
      ON CONFLICT (model_code) DO NOTHING;
    `, [alId, hcvId, mcvId, lcvId]);
  }

  if (eicherId) {
    await pool.query(`
      INSERT INTO public.tbl_vehicle_model_mst (model_code, model_name, make_id, vehicle_type_id, gross_vehicle_weight, engine_capacity, description)
      VALUES 
        ('VMD008', 'Pro 6028', $1, $2, '28 Tonnes', 'VEDX5 5.1L 210hp', 'Next-gen heavy rigid hauler'),
        ('VMD009', 'Pro 3019', $1, $3, '18.5 Tonnes', 'E494 4-Cyl 180hp', 'High fuel-efficiency intercity logistics vehicle')
      ON CONFLICT (model_code) DO NOTHING;
    `, [eicherId, hcvId, mcvId]);
  }

  if (benzId) {
    await pool.query(`
      INSERT INTO public.tbl_vehicle_model_mst (model_code, model_name, make_id, vehicle_type_id, gross_vehicle_weight, engine_capacity, description)
      VALUES 
        ('VMD010', 'BharatBenz 2823R', $1, $2, '28 Tonnes', 'OM926 7.2L 240hp', 'Heavy duty container carrier'),
        ('VMD011', 'BharatBenz 1617R', $1, $3, '16.2 Tonnes', '4D34i 3.9L 170hp', 'Medium duty high speed parcel truck')
      ON CONFLICT (model_code) DO NOTHING;
    `, [benzId, hcvId, mcvId]);
  }

  if (mahId) {
    await pool.query(`
      INSERT INTO public.tbl_vehicle_model_mst (model_code, model_name, make_id, vehicle_type_id, gross_vehicle_weight, engine_capacity, description)
      VALUES 
        ('VMD012', 'Blazo X 28', $1, $2, '28 Tonnes', 'mPower 7.2L FuelSmart', 'Fuel-efficient multi-axle truck with smart telematics'),
        ('VMD013', 'Bolero Maxi Truck Plus', $1, $3, '2.7 Tonnes', 'm2DiCR 2.5L Diesel', 'Popular rugged city pickup')
      ON CONFLICT (model_code) DO NOTHING;
    `, [mahId, hcvId, lcvId]);
  }

  // 4. Fuel Types
  await pool.query(`
    INSERT INTO public.tbl_fuel_type_mst (fuel_code, fuel_name, unit_of_measure, description)
    VALUES 
      ('FL001', 'High-Speed Diesel (HSD)', 'Litre', 'Standard commercial automotive diesel'),
      ('FL002', 'Compressed Natural Gas (CNG)', 'Kg', 'Eco-friendly compressed gas for regional logistics'),
      ('FL003', 'Liquefied Natural Gas (LNG)', 'Kg', 'High energy density cryogenic fuel for long-haul green corridors'),
      ('FL004', 'Electric (EV / Battery)', 'kWh', 'Pure zero-emission battery electric propulsion'),
      ('FL005', 'Motor Petrol (Gasoline)', 'Litre', 'Light commercial support and utility vehicles'),
      ('FL006', 'Hybrid (Diesel-Electric)', 'Litre', 'Dual fuel hybrid regenerative powertrain')
    ON CONFLICT (fuel_code) DO NOTHING;
  `);

  // 5. Ownership Types
  await pool.query(`
    INSERT INTO public.tbl_ownership_type_mst (ownership_code, ownership_name, description)
    VALUES 
      ('OWN001', 'Company Owned (Direct Asset)', 'Fully capitalized vehicle asset owned by the company'),
      ('OWN002', 'Operating Lease (Financed)', 'Long-term bank or OEM financial operating lease'),
      ('OWN003', 'Attached / Dedicated Contractor', 'Vendor vehicle contracted exclusively for company routes'),
      ('OWN004', 'Spot Rented / Market Vehicle', 'Short-term hired vehicle for seasonal demand surges')
    ON CONFLICT (ownership_code) DO NOTHING;
  `);

  // 6. Vehicle Availability Statuses (Real-time operational availability)
  await pool.query(`
    INSERT INTO public.tbl_vehicle_availability_mst (status_code, status_name, badge_color, description)
    VALUES 
      ('AVL001', 'Available (In Yard / Depot)', 'success', 'Ready for assignment and immediate trip dispatch'),
      ('AVL002', 'On Trip / In Transit', 'info', 'Currently operating on an active scheduled route'),
      ('AVL003', 'Under Maintenance / Service', 'warning', 'Undergoing scheduled inspection or workshop mechanical repairs'),
      ('AVL004', 'Out of Service (Breakdown / Impounded)', 'danger', 'Temporarily incapacitated due to roadside breakdown or regulatory hold'),
      ('AVL005', 'Assigned / Awaiting Driver', 'primary', 'Booked for an upcoming trip awaiting driver sign-on')
    ON CONFLICT (status_code) DO NOTHING;
  `);

  // 7. Seed Sample Vehicles
  const dieselRes = await pool.query(`SELECT id FROM public.tbl_fuel_type_mst WHERE fuel_code = 'FL001' LIMIT 1;`);
  const cngRes = await pool.query(`SELECT id FROM public.tbl_fuel_type_mst WHERE fuel_code = 'FL002' LIMIT 1;`);
  const evRes = await pool.query(`SELECT id FROM public.tbl_fuel_type_mst WHERE fuel_code = 'FL004' LIMIT 1;`);

  const ownDirectRes = await pool.query(`SELECT id FROM public.tbl_ownership_type_mst WHERE ownership_code = 'OWN001' LIMIT 1;`);
  const ownLeaseRes = await pool.query(`SELECT id FROM public.tbl_ownership_type_mst WHERE ownership_code = 'OWN002' LIMIT 1;`);

  const avlAvailableRes = await pool.query(`SELECT id FROM public.tbl_vehicle_availability_mst WHERE status_code = 'AVL001' LIMIT 1;`);
  const avlOnTripRes = await pool.query(`SELECT id FROM public.tbl_vehicle_availability_mst WHERE status_code = 'AVL002' LIMIT 1;`);
  const avlMaintRes = await pool.query(`SELECT id FROM public.tbl_vehicle_availability_mst WHERE status_code = 'AVL003' LIMIT 1;`);

  const modelSignaRes = await pool.query(`SELECT id FROM public.tbl_vehicle_model_mst WHERE model_code = 'VMD001' LIMIT 1;`);
  const modelEcometRes = await pool.query(`SELECT id FROM public.tbl_vehicle_model_mst WHERE model_code = 'VMD006' LIMIT 1;`);
  const modelBenzRes = await pool.query(`SELECT id FROM public.tbl_vehicle_model_mst WHERE model_code = 'VMD010' LIMIT 1;`);
  const modelAceRes = await pool.query(`SELECT id FROM public.tbl_vehicle_model_mst WHERE model_code = 'VMD004' LIMIT 1;`);

  const branchKochiRes = await pool.query(`SELECT id, region_id FROM public.tbl_branch_mst WHERE branch_code = 'BR001' LIMIT 1;`);
  const branchErnRes = await pool.query(`SELECT id, region_id FROM public.tbl_branch_mst WHERE branch_code = 'BR002' LIMIT 1;`);

  const kochiBranchId = branchKochiRes.rows[0]?.id || 1;
  const kochiRegionId = branchKochiRes.rows[0]?.region_id || 1;
  const ernBranchId = branchErnRes.rows[0]?.id || 1;
  const ernRegionId = branchErnRes.rows[0]?.region_id || 1;

  const dieselId = dieselRes.rows[0]?.id;
  const cngId = cngRes.rows[0]?.id;
  const evId = evRes.rows[0]?.id;
  const ownedId = ownDirectRes.rows[0]?.id;
  const leasedId = ownLeaseRes.rows[0]?.id;
  const avlAvailable = avlAvailableRes.rows[0]?.id;
  const avlOnTrip = avlOnTripRes.rows[0]?.id;
  const avlMaint = avlMaintRes.rows[0]?.id;

  const signaId = modelSignaRes.rows[0]?.id || 1;
  const ecometId = modelEcometRes.rows[0]?.id || 1;
  const benzTruckId = modelBenzRes.rows[0]?.id || 1;
  const aceId = modelAceRes.rows[0]?.id || 1;

  // Insert Vehicles illustrating availability vs is_active:
  // Vehicle 1: Active Asset, currently Available in depot
  // Vehicle 2: Active Asset, currently On Trip
  // Vehicle 3: Active Asset, currently Under Maintenance (satisfies user test scenario!)
  // Vehicle 4: Active Asset, Electric last-mile van
  // Vehicle 5: Decommissioned / Scrapped (is_active = FALSE)
  await pool.query(`
    INSERT INTO public.tbl_vehicle_mst (
      vehicle_number, vehicle_name, vehicle_type_id, make_id, model_id, manufacturing_year,
      fuel_type_id, ownership_type_id, load_capacity_tons, volume_capacity_cft,
      region_id, branch_id, current_odometer,
      registration_date, insurance_expiry_date, fitness_expiry_date, permit_expiry_date, puc_expiry_date,
      availability_id, is_active, notes
    )
    VALUES 
      ('KL-07-CD-1001', 'Tata Signa Kochi Express', $1, $2, $3, 2023,
       $4, $5, 25.0, 1800.0,
       $6, $7, 45200.0,
       '2023-03-15', '2027-03-14', '2027-03-14', '2028-03-14', '2027-09-14',
       $8, true, 'Primary heavy truck for Kochi - Bangalore corridor. Active and Available.'),

      ('KL-07-CE-2002', 'Ashok Leyland Ecomet Regional', $9, $10, $11, 2022,
       $4, $5, 12.5, 1200.0,
       $6, $7, 82400.0,
       '2022-08-10', '2027-08-09', '2027-08-09', '2027-12-31', '2027-08-09',
       $12, true, 'Currently dispatched on Kochi - Coimbatore run. Active asset, On Trip.'),

      ('KL-07-CF-3003', 'BharatBenz Heavy Hauler 01', $1, $13, $14, 2024,
       $4, $15, 28.0, 2100.0,
       $16, $17, 18900.0,
       '2024-01-20', '2027-01-19', '2027-01-19', '2029-01-19', '2027-07-19',
       $18, true, 'Active vehicle record, but currently Under Maintenance for 20,000km scheduled service.'),

      ('KL-07-CG-4004', 'Tata Ace EV Urban Delivery', $19, $2, $20, 2024,
       $21, $5, 1.0, 250.0,
       $6, $7, 6500.0,
       '2024-06-01', '2027-05-31', '2029-05-31', '2029-05-31', '2027-11-30',
       $8, true, 'Dedicated to Kakkanad InfoPark parcel runs. Zero emission.'),

      ('KL-07-AX-9999', 'Legacy Tata Truck (Sold)', $1, $2, $3, 2014,
       $4, $5, 16.0, 1100.0,
       $6, $7, 345000.0,
       '2014-04-10', '2024-04-09', '2024-04-09', '2024-04-09', '2024-04-09',
       $18, false, 'Decommissioned fleet asset sold via salvage auction. is_active=false.')
    ON CONFLICT (vehicle_number) DO UPDATE SET updated_at = NOW();
  `, [
    hcvId, tataId, signaId, dieselId, ownedId, kochiRegionId, kochiBranchId, avlAvailable,
    mcvId, alId, ecometId, avlOnTrip,
    benzId, benzTruckId, leasedId, ernRegionId, ernBranchId, avlMaint,
    lcvId, aceId, evId,
  ]);

  // 8. Seed Vehicle Documents
  const v1Res = await pool.query(`SELECT id FROM public.tbl_vehicle_mst WHERE vehicle_number = 'KL-07-CD-1001' LIMIT 1;`);
  const v1Id = v1Res.rows[0]?.id;

  const docRcRes = await pool.query(`SELECT id FROM public.tbl_document_type_mst WHERE doc_type_code = 'DOC001' LIMIT 1;`);
  const docRcId = docRcRes.rows[0]?.id || 1;

  if (v1Id) {
    await pool.query(`
      INSERT INTO public.tbl_vehicle_document_mst (doc_code, vehicle_id, document_type_id, document_number, issue_date, expiry_date, issuing_authority, verification_status, remarks)
      VALUES 
        ('VDC001', $1, $2, 'RC-KL07CD1001-2023', '2023-03-15', '2038-03-14', 'RTO Ernakulam, Government of Kerala', 'Valid', 'Smart Card Registration Certificate verified'),
        ('VDC002', $1, $2, 'POL-ICICI-FL-889921', '2026-03-15', '2027-03-14', 'ICICI Lombard Comprehensive Commercial', 'Valid', 'Comprehensive zero-dep policy with roadside assistance'),
        ('VDC003', $1, $2, 'NP-KER-2023-99120', '2023-03-15', '2028-03-14', 'National Permit Authority / MoRTH', 'Valid', 'All-India 5-year Goods Carriage National Permit')
      ON CONFLICT (doc_code) DO NOTHING;
    `, [v1Id, docRcId]);
  }

  // 9. Seed Vehicle Assignment
  const empDriverRes = await pool.query(`SELECT id FROM public.tbl_employee_master WHERE employee_code = 'EMP003' LIMIT 1;`);
  const driverId = empDriverRes.rows[0]?.id || null;

  if (v1Id) {
    await pool.query(`
      INSERT INTO public.tbl_vehicle_assignment_mst (assignment_code, vehicle_id, driver_id, branch_id, assigned_date, expected_return_date, purpose, assignment_status, odometer_at_assignment, remarks)
      VALUES 
        ('VAS001', $1, $2, $3, '2026-01-15', '2026-12-31', 'Dedicated Inter-Branch Freight Route (Kochi - Bangalore)', 'Active', 42000.0, 'Vehicle assigned to primary certified HCV driver')
      ON CONFLICT (assignment_code) DO NOTHING;
    `, [v1Id, driverId, kochiBranchId]);
  }

  console.log('✓ Seeded realistic fleet master and transaction data.');

  // ==========================================================================
  // SECTION 3: REGISTER IN DYNAMIC MASTER ENGINE
  // ==========================================================================
  console.log('\n--- 3. Registering Dynamic Master Metadata & Cascading Setup ---');

  const fleetDynamicMasters = [
    // 1. Vehicle Type Master
    {
      code: 'vehicle-type',
      table: 'tbl_vehicle_type_mst',
      name: 'Vehicle Type Master',
      listTitle: 'Vehicle Classifications',
      desc: 'Commercial vehicle body and axle classifications (Trucks, Vans, Trailers, Refrigerated)',
      fields: [
        { col: 'type_code', label: 'Type Code', type: 'text', req: true, list: true, auto: true, pfx: 'VTY', len: 3, pri: 1 },
        { col: 'type_name', label: 'Type Name', type: 'text', req: true, list: true, pri: 2 },
        { col: 'category', label: 'Class Category', type: 'text', req: false, list: true, pri: 3 },
        { col: 'description', label: 'Description', type: 'textarea', req: false, list: true, pri: 4 },
        { col: 'is_active', label: 'Active', type: 'toggle', req: false, list: true, pri: 5 },
      ],
    },
    // 2. Vehicle Make Master
    {
      code: 'vehicle-make',
      table: 'tbl_vehicle_make_mst',
      name: 'Vehicle Make Master',
      listTitle: 'Vehicle Manufacturers & Makes',
      desc: 'Vehicle manufacturers, original equipment brands, and OEM suppliers (Tata, Ashok Leyland, Eicher)',
      fields: [
        { col: 'make_code', label: 'Make Code', type: 'text', req: true, list: true, auto: true, pfx: 'VMK', len: 3, pri: 1 },
        { col: 'make_name', label: 'Manufacturer Name', type: 'text', req: true, list: true, pri: 2 },
        { col: 'country_origin', label: 'Country of Origin', type: 'text', req: false, list: true, pri: 3 },
        { col: 'website', label: 'OEM Portal / Website', type: 'text', req: false, list: false, pri: 4 },
        { col: 'description', label: 'Description', type: 'textarea', req: false, list: true, pri: 5 },
        { col: 'is_active', label: 'Active', type: 'toggle', req: false, list: true, pri: 6 },
      ],
    },
    // 3. Vehicle Model Master (Cascading from Make!)
    {
      code: 'vehicle-model',
      table: 'tbl_vehicle_model_mst',
      name: 'Vehicle Model Master',
      listTitle: 'Vehicle Models & Specifications',
      desc: 'Specific vehicle models linked to parent manufacturer makes with gross tonnage specifications',
      fields: [
        { col: 'model_code', label: 'Model Code', type: 'text', req: true, list: true, auto: true, pfx: 'VMD', len: 3, pri: 1 },
        { col: 'model_name', label: 'Model Name / Number', type: 'text', req: true, list: true, pri: 2 },
        {
          col: 'make_id', label: 'Vehicle Make', type: 'dropdown', req: true, list: true, pri: 3,
          table: 'tbl_vehicle_make_mst', val: 'id', lbl: 'make_name',
        },
        {
          col: 'vehicle_type_id', label: 'Vehicle Type', type: 'dropdown', req: false, list: true, pri: 4,
          table: 'tbl_vehicle_type_mst', val: 'id', lbl: 'type_name',
        },
        { col: 'gross_vehicle_weight', label: 'Gross Vehicle Weight (GVW)', type: 'text', req: false, list: true, pri: 5 },
        { col: 'engine_capacity', label: 'Engine Specification', type: 'text', req: false, list: false, pri: 6 },
        { col: 'description', label: 'Technical Details', type: 'textarea', req: false, list: true, pri: 7 },
        { col: 'is_active', label: 'Active', type: 'toggle', req: false, list: true, pri: 8 },
      ],
    },
    // 4. Fuel Type Master
    {
      code: 'fuel-type',
      table: 'tbl_fuel_type_mst',
      name: 'Fuel Type Master',
      listTitle: 'Fuel & Energy Sources',
      desc: 'Automotive fuels and clean propulsion types (Diesel, Petrol, CNG, LNG, Electric, Hybrid)',
      fields: [
        { col: 'fuel_code', label: 'Fuel Code', type: 'text', req: true, list: true, auto: true, pfx: 'FL', len: 3, pri: 1 },
        { col: 'fuel_name', label: 'Fuel / Energy Name', type: 'text', req: true, list: true, pri: 2 },
        { col: 'unit_of_measure', label: 'Unit of Measure', type: 'text', req: false, list: true, pri: 3 },
        { col: 'description', label: 'Description', type: 'textarea', req: false, list: true, pri: 4 },
        { col: 'is_active', label: 'Active', type: 'toggle', req: false, list: true, pri: 5 },
      ],
    },
    // 5. Ownership Type Master
    {
      code: 'ownership-type',
      table: 'tbl_ownership_type_mst',
      name: 'Ownership Type Master',
      listTitle: 'Ownership Categories',
      desc: 'Vehicle commercial ownership structures (Company Owned, Operating Lease, Attached Contractor)',
      fields: [
        { col: 'ownership_code', label: 'Ownership Code', type: 'text', req: true, list: true, auto: true, pfx: 'OWN', len: 3, pri: 1 },
        { col: 'ownership_name', label: 'Ownership Structure', type: 'text', req: true, list: true, pri: 2 },
        { col: 'description', label: 'Description', type: 'textarea', req: false, list: true, pri: 3 },
        { col: 'is_active', label: 'Active', type: 'toggle', req: false, list: true, pri: 4 },
      ],
    },
    // 6. Vehicle Availability Status Master
    {
      code: 'vehicle-availability',
      table: 'tbl_vehicle_availability_mst',
      name: 'Vehicle Status Master',
      listTitle: 'Vehicle Availability Statuses',
      desc: 'Real-time operational availability tracking (Available, On Trip, Under Maintenance, Out of Service)',
      fields: [
        { col: 'status_code', label: 'Status Code', type: 'text', req: true, list: true, auto: true, pfx: 'AVL', len: 3, pri: 1 },
        { col: 'status_name', label: 'Availability Status', type: 'text', req: true, list: true, pri: 2 },
        { col: 'badge_color', label: 'UI Badge Color', type: 'text', req: false, list: true, pri: 3 },
        { col: 'description', label: 'Status Definition', type: 'textarea', req: false, list: true, pri: 4 },
        { col: 'is_active', label: 'Active', type: 'toggle', req: false, list: true, pri: 5 },
      ],
    },
    // 7. Vehicle Master (The Central Fleet Registry with Cascading Make -> Model and Region -> Branch!)
    {
      code: 'vehicle',
      table: 'tbl_vehicle_mst',
      name: 'Vehicle Master',
      listTitle: 'Fleet Vehicle Registry',
      desc: 'Central registry of company fleet vehicles with operational availability, specifications, and compliance deadlines',
      fields: [
        { col: 'vehicle_number', label: 'Vehicle Reg Number', type: 'text', req: true, list: true, pri: 1 },
        { col: 'vehicle_name', label: 'Vehicle Name / ID', type: 'text', req: true, list: true, pri: 2 },
        {
          col: 'vehicle_type_id', label: 'Vehicle Type', type: 'dropdown', req: true, list: true, pri: 3,
          table: 'tbl_vehicle_type_mst', val: 'id', lbl: 'type_name',
        },
        {
          col: 'make_id', label: 'Vehicle Make', type: 'dropdown', req: true, list: true, pri: 4,
          table: 'tbl_vehicle_make_mst', val: 'id', lbl: 'make_name',
        },
        {
          col: 'model_id', label: 'Model', type: 'dropdown', req: true, list: true, pri: 5,
          table: 'tbl_vehicle_model_mst', val: 'id', lbl: 'model_name',
          dep: 'make_id', depField: 'make_id',
        },
        { col: 'manufacturing_year', label: 'Manufacturing Year', type: 'number', req: false, list: true, pri: 6 },
        {
          col: 'fuel_type_id', label: 'Fuel Type', type: 'dropdown', req: false, list: true, pri: 7,
          table: 'tbl_fuel_type_mst', val: 'id', lbl: 'fuel_name',
        },
        {
          col: 'ownership_type_id', label: 'Ownership Type', type: 'dropdown', req: false, list: true, pri: 8,
          table: 'tbl_ownership_type_mst', val: 'id', lbl: 'ownership_name',
        },
        { col: 'load_capacity_tons', label: 'Load Capacity (Tons)', type: 'number', req: false, list: true, pri: 9 },
        { col: 'volume_capacity_cft', label: 'Volume Capacity (Cu Ft)', type: 'number', req: false, list: false, pri: 10 },
        {
          col: 'region_id', label: 'Operational Region', type: 'dropdown', req: false, list: false, pri: 11,
          table: 'tbl_region_mst', val: 'id', lbl: 'region_name',
        },
        {
          col: 'branch_id', label: 'Assigned Branch / Depot', type: 'dropdown', req: false, list: true, pri: 12,
          table: 'tbl_branch_mst', val: 'id', lbl: 'branch_name',
          dep: 'region_id', depField: 'region_id',
        },
        { col: 'current_odometer', label: 'Odometer Reading (KM)', type: 'number', req: false, list: true, pri: 13 },
        { col: 'registration_date', label: 'Registration Date', type: 'date', req: false, list: false, pri: 14 },
        { col: 'insurance_expiry_date', label: 'Insurance Expiry', type: 'date', req: false, list: true, pri: 15 },
        { col: 'fitness_expiry_date', label: 'Fitness Expiry', type: 'date', req: false, list: true, pri: 16 },
        { col: 'permit_expiry_date', label: 'Permit Expiry', type: 'date', req: false, list: true, pri: 17 },
        { col: 'puc_expiry_date', label: 'PUC Expiry', type: 'date', req: false, list: false, pri: 18 },
        {
          col: 'availability_id', label: 'Availability Status', type: 'dropdown', req: false, list: true, pri: 19,
          table: 'tbl_vehicle_availability_mst', val: 'id', lbl: 'status_name',
        },
        { col: 'is_active', label: 'Active Asset', type: 'toggle', req: false, list: true, pri: 20 },
        { col: 'notes', label: 'Fleet Notes', type: 'textarea', req: false, list: false, pri: 21 },
      ],
    },
    // 8. Vehicle Document Management Master
    {
      code: 'vehicle-document',
      table: 'tbl_vehicle_document_mst',
      name: 'Vehicle Document Master',
      listTitle: 'Vehicle Compliance & Documents',
      desc: 'Vehicle statutory licenses, road permits, fitness test records, and comprehensive insurance certificates',
      fields: [
        { col: 'doc_code', label: 'Record Code', type: 'text', req: true, list: true, auto: true, pfx: 'VDC', len: 3, pri: 1 },
        {
          col: 'vehicle_id', label: 'Vehicle', type: 'dropdown', req: true, list: true, pri: 2,
          table: 'tbl_vehicle_mst', val: 'id', lbl: 'vehicle_number',
        },
        {
          col: 'document_type_id', label: 'Document Type', type: 'dropdown', req: true, list: true, pri: 3,
          table: 'tbl_document_type_mst', val: 'id', lbl: 'doc_type_name',
        },
        { col: 'document_number', label: 'Document / Policy Number', type: 'text', req: true, list: true, pri: 4 },
        { col: 'issue_date', label: 'Issue Date', type: 'date', req: false, list: true, pri: 5 },
        { col: 'expiry_date', label: 'Expiry Date', type: 'date', req: false, list: true, pri: 6 },
        { col: 'issuing_authority', label: 'Issuing Authority / Agency', type: 'text', req: false, list: true, pri: 7 },
        { col: 'verification_status', label: 'Verification Status', type: 'text', req: false, list: true, pri: 8 },
        { col: 'remarks', label: 'Remarks / Notes', type: 'textarea', req: false, list: true, pri: 9 },
        { col: 'is_active', label: 'Active', type: 'toggle', req: false, list: true, pri: 10 },
      ],
    },
    // 9. Vehicle Assignment Master
    {
      code: 'vehicle-assignment',
      table: 'tbl_vehicle_assignment_mst',
      name: 'Vehicle Assignment Master',
      listTitle: 'Vehicle Allocations & Driver Rosters',
      desc: 'Operational dispatch assignments of vehicles to operating branches and licensed commercial drivers',
      fields: [
        { col: 'assignment_code', label: 'Assignment Code', type: 'text', req: true, list: true, auto: true, pfx: 'VAS', len: 3, pri: 1 },
        {
          col: 'vehicle_id', label: 'Vehicle', type: 'dropdown', req: true, list: true, pri: 2,
          table: 'tbl_vehicle_mst', val: 'id', lbl: 'vehicle_number',
        },
        {
          col: 'driver_id', label: 'Assigned Driver', type: 'dropdown', req: false, list: true, pri: 3,
          table: 'tbl_employee_master', val: 'id', lbl: 'first_name',
        },
        {
          col: 'branch_id', label: 'Assigned Depot / Branch', type: 'dropdown', req: false, list: true, pri: 4,
          table: 'tbl_branch_mst', val: 'id', lbl: 'branch_name',
        },
        { col: 'assigned_date', label: 'Assignment Date', type: 'date', req: true, list: true, pri: 5 },
        { col: 'expected_return_date', label: 'Expected Return', type: 'date', req: false, list: true, pri: 6 },
        { col: 'purpose', label: 'Route / Duty Purpose', type: 'text', req: false, list: true, pri: 7 },
        { col: 'assignment_status', label: 'Assignment Status', type: 'text', req: false, list: true, pri: 8 },
        { col: 'odometer_at_assignment', label: 'Starting Odometer (KM)', type: 'number', req: false, list: true, pri: 9 },
        { col: 'remarks', label: 'Special Instructions', type: 'textarea', req: false, list: false, pri: 10 },
        { col: 'is_active', label: 'Active', type: 'toggle', req: false, list: true, pri: 11 },
      ],
    },
  ];

  for (const dm of fleetDynamicMasters) {
    const headRes = await pool.query(`
      INSERT INTO public.tbl_dynamicmaster_header 
        (master_code, table_name, primary_key, header_name, list_title, description, is_active)
      VALUES 
        ($1, $2, 'id', $3, $4, $5, true)
      ON CONFLICT (master_code) 
      DO UPDATE SET 
        table_name = EXCLUDED.table_name,
        header_name = EXCLUDED.header_name,
        list_title = EXCLUDED.list_title,
        description = EXCLUDED.description,
        updated_at = NOW()
      RETURNING master_id;
    `, [dm.code, dm.table, dm.name, dm.listTitle, dm.desc]);

    const masterId = headRes.rows[0].master_id;

    // Reset setup fields for this master
    await pool.query(`DELETE FROM public.tbl_dynamicmaster_setup WHERE master_id = $1;`, [masterId]);

    for (const f of dm.fields) {
      await pool.query(`
        INSERT INTO public.tbl_dynamicmaster_setup 
          (master_id, column_name, label, field_type, priority, visible, required, readonly,
           dropdown_source, dropdown_table, dropdown_value_field, dropdown_label_field,
           depends_on, depends_on_field,
           show_in_list, list_label, is_auto_code, code_prefix, code_length, is_disable)
        VALUES
          ($1, $2, $3, $4, $5, true, $6, false,
           $7, $8, $9, $10,
           $11, $12,
           $13, $14, $15, $16, $17, false);
      `, [
        masterId,
        f.col,
        f.label,
        f.type,
        f.pri,
        Boolean(f.req),
        f.table || null,
        f.table || null,
        f.val || null,
        f.lbl || null,
        f.dep || null,
        f.depField || null,
        Boolean(f.list),
        f.label,
        Boolean(f.auto),
        f.pfx || null,
        f.len || 3,
      ]);
    }
    console.log(`✓ Configured Dynamic Master: ${dm.name} (${dm.code})`);
  }

  // ==========================================================================
  // SECTION 4: MENU HEADERS & SUB-MENUS REGISTRATION
  // ==========================================================================
  console.log('\n--- 4. Registering Fleet Menu Header & Sub-Menus ---');

  // Insert or Update 'Fleet & Vehicle Management' header
  const fleetHeaderRes = await pool.query(`
    INSERT INTO public.tbl_menu_mst_header (header_name, header_code, icon_name, display_order, is_active)
    VALUES ('Fleet & Vehicle Management', 'fleet', 'Truck', 4, true)
    ON CONFLICT (header_name) 
    DO UPDATE SET 
      header_code = EXCLUDED.header_code,
      icon_name = EXCLUDED.icon_name,
      display_order = 4,
      updated_at = NOW()
    RETURNING header_id;
  `);
  const fleetHeaderId = fleetHeaderRes.rows[0].header_id;

  // Ensure later headers maintain display sequence
  await pool.query(`UPDATE public.tbl_menu_mst_header SET display_order = 5 WHERE header_name = 'System Masters';`);
  await pool.query(`UPDATE public.tbl_menu_mst_header SET display_order = 6 WHERE header_name = 'Options';`);

  console.log(`✓ Fleet Header registered with ID: ${fleetHeaderId}`);

  // Sub-menus catalog under 'Fleet & Vehicle Management'
  const fleetSubMenus = [
    {
      name: 'Vehicle Master',
      route: '/master/vehicle',
      icon: 'Truck',
      order: 1,
      sidebar: true,
      desc: 'Central registry of company fleet vehicles, specifications, odometer readings, and statutory compliance tracking',
    },
    {
      name: 'Vehicle Assignment',
      route: '/master/vehicle-assignment',
      icon: 'Briefcase',
      order: 2,
      sidebar: true,
      desc: 'Assign vehicles to operational branches, depots, and qualified commercial drivers',
    },
    {
      name: 'Vehicle Documents',
      route: '/master/vehicle-document',
      icon: 'FileText',
      order: 3,
      sidebar: false,
      desc: 'Manage registration certificates (RC), road permits, fitness compliance, and transit insurance policies',
    },
    {
      name: 'Vehicle Type Master',
      route: '/master/vehicle-type',
      icon: 'Layers',
      order: 4,
      sidebar: false,
      desc: 'Classifications of commercial transport assets (HCV, MCV, LCV, Trailers, Refrigerated)',
    },
    {
      name: 'Vehicle Make Master',
      route: '/master/vehicle-make',
      icon: 'Truck',
      order: 5,
      sidebar: false,
      desc: 'Vehicle manufacturers and automotive OEM brands (Tata, Ashok Leyland, Eicher, BharatBenz)',
    },
    {
      name: 'Vehicle Model Master',
      route: '/master/vehicle-model',
      icon: 'SlidersHorizontal',
      order: 6,
      sidebar: false,
      desc: 'Specific vehicle models linked to parent manufacturers with technical weight specifications',
    },
    {
      name: 'Fuel Type Master',
      route: '/master/fuel-type',
      icon: 'DollarSign',
      order: 7,
      sidebar: false,
      desc: 'Automotive fuels and energy sources (High-Speed Diesel, CNG, LNG, Battery EV, Hybrid)',
    },
    {
      name: 'Ownership Type Master',
      route: '/master/ownership-type',
      icon: 'Shield',
      order: 8,
      sidebar: false,
      desc: 'Fleet commercial asset ownership categories (Owned, Operating Lease, Dedicated Contractor)',
    },
    {
      name: 'Vehicle Status',
      route: '/master/vehicle-availability',
      icon: 'Clock',
      order: 9,
      sidebar: false,
      desc: 'Operational availability lifecycle tracking (Available, On Trip, Under Maintenance, Out of Service)',
    },
  ];

  const createdSubMenuIds = [];
  for (const sm of fleetSubMenus) {
    // Check if sub-menu exists by route_path
    const existing = await pool.query(`SELECT sub_menu_id FROM public.tbl_sub_menu_mst WHERE route_path = $1 LIMIT 1;`, [sm.route]);

    let smId;
    if (existing.rows.length > 0) {
      smId = existing.rows[0].sub_menu_id;
      await pool.query(`
        UPDATE public.tbl_sub_menu_mst 
        SET header_id = $1, sub_menu_name = $2, icon_name = $3, display_order = $4, is_sidebar_visible = $5, description = $6, is_active = true, updated_at = NOW()
        WHERE sub_menu_id = $7;
      `, [fleetHeaderId, sm.name, sm.icon, sm.order, sm.sidebar, sm.desc, smId]);
    } else {
      const inserted = await pool.query(`
        INSERT INTO public.tbl_sub_menu_mst 
          (header_id, sub_menu_name, route_path, icon_name, display_order, is_sidebar_visible, description, is_active)
        VALUES 
          ($1, $2, $3, $4, $5, $6, $7, true)
        RETURNING sub_menu_id;
      `, [fleetHeaderId, sm.name, sm.route, sm.icon, sm.order, sm.sidebar, sm.desc]);
      smId = inserted.rows[0].sub_menu_id;
    }
    createdSubMenuIds.push(smId);
  }

  console.log(`✓ Configured ${createdSubMenuIds.length} Fleet Sub-Menus.`);

  // ==========================================================================
  // SECTION 5: ROLE & EMPLOYEE PERMISSIONS MAPPING
  // ==========================================================================
  console.log('\n--- 5. Granting Full Access to ADMIN Role & Active Staff ---');

  const adminRoleRes = await pool.query(`SELECT u_role_id FROM public.tbl_role_mst WHERE c_role_code = 'ADMIN' LIMIT 1;`);
  if (adminRoleRes.rows.length > 0) {
    const adminRoleId = adminRoleRes.rows[0].u_role_id;
    for (const smId of createdSubMenuIds) {
      await pool.query(`
        INSERT INTO public.tbl_role_menu_mapping 
          (role_id, role_code, sub_menu_id, can_view, can_add, can_edit, can_delete, is_active)
        VALUES 
          ($1, 'ADMIN', $2, true, true, true, true, true)
        ON CONFLICT (role_code, sub_menu_id) DO UPDATE SET 
          can_view = true, can_add = true, can_edit = true, can_delete = true, is_active = true, updated_at = NOW();
      `, [adminRoleId, smId]);
    }
    console.log(`✓ Mapped all fleet sub-menus to ADMIN role.`);
  }

  // Map to all employees in tbl_employee_mst
  const allEmpsRes = await pool.query(`SELECT u_employee_id FROM public.tbl_employee_mst;`);
  for (const emp of allEmpsRes.rows) {
    for (const smId of createdSubMenuIds) {
      await pool.query(`
        INSERT INTO public.tbl_employee_menu_mapping 
          (employee_id, sub_menu_id, is_granted, can_view, can_add, can_edit, can_delete, is_active)
        VALUES 
          ($1, $2, true, true, true, true, true, true)
        ON CONFLICT (employee_id, sub_menu_id) DO UPDATE SET 
          is_granted = true, can_view = true, can_add = true, can_edit = true, can_delete = true, is_active = true, updated_at = NOW();
      `, [emp.u_employee_id, smId]);
    }
  }
  console.log(`✓ Mapped fleet sub-menus to ${allEmpsRes.rows.length} employee(s).`);

  // ==========================================================================
  // SECTION 6: VERIFICATION & AUDIT
  // ==========================================================================
  console.log('\n--- 6. Verifying Fleet Masters Configuration ---');

  const vCount = await pool.query(`SELECT COUNT(*)::int as count FROM public.tbl_vehicle_mst;`);
  const vTypeCount = await pool.query(`SELECT COUNT(*)::int as count FROM public.tbl_vehicle_type_mst;`);
  const vMakeCount = await pool.query(`SELECT COUNT(*)::int as count FROM public.tbl_vehicle_make_mst;`);
  const vModelCount = await pool.query(`SELECT COUNT(*)::int as count FROM public.tbl_vehicle_model_mst;`);

  console.log(`Vehicles in Database: ${vCount.rows[0].count}`);
  console.log(`Vehicle Types: ${vTypeCount.rows[0].count}`);
  console.log(`Vehicle Makes: ${vMakeCount.rows[0].count}`);
  console.log(`Vehicle Models: ${vModelCount.rows[0].count}`);

  const sampleVehicles = await pool.query(`
    SELECT 
      v.vehicle_number,
      v.vehicle_name,
      mk.make_name,
      md.model_name,
      av.status_name as availability,
      v.is_active as active_asset,
      v.current_odometer
    FROM public.tbl_vehicle_mst v
    LEFT JOIN public.tbl_vehicle_make_mst mk ON v.make_id = mk.id
    LEFT JOIN public.tbl_vehicle_model_mst md ON v.model_id = md.id
    LEFT JOIN public.tbl_vehicle_availability_mst av ON v.availability_id = av.id
    ORDER BY v.id ASC;
  `);

  console.log('\n--- Seeded Vehicle Asset Status Audit ---');
  console.table(sampleVehicles.rows);

  console.log('\n=== FLEET & VEHICLE MANAGEMENT SETUP COMPLETED SUCCESSFULLY! ===');
  await pool.end();
}

setup().catch(err => {
  console.error('Setup failed:', err);
  pool.end();
  process.exit(1);
});
