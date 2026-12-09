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
  console.log(`=== STARTING ENTERPRISE TMS MODULES SETUP FOR [${targetDb}] ===\n`);

  // ==========================================================================
  // 1. PHYSICAL DATABASE TABLES
  // ==========================================================================
  console.log('--- 1. Creating Physical Tables ---');

  // Shared Audit Log
  await pool.query(`
    CREATE TABLE IF NOT EXISTS public.tbl_audit_log (
      id              SERIAL PRIMARY KEY,
      entity_type     VARCHAR(60) NOT NULL,
      entity_id       VARCHAR(60) NOT NULL,
      action          VARCHAR(60) NOT NULL,
      old_status      VARCHAR(50),
      new_status      VARCHAR(50),
      details         JSONB,
      performed_by    VARCHAR(150),
      performed_at    TIMESTAMP WITH TIME ZONE DEFAULT NOW()
    );
  `);

  // Module 1: Customer & Vendor Management
  await pool.query(`
    CREATE TABLE IF NOT EXISTS public.tbl_customer_mst (
      id              SERIAL PRIMARY KEY,
      customer_code   VARCHAR(20) NOT NULL UNIQUE,
      customer_name   VARCHAR(150) NOT NULL,
      customer_type   VARCHAR(50) DEFAULT 'Enterprise',
      gst_tax_id      VARCHAR(50),
      credit_limit    NUMERIC(14,2) DEFAULT 0,
      payment_terms   VARCHAR(50) DEFAULT 'Net 30',
      email           VARCHAR(120),
      phone           VARCHAR(40),
      country_id      INTEGER REFERENCES public.tbl_country_mst(id) ON DELETE SET NULL,
      state_id        INTEGER REFERENCES public.tbl_state_mst(id) ON DELETE SET NULL,
      city_id         INTEGER REFERENCES public.tbl_city_mst(id) ON DELETE SET NULL,
      region_id       INTEGER REFERENCES public.tbl_region_mst(id) ON DELETE SET NULL,
      branch_id       INTEGER REFERENCES public.tbl_branch_mst(id) ON DELETE SET NULL,
      address         TEXT,
      is_active       BOOLEAN DEFAULT TRUE,
      created_at      TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
      updated_at      TIMESTAMP WITH TIME ZONE DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS public.tbl_customer_location_mst (
      id              SERIAL PRIMARY KEY,
      location_code   VARCHAR(20) NOT NULL UNIQUE,
      customer_id     INTEGER NOT NULL REFERENCES public.tbl_customer_mst(id) ON DELETE CASCADE,
      location_name   VARCHAR(150) NOT NULL,
      location_type   VARCHAR(50) DEFAULT 'Warehouse',
      state_id        INTEGER REFERENCES public.tbl_state_mst(id) ON DELETE SET NULL,
      city_id         INTEGER REFERENCES public.tbl_city_mst(id) ON DELETE SET NULL,
      address         TEXT,
      pin_code        VARCHAR(20),
      latitude        VARCHAR(30),
      longitude       VARCHAR(30),
      contact_phone   VARCHAR(40),
      operating_hours VARCHAR(80),
      is_active       BOOLEAN DEFAULT TRUE,
      created_at      TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
      updated_at      TIMESTAMP WITH TIME ZONE DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS public.tbl_customer_contact_mst (
      id              SERIAL PRIMARY KEY,
      contact_code    VARCHAR(20) NOT NULL UNIQUE,
      customer_id     INTEGER NOT NULL REFERENCES public.tbl_customer_mst(id) ON DELETE CASCADE,
      location_id     INTEGER REFERENCES public.tbl_customer_location_mst(id) ON DELETE SET NULL,
      contact_name    VARCHAR(120) NOT NULL,
      designation     VARCHAR(80),
      department      VARCHAR(80),
      email           VARCHAR(120),
      phone           VARCHAR(40),
      is_primary      BOOLEAN DEFAULT FALSE,
      is_active       BOOLEAN DEFAULT TRUE,
      created_at      TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
      updated_at      TIMESTAMP WITH TIME ZONE DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS public.tbl_vendor_mst (
      id                  SERIAL PRIMARY KEY,
      vendor_code         VARCHAR(20) NOT NULL UNIQUE,
      vendor_name         VARCHAR(150) NOT NULL,
      vendor_type         VARCHAR(50) DEFAULT 'Transporter',
      gst_number          VARCHAR(50),
      pan_tax_id          VARCHAR(40),
      contract_start_date DATE,
      contract_end_date   DATE,
      payment_terms       VARCHAR(50) DEFAULT 'Net 30',
      rating              NUMERIC(3,1) DEFAULT 4.5,
      contact_person      VARCHAR(120),
      phone               VARCHAR(40),
      email               VARCHAR(120),
      state_id            INTEGER REFERENCES public.tbl_state_mst(id) ON DELETE SET NULL,
      city_id             INTEGER REFERENCES public.tbl_city_mst(id) ON DELETE SET NULL,
      region_id           INTEGER REFERENCES public.tbl_region_mst(id) ON DELETE SET NULL,
      address             TEXT,
      is_active           BOOLEAN DEFAULT TRUE,
      created_at          TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
      updated_at          TIMESTAMP WITH TIME ZONE DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS public.tbl_supplier_mst (
      id                  SERIAL PRIMARY KEY,
      supplier_code       VARCHAR(20) NOT NULL UNIQUE,
      supplier_name       VARCHAR(150) NOT NULL,
      supplier_category   VARCHAR(60) DEFAULT 'Fuel Station',
      gst_number          VARCHAR(50),
      contact_person      VARCHAR(120),
      phone               VARCHAR(40),
      email               VARCHAR(120),
      state_id            INTEGER REFERENCES public.tbl_state_mst(id) ON DELETE SET NULL,
      city_id             INTEGER REFERENCES public.tbl_city_mst(id) ON DELETE SET NULL,
      payment_terms       VARCHAR(50) DEFAULT 'Net 15',
      address             TEXT,
      is_active           BOOLEAN DEFAULT TRUE,
      created_at          TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
      updated_at          TIMESTAMP WITH TIME ZONE DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS public.tbl_vendor_vehicle_mst (
      id                    SERIAL PRIMARY KEY,
      vendor_vehicle_code   VARCHAR(20) NOT NULL UNIQUE,
      vendor_id             INTEGER NOT NULL REFERENCES public.tbl_vendor_mst(id) ON DELETE CASCADE,
      vehicle_number        VARCHAR(30) NOT NULL UNIQUE,
      vehicle_type_id       INTEGER NOT NULL REFERENCES public.tbl_vehicle_type_mst(id),
      make_id               INTEGER REFERENCES public.tbl_vehicle_make_mst(id) ON DELETE SET NULL,
      model_id              INTEGER REFERENCES public.tbl_vehicle_model_mst(id) ON DELETE SET NULL,
      fuel_type_id          INTEGER REFERENCES public.tbl_fuel_type_mst(id) ON DELETE SET NULL,
      load_capacity_tons    NUMERIC(10,2),
      volume_capacity_cft   NUMERIC(10,2),
      insurance_expiry_date DATE,
      fitness_expiry_date   DATE,
      permit_expiry_date    DATE,
      rate_per_km           NUMERIC(10,2) DEFAULT 0,
      availability_status   VARCHAR(40) DEFAULT 'AVAILABLE',
      is_active             BOOLEAN DEFAULT TRUE,
      created_at            TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
      updated_at            TIMESTAMP WITH TIME ZONE DEFAULT NOW()
    );
  `);

  // Module 3 Licence Type first so External Driver can reference it
  await pool.query(`
    CREATE TABLE IF NOT EXISTS public.tbl_licence_type_mst (
      id              SERIAL PRIMARY KEY,
      licence_code    VARCHAR(20) NOT NULL UNIQUE,
      licence_name    VARCHAR(100) NOT NULL UNIQUE,
      vehicle_class   VARCHAR(80),
      validity_years  INTEGER DEFAULT 5,
      description     TEXT,
      is_active       BOOLEAN DEFAULT TRUE,
      created_at      TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
      updated_at      TIMESTAMP WITH TIME ZONE DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS public.tbl_external_driver_mst (
      id                  SERIAL PRIMARY KEY,
      driver_code         VARCHAR(20) NOT NULL UNIQUE,
      vendor_id           INTEGER NOT NULL REFERENCES public.tbl_vendor_mst(id) ON DELETE CASCADE,
      driver_name         VARCHAR(150) NOT NULL,
      phone               VARCHAR(40) NOT NULL,
      alternate_phone     VARCHAR(40),
      licence_number      VARCHAR(60) NOT NULL,
      licence_type_id     INTEGER REFERENCES public.tbl_licence_type_mst(id) ON DELETE SET NULL,
      licence_expiry_date DATE,
      aadhaar_id_number   VARCHAR(60),
      address             TEXT,
      availability_status VARCHAR(40) DEFAULT 'AVAILABLE',
      rating              NUMERIC(3,1) DEFAULT 4.5,
      is_active           BOOLEAN DEFAULT TRUE,
      created_at          TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
      updated_at          TIMESTAMP WITH TIME ZONE DEFAULT NOW()
    );
  `);

  // Module 2: Route Management
  await pool.query(`
    CREATE TABLE IF NOT EXISTS public.tbl_route_type_mst (
      id              SERIAL PRIMARY KEY,
      type_code       VARCHAR(20) NOT NULL UNIQUE,
      type_name       VARCHAR(100) NOT NULL UNIQUE,
      description     TEXT,
      is_active       BOOLEAN DEFAULT TRUE,
      created_at      TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
      updated_at      TIMESTAMP WITH TIME ZONE DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS public.tbl_route_mst (
      id                      SERIAL PRIMARY KEY,
      route_code              VARCHAR(20) NOT NULL UNIQUE,
      route_name              VARCHAR(150) NOT NULL,
      route_type_id           INTEGER REFERENCES public.tbl_route_type_mst(id) ON DELETE SET NULL,
      region_id               INTEGER REFERENCES public.tbl_region_mst(id) ON DELETE SET NULL,
      origin_branch_id        INTEGER REFERENCES public.tbl_branch_mst(id) ON DELETE SET NULL,
      origin_city_id          INTEGER REFERENCES public.tbl_city_mst(id) ON DELETE SET NULL,
      destination_city_id     INTEGER REFERENCES public.tbl_city_mst(id) ON DELETE SET NULL,
      total_distance_km       NUMERIC(10,2),
      estimated_duration_hrs  NUMERIC(6,2),
      estimated_toll_amount   NUMERIC(10,2) DEFAULT 0,
      is_active               BOOLEAN DEFAULT TRUE,
      created_at              TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
      updated_at              TIMESTAMP WITH TIME ZONE DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS public.tbl_route_stop_mst (
      id                      SERIAL PRIMARY KEY,
      stop_code               VARCHAR(20) NOT NULL UNIQUE,
      route_id                INTEGER NOT NULL REFERENCES public.tbl_route_mst(id) ON DELETE CASCADE,
      stop_sequence           INTEGER NOT NULL,
      stop_name               VARCHAR(150) NOT NULL,
      city_id                 INTEGER REFERENCES public.tbl_city_mst(id) ON DELETE SET NULL,
      customer_location_id    INTEGER REFERENCES public.tbl_customer_location_mst(id) ON DELETE SET NULL,
      distance_from_origin_km NUMERIC(10,2) DEFAULT 0,
      est_arrival_offset_mins INTEGER DEFAULT 0,
      halt_duration_mins      INTEGER DEFAULT 30,
      is_active               BOOLEAN DEFAULT TRUE,
      created_at              TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
      updated_at              TIMESTAMP WITH TIME ZONE DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS public.tbl_route_schedule_mst (
      id              SERIAL PRIMARY KEY,
      schedule_code   VARCHAR(20) NOT NULL UNIQUE,
      route_id        INTEGER NOT NULL REFERENCES public.tbl_route_mst(id) ON DELETE CASCADE,
      vehicle_type_id INTEGER REFERENCES public.tbl_vehicle_type_mst(id) ON DELETE SET NULL,
      frequency       VARCHAR(40) DEFAULT 'Daily',
      departure_time  VARCHAR(20),
      arrival_time    VARCHAR(20),
      operating_days  VARCHAR(100) DEFAULT 'Mon,Tue,Wed,Thu,Fri,Sat',
      is_active       BOOLEAN DEFAULT TRUE,
      created_at      TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
      updated_at      TIMESTAMP WITH TIME ZONE DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS public.tbl_route_distance_config (
      id                    SERIAL PRIMARY KEY,
      config_code           VARCHAR(20) NOT NULL UNIQUE,
      route_id              INTEGER REFERENCES public.tbl_route_mst(id) ON DELETE CASCADE,
      origin_city_id        INTEGER REFERENCES public.tbl_city_mst(id) ON DELETE SET NULL,
      destination_city_id   INTEGER REFERENCES public.tbl_city_mst(id) ON DELETE SET NULL,
      distance_km           NUMERIC(10,2) NOT NULL,
      standard_transit_hrs  NUMERIC(6,2),
      fuel_norm_kmpl        NUMERIC(6,2) DEFAULT 4.5,
      standard_toll_cost    NUMERIC(10,2) DEFAULT 0,
      is_active             BOOLEAN DEFAULT TRUE,
      created_at            TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
      updated_at            TIMESTAMP WITH TIME ZONE DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS public.tbl_restricted_route_mst (
      id                    SERIAL PRIMARY KEY,
      restriction_code      VARCHAR(20) NOT NULL UNIQUE,
      route_id              INTEGER NOT NULL REFERENCES public.tbl_route_mst(id) ON DELETE CASCADE,
      vehicle_type_id       INTEGER REFERENCES public.tbl_vehicle_type_mst(id) ON DELETE SET NULL,
      restriction_type      VARCHAR(60) NOT NULL,
      restricted_start_time VARCHAR(20),
      restricted_end_time   VARCHAR(20),
      max_weight_tons       NUMERIC(10,2),
      max_height_meters     NUMERIC(5,2),
      reason                TEXT,
      is_active             BOOLEAN DEFAULT TRUE,
      created_at            TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
      updated_at            TIMESTAMP WITH TIME ZONE DEFAULT NOW()
    );
  `);

  // Module 3: Driver Management Extensions (reusing tbl_employee_master for internal drivers)
  await pool.query(`
    CREATE TABLE IF NOT EXISTS public.tbl_driver_licence_mst (
      id                  SERIAL PRIMARY KEY,
      record_code         VARCHAR(20) NOT NULL UNIQUE,
      driver_source       VARCHAR(20) DEFAULT 'INTERNAL',
      employee_id         INTEGER REFERENCES public.tbl_employee_master(id) ON DELETE CASCADE,
      external_driver_id  INTEGER REFERENCES public.tbl_external_driver_mst(id) ON DELETE CASCADE,
      licence_type_id     INTEGER NOT NULL REFERENCES public.tbl_licence_type_mst(id),
      licence_number      VARCHAR(60) NOT NULL,
      issue_date          DATE,
      expiry_date         DATE NOT NULL,
      issuing_rto         VARCHAR(120),
      badge_number        VARCHAR(60),
      is_active           BOOLEAN DEFAULT TRUE,
      created_at          TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
      updated_at          TIMESTAMP WITH TIME ZONE DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS public.tbl_driver_document_mst (
      id                  SERIAL PRIMARY KEY,
      doc_code            VARCHAR(20) NOT NULL UNIQUE,
      driver_source       VARCHAR(20) DEFAULT 'INTERNAL',
      employee_id         INTEGER REFERENCES public.tbl_employee_master(id) ON DELETE CASCADE,
      external_driver_id  INTEGER REFERENCES public.tbl_external_driver_mst(id) ON DELETE CASCADE,
      document_type_id    INTEGER NOT NULL REFERENCES public.tbl_document_type_mst(id),
      document_number     VARCHAR(80) NOT NULL,
      issue_date          DATE,
      expiry_date         DATE,
      verification_status VARCHAR(40) DEFAULT 'Verified',
      remarks             TEXT,
      is_active           BOOLEAN DEFAULT TRUE,
      created_at          TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
      updated_at          TIMESTAMP WITH TIME ZONE DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS public.tbl_driver_availability_mst (
      id                  SERIAL PRIMARY KEY,
      driver_source       VARCHAR(20) NOT NULL,
      employee_id         INTEGER REFERENCES public.tbl_employee_master(id) ON DELETE CASCADE,
      external_driver_id  INTEGER REFERENCES public.tbl_external_driver_mst(id) ON DELETE CASCADE,
      availability_status VARCHAR(40) DEFAULT 'AVAILABLE',
      current_branch_id   INTEGER REFERENCES public.tbl_branch_mst(id) ON DELETE SET NULL,
      last_trip_end_at    TIMESTAMP WITH TIME ZONE,
      remarks             TEXT,
      updated_at          TIMESTAMP WITH TIME ZONE DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS public.tbl_driver_performance_log (
      id                    SERIAL PRIMARY KEY,
      driver_source         VARCHAR(20) NOT NULL,
      employee_id           INTEGER REFERENCES public.tbl_employee_master(id) ON DELETE CASCADE,
      external_driver_id    INTEGER REFERENCES public.tbl_external_driver_mst(id) ON DELETE CASCADE,
      trip_id               INTEGER,
      on_time_score         NUMERIC(5,2) DEFAULT 95.0,
      safety_score          NUMERIC(5,2) DEFAULT 98.0,
      fuel_efficiency_score NUMERIC(5,2) DEFAULT 90.0,
      customer_rating       NUMERIC(3,1) DEFAULT 4.6,
      incidents_count       INTEGER DEFAULT 0,
      delays_count          INTEGER DEFAULT 0,
      remarks               TEXT,
      evaluated_at          TIMESTAMP WITH TIME ZONE DEFAULT NOW()
    );
  `);

  // Module 4: Order & Shipment Management
  await pool.query(`
    CREATE TABLE IF NOT EXISTS public.tbl_cargo_type_mst (
      id                           SERIAL PRIMARY KEY,
      cargo_code                   VARCHAR(20) NOT NULL UNIQUE,
      cargo_name                   VARCHAR(100) NOT NULL UNIQUE,
      handling_category            VARCHAR(60) DEFAULT 'Standard',
      requires_temperature_control BOOLEAN DEFAULT FALSE,
      is_hazardous                 BOOLEAN DEFAULT FALSE,
      description                  TEXT,
      is_active                    BOOLEAN DEFAULT TRUE,
      created_at                   TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
      updated_at                   TIMESTAMP WITH TIME ZONE DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS public.tbl_uom_mst (
      id              SERIAL PRIMARY KEY,
      uom_code        VARCHAR(20) NOT NULL UNIQUE,
      uom_name        VARCHAR(80) NOT NULL UNIQUE,
      uom_category    VARCHAR(50) DEFAULT 'Weight',
      description     TEXT,
      is_active       BOOLEAN DEFAULT TRUE,
      created_at      TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
      updated_at      TIMESTAMP WITH TIME ZONE DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS public.tbl_transport_order (
      id                      SERIAL PRIMARY KEY,
      order_number            VARCHAR(30) NOT NULL UNIQUE,
      order_date              DATE DEFAULT CURRENT_DATE,
      customer_id             INTEGER NOT NULL REFERENCES public.tbl_customer_mst(id),
      pickup_location_id      INTEGER REFERENCES public.tbl_customer_location_mst(id) ON DELETE SET NULL,
      delivery_location_id    INTEGER REFERENCES public.tbl_customer_location_mst(id) ON DELETE SET NULL,
      origin_city_id          INTEGER REFERENCES public.tbl_city_mst(id) ON DELETE SET NULL,
      destination_city_id     INTEGER REFERENCES public.tbl_city_mst(id) ON DELETE SET NULL,
      allocated_branch_id     INTEGER REFERENCES public.tbl_branch_mst(id) ON DELETE SET NULL,
      allocated_region_id     INTEGER REFERENCES public.tbl_region_mst(id) ON DELETE SET NULL,
      service_mode            VARCHAR(30) DEFAULT 'OWN_FLEET',
      preferred_vendor_id     INTEGER REFERENCES public.tbl_vendor_mst(id) ON DELETE SET NULL,
      priority                VARCHAR(20) DEFAULT 'Normal',
      requested_pickup_date   TIMESTAMP WITH TIME ZONE,
      requested_delivery_date TIMESTAMP WITH TIME ZONE,
      total_weight            NUMERIC(12,2) DEFAULT 0,
      total_volume            NUMERIC(12,2) DEFAULT 0,
      quoted_freight_amount   NUMERIC(14,2) DEFAULT 0,
      order_status            VARCHAR(40) DEFAULT 'DRAFT',
      cancellation_reason     TEXT,
      cancelled_by            VARCHAR(120),
      cancelled_at            TIMESTAMP WITH TIME ZONE,
      special_instructions    TEXT,
      created_by              VARCHAR(120),
      created_at              TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
      updated_at              TIMESTAMP WITH TIME ZONE DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS public.tbl_shipment (
      id                    SERIAL PRIMARY KEY,
      shipment_number       VARCHAR(30) NOT NULL UNIQUE,
      order_id              INTEGER NOT NULL REFERENCES public.tbl_transport_order(id) ON DELETE CASCADE,
      cargo_type_id         INTEGER REFERENCES public.tbl_cargo_type_mst(id) ON DELETE SET NULL,
      uom_id                INTEGER REFERENCES public.tbl_uom_mst(id) ON DELETE SET NULL,
      item_description      VARCHAR(200) NOT NULL,
      quantity              NUMERIC(12,2) DEFAULT 1,
      weight_tons           NUMERIC(12,3) DEFAULT 0,
      volume_cft            NUMERIC(12,2) DEFAULT 0,
      package_count         INTEGER DEFAULT 1,
      pickup_scheduled_at   TIMESTAMP WITH TIME ZONE,
      delivery_scheduled_at TIMESTAMP WITH TIME ZONE,
      actual_pickup_at      TIMESTAMP WITH TIME ZONE,
      actual_delivery_at    TIMESTAMP WITH TIME ZONE,
      shipment_status       VARCHAR(40) DEFAULT 'PENDING',
      trip_id               INTEGER,
      notes                 TEXT,
      created_at            TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
      updated_at            TIMESTAMP WITH TIME ZONE DEFAULT NOW()
    );
  `);

  // Module 5: Trip Planning & Management
  await pool.query(`
    CREATE TABLE IF NOT EXISTS public.tbl_trip (
      id                    SERIAL PRIMARY KEY,
      trip_number           VARCHAR(30) NOT NULL UNIQUE,
      trip_date             DATE DEFAULT CURRENT_DATE,
      branch_id             INTEGER REFERENCES public.tbl_branch_mst(id) ON DELETE SET NULL,
      region_id             INTEGER REFERENCES public.tbl_region_mst(id) ON DELETE SET NULL,
      route_id              INTEGER REFERENCES public.tbl_route_mst(id) ON DELETE SET NULL,
      ownership_mode        VARCHAR(30) DEFAULT 'COMPANY',
      vehicle_id            INTEGER REFERENCES public.tbl_vehicle_mst(id) ON DELETE SET NULL,
      vendor_id             INTEGER REFERENCES public.tbl_vendor_mst(id) ON DELETE SET NULL,
      vendor_vehicle_id     INTEGER REFERENCES public.tbl_vendor_vehicle_mst(id) ON DELETE SET NULL,
      driver_source         VARCHAR(20) DEFAULT 'INTERNAL',
      internal_driver_id    INTEGER REFERENCES public.tbl_employee_master(id) ON DELETE SET NULL,
      external_driver_id    INTEGER REFERENCES public.tbl_external_driver_mst(id) ON DELETE SET NULL,
      planned_start_at      TIMESTAMP WITH TIME ZONE,
      planned_end_at        TIMESTAMP WITH TIME ZONE,
      actual_start_at       TIMESTAMP WITH TIME ZONE,
      actual_end_at         TIMESTAMP WITH TIME ZONE,
      planned_distance_km   NUMERIC(10,2) DEFAULT 0,
      start_odometer        NUMERIC(12,2) DEFAULT 0,
      end_odometer          NUMERIC(12,2),
      total_load_tons       NUMERIC(10,2) DEFAULT 0,
      total_volume_cft      NUMERIC(10,2) DEFAULT 0,
      vendor_freight_cost   NUMERIC(14,2) DEFAULT 0,
      trip_status           VARCHAR(40) DEFAULT 'PLANNED',
      approval_status       VARCHAR(30) DEFAULT 'PENDING',
      cancellation_reason   TEXT,
      remarks               TEXT,
      created_by            VARCHAR(120),
      created_at            TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
      updated_at            TIMESTAMP WITH TIME ZONE DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS public.tbl_trip_shipment_map (
      id          SERIAL PRIMARY KEY,
      trip_id     INTEGER NOT NULL REFERENCES public.tbl_trip(id) ON DELETE CASCADE,
      shipment_id INTEGER NOT NULL REFERENCES public.tbl_shipment(id) ON DELETE CASCADE,
      order_id    INTEGER NOT NULL REFERENCES public.tbl_transport_order(id) ON DELETE CASCADE,
      sequence_no INTEGER DEFAULT 1,
      assigned_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
      CONSTRAINT uq_trip_shipment UNIQUE (trip_id, shipment_id)
    );
  `);

  // Module 6: Approval Workflow
  await pool.query(`
    CREATE TABLE IF NOT EXISTS public.tbl_approval_level_mst (
      id          SERIAL PRIMARY KEY,
      level_code  VARCHAR(20) NOT NULL UNIQUE,
      level_name  VARCHAR(100) NOT NULL UNIQUE,
      level_order INTEGER NOT NULL DEFAULT 1,
      description TEXT,
      is_active   BOOLEAN DEFAULT TRUE,
      created_at  TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
      updated_at  TIMESTAMP WITH TIME ZONE DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS public.tbl_approval_workflow_config (
      id                        SERIAL PRIMARY KEY,
      workflow_code             VARCHAR(30) NOT NULL UNIQUE,
      module_type               VARCHAR(40) NOT NULL,
      workflow_name             VARCHAR(150) NOT NULL,
      branch_id                 INTEGER REFERENCES public.tbl_branch_mst(id) ON DELETE SET NULL,
      min_amount                NUMERIC(14,2) DEFAULT 0,
      max_amount                NUMERIC(14,2),
      total_levels              INTEGER DEFAULT 1,
      auto_approve_below_amount NUMERIC(14,2) DEFAULT 0,
      is_active                 BOOLEAN DEFAULT TRUE,
      created_at                TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
      updated_at                TIMESTAMP WITH TIME ZONE DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS public.tbl_approval_assignment (
      id            SERIAL PRIMARY KEY,
      workflow_id   INTEGER NOT NULL REFERENCES public.tbl_approval_workflow_config(id) ON DELETE CASCADE,
      level_id      INTEGER NOT NULL REFERENCES public.tbl_approval_level_mst(id) ON DELETE CASCADE,
      approver_type VARCHAR(20) DEFAULT 'ROLE',
      role_code     VARCHAR(50),
      employee_id   INTEGER REFERENCES public.tbl_employee_master(id) ON DELETE SET NULL,
      sla_hours     INTEGER DEFAULT 24,
      is_active     BOOLEAN DEFAULT TRUE,
      created_at    TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
      updated_at    TIMESTAMP WITH TIME ZONE DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS public.tbl_approval_request (
      id                  SERIAL PRIMARY KEY,
      request_number      VARCHAR(30) NOT NULL UNIQUE,
      workflow_id         INTEGER REFERENCES public.tbl_approval_workflow_config(id) ON DELETE SET NULL,
      module_type         VARCHAR(40) NOT NULL,
      entity_id           INTEGER NOT NULL,
      entity_code         VARCHAR(60),
      current_level_order INTEGER DEFAULT 1,
      requested_by        VARCHAR(120),
      requested_at        TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
      amount              NUMERIC(14,2) DEFAULT 0,
      summary             TEXT,
      status              VARCHAR(30) DEFAULT 'PENDING',
      decided_by          VARCHAR(120),
      decided_at          TIMESTAMP WITH TIME ZONE,
      remarks             TEXT
    );

    CREATE TABLE IF NOT EXISTS public.tbl_approval_history (
      id          SERIAL PRIMARY KEY,
      request_id  INTEGER NOT NULL REFERENCES public.tbl_approval_request(id) ON DELETE CASCADE,
      level_order INTEGER DEFAULT 1,
      action      VARCHAR(30) NOT NULL,
      acted_by    VARCHAR(120),
      acted_at    TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
      comments    TEXT
    );
  `);

  // Module 7: Dispatch Management
  await pool.query(`
    CREATE TABLE IF NOT EXISTS public.tbl_dispatch_record (
      id                      SERIAL PRIMARY KEY,
      dispatch_number         VARCHAR(30) NOT NULL UNIQUE,
      trip_id                 INTEGER NOT NULL UNIQUE REFERENCES public.tbl_trip(id) ON DELETE CASCADE,
      dispatch_planned_at     TIMESTAMP WITH TIME ZONE,
      dispatched_at           TIMESTAMP WITH TIME ZONE,
      dispatched_by           VARCHAR(120),
      branch_id               INTEGER REFERENCES public.tbl_branch_mst(id) ON DELETE SET NULL,
      doc_check_passed        BOOLEAN DEFAULT TRUE,
      licence_check_passed    BOOLEAN DEFAULT TRUE,
      vehicle_checklist_notes TEXT,
      seal_number             VARCHAR(60),
      dispatch_status         VARCHAR(40) DEFAULT 'PENDING',
      remarks                 TEXT,
      created_at              TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
      updated_at              TIMESTAMP WITH TIME ZONE DEFAULT NOW()
    );
  `);

  // Module 8: Trip Execution & Delivery Management
  await pool.query(`
    CREATE TABLE IF NOT EXISTS public.tbl_trip_stop_log (
      id               SERIAL PRIMARY KEY,
      trip_id          INTEGER NOT NULL REFERENCES public.tbl_trip(id) ON DELETE CASCADE,
      stop_sequence    INTEGER NOT NULL,
      stop_name        VARCHAR(150) NOT NULL,
      city_id          INTEGER REFERENCES public.tbl_city_mst(id) ON DELETE SET NULL,
      planned_arrival  TIMESTAMP WITH TIME ZONE,
      actual_arrival   TIMESTAMP WITH TIME ZONE,
      actual_departure TIMESTAMP WITH TIME ZONE,
      odometer_at_stop NUMERIC(12,2),
      stop_status      VARCHAR(30) DEFAULT 'PENDING',
      remarks          TEXT
    );

    CREATE TABLE IF NOT EXISTS public.tbl_trip_tracking_log (
      id                  SERIAL PRIMARY KEY,
      trip_id             INTEGER NOT NULL REFERENCES public.tbl_trip(id) ON DELETE CASCADE,
      checkpoint_location VARCHAR(150) NOT NULL,
      latitude            NUMERIC(10,6),
      longitude           NUMERIC(10,6),
      speed_kmph          NUMERIC(6,2) DEFAULT 0,
      odometer_km         NUMERIC(12,2),
      status_note         TEXT,
      recorded_by         VARCHAR(120),
      recorded_at         TIMESTAMP WITH TIME ZONE DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS public.tbl_proof_of_delivery (
      id                     SERIAL PRIMARY KEY,
      pod_number             VARCHAR(30) NOT NULL UNIQUE,
      trip_id                INTEGER NOT NULL REFERENCES public.tbl_trip(id) ON DELETE CASCADE,
      shipment_id            INTEGER NOT NULL REFERENCES public.tbl_shipment(id) ON DELETE CASCADE,
      order_id               INTEGER NOT NULL REFERENCES public.tbl_transport_order(id) ON DELETE CASCADE,
      delivery_status        VARCHAR(30) DEFAULT 'DELIVERED',
      delivered_at           TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
      receiver_name          VARCHAR(120) NOT NULL,
      receiver_phone         VARCHAR(40),
      otp_or_signature_ref   VARCHAR(120),
      damage_reported        BOOLEAN DEFAULT FALSE,
      failure_reason         TEXT,
      remarks                TEXT,
      created_by             VARCHAR(120),
      created_at             TIMESTAMP WITH TIME ZONE DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS public.tbl_trip_incident (
      id               SERIAL PRIMARY KEY,
      incident_code    VARCHAR(30) NOT NULL UNIQUE,
      trip_id          INTEGER NOT NULL REFERENCES public.tbl_trip(id) ON DELETE CASCADE,
      incident_type    VARCHAR(50) NOT NULL,
      severity         VARCHAR(20) DEFAULT 'Medium',
      location         VARCHAR(150),
      description      TEXT NOT NULL,
      reported_at      TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
      resolution_notes TEXT,
      status           VARCHAR(30) DEFAULT 'OPEN',
      resolved_at      TIMESTAMP WITH TIME ZONE,
      reported_by      VARCHAR(120)
    );

    CREATE TABLE IF NOT EXISTS public.tbl_trip_delay (
      id            SERIAL PRIMARY KEY,
      delay_code    VARCHAR(30) NOT NULL UNIQUE,
      trip_id       INTEGER NOT NULL REFERENCES public.tbl_trip(id) ON DELETE CASCADE,
      delay_reason  VARCHAR(80) NOT NULL,
      delay_minutes INTEGER NOT NULL DEFAULT 30,
      impact_level  VARCHAR(20) DEFAULT 'Medium',
      revised_eta   TIMESTAMP WITH TIME ZONE,
      notes         TEXT,
      logged_by     VARCHAR(120),
      logged_at     TIMESTAMP WITH TIME ZONE DEFAULT NOW()
    );
  `);

  // Module 9: Vehicle Maintenance Management
  await pool.query(`
    CREATE TABLE IF NOT EXISTS public.tbl_service_provider_mst (
      id              SERIAL PRIMARY KEY,
      provider_code   VARCHAR(20) NOT NULL UNIQUE,
      provider_name   VARCHAR(150) NOT NULL,
      provider_type   VARCHAR(60) DEFAULT 'Authorized Workshop',
      supplier_id     INTEGER REFERENCES public.tbl_supplier_mst(id) ON DELETE SET NULL,
      city_id         INTEGER REFERENCES public.tbl_city_mst(id) ON DELETE SET NULL,
      contact_person  VARCHAR(120),
      phone           VARCHAR(40),
      email           VARCHAR(120),
      address         TEXT,
      is_active       BOOLEAN DEFAULT TRUE,
      created_at      TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
      updated_at      TIMESTAMP WITH TIME ZONE DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS public.tbl_maintenance_schedule (
      id                    SERIAL PRIMARY KEY,
      schedule_code         VARCHAR(30) NOT NULL UNIQUE,
      vehicle_id            INTEGER NOT NULL REFERENCES public.tbl_vehicle_mst(id) ON DELETE CASCADE,
      service_type          VARCHAR(80) NOT NULL,
      interval_km           INTEGER DEFAULT 10000,
      interval_days         INTEGER DEFAULT 180,
      last_service_date     DATE,
      last_service_odometer NUMERIC(12,2) DEFAULT 0,
      next_due_date         DATE,
      next_due_odometer     NUMERIC(12,2),
      service_provider_id   INTEGER REFERENCES public.tbl_service_provider_mst(id) ON DELETE SET NULL,
      is_active             BOOLEAN DEFAULT TRUE,
      created_at            TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
      updated_at            TIMESTAMP WITH TIME ZONE DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS public.tbl_maintenance_request (
      id                  SERIAL PRIMARY KEY,
      request_number      VARCHAR(30) NOT NULL UNIQUE,
      vehicle_id          INTEGER NOT NULL REFERENCES public.tbl_vehicle_mst(id) ON DELETE CASCADE,
      request_type        VARCHAR(40) DEFAULT 'Preventive',
      priority            VARCHAR(20) DEFAULT 'Medium',
      odometer_at_request NUMERIC(12,2) DEFAULT 0,
      issue_description   TEXT NOT NULL,
      estimated_cost      NUMERIC(12,2) DEFAULT 0,
      requested_by        VARCHAR(120),
      requested_date      DATE DEFAULT CURRENT_DATE,
      approval_status     VARCHAR(30) DEFAULT 'PENDING',
      status              VARCHAR(30) DEFAULT 'OPEN',
      created_at          TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
      updated_at          TIMESTAMP WITH TIME ZONE DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS public.tbl_maintenance_work_order (
      id                       SERIAL PRIMARY KEY,
      work_order_number        VARCHAR(30) NOT NULL UNIQUE,
      request_id               INTEGER REFERENCES public.tbl_maintenance_request(id) ON DELETE SET NULL,
      vehicle_id               INTEGER NOT NULL REFERENCES public.tbl_vehicle_mst(id) ON DELETE CASCADE,
      service_provider_id      INTEGER REFERENCES public.tbl_service_provider_mst(id) ON DELETE SET NULL,
      start_date               DATE DEFAULT CURRENT_DATE,
      expected_completion_date DATE,
      actual_completion_date   DATE,
      parts_cost               NUMERIC(12,2) DEFAULT 0,
      labor_cost               NUMERIC(12,2) DEFAULT 0,
      total_cost               NUMERIC(12,2) DEFAULT 0,
      work_performed           TEXT,
      odometer_out             NUMERIC(12,2),
      work_order_status        VARCHAR(30) DEFAULT 'OPEN',
      created_at               TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
      updated_at               TIMESTAMP WITH TIME ZONE DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS public.tbl_vehicle_inspection (
      id              SERIAL PRIMARY KEY,
      inspection_code VARCHAR(30) NOT NULL UNIQUE,
      vehicle_id      INTEGER NOT NULL REFERENCES public.tbl_vehicle_mst(id) ON DELETE CASCADE,
      trip_id         INTEGER REFERENCES public.tbl_trip(id) ON DELETE SET NULL,
      inspection_type VARCHAR(40) DEFAULT 'Pre-Trip',
      inspection_date DATE DEFAULT CURRENT_DATE,
      inspector_name  VARCHAR(120),
      odometer_reading NUMERIC(12,2),
      brakes_ok       BOOLEAN DEFAULT TRUE,
      tyres_ok        BOOLEAN DEFAULT TRUE,
      lights_ok       BOOLEAN DEFAULT TRUE,
      fluids_ok       BOOLEAN DEFAULT TRUE,
      overall_result  VARCHAR(30) DEFAULT 'PASS',
      remarks         TEXT,
      created_at      TIMESTAMP WITH TIME ZONE DEFAULT NOW()
    );
  `);

  // Module 10: Fuel & Expense Management
  await pool.query(`
    CREATE TABLE IF NOT EXISTS public.tbl_fuel_card_mst (
      id            SERIAL PRIMARY KEY,
      card_code     VARCHAR(20) NOT NULL UNIQUE,
      card_number   VARCHAR(50) NOT NULL UNIQUE,
      provider_name VARCHAR(100) NOT NULL,
      vehicle_id    INTEGER REFERENCES public.tbl_vehicle_mst(id) ON DELETE SET NULL,
      branch_id     INTEGER REFERENCES public.tbl_branch_mst(id) ON DELETE SET NULL,
      supplier_id   INTEGER REFERENCES public.tbl_supplier_mst(id) ON DELETE SET NULL,
      monthly_limit NUMERIC(12,2) DEFAULT 50000,
      expiry_date   DATE,
      card_status   VARCHAR(30) DEFAULT 'Active',
      is_active     BOOLEAN DEFAULT TRUE,
      created_at    TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
      updated_at    TIMESTAMP WITH TIME ZONE DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS public.tbl_fuel_entry (
      id                SERIAL PRIMARY KEY,
      entry_number      VARCHAR(30) NOT NULL UNIQUE,
      vehicle_id        INTEGER REFERENCES public.tbl_vehicle_mst(id) ON DELETE SET NULL,
      vendor_vehicle_id INTEGER REFERENCES public.tbl_vendor_vehicle_mst(id) ON DELETE SET NULL,
      trip_id           INTEGER REFERENCES public.tbl_trip(id) ON DELETE SET NULL,
      fuel_card_id      INTEGER REFERENCES public.tbl_fuel_card_mst(id) ON DELETE SET NULL,
      fuel_type_id      INTEGER REFERENCES public.tbl_fuel_type_mst(id) ON DELETE SET NULL,
      supplier_id       INTEGER REFERENCES public.tbl_supplier_mst(id) ON DELETE SET NULL,
      fill_date         DATE DEFAULT CURRENT_DATE,
      quantity_litres   NUMERIC(10,2) NOT NULL,
      rate_per_litre    NUMERIC(10,2) NOT NULL,
      total_amount      NUMERIC(12,2) NOT NULL,
      odometer_reading  NUMERIC(12,2) DEFAULT 0,
      previous_odometer NUMERIC(12,2) DEFAULT 0,
      distance_covered  NUMERIC(10,2) DEFAULT 0,
      mileage_kmpl      NUMERIC(8,2) DEFAULT 0,
      payment_mode      VARCHAR(30) DEFAULT 'Fuel Card',
      receipt_number    VARCHAR(60),
      remarks           TEXT,
      created_by        VARCHAR(120),
      created_at        TIMESTAMP WITH TIME ZONE DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS public.tbl_driver_advance (
      id                 SERIAL PRIMARY KEY,
      advance_number     VARCHAR(30) NOT NULL UNIQUE,
      trip_id            INTEGER REFERENCES public.tbl_trip(id) ON DELETE SET NULL,
      driver_source      VARCHAR(20) DEFAULT 'INTERNAL',
      employee_id        INTEGER REFERENCES public.tbl_employee_master(id) ON DELETE SET NULL,
      external_driver_id INTEGER REFERENCES public.tbl_external_driver_mst(id) ON DELETE SET NULL,
      advance_date       DATE DEFAULT CURRENT_DATE,
      amount             NUMERIC(12,2) NOT NULL,
      payment_mode       VARCHAR(30) DEFAULT 'UPI / Bank',
      settled_amount     NUMERIC(12,2) DEFAULT 0,
      status             VARCHAR(30) DEFAULT 'ISSUED',
      remarks            TEXT,
      created_by         VARCHAR(120),
      created_at         TIMESTAMP WITH TIME ZONE DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS public.tbl_trip_expense (
      id                SERIAL PRIMARY KEY,
      expense_number    VARCHAR(30) NOT NULL UNIQUE,
      trip_id           INTEGER REFERENCES public.tbl_trip(id) ON DELETE SET NULL,
      vehicle_id        INTEGER REFERENCES public.tbl_vehicle_mst(id) ON DELETE SET NULL,
      expense_category  VARCHAR(40) NOT NULL,
      expense_date      DATE DEFAULT CURRENT_DATE,
      amount            NUMERIC(12,2) NOT NULL,
      location_or_plaza VARCHAR(120),
      receipt_reference VARCHAR(80),
      paid_by           VARCHAR(30) DEFAULT 'DRIVER_ADVANCE',
      approval_status   VARCHAR(30) DEFAULT 'PENDING',
      approved_by       VARCHAR(120),
      approved_at       TIMESTAMP WITH TIME ZONE,
      remarks           TEXT,
      created_by        VARCHAR(120),
      created_at        TIMESTAMP WITH TIME ZONE DEFAULT NOW()
    );
  `);

  // Module 12: Notifications & Alerts
  await pool.query(`
    CREATE TABLE IF NOT EXISTS public.tbl_alert_notification (
      id             SERIAL PRIMARY KEY,
      alert_code     VARCHAR(40) NOT NULL UNIQUE,
      alert_category VARCHAR(50) NOT NULL,
      severity       VARCHAR(20) DEFAULT 'WARNING',
      title          VARCHAR(200) NOT NULL,
      message        TEXT NOT NULL,
      entity_type    VARCHAR(50),
      entity_id      VARCHAR(50),
      is_read        BOOLEAN DEFAULT FALSE,
      is_resolved    BOOLEAN DEFAULT FALSE,
      resolved_by    VARCHAR(120),
      resolved_at    TIMESTAMP WITH TIME ZONE,
      created_at     TIMESTAMP WITH TIME ZONE DEFAULT NOW()
    );
  `);

  console.log('✓ All physical tables created.');

  // ==========================================================================
  // 2. SEED SAMPLE DATA ACROSS ALL MODULES
  // ==========================================================================
  console.log('\n--- 2. Seeding Reference & Operational Sample Data ---');

  const countryRes = await pool.query(`SELECT id FROM tbl_country_mst LIMIT 1`);
  const stateRes = await pool.query(`SELECT id FROM tbl_state_mst LIMIT 1`);
  const cityRes = await pool.query(`SELECT id FROM tbl_city_mst ORDER BY id ASC LIMIT 3`);
  const regionRes = await pool.query(`SELECT id FROM tbl_region_mst LIMIT 1`);
  const branchRes = await pool.query(`SELECT id FROM tbl_branch_mst ORDER BY id ASC LIMIT 2`);
  const vTypeRes = await pool.query(`SELECT id FROM tbl_vehicle_type_mst ORDER BY id ASC LIMIT 2`);
  const makeRes = await pool.query(`SELECT id FROM tbl_vehicle_make_mst ORDER BY id ASC LIMIT 2`);
  const modelRes = await pool.query(`SELECT id FROM tbl_vehicle_model_mst ORDER BY id ASC LIMIT 2`);
  const fuelRes = await pool.query(`SELECT id FROM tbl_fuel_type_mst LIMIT 1`);
  const docTypeRes = await pool.query(`SELECT id FROM tbl_document_type_mst LIMIT 1`);
  const empRes = await pool.query(`SELECT id, first_name, last_name FROM tbl_employee_master ORDER BY id ASC`);
  const vehRes = await pool.query(`SELECT id, vehicle_number, current_odometer FROM tbl_vehicle_mst WHERE is_active = TRUE ORDER BY id ASC`);

  const countryId = countryRes.rows[0]?.id || null;
  const stateId = stateRes.rows[0]?.id || null;
  const city1 = cityRes.rows[0]?.id || null;
  const city2 = cityRes.rows[1]?.id || city1;
  const regionId = regionRes.rows[0]?.id || null;
  const branch1 = branchRes.rows[0]?.id || null;
  const branch2 = branchRes.rows[1]?.id || branch1;
  const vType1 = vTypeRes.rows[0]?.id || 1;
  const vType2 = vTypeRes.rows[1]?.id || vType1;
  const make1 = makeRes.rows[0]?.id || null;
  const model1 = modelRes.rows[0]?.id || null;
  const fuel1 = fuelRes.rows[0]?.id || null;
  const docType1 = docTypeRes.rows[0]?.id || 1;
  const driverEmpId = empRes.rows[2]?.id || empRes.rows[0]?.id || 1;
  const mgrEmpId = empRes.rows[0]?.id || 1;
  const veh1 = vehRes.rows[0]?.id || 1;
  const veh2 = vehRes.rows[1]?.id || veh1;
  const veh3 = vehRes.rows[2]?.id || veh1;

  // Customers
  await pool.query(`
    INSERT INTO tbl_customer_mst (customer_code, customer_name, customer_type, gst_tax_id, credit_limit, payment_terms, email, phone, country_id, state_id, city_id, region_id, branch_id, address)
    VALUES
      ('CUS001', 'Malabar Retail Logistics Ltd', 'Enterprise', '32AABCM1234F1Z5', 1500000, 'Net 30', 'dispatch@malabarretail.in', '+91 484 2345001', $1, $2, $3, $4, $5, 'NH 66 Logistics Corridor, Kochi'),
      ('CUS002', 'Cochin Agro Exports Pvt Ltd', 'Enterprise', '32AACCA5512G1Z2', 850000, 'Net 15', 'logistics@cochinagro.com', '+91 484 2788900', $1, $2, $3, $4, $5, 'Willingdon Island Port Zone, Kochi'),
      ('CUS003', 'Deccan Pharma Distributors', '3PL', '29AABCD9087H1Z9', 2200000, 'Net 45', 'coldchain@deccanpharma.in', '+91 80 41239900', $1, $2, $6, $4, $5, 'Peenya Industrial Area, Bengaluru')
    ON CONFLICT (customer_code) DO NOTHING;
  `, [countryId, stateId, city1, regionId, branch1, city2]);

  const cust1Res = await pool.query(`SELECT id FROM tbl_customer_mst WHERE customer_code = 'CUS001'`);
  const cust2Res = await pool.query(`SELECT id FROM tbl_customer_mst WHERE customer_code = 'CUS002'`);
  const cust1 = cust1Res.rows[0]?.id;
  const cust2 = cust2Res.rows[0]?.id;

  // Customer Locations
  if (cust1 && cust2) {
    await pool.query(`
      INSERT INTO tbl_customer_location_mst (location_code, customer_id, location_name, location_type, state_id, city_id, address, pin_code, contact_phone, operating_hours)
      VALUES
        ('CLOC001', $1, 'Malabar Central DC - Kalamassery', 'Pickup Point', $3, $4, 'Plot 12, HMT Industrial Estate, Kalamassery', '683104', '+91 98470 55101', '06:00 - 22:00'),
        ('CLOC002', $1, 'Malabar Hub - Coimbatore', 'Delivery Warehouse', $3, $5, 'Avinashi Bypass Road, Neelambur', '641062', '+91 98422 55102', '24x7'),
        ('CLOC003', $2, 'Cochin Port Cold Storage Terminal', 'Plant', $3, $4, 'Berth 4 Road, Willingdon Island', '682003', '+91 98470 77103', '07:00 - 21:00')
      ON CONFLICT (location_code) DO NOTHING;
    `, [cust1, cust2, stateId, city1, city2]);
  }

  const loc1Res = await pool.query(`SELECT id FROM tbl_customer_location_mst WHERE location_code = 'CLOC001'`);
  const loc2Res = await pool.query(`SELECT id FROM tbl_customer_location_mst WHERE location_code = 'CLOC002'`);
  const loc1 = loc1Res.rows[0]?.id;
  const loc2 = loc2Res.rows[0]?.id;

  if (cust1 && loc1) {
    await pool.query(`
      INSERT INTO tbl_customer_contact_mst (contact_code, customer_id, location_id, contact_name, designation, department, email, phone, is_primary)
      VALUES
        ('CCON001', $1, $2, 'Arvind Menon', 'Supply Chain Head', 'Logistics', 'arvind.menon@malabarretail.in', '+91 98470 88001', true),
        ('CCON002', $1, $3, 'Deepak Nair', 'Warehouse Supervisor', 'Operations', 'deepak.nair@malabarretail.in', '+91 98470 88002', false)
      ON CONFLICT (contact_code) DO NOTHING;
    `, [cust1, loc1, loc2 || loc1]);
  }

  // Vendors / Transporters & Suppliers
  await pool.query(`
    INSERT INTO tbl_vendor_mst (vendor_code, vendor_name, vendor_type, gst_number, contract_start_date, contract_end_date, payment_terms, rating, contact_person, phone, email, state_id, city_id, region_id, address)
    VALUES
      ('VND001', 'Southern Star Roadlines', 'Transporter', '32AABCS4411K1Z1', '2026-01-01', '2027-12-31', 'Net 30', 4.7, 'Ramesh Pillai', '+91 98471 33445', 'ops@southernstar.in', $1, $2, $3, 'Edappally Bypass, Kochi'),
      ('VND002', 'Kaveri Freight Carriers', 'Fleet Partner', '33AACKF7721M1Z4', '2026-03-01', '2027-02-28', 'Net 15', 4.4, 'Karthik Subramanian', '+91 98422 99110', 'dispatch@kaverifreight.com', $1, $4, $3, 'Salem Main Road, Coimbatore')
    ON CONFLICT (vendor_code) DO NOTHING;
  `, [stateId, city1, regionId, city2]);

  await pool.query(`
    INSERT INTO tbl_supplier_mst (supplier_code, supplier_name, supplier_category, gst_number, contact_person, phone, email, state_id, city_id, payment_terms, address)
    VALUES
      ('SUP001', 'IndianOil Fleet Fuel Hub - Aluva', 'Fuel Station', '32AAACI1122N1Z8', 'Biju Thomas', '+91 98472 11009', 'aluva@ioclpartner.in', $1, $2, 'Monthly Credit', 'NH 544 Highway Junction, Aluva'),
      ('SUP002', 'Kerala Commercial Spares & Tyres', 'Spare Parts', '32AABCK8833P1Z2', 'Santhosh Kumar', '+91 98473 22008', 'sales@keralaspares.in', $1, $2, 'Net 30', 'Kalamassery Auto Cluster, Kochi')
    ON CONFLICT (supplier_code) DO NOTHING;
  `, [stateId, city1]);

  const vnd1Res = await pool.query(`SELECT id FROM tbl_vendor_mst WHERE vendor_code = 'VND001'`);
  const vnd1 = vnd1Res.rows[0]?.id;
  const sup1Res = await pool.query(`SELECT id FROM tbl_supplier_mst WHERE supplier_code = 'SUP001'`);
  const sup1 = sup1Res.rows[0]?.id;

  // Licence Types
  await pool.query(`
    INSERT INTO tbl_licence_type_mst (licence_code, licence_name, vehicle_class, validity_years, description)
    VALUES
      ('LIC001', 'HGMV (Heavy Goods Motor Vehicle)', 'Heavy Multi-Axle & Trailers', 5, 'Valid for all commercial trucks >12T GVW'),
      ('LIC002', 'TRANS (Commercial Transport Badge)', 'Commercial Passenger & Goods', 5, 'Mandatory commercial transport endorsement'),
      ('LIC003', 'LMV-TR (Light Commercial Vehicle)', 'Vans & Pickups <7.5T', 5, 'Urban delivery vans and pickups'),
      ('LIC004', 'HAZMAT Endorsement', 'Hazardous Chemical & Fuel Tankers', 3, 'Special dangerous goods transport certification')
    ON CONFLICT (licence_code) DO NOTHING;
  `);
  const lic1Res = await pool.query(`SELECT id FROM tbl_licence_type_mst WHERE licence_code = 'LIC001'`);
  const lic1 = lic1Res.rows[0]?.id || 1;

  // Vendor Vehicles & External Drivers
  if (vnd1) {
    await pool.query(`
      INSERT INTO tbl_vendor_vehicle_mst (vendor_vehicle_code, vendor_id, vehicle_number, vehicle_type_id, make_id, model_id, fuel_type_id, load_capacity_tons, volume_capacity_cft, insurance_expiry_date, fitness_expiry_date, permit_expiry_date, rate_per_km, availability_status)
      VALUES
        ('VVEH001', $1, 'TN-38-BZ-4411', $2, $3, $4, $5, 22.0, 1650.0, '2027-06-30', '2027-08-15', '2028-01-31', 42.50, 'AVAILABLE'),
        ('VVEH002', $1, 'KL-07-TY-8822', $6, $3, $4, $5, 14.0, 1100.0, '2026-12-25', '2027-04-10', '2027-09-20', 34.00, 'AVAILABLE')
      ON CONFLICT (vendor_vehicle_code) DO NOTHING;
    `, [vnd1, vType1, make1, model1, fuel1, vType2]);

    await pool.query(`
      INSERT INTO tbl_external_driver_mst (driver_code, vendor_id, driver_name, phone, licence_number, licence_type_id, licence_expiry_date, aadhaar_id_number, address, availability_status, rating)
      VALUES
        ('EDRV001', $1, 'Senthil Murugan', '+91 98422 44001', 'TN38-20180044112', $2, '2028-05-15', 'XXXX-XXXX-4411', 'Gandhipuram, Coimbatore', 'AVAILABLE', 4.7),
        ('EDRV002', $1, 'Prakash Krishnan', '+91 98470 66002', 'KL07-20160098123', $2, '2026-12-28', 'XXXX-XXXX-6602', 'Aluva, Ernakulam', 'AVAILABLE', 4.3)
      ON CONFLICT (driver_code) DO NOTHING;
    `, [vnd1, lic1]);
  }

  // Routes
  await pool.query(`
    INSERT INTO tbl_route_type_mst (type_code, type_name, description)
    VALUES
      ('RTY001', 'Express Trunk Line', 'Long-haul inter-city express freight highway route'),
      ('RTY002', 'Regional Hub-to-Spoke', 'Intra-state depot to city distribution route'),
      ('RTY003', 'Urban Milk-Run', 'Multi-stop city delivery loop')
    ON CONFLICT (type_code) DO NOTHING;
  `);
  const rty1Res = await pool.query(`SELECT id FROM tbl_route_type_mst WHERE type_code = 'RTY001'`);
  const rty1 = rty1Res.rows[0]?.id;

  await pool.query(`
    INSERT INTO tbl_route_mst (route_code, route_name, route_type_id, region_id, origin_branch_id, origin_city_id, destination_city_id, total_distance_km, estimated_duration_hrs, estimated_toll_amount)
    VALUES
      ('RTE001', 'Kochi Depot -> Coimbatore NH544 Corridor', $1, $2, $3, $4, $5, 195.0, 5.5, 850.00),
      ('RTE002', 'Kochi -> Bengaluru Express Trunk', $1, $2, $3, $4, $5, 540.0, 12.0, 2150.00)
    ON CONFLICT (route_code) DO NOTHING;
  `, [rty1, regionId, branch1, city1, city2]);

  const rte1Res = await pool.query(`SELECT id FROM tbl_route_mst WHERE route_code = 'RTE001'`);
  const rte1 = rte1Res.rows[0]?.id;

  if (rte1) {
    await pool.query(`
      INSERT INTO tbl_route_stop_mst (stop_code, route_id, stop_sequence, stop_name, city_id, customer_location_id, distance_from_origin_km, est_arrival_offset_mins, halt_duration_mins)
      VALUES
        ('RST001', $1, 1, 'Kalamassery Hub Loading Bay', $2, $3, 0, 0, 45),
        ('RST002', $1, 2, 'Thrissur Highway Transit Point', $2, NULL, 75, 120, 20),
        ('RST003', $1, 3, 'Walayar Commercial Checkpost', $4, NULL, 165, 270, 30),
        ('RST004', $1, 4, 'Coimbatore Neelambur DC', $4, $5, 195, 330, 60)
      ON CONFLICT (stop_code) DO NOTHING;
    `, [rte1, city1, loc1 || null, city2, loc2 || null]);

    await pool.query(`
      INSERT INTO tbl_route_schedule_mst (schedule_code, route_id, vehicle_type_id, frequency, departure_time, arrival_time, operating_days)
      VALUES ('RSC001', $1, $2, 'Daily', '06:00', '11:30', 'Mon,Tue,Wed,Thu,Fri,Sat')
      ON CONFLICT (schedule_code) DO NOTHING;
    `, [rte1, vType1]);

    await pool.query(`
      INSERT INTO tbl_route_distance_config (config_code, route_id, origin_city_id, destination_city_id, distance_km, standard_transit_hrs, fuel_norm_kmpl, standard_toll_cost)
      VALUES ('RDC001', $1, $2, $3, 195.0, 5.5, 4.2, 850.00)
      ON CONFLICT (config_code) DO NOTHING;
    `, [rte1, city1, city2]);

    await pool.query(`
      INSERT INTO tbl_restricted_route_mst (restriction_code, route_id, vehicle_type_id, restriction_type, restricted_start_time, restricted_end_time, max_weight_tons, max_height_meters, reason)
      VALUES ('RRS001', $1, $2, 'Daytime Heavy Vehicle Curfew', '08:00', '20:00', 25.0, 4.2, 'Municipal peak-hour heavy freight restriction inside Thrissur bypass')
      ON CONFLICT (restriction_code) DO NOTHING;
    `, [rte1, vType1]);
  }

  // Driver Licences, Docs, Availability, Performance (including an expiring licence for alerts!)
  await pool.query(`
    INSERT INTO tbl_driver_licence_mst (record_code, driver_source, employee_id, licence_type_id, licence_number, issue_date, expiry_date, issuing_rto, badge_number)
    VALUES
      ('DLIC001', 'INTERNAL', $1, $2, 'KL07-20190011223', '2019-06-15', '2026-12-26', 'RTO Ernakulam', 'BDG-KL07-8812')
    ON CONFLICT (record_code) DO NOTHING;
  `, [driverEmpId, lic1]);

  await pool.query(`
    INSERT INTO tbl_driver_document_mst (doc_code, driver_source, employee_id, document_type_id, document_number, issue_date, expiry_date, verification_status, remarks)
    VALUES
      ('DDOC001', 'INTERNAL', $1, $2, 'MED-KL-2026-441', '2026-01-10', '2027-01-09', 'Verified', 'Annual vision and fitness medical clearance')
    ON CONFLICT (doc_code) DO NOTHING;
  `, [driverEmpId, docType1]);

  const availCheck = await pool.query(`SELECT id FROM tbl_driver_availability_mst WHERE driver_source='INTERNAL' AND employee_id=$1`, [driverEmpId]);
  if (availCheck.rows.length === 0) {
    await pool.query(`
      INSERT INTO tbl_driver_availability_mst (driver_source, employee_id, availability_status, current_branch_id, remarks)
      VALUES ('INTERNAL', $1, 'AVAILABLE', $2, 'Ready for dispatch from Kochi Depot');
    `, [driverEmpId, branch1]);
  }

  const extDrv1Res = await pool.query(`SELECT id FROM tbl_external_driver_mst WHERE driver_code = 'EDRV001'`);
  const extDrv1 = extDrv1Res.rows[0]?.id;

  // Update a vehicle doc to expire within 15 days so Alerts module immediately detects a live expiring vehicle doc!
  await pool.query(`
    UPDATE tbl_vehicle_mst SET insurance_expiry_date = CURRENT_DATE + INTERVAL '12 days'
    WHERE id = $1;
  `, [veh1]);

  // Cargo Types & UOM
  await pool.query(`
    INSERT INTO tbl_cargo_type_mst (cargo_code, cargo_name, handling_category, requires_temperature_control, is_hazardous, description)
    VALUES
      ('CRG001', 'FMCG & Packaged Goods', 'Standard Dry', false, false, 'Carton boxes, palletized retail merchandise'),
      ('CRG002', 'Cold-Chain Pharmaceuticals', 'Temperature Controlled', true, false, '2C - 8C refrigerated pharma cargo'),
      ('CRG003', 'Industrial Machinery & Auto Parts', 'Heavy Engineering', false, false, 'Crated spare parts and heavy components'),
      ('CRG004', 'Chemicals & Lubricants', 'HAZMAT', false, true, 'Sealed industrial drums requiring hazmat clearance')
    ON CONFLICT (cargo_code) DO NOTHING;
  `);

  await pool.query(`
    INSERT INTO tbl_uom_mst (uom_code, uom_name, uom_category, description)
    VALUES
      ('UOM001', 'Metric Ton (MT)', 'Weight', '1,000 Kilograms'),
      ('UOM002', 'Kilogram (KG)', 'Weight', 'Standard weight unit'),
      ('UOM003', 'Pallet', 'Packaging', 'Standard euro/industrial pallet'),
      ('UOM004', 'Cubic Feet (CFT)', 'Volume', 'Cargo space volume unit'),
      ('UOM005', 'Box / Carton', 'Packaging', 'Individual sealed box')
    ON CONFLICT (uom_code) DO NOTHING;
  `);

  const crg1Res = await pool.query(`SELECT id FROM tbl_cargo_type_mst WHERE cargo_code = 'CRG001'`);
  const uom1Res = await pool.query(`SELECT id FROM tbl_uom_mst WHERE uom_code = 'UOM001'`);
  const crg1 = crg1Res.rows[0]?.id;
  const uom1 = uom1Res.rows[0]?.id;

  // Approval Levels, Workflow Config, Assignment
  await pool.query(`
    INSERT INTO tbl_approval_level_mst (level_code, level_name, level_order, description)
    VALUES
      ('APL001', 'L1 - Dispatch Supervisor', 1, 'Initial operational check for route & capacity'),
      ('APL002', 'L2 - Fleet / Branch Manager', 2, 'Branch-level approval for trips, maintenance & advances'),
      ('APL003', 'L3 - Finance & Operations Head', 3, 'High-value expense & major work order sign-off')
    ON CONFLICT (level_code) DO NOTHING;
  `);
  const apl2Res = await pool.query(`SELECT id FROM tbl_approval_level_mst WHERE level_code = 'APL002'`);
  const apl2 = apl2Res.rows[0]?.id;

  await pool.query(`
    INSERT INTO tbl_approval_workflow_config (workflow_code, module_type, workflow_name, branch_id, min_amount, max_amount, total_levels, auto_approve_below_amount)
    VALUES
      ('WF-TRIP-01', 'TRIP', 'Standard Trip Approval Workflow', $1, 0, 500000, 1, 0),
      ('WF-MAINT-01', 'MAINTENANCE', 'Maintenance Work Order Approval', $1, 0, 250000, 1, 2000),
      ('WF-EXP-01', 'EXPENSE', 'Trip Expense Claim Approval', $1, 0, 100000, 1, 500)
    ON CONFLICT (workflow_code) DO NOTHING;
  `, [branch1]);

  const wfTripRes = await pool.query(`SELECT id FROM tbl_approval_workflow_config WHERE workflow_code = 'WF-TRIP-01'`);
  const wfTrip = wfTripRes.rows[0]?.id;
  if (wfTrip && apl2) {
    const assCheck = await pool.query(`SELECT id FROM tbl_approval_assignment WHERE workflow_id = $1`, [wfTrip]);
    if (assCheck.rows.length === 0) {
      await pool.query(`
        INSERT INTO tbl_approval_assignment (workflow_id, level_id, approver_type, role_code, employee_id, sla_hours)
        VALUES ($1, $2, 'ROLE', 'ADMIN', $3, 12);
      `, [wfTrip, apl2, mgrEmpId]);
    }
  }

  // Orders & Shipments
  if (cust1 && cust2) {
    await pool.query(`
      INSERT INTO tbl_transport_order (order_number, order_date, customer_id, pickup_location_id, delivery_location_id, origin_city_id, destination_city_id, allocated_branch_id, allocated_region_id, service_mode, priority, requested_pickup_date, requested_delivery_date, total_weight, total_volume, quoted_freight_amount, order_status, created_by)
      VALUES
        ('ORD-2026-001', CURRENT_DATE - INTERVAL '2 days', $1, $2, $3, $4, $5, $6, $7, 'OWN_FLEET', 'High', NOW() - INTERVAL '1 day', NOW() + INTERVAL '1 day', 14.5, 920.0, 28500.00, 'IN_TRANSIT', 'admin@client001.com'),
        ('ORD-2026-002', CURRENT_DATE, $1, $2, $3, $4, $5, $6, $7, 'OWN_FLEET', 'Normal', NOW() + INTERVAL '2 hours', NOW() + INTERVAL '2 days', 9.0, 610.0, 19200.00, 'SCHEDULED', 'admin@client001.com'),
        ('ORD-2026-003', CURRENT_DATE, $8, $2, $3, $4, $5, $6, $7, 'TRANSPORTER', 'Urgent', NOW() + INTERVAL '4 hours', NOW() + INTERVAL '1 day', 18.0, 1400.0, 36000.00, 'ALLOCATED', 'admin@client001.com')
      ON CONFLICT (order_number) DO NOTHING;
    `, [cust1, loc1 || null, loc2 || null, city1, city2, branch1, regionId, cust2]);
  }

  const ord1Res = await pool.query(`SELECT id FROM tbl_transport_order WHERE order_number = 'ORD-2026-001'`);
  const ord2Res = await pool.query(`SELECT id FROM tbl_transport_order WHERE order_number = 'ORD-2026-002'`);
  const ord3Res = await pool.query(`SELECT id FROM tbl_transport_order WHERE order_number = 'ORD-2026-003'`);
  const ord1 = ord1Res.rows[0]?.id;
  const ord2 = ord2Res.rows[0]?.id;
  const ord3 = ord3Res.rows[0]?.id;

  // Trips (1 Active/In-Transit Company Trip, 1 Pending Approval Company Trip, 1 Completed Trip)
  await pool.query(`
    INSERT INTO tbl_trip (trip_number, trip_date, branch_id, region_id, route_id, ownership_mode, vehicle_id, driver_source, internal_driver_id, planned_start_at, planned_end_at, actual_start_at, planned_distance_km, start_odometer, total_load_tons, total_volume_cft, trip_status, approval_status, remarks, created_by)
    VALUES
      ('TRP-2026-001', CURRENT_DATE - INTERVAL '1 day', $1, $2, $3, 'COMPANY', $4, 'INTERNAL', $5, NOW() - INTERVAL '6 hours', NOW() + INTERVAL '1 hour', NOW() - INTERVAL '5 hours', 195.0, 45200, 14.5, 920.0, 'IN_TRANSIT', 'APPROVED', 'Express Kochi-Coimbatore palletized consignment', 'admin@client001.com'),
      ('TRP-2026-002', CURRENT_DATE, $1, $2, $3, 'COMPANY', $6, 'INTERNAL', $5, NOW() + INTERVAL '3 hours', NOW() + INTERVAL '9 hours', NULL, 195.0, 6500, 9.0, 610.0, 'PENDING_APPROVAL', 'PENDING', 'Scheduled replenishment load awaiting manager sign-off', 'admin@client001.com')
    ON CONFLICT (trip_number) DO NOTHING;
  `, [branch1, regionId, rte1 || null, veh1, driverEmpId, veh2]);

  const trp1Res = await pool.query(`SELECT id FROM tbl_trip WHERE trip_number = 'TRP-2026-001'`);
  const trp2Res = await pool.query(`SELECT id FROM tbl_trip WHERE trip_number = 'TRP-2026-002'`);
  const trp1 = trp1Res.rows[0]?.id;
  const trp2 = trp2Res.rows[0]?.id;

  if (ord1 && ord2 && ord3 && crg1 && uom1) {
    await pool.query(`
      INSERT INTO tbl_shipment (shipment_number, order_id, cargo_type_id, uom_id, item_description, quantity, weight_tons, volume_cft, package_count, pickup_scheduled_at, delivery_scheduled_at, shipment_status, trip_id)
      VALUES
        ('SHP-2026-001', $1, $4, $5, 'Palletized Consumer Electronics & Appliances', 24, 14.5, 920.0, 24, NOW() - INTERVAL '5 hours', NOW() + INTERVAL '1 hour', 'IN_TRANSIT', $6),
        ('SHP-2026-002', $2, $4, $5, 'Packaged Grocery & Retail Cartons', 180, 9.0, 610.0, 180, NOW() + INTERVAL '3 hours', NOW() + INTERVAL '9 hours', 'PLANNED', $7),
        ('SHP-2026-003', $3, $4, $5, 'Export Spices & Agricultural Produce Bulk Sacks', 360, 18.0, 1400.0, 360, NOW() + INTERVAL '4 hours', NOW() + INTERVAL '1 day', 'PENDING', NULL)
      ON CONFLICT (shipment_number) DO NOTHING;
    `, [ord1, ord2, ord3, crg1, uom1, trp1 || null, trp2 || null]);
  }

  // Pending Approval Request for TRP-2026-002
  if (trp2) {
    await pool.query(`
      INSERT INTO tbl_approval_request (request_number, workflow_id, module_type, entity_id, entity_code, current_level_order, requested_by, amount, summary, status)
      VALUES ('APR-2026-001', $1, 'TRIP', $2, 'TRP-2026-002', 1, 'admin@client001.com', 19200.00, 'Trip approval for TRP-2026-002 (Kochi -> Coimbatore, 9.0 MT)', 'PENDING')
      ON CONFLICT (request_number) DO NOTHING;
    `, [wfTrip || null, trp2]);
  }

  // Dispatch, Tracking, Delay & Incident for TRP-2026-001
  if (trp1) {
    await pool.query(`
      INSERT INTO tbl_dispatch_record (dispatch_number, trip_id, dispatch_planned_at, dispatched_at, dispatched_by, branch_id, doc_check_passed, licence_check_passed, vehicle_checklist_notes, seal_number, dispatch_status)
      VALUES ('DSP-2026-001', $1, NOW() - INTERVAL '6 hours', NOW() - INTERVAL '5 hours', 'admin@client001.com', $2, true, true, 'All tyres, brakes, RC & insurance verified', 'SEAL-88412', 'CONFIRMED')
      ON CONFLICT (dispatch_number) DO NOTHING;
    `, [trp1, branch1]);

    const stopCheck = await pool.query(`SELECT id FROM tbl_trip_stop_log WHERE trip_id = $1`, [trp1]);
    if (stopCheck.rows.length === 0) {
      await pool.query(`
        INSERT INTO tbl_trip_stop_log (trip_id, stop_sequence, stop_name, city_id, planned_arrival, actual_arrival, actual_departure, odometer_at_stop, stop_status, remarks)
        VALUES
          ($1, 1, 'Kalamassery Hub Loading Bay', $2, NOW() - INTERVAL '5 hours', NOW() - INTERVAL '5 hours', NOW() - INTERVAL '4 hours 30 minutes', 45200, 'DEPARTED', 'Loaded 24 pallets, seal verified'),
          ($1, 2, 'Thrissur Highway Transit Point', $2, NOW() - INTERVAL '3 hours', NOW() - INTERVAL '2 hours 40 minutes', NOW() - INTERVAL '2 hours 20 minutes', 45275, 'DEPARTED', 'Routine check completed'),
          ($1, 3, 'Coimbatore Neelambur DC', $3, NOW() + INTERVAL '1 hour', NULL, NULL, NULL, 'PENDING', 'En route')
      `, [trp1, city1, city2]);
    }

    await pool.query(`
      INSERT INTO tbl_trip_delay (delay_code, trip_id, delay_reason, delay_minutes, impact_level, revised_eta, notes, logged_by)
      VALUES ('DLY-2026-001', $1, 'Traffic', 45, 'Medium', NOW() + INTERVAL '1 hour 45 minutes', 'Congestion near Palakkad bypass roadworks', 'admin@client001.com')
      ON CONFLICT (delay_code) DO NOTHING;
    `, [trp1]);

    // Seed Performance Log
    const perfCheck = await pool.query(`SELECT id FROM tbl_driver_performance_log WHERE trip_id = $1`, [trp1]);
    if (perfCheck.rows.length === 0) {
      await pool.query(`
        INSERT INTO tbl_driver_performance_log (driver_source, employee_id, trip_id, on_time_score, safety_score, fuel_efficiency_score, customer_rating, incidents_count, delays_count, remarks)
        VALUES ('INTERNAL', $1, $2, 92.5, 99.0, 94.0, 4.8, 0, 1, 'Consistent safe highway driving despite bypass congestion');
      `, [driverEmpId, trp1]);
    }
  }

  // Maintenance & Service Providers
  await pool.query(`
    INSERT INTO tbl_service_provider_mst (provider_code, provider_name, provider_type, supplier_id, city_id, contact_person, phone, email, address)
    VALUES
      ('SRV001', 'Tata Authorized Fleet Care - Kalamassery', 'OEM Service Center', $1, $2, 'Vineeth George', '+91 484 2551100', 'service@tatafleetkochi.in', 'NH 544 Kalamassery, Kochi'),
      ('SRV002', 'Highway Express Breakdown & Tyre Care', 'Roadside Assistance', $1, $2, 'Manoj Kumar', '+91 98470 33112', 'sos@highwaytyrecare.in', 'Palarivattom Bypass, Kochi')
    ON CONFLICT (provider_code) DO NOTHING;
  `, [sup1 || null, city1]);

  const srv1Res = await pool.query(`SELECT id FROM tbl_service_provider_mst WHERE provider_code = 'SRV001'`);
  const srv1 = srv1Res.rows[0]?.id;

  await pool.query(`
    INSERT INTO tbl_maintenance_schedule (schedule_code, vehicle_id, service_type, interval_km, interval_days, last_service_date, last_service_odometer, next_due_date, next_due_odometer, service_provider_id)
    VALUES
      ('MSCH001', $1, '20,000 KM Preventive Service & Oil Change', 20000, 180, CURRENT_DATE - INTERVAL '170 days', 26000, CURRENT_DATE + INTERVAL '10 days', 46000, $2)
    ON CONFLICT (schedule_code) DO NOTHING;
  `, [veh1, srv1 || null]);

  await pool.query(`
    INSERT INTO tbl_maintenance_request (request_number, vehicle_id, request_type, priority, odometer_at_request, issue_description, estimated_cost, requested_by, approval_status, status)
    VALUES
      ('MREQ-2026-001', $1, 'Preventive', 'High', 18900, '20,000km scheduled service, brake pad inspection & hub greasing', 14500.00, 'admin@client001.com', 'APPROVED', 'IN_WORKSHOP'),
      ('MREQ-2026-002', $2, 'Breakdown', 'Medium', 82400, 'Auxiliary alternator belt vibration noise check', 6500.00, 'admin@client001.com', 'PENDING', 'OPEN')
    ON CONFLICT (request_number) DO NOTHING;
  `, [veh3, veh2]);

  const mreq1Res = await pool.query(`SELECT id FROM tbl_maintenance_request WHERE request_number = 'MREQ-2026-001'`);
  const mreq1 = mreq1Res.rows[0]?.id;
  if (mreq1) {
    await pool.query(`
      INSERT INTO tbl_maintenance_work_order (work_order_number, request_id, vehicle_id, service_provider_id, start_date, expected_completion_date, parts_cost, labor_cost, total_cost, work_performed, work_order_status)
      VALUES ('MWO-2026-001', $1, $2, $3, CURRENT_DATE - INTERVAL '1 day', CURRENT_DATE + INTERVAL '1 day', 9500.00, 5000.00, 14500.00, 'Full engine oil filter replacement, brake pad servicing', 'IN_PROGRESS')
      ON CONFLICT (work_order_number) DO NOTHING;
    `, [mreq1, veh3, srv1 || null]);
  }

  await pool.query(`
    INSERT INTO tbl_vehicle_inspection (inspection_code, vehicle_id, trip_id, inspection_type, inspection_date, inspector_name, odometer_reading, brakes_ok, tyres_ok, lights_ok, fluids_ok, overall_result, remarks)
    VALUES ('INSP-2026-001', $1, $2, 'Pre-Trip', CURRENT_DATE - INTERVAL '1 day', 'Rahul Kumar', 45200, true, true, true, true, 'PASS', 'Cleared for Kochi-Coimbatore corridor dispatch')
    ON CONFLICT (inspection_code) DO NOTHING;
  `, [veh1, trp1 || null]);

  // Fuel Cards, Fuel Entries, Driver Advances, Trip Expenses
  await pool.query(`
    INSERT INTO tbl_fuel_card_mst (card_code, card_number, provider_name, vehicle_id, branch_id, supplier_id, monthly_limit, expiry_date, card_status)
    VALUES ('FCD001', 'IOCL-XTRAPWR-9901', 'IndianOil XtraPower', $1, $2, $3, 75000.00, '2028-12-31', 'Active')
    ON CONFLICT (card_code) DO NOTHING;
  `, [veh1, branch1, sup1 || null]);
  const fcd1Res = await pool.query(`SELECT id FROM tbl_fuel_card_mst WHERE card_code = 'FCD001'`);
  const fcd1 = fcd1Res.rows[0]?.id;

  await pool.query(`
    INSERT INTO tbl_fuel_entry (entry_number, vehicle_id, trip_id, fuel_card_id, fuel_type_id, supplier_id, fill_date, quantity_litres, rate_per_litre, total_amount, odometer_reading, previous_odometer, distance_covered, mileage_kmpl, payment_mode, receipt_number, created_by)
    VALUES ('FUL-2026-001', $1, $2, $3, $4, $5, CURRENT_DATE - INTERVAL '1 day', 85.0, 95.50, 8117.50, 45200, 44810, 390, 4.59, 'Fuel Card', 'INV-IOCL-7721', 'admin@client001.com')
    ON CONFLICT (entry_number) DO NOTHING;
  `, [veh1, trp1 || null, fcd1 || null, fuel1, sup1 || null]);

  await pool.query(`
    INSERT INTO tbl_driver_advance (advance_number, trip_id, driver_source, employee_id, advance_date, amount, payment_mode, settled_amount, status, remarks, created_by)
    VALUES ('ADV-2026-001', $1, 'INTERNAL', $2, CURRENT_DATE - INTERVAL '1 day', 5000.00, 'UPI', 1850.00, 'PARTIAL_SETTLED', 'Trip route allowance & checkpost petty cash', 'admin@client001.com')
    ON CONFLICT (advance_number) DO NOTHING;
  `, [trp1 || null, driverEmpId]);

  await pool.query(`
    INSERT INTO tbl_trip_expense (expense_number, trip_id, vehicle_id, expense_category, expense_date, amount, location_or_plaza, receipt_reference, paid_by, approval_status, remarks, created_by)
    VALUES
      ('EXP-2026-001', $1, $2, 'TOLL', CURRENT_DATE - INTERVAL '1 day', 850.00, 'Paliyekkara & Pampampallam Toll Plazas', 'FTG-44109', 'FASTAG', 'APPROVED', 'NH544 electronic toll deductions', 'admin@client001.com'),
      ('EXP-2026-002', $1, $2, 'PARKING', CURRENT_DATE, 350.00, 'Walayar Commercial Truck Bay', 'PRK-9912', 'DRIVER_ADVANCE', 'PENDING', 'Overnight secured yard parking fee', 'admin@client001.com')
    ON CONFLICT (expense_number) DO NOTHING;
  `, [trp1 || null, veh1]);

  console.log('✓ Sample TMS records seeded.');

  // ==========================================================================
  // 3. REGISTER DYNAMIC MASTERS
  // ==========================================================================
  console.log('\n--- 3. Registering Dynamic Master Metadata ---');

  const dynamicMasters = [
    // Customer & Vendor Management
    {
      code: 'customer',
      table: 'tbl_customer_mst',
      name: 'Customer Master',
      listTitle: 'Customers & Shippers',
      desc: 'Enterprise shippers, consignors, credit limits, and billing jurisdictions',
      fields: [
        { col: 'customer_code', label: 'Customer Code', type: 'text', req: true, list: true, auto: true, pfx: 'CUS', len: 3, pri: 1 },
        { col: 'customer_name', label: 'Customer Name', type: 'text', req: true, list: true, pri: 2 },
        { col: 'customer_type', label: 'Customer Type', type: 'text', req: false, list: true, pri: 3 },
        { col: 'gst_tax_id', label: 'GST / Tax ID', type: 'text', req: false, list: true, pri: 4 },
        { col: 'credit_limit', label: 'Credit Limit', type: 'number', req: false, list: true, pri: 5 },
        { col: 'payment_terms', label: 'Payment Terms', type: 'text', req: false, list: false, pri: 6 },
        { col: 'email', label: 'Email', type: 'text', req: false, list: true, pri: 7 },
        { col: 'phone', label: 'Phone', type: 'text', req: false, list: true, pri: 8 },
        { col: 'country_id', label: 'Country', type: 'dropdown', req: false, list: false, pri: 9, table: 'tbl_country_mst', val: 'id', lbl: 'country_name' },
        { col: 'state_id', label: 'State', type: 'dropdown', req: false, list: false, pri: 10, table: 'tbl_state_mst', val: 'id', lbl: 'state_name', dep: 'country_id', depField: 'country_id' },
        { col: 'city_id', label: 'City', type: 'dropdown', req: false, list: true, pri: 11, table: 'tbl_city_mst', val: 'id', lbl: 'city_name', dep: 'state_id', depField: 'state_id' },
        { col: 'region_id', label: 'Operational Region', type: 'dropdown', req: false, list: false, pri: 12, table: 'tbl_region_mst', val: 'id', lbl: 'region_name' },
        { col: 'branch_id', label: 'Primary Branch', type: 'dropdown', req: false, list: true, pri: 13, table: 'tbl_branch_mst', val: 'id', lbl: 'branch_name', dep: 'region_id', depField: 'region_id' },
        { col: 'address', label: 'Billing Address', type: 'textarea', req: false, list: false, pri: 14 },
        { col: 'is_active', label: 'Active', type: 'toggle', req: false, list: true, pri: 15 },
      ],
    },
    {
      code: 'customer-location',
      table: 'tbl_customer_location_mst',
      name: 'Customer Location Master',
      listTitle: 'Customer Pickup & Delivery Locations',
      desc: 'Plants, warehouses, and delivery docks linked to customers',
      fields: [
        { col: 'location_code', label: 'Location Code', type: 'text', req: true, list: true, auto: true, pfx: 'CLOC', len: 3, pri: 1 },
        { col: 'customer_id', label: 'Customer', type: 'dropdown', req: true, list: true, pri: 2, table: 'tbl_customer_mst', val: 'id', lbl: 'customer_name' },
        { col: 'location_name', label: 'Location Name', type: 'text', req: true, list: true, pri: 3 },
        { col: 'location_type', label: 'Location Type', type: 'text', req: false, list: true, pri: 4 },
        { col: 'state_id', label: 'State', type: 'dropdown', req: false, list: false, pri: 5, table: 'tbl_state_mst', val: 'id', lbl: 'state_name' },
        { col: 'city_id', label: 'City', type: 'dropdown', req: false, list: true, pri: 6, table: 'tbl_city_mst', val: 'id', lbl: 'city_name', dep: 'state_id', depField: 'state_id' },
        { col: 'pin_code', label: 'PIN Code', type: 'text', req: false, list: true, pri: 7 },
        { col: 'contact_phone', label: 'Site Phone', type: 'text', req: false, list: true, pri: 8 },
        { col: 'operating_hours', label: 'Operating Hours', type: 'text', req: false, list: true, pri: 9 },
        { col: 'latitude', label: 'Latitude', type: 'text', req: false, list: false, pri: 10 },
        { col: 'longitude', label: 'Longitude', type: 'text', req: false, list: false, pri: 11 },
        { col: 'address', label: 'Street Address', type: 'textarea', req: false, list: false, pri: 12 },
        { col: 'is_active', label: 'Active', type: 'toggle', req: false, list: true, pri: 13 },
      ],
    },
    {
      code: 'customer-contact',
      table: 'tbl_customer_contact_mst',
      name: 'Customer Contact Master',
      listTitle: 'Customer Contacts',
      desc: 'Point-of-contact personnel for customer accounts and site dispatches',
      fields: [
        { col: 'contact_code', label: 'Contact Code', type: 'text', req: true, list: true, auto: true, pfx: 'CCON', len: 3, pri: 1 },
        { col: 'customer_id', label: 'Customer', type: 'dropdown', req: true, list: true, pri: 2, table: 'tbl_customer_mst', val: 'id', lbl: 'customer_name' },
        { col: 'location_id', label: 'Site Location', type: 'dropdown', req: false, list: true, pri: 3, table: 'tbl_customer_location_mst', val: 'id', lbl: 'location_name', dep: 'customer_id', depField: 'customer_id' },
        { col: 'contact_name', label: 'Contact Person Name', type: 'text', req: true, list: true, pri: 4 },
        { col: 'designation', label: 'Designation', type: 'text', req: false, list: true, pri: 5 },
        { col: 'department', label: 'Department', type: 'text', req: false, list: false, pri: 6 },
        { col: 'email', label: 'Email', type: 'text', req: false, list: true, pri: 7 },
        { col: 'phone', label: 'Phone', type: 'text', req: false, list: true, pri: 8 },
        { col: 'is_primary', label: 'Primary Contact', type: 'toggle', req: false, list: true, pri: 9 },
        { col: 'is_active', label: 'Active', type: 'toggle', req: false, list: true, pri: 10 },
      ],
    },
    {
      code: 'vendor',
      table: 'tbl_vendor_mst',
      name: 'Vendor / Transporter Master',
      listTitle: 'Transporters & Fleet Vendors',
      desc: 'Third-party transport agencies, fleet partners, and contract terms',
      fields: [
        { col: 'vendor_code', label: 'Vendor Code', type: 'text', req: true, list: true, auto: true, pfx: 'VND', len: 3, pri: 1 },
        { col: 'vendor_name', label: 'Transporter / Vendor Name', type: 'text', req: true, list: true, pri: 2 },
        { col: 'vendor_type', label: 'Partner Category', type: 'text', req: false, list: true, pri: 3 },
        { col: 'gst_number', label: 'GST Number', type: 'text', req: false, list: true, pri: 4 },
        { col: 'pan_tax_id', label: 'PAN / Tax ID', type: 'text', req: false, list: false, pri: 5 },
        { col: 'contract_start_date', label: 'Contract Start', type: 'date', req: false, list: false, pri: 6 },
        { col: 'contract_end_date', label: 'Contract Expiry', type: 'date', req: false, list: true, pri: 7 },
        { col: 'payment_terms', label: 'Payment Terms', type: 'text', req: false, list: false, pri: 8 },
        { col: 'rating', label: 'SLA Rating (1-5)', type: 'number', req: false, list: true, pri: 9 },
        { col: 'contact_person', label: 'Contact Person', type: 'text', req: false, list: true, pri: 10 },
        { col: 'phone', label: 'Phone', type: 'text', req: false, list: true, pri: 11 },
        { col: 'email', label: 'Email', type: 'text', req: false, list: false, pri: 12 },
        { col: 'state_id', label: 'State', type: 'dropdown', req: false, list: false, pri: 13, table: 'tbl_state_mst', val: 'id', lbl: 'state_name' },
        { col: 'city_id', label: 'City', type: 'dropdown', req: false, list: true, pri: 14, table: 'tbl_city_mst', val: 'id', lbl: 'city_name', dep: 'state_id', depField: 'state_id' },
        { col: 'region_id', label: 'Operating Region', type: 'dropdown', req: false, list: false, pri: 15, table: 'tbl_region_mst', val: 'id', lbl: 'region_name' },
        { col: 'address', label: 'Address', type: 'textarea', req: false, list: false, pri: 16 },
        { col: 'is_active', label: 'Active', type: 'toggle', req: false, list: true, pri: 17 },
      ],
    },
    {
      code: 'supplier',
      table: 'tbl_supplier_mst',
      name: 'Supplier Master',
      listTitle: 'Fuel, Spares & Service Suppliers',
      desc: 'Approved suppliers for fuel stations, tyres, spares, and vehicle maintenance',
      fields: [
        { col: 'supplier_code', label: 'Supplier Code', type: 'text', req: true, list: true, auto: true, pfx: 'SUP', len: 3, pri: 1 },
        { col: 'supplier_name', label: 'Supplier Name', type: 'text', req: true, list: true, pri: 2 },
        { col: 'supplier_category', label: 'Category', type: 'text', req: false, list: true, pri: 3 },
        { col: 'gst_number', label: 'GST Number', type: 'text', req: false, list: true, pri: 4 },
        { col: 'contact_person', label: 'Contact Person', type: 'text', req: false, list: true, pri: 5 },
        { col: 'phone', label: 'Phone', type: 'text', req: false, list: true, pri: 6 },
        { col: 'email', label: 'Email', type: 'text', req: false, list: false, pri: 7 },
        { col: 'state_id', label: 'State', type: 'dropdown', req: false, list: false, pri: 8, table: 'tbl_state_mst', val: 'id', lbl: 'state_name' },
        { col: 'city_id', label: 'City', type: 'dropdown', req: false, list: true, pri: 9, table: 'tbl_city_mst', val: 'id', lbl: 'city_name', dep: 'state_id', depField: 'state_id' },
        { col: 'payment_terms', label: 'Payment Terms', type: 'text', req: false, list: true, pri: 10 },
        { col: 'address', label: 'Address', type: 'textarea', req: false, list: false, pri: 11 },
        { col: 'is_active', label: 'Active', type: 'toggle', req: false, list: true, pri: 12 },
      ],
    },
    {
      code: 'vendor-vehicle',
      table: 'tbl_vendor_vehicle_mst',
      name: 'Vendor Vehicle Management',
      listTitle: 'Third-Party Transporter Fleet',
      desc: 'Attached and market vehicles operated by external transport vendors',
      fields: [
        { col: 'vendor_vehicle_code', label: 'Asset Code', type: 'text', req: true, list: true, auto: true, pfx: 'VVEH', len: 3, pri: 1 },
        { col: 'vendor_id', label: 'Transporter / Vendor', type: 'dropdown', req: true, list: true, pri: 2, table: 'tbl_vendor_mst', val: 'id', lbl: 'vendor_name' },
        { col: 'vehicle_number', label: 'Registration Number', type: 'text', req: true, list: true, pri: 3 },
        { col: 'vehicle_type_id', label: 'Vehicle Type', type: 'dropdown', req: true, list: true, pri: 4, table: 'tbl_vehicle_type_mst', val: 'id', lbl: 'type_name' },
        { col: 'make_id', label: 'Make', type: 'dropdown', req: false, list: true, pri: 5, table: 'tbl_vehicle_make_mst', val: 'id', lbl: 'make_name' },
        { col: 'model_id', label: 'Model', type: 'dropdown', req: false, list: true, pri: 6, table: 'tbl_vehicle_model_mst', val: 'id', lbl: 'model_name', dep: 'make_id', depField: 'make_id' },
        { col: 'fuel_type_id', label: 'Fuel Type', type: 'dropdown', req: false, list: false, pri: 7, table: 'tbl_fuel_type_mst', val: 'id', lbl: 'fuel_name' },
        { col: 'load_capacity_tons', label: 'Capacity (Tons)', type: 'number', req: false, list: true, pri: 8 },
        { col: 'volume_capacity_cft', label: 'Volume (Cu Ft)', type: 'number', req: false, list: false, pri: 9 },
        { col: 'rate_per_km', label: 'Contract Rate / KM', type: 'number', req: false, list: true, pri: 10 },
        { col: 'insurance_expiry_date', label: 'Insurance Expiry', type: 'date', req: false, list: true, pri: 11 },
        { col: 'fitness_expiry_date', label: 'Fitness Expiry', type: 'date', req: false, list: false, pri: 12 },
        { col: 'permit_expiry_date', label: 'Permit Expiry', type: 'date', req: false, list: false, pri: 13 },
        { col: 'availability_status', label: 'Availability Status', type: 'text', req: false, list: true, pri: 14 },
        { col: 'is_active', label: 'Active', type: 'toggle', req: false, list: true, pri: 15 },
      ],
    },
    {
      code: 'external-driver',
      table: 'tbl_external_driver_mst',
      name: 'External Driver Management',
      listTitle: 'Third-Party Transporter Drivers',
      desc: 'Drivers employed by external transporter vendors for contracted trips',
      fields: [
        { col: 'driver_code', label: 'Driver Code', type: 'text', req: true, list: true, auto: true, pfx: 'EDRV', len: 3, pri: 1 },
        { col: 'vendor_id', label: 'Transporter / Vendor', type: 'dropdown', req: true, list: true, pri: 2, table: 'tbl_vendor_mst', val: 'id', lbl: 'vendor_name' },
        { col: 'driver_name', label: 'Driver Full Name', type: 'text', req: true, list: true, pri: 3 },
        { col: 'phone', label: 'Mobile Phone', type: 'text', req: true, list: true, pri: 4 },
        { col: 'licence_number', label: 'Licence Number', type: 'text', req: true, list: true, pri: 5 },
        { col: 'licence_type_id', label: 'Licence Type', type: 'dropdown', req: false, list: true, pri: 6, table: 'tbl_licence_type_mst', val: 'id', lbl: 'licence_name' },
        { col: 'licence_expiry_date', label: 'Licence Expiry', type: 'date', req: false, list: true, pri: 7 },
        { col: 'aadhaar_id_number', label: 'National ID Ref', type: 'text', req: false, list: false, pri: 8 },
        { col: 'availability_status', label: 'Availability', type: 'text', req: false, list: true, pri: 9 },
        { col: 'rating', label: 'Rating (1-5)', type: 'number', req: false, list: true, pri: 10 },
        { col: 'address', label: 'Address', type: 'textarea', req: false, list: false, pri: 11 },
        { col: 'is_active', label: 'Active', type: 'toggle', req: false, list: true, pri: 12 },
      ],
    },

    // Route Management
    {
      code: 'route-type',
      table: 'tbl_route_type_mst',
      name: 'Route Type Master',
      listTitle: 'Route Classifications',
      desc: 'Freight corridor classifications (Express Trunk, Hub-to-Spoke, Milk-Run)',
      fields: [
        { col: 'type_code', label: 'Type Code', type: 'text', req: true, list: true, auto: true, pfx: 'RTY', len: 3, pri: 1 },
        { col: 'type_name', label: 'Route Type Name', type: 'text', req: true, list: true, pri: 2 },
        { col: 'description', label: 'Description', type: 'textarea', req: false, list: true, pri: 3 },
        { col: 'is_active', label: 'Active', type: 'toggle', req: false, list: true, pri: 4 },
      ],
    },
    {
      code: 'route',
      table: 'tbl_route_mst',
      name: 'Route Master',
      listTitle: 'Transport Routes & Corridors',
      desc: 'Standardized origin-to-destination transport corridors with distances and tolls',
      fields: [
        { col: 'route_code', label: 'Route Code', type: 'text', req: true, list: true, auto: true, pfx: 'RTE', len: 3, pri: 1 },
        { col: 'route_name', label: 'Route Name', type: 'text', req: true, list: true, pri: 2 },
        { col: 'route_type_id', label: 'Route Type', type: 'dropdown', req: false, list: true, pri: 3, table: 'tbl_route_type_mst', val: 'id', lbl: 'type_name' },
        { col: 'region_id', label: 'Region', type: 'dropdown', req: false, list: true, pri: 4, table: 'tbl_region_mst', val: 'id', lbl: 'region_name' },
        { col: 'origin_branch_id', label: 'Origin Branch', type: 'dropdown', req: false, list: true, pri: 5, table: 'tbl_branch_mst', val: 'id', lbl: 'branch_name', dep: 'region_id', depField: 'region_id' },
        { col: 'origin_city_id', label: 'Origin City', type: 'dropdown', req: false, list: true, pri: 6, table: 'tbl_city_mst', val: 'id', lbl: 'city_name' },
        { col: 'destination_city_id', label: 'Destination City', type: 'dropdown', req: false, list: true, pri: 7, table: 'tbl_city_mst', val: 'id', lbl: 'city_name' },
        { col: 'total_distance_km', label: 'Distance (KM)', type: 'number', req: false, list: true, pri: 8 },
        { col: 'estimated_duration_hrs', label: 'Est Duration (Hrs)', type: 'number', req: false, list: true, pri: 9 },
        { col: 'estimated_toll_amount', label: 'Est Toll Cost', type: 'number', req: false, list: true, pri: 10 },
        { col: 'is_active', label: 'Active', type: 'toggle', req: false, list: true, pri: 11 },
      ],
    },
    {
      code: 'route-stop',
      table: 'tbl_route_stop_mst',
      name: 'Route Stop Master',
      listTitle: 'Route Intermediate Stops & Hubs',
      desc: 'Ordered transit waypoints, checkposts, and customer stops along each route',
      fields: [
        { col: 'stop_code', label: 'Stop Code', type: 'text', req: true, list: true, auto: true, pfx: 'RST', len: 3, pri: 1 },
        { col: 'route_id', label: 'Parent Route', type: 'dropdown', req: true, list: true, pri: 2, table: 'tbl_route_mst', val: 'id', lbl: 'route_name' },
        { col: 'stop_sequence', label: 'Sequence #', type: 'number', req: true, list: true, pri: 3 },
        { col: 'stop_name', label: 'Stop / Waypoint Name', type: 'text', req: true, list: true, pri: 4 },
        { col: 'city_id', label: 'City', type: 'dropdown', req: false, list: true, pri: 5, table: 'tbl_city_mst', val: 'id', lbl: 'city_name' },
        { col: 'customer_location_id', label: 'Customer Location', type: 'dropdown', req: false, list: true, pri: 6, table: 'tbl_customer_location_mst', val: 'id', lbl: 'location_name' },
        { col: 'distance_from_origin_km', label: 'Km From Origin', type: 'number', req: false, list: true, pri: 7 },
        { col: 'est_arrival_offset_mins', label: 'Transit Offset (Mins)', type: 'number', req: false, list: false, pri: 8 },
        { col: 'halt_duration_mins', label: 'Halt Time (Mins)', type: 'number', req: false, list: true, pri: 9 },
        { col: 'is_active', label: 'Active', type: 'toggle', req: false, list: true, pri: 10 },
      ],
    },
    {
      code: 'route-schedule',
      table: 'tbl_route_schedule_mst',
      name: 'Route Schedule',
      listTitle: 'Recurring Route Schedules',
      desc: 'Departure frequencies, operating days, and standard transit timetables',
      fields: [
        { col: 'schedule_code', label: 'Schedule Code', type: 'text', req: true, list: true, auto: true, pfx: 'RSC', len: 3, pri: 1 },
        { col: 'route_id', label: 'Route', type: 'dropdown', req: true, list: true, pri: 2, table: 'tbl_route_mst', val: 'id', lbl: 'route_name' },
        { col: 'vehicle_type_id', label: 'Planned Vehicle Type', type: 'dropdown', req: false, list: true, pri: 3, table: 'tbl_vehicle_type_mst', val: 'id', lbl: 'type_name' },
        { col: 'frequency', label: 'Frequency', type: 'text', req: false, list: true, pri: 4 },
        { col: 'departure_time', label: 'Departure (HH:MM)', type: 'text', req: false, list: true, pri: 5 },
        { col: 'arrival_time', label: 'Arrival (HH:MM)', type: 'text', req: false, list: true, pri: 6 },
        { col: 'operating_days', label: 'Operating Days', type: 'text', req: false, list: true, pri: 7 },
        { col: 'is_active', label: 'Active', type: 'toggle', req: false, list: true, pri: 8 },
      ],
    },
    {
      code: 'route-distance',
      table: 'tbl_route_distance_config',
      name: 'Route Distance Configuration',
      listTitle: 'Distance, Fuel Norms & Toll Matrix',
      desc: 'Standardized point-to-point distance, fuel mileage norms, and toll cost benchmarks',
      fields: [
        { col: 'config_code', label: 'Config Code', type: 'text', req: true, list: true, auto: true, pfx: 'RDC', len: 3, pri: 1 },
        { col: 'route_id', label: 'Route', type: 'dropdown', req: false, list: true, pri: 2, table: 'tbl_route_mst', val: 'id', lbl: 'route_name' },
        { col: 'origin_city_id', label: 'Origin City', type: 'dropdown', req: false, list: true, pri: 3, table: 'tbl_city_mst', val: 'id', lbl: 'city_name' },
        { col: 'destination_city_id', label: 'Destination City', type: 'dropdown', req: false, list: true, pri: 4, table: 'tbl_city_mst', val: 'id', lbl: 'city_name' },
        { col: 'distance_km', label: 'Standard Distance (KM)', type: 'number', req: true, list: true, pri: 5 },
        { col: 'standard_transit_hrs', label: 'Transit Time (Hrs)', type: 'number', req: false, list: true, pri: 6 },
        { col: 'fuel_norm_kmpl', label: 'Target Mileage (KM/L)', type: 'number', req: false, list: true, pri: 7 },
        { col: 'standard_toll_cost', label: 'Standard Toll', type: 'number', req: false, list: true, pri: 8 },
        { col: 'is_active', label: 'Active', type: 'toggle', req: false, list: true, pri: 9 },
      ],
    },
    {
      code: 'restricted-route',
      table: 'tbl_restricted_route_mst',
      name: 'Restricted Route Configuration',
      listTitle: 'Route Restrictions & Curfews',
      desc: 'Weight/height limits, hazardous cargo bans, and no-entry time curfews by vehicle type',
      fields: [
        { col: 'restriction_code', label: 'Rule Code', type: 'text', req: true, list: true, auto: true, pfx: 'RRS', len: 3, pri: 1 },
        { col: 'route_id', label: 'Route', type: 'dropdown', req: true, list: true, pri: 2, table: 'tbl_route_mst', val: 'id', lbl: 'route_name' },
        { col: 'vehicle_type_id', label: 'Restricted Vehicle Type', type: 'dropdown', req: false, list: true, pri: 3, table: 'tbl_vehicle_type_mst', val: 'id', lbl: 'type_name' },
        { col: 'restriction_type', label: 'Restriction Type', type: 'text', req: true, list: true, pri: 4 },
        { col: 'restricted_start_time', label: 'Curfew Start (HH:MM)', type: 'text', req: false, list: true, pri: 5 },
        { col: 'restricted_end_time', label: 'Curfew End (HH:MM)', type: 'text', req: false, list: true, pri: 6 },
        { col: 'max_weight_tons', label: 'Max Load (Tons)', type: 'number', req: false, list: true, pri: 7 },
        { col: 'max_height_meters', label: 'Max Height (m)', type: 'number', req: false, list: false, pri: 8 },
        { col: 'reason', label: 'Regulatory Reason', type: 'textarea', req: false, list: true, pri: 9 },
        { col: 'is_active', label: 'Active', type: 'toggle', req: false, list: true, pri: 10 },
      ],
    },

    // Driver Management Masters
    {
      code: 'licence-type',
      table: 'tbl_licence_type_mst',
      name: 'Licence Type Master',
      listTitle: 'Driving Licence Classifications',
      desc: 'Statutory driving licence classes and heavy transport endorsements',
      fields: [
        { col: 'licence_code', label: 'Code', type: 'text', req: true, list: true, auto: true, pfx: 'LIC', len: 3, pri: 1 },
        { col: 'licence_name', label: 'Licence Class Name', type: 'text', req: true, list: true, pri: 2 },
        { col: 'vehicle_class', label: 'Authorized Vehicle Class', type: 'text', req: false, list: true, pri: 3 },
        { col: 'validity_years', label: 'Standard Validity (Yrs)', type: 'number', req: false, list: true, pri: 4 },
        { col: 'description', label: 'Description', type: 'textarea', req: false, list: true, pri: 5 },
        { col: 'is_active', label: 'Active', type: 'toggle', req: false, list: true, pri: 6 },
      ],
    },
    {
      code: 'driver-licence',
      table: 'tbl_driver_licence_mst',
      name: 'Driver Licence Details',
      listTitle: 'Driver Licences & Endorsements',
      desc: 'Track internal employee & external driver licence numbers, RTOs, and expiry dates',
      fields: [
        { col: 'record_code', label: 'Record Code', type: 'text', req: true, list: true, auto: true, pfx: 'DLIC', len: 3, pri: 1 },
        { col: 'driver_source', label: 'Source (INTERNAL/EXTERNAL)', type: 'text', req: true, list: true, pri: 2 },
        { col: 'employee_id', label: 'Internal Employee Driver', type: 'dropdown', req: false, list: true, pri: 3, table: 'tbl_employee_master', val: 'id', lbl: 'first_name' },
        { col: 'external_driver_id', label: 'External Vendor Driver', type: 'dropdown', req: false, list: true, pri: 4, table: 'tbl_external_driver_mst', val: 'id', lbl: 'driver_name' },
        { col: 'licence_type_id', label: 'Licence Type', type: 'dropdown', req: true, list: true, pri: 5, table: 'tbl_licence_type_mst', val: 'id', lbl: 'licence_name' },
        { col: 'licence_number', label: 'Licence Number', type: 'text', req: true, list: true, pri: 6 },
        { col: 'issue_date', label: 'Issue Date', type: 'date', req: false, list: true, pri: 7 },
        { col: 'expiry_date', label: 'Expiry Date', type: 'date', req: true, list: true, pri: 8 },
        { col: 'issuing_rto', label: 'Issuing RTO', type: 'text', req: false, list: true, pri: 9 },
        { col: 'badge_number', label: 'Transport Badge #', type: 'text', req: false, list: false, pri: 10 },
        { col: 'is_active', label: 'Active', type: 'toggle', req: false, list: true, pri: 11 },
      ],
    },
    {
      code: 'driver-document',
      table: 'tbl_driver_document_mst',
      name: 'Driver Document Management',
      listTitle: 'Driver Compliance Documents',
      desc: 'Medical fitness, police verification, and ID proofs for internal & external drivers',
      fields: [
        { col: 'doc_code', label: 'Doc Code', type: 'text', req: true, list: true, auto: true, pfx: 'DDOC', len: 3, pri: 1 },
        { col: 'driver_source', label: 'Source (INTERNAL/EXTERNAL)', type: 'text', req: true, list: true, pri: 2 },
        { col: 'employee_id', label: 'Internal Employee Driver', type: 'dropdown', req: false, list: true, pri: 3, table: 'tbl_employee_master', val: 'id', lbl: 'first_name' },
        { col: 'external_driver_id', label: 'External Driver', type: 'dropdown', req: false, list: true, pri: 4, table: 'tbl_external_driver_mst', val: 'id', lbl: 'driver_name' },
        { col: 'document_type_id', label: 'Document Type', type: 'dropdown', req: true, list: true, pri: 5, table: 'tbl_document_type_mst', val: 'id', lbl: 'doc_type_name' },
        { col: 'document_number', label: 'Document Number', type: 'text', req: true, list: true, pri: 6 },
        { col: 'issue_date', label: 'Issue Date', type: 'date', req: false, list: true, pri: 7 },
        { col: 'expiry_date', label: 'Expiry Date', type: 'date', req: false, list: true, pri: 8 },
        { col: 'verification_status', label: 'Verification Status', type: 'text', req: false, list: true, pri: 9 },
        { col: 'remarks', label: 'Remarks', type: 'textarea', req: false, list: false, pri: 10 },
        { col: 'is_active', label: 'Active', type: 'toggle', req: false, list: true, pri: 11 },
      ],
    },

    // Order & Shipment Masters
    {
      code: 'cargo-type',
      table: 'tbl_cargo_type_mst',
      name: 'Cargo Type Master',
      listTitle: 'Cargo & Commodity Categories',
      desc: 'Freight handling classifications, cold-chain flags, and hazardous cargo indicators',
      fields: [
        { col: 'cargo_code', label: 'Cargo Code', type: 'text', req: true, list: true, auto: true, pfx: 'CRG', len: 3, pri: 1 },
        { col: 'cargo_name', label: 'Cargo Type Name', type: 'text', req: true, list: true, pri: 2 },
        { col: 'handling_category', label: 'Handling Class', type: 'text', req: false, list: true, pri: 3 },
        { col: 'requires_temperature_control', label: 'Cold Chain Required', type: 'toggle', req: false, list: true, pri: 4 },
        { col: 'is_hazardous', label: 'Hazardous (HAZMAT)', type: 'toggle', req: false, list: true, pri: 5 },
        { col: 'description', label: 'Description', type: 'textarea', req: false, list: true, pri: 6 },
        { col: 'is_active', label: 'Active', type: 'toggle', req: false, list: true, pri: 7 },
      ],
    },
    {
      code: 'uom',
      table: 'tbl_uom_mst',
      name: 'Unit of Measurement Master',
      listTitle: 'Units of Measurement (UOM)',
      desc: 'Standard weight, volume, and packaging measurement units for shipments',
      fields: [
        { col: 'uom_code', label: 'UOM Code', type: 'text', req: true, list: true, auto: true, pfx: 'UOM', len: 3, pri: 1 },
        { col: 'uom_name', label: 'UOM Name', type: 'text', req: true, list: true, pri: 2 },
        { col: 'uom_category', label: 'Dimension Category', type: 'text', req: false, list: true, pri: 3 },
        { col: 'description', label: 'Description', type: 'textarea', req: false, list: true, pri: 4 },
        { col: 'is_active', label: 'Active', type: 'toggle', req: false, list: true, pri: 5 },
      ],
    },

    // Approval Level Master
    {
      code: 'approval-level',
      table: 'tbl_approval_level_mst',
      name: 'Approval Level Master',
      listTitle: 'Approval Hierarchy Levels',
      desc: 'Multi-tier authorization levels for trips, maintenance, and expense approvals',
      fields: [
        { col: 'level_code', label: 'Level Code', type: 'text', req: true, list: true, auto: true, pfx: 'APL', len: 3, pri: 1 },
        { col: 'level_name', label: 'Level Name', type: 'text', req: true, list: true, pri: 2 },
        { col: 'level_order', label: 'Hierarchy Sequence', type: 'number', req: true, list: true, pri: 3 },
        { col: 'description', label: 'Description', type: 'textarea', req: false, list: true, pri: 4 },
        { col: 'is_active', label: 'Active', type: 'toggle', req: false, list: true, pri: 5 },
      ],
    },

    // Service Provider Management
    {
      code: 'service-provider',
      table: 'tbl_service_provider_mst',
      name: 'Service Provider Management',
      listTitle: 'Workshops & Maintenance Vendors',
      desc: 'Authorized OEM workshops, tyre centers, and breakdown assistance providers',
      fields: [
        { col: 'provider_code', label: 'Provider Code', type: 'text', req: true, list: true, auto: true, pfx: 'SRV', len: 3, pri: 1 },
        { col: 'provider_name', label: 'Workshop / Provider Name', type: 'text', req: true, list: true, pri: 2 },
        { col: 'provider_type', label: 'Provider Type', type: 'text', req: false, list: true, pri: 3 },
        { col: 'supplier_id', label: 'Linked Supplier Account', type: 'dropdown', req: false, list: true, pri: 4, table: 'tbl_supplier_mst', val: 'id', lbl: 'supplier_name' },
        { col: 'city_id', label: 'City', type: 'dropdown', req: false, list: true, pri: 5, table: 'tbl_city_mst', val: 'id', lbl: 'city_name' },
        { col: 'contact_person', label: 'Service Advisor', type: 'text', req: false, list: true, pri: 6 },
        { col: 'phone', label: 'Phone / Helpline', type: 'text', req: false, list: true, pri: 7 },
        { col: 'email', label: 'Email', type: 'text', req: false, list: false, pri: 8 },
        { col: 'address', label: 'Workshop Address', type: 'textarea', req: false, list: false, pri: 9 },
        { col: 'is_active', label: 'Active', type: 'toggle', req: false, list: true, pri: 10 },
      ],
    },

    // Fuel Card Management
    {
      code: 'fuel-card',
      table: 'tbl_fuel_card_mst',
      name: 'Fuel Card Management',
      listTitle: 'Fleet Petro Cards',
      desc: 'Manage fleet fuel cards assigned to vehicles, branches, and oil companies',
      fields: [
        { col: 'card_code', label: 'Card Code', type: 'text', req: true, list: true, auto: true, pfx: 'FCD', len: 3, pri: 1 },
        { col: 'card_number', label: 'Fuel Card Number', type: 'text', req: true, list: true, pri: 2 },
        { col: 'provider_name', label: 'Card Provider (IOCL/BPCL/HP)', type: 'text', req: true, list: true, pri: 3 },
        { col: 'vehicle_id', label: 'Assigned Vehicle', type: 'dropdown', req: false, list: true, pri: 4, table: 'tbl_vehicle_mst', val: 'id', lbl: 'vehicle_number' },
        { col: 'branch_id', label: 'Branch', type: 'dropdown', req: false, list: true, pri: 5, table: 'tbl_branch_mst', val: 'id', lbl: 'branch_name' },
        { col: 'supplier_id', label: 'Linked Supplier', type: 'dropdown', req: false, list: false, pri: 6, table: 'tbl_supplier_mst', val: 'id', lbl: 'supplier_name' },
        { col: 'monthly_limit', label: 'Monthly Spend Limit', type: 'number', req: false, list: true, pri: 7 },
        { col: 'expiry_date', label: 'Expiry Date', type: 'date', req: false, list: true, pri: 8 },
        { col: 'card_status', label: 'Card Status', type: 'text', req: false, list: true, pri: 9 },
        { col: 'is_active', label: 'Active', type: 'toggle', req: false, list: true, pri: 10 },
      ],
    },
  ];

  for (const dm of dynamicMasters) {
    const headRes = await pool.query(`
      INSERT INTO public.tbl_dynamicmaster_header
        (master_code, table_name, primary_key, header_name, list_title, description, is_active)
      VALUES ($1, $2, 'id', $3, $4, $5, true)
      ON CONFLICT (master_code) DO UPDATE SET
        table_name = EXCLUDED.table_name,
        header_name = EXCLUDED.header_name,
        list_title = EXCLUDED.list_title,
        description = EXCLUDED.description,
        updated_at = NOW()
      RETURNING master_id;
    `, [dm.code, dm.table, dm.name, dm.listTitle, dm.desc]);

    const masterId = headRes.rows[0].master_id;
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
        masterId, f.col, f.label, f.type, f.pri, Boolean(f.req),
        f.table || null, f.table || null, f.val || null, f.lbl || null,
        f.dep || null, f.depField || null,
        Boolean(f.list), f.label, Boolean(f.auto), f.pfx || null, f.len || 3,
      ]);
    }
    console.log(`✓ Registered Dynamic Master: ${dm.name} (${dm.code})`);
  }

  // ==========================================================================
  // 4. TENANT CONTROL PANEL POLICIES (NO CLIENT HARDCODING)
  // ==========================================================================
  console.log('\n--- 4. Configuring Tenant Control Panel Policies ---');

  const controlModules = [
    {
      code: 'orders_trips',
      name: 'Orders, Trips & Dispatch Controls',
      icon: 'Navigation',
      cat: 'Fleet & Logistics',
      desc: 'Tenant-level rules for auto-numbering, trip approvals, capacity validation, and dispatch compliance locks.',
      order: 7,
      settings: [
        { key: 'require_trip_approval', label: 'Require Approval Before Dispatch', desc: 'Trips must be approved via workflow before dispatch confirmation', type: 'boolean', val: 'true', def: 'true', grp: 'Approval & Governance', ord: 1 },
        { key: 'auto_approve_company_trips', label: 'Auto-Approve Company Fleet Trips', desc: 'Skip manual trip approval for company-owned vehicles on standard routes', type: 'boolean', val: 'false', def: 'false', grp: 'Approval & Governance', ord: 2 },
        { key: 'block_expired_vehicle_doc_dispatch', label: 'Block Dispatch on Expired Vehicle Documents', desc: 'Prevent dispatch confirmation if vehicle insurance, fitness, or permit is expired', type: 'boolean', val: 'true', def: 'true', grp: 'Dispatch Safety Gates', ord: 3 },
        { key: 'block_expired_driver_licence_dispatch', label: 'Block Dispatch on Expired Driver Licence', desc: 'Prevent dispatch confirmation if assigned driver licence has expired', type: 'boolean', val: 'true', def: 'true', grp: 'Dispatch Safety Gates', ord: 4 },
        { key: 'allow_overweight_load', label: 'Allow Over-Capacity Load Planning', desc: 'Allow assigning shipments exceeding vehicle payload capacity with warning', type: 'boolean', val: 'false', def: 'false', grp: 'Load Planning', ord: 5 },
        { key: 'allow_restricted_route_override', label: 'Allow Restricted Route Assignment Override', desc: 'Permit assigning heavy vehicles on curfew-restricted routes', type: 'boolean', val: 'true', def: 'true', grp: 'Load Planning', ord: 6 },
      ],
    },
    {
      code: 'maintenance_fuel',
      name: 'Maintenance, Fuel & Alert Thresholds',
      icon: 'Wrench',
      cat: 'Fleet & Finance',
      desc: 'Compliance alert lookahead windows, maintenance approval requirements, and expense auto-approval limits.',
      order: 8,
      settings: [
        { key: 'require_maintenance_approval', label: 'Require Maintenance Request Approval', desc: 'Approve maintenance requests before generating workshop work orders', type: 'boolean', val: 'true', def: 'true', grp: 'Maintenance & Expenses', ord: 1 },
        { key: 'expense_auto_approve_limit', label: 'Expense Auto-Approve Limit', desc: 'Maximum trip expense amount automatically approved without supervisor review', type: 'number', val: '500', def: '500', grp: 'Maintenance & Expenses', ord: 2 },
        { key: 'doc_expiry_alert_days', label: 'Vehicle Document Expiry Alert Window (Days)', desc: 'Trigger alerts this many days before insurance/fitness/permit expiry', type: 'number', val: '30', def: '30', grp: 'Alert Thresholds', ord: 3 },
        { key: 'licence_expiry_alert_days', label: 'Driver Licence Expiry Alert Window (Days)', desc: 'Trigger alerts this many days before driver driving licence expiry', type: 'number', val: '30', def: '30', grp: 'Alert Thresholds', ord: 4 },
        { key: 'maintenance_due_alert_days', label: 'Maintenance Due Alert Window (Days)', desc: 'Trigger preventive maintenance alerts within this many days before due date', type: 'number', val: '15', def: '15', grp: 'Alert Thresholds', ord: 5 },
      ],
    },
  ];

  for (const cm of controlModules) {
    await pool.query(`
      INSERT INTO public.tbl_control_module_mst (module_code, module_name, icon_name, category, description, display_order, is_active)
      VALUES ($1, $2, $3, $4, $5, $6, true)
      ON CONFLICT (module_code) DO UPDATE SET
        module_name = EXCLUDED.module_name,
        icon_name = EXCLUDED.icon_name,
        category = EXCLUDED.category,
        description = EXCLUDED.description,
        display_order = EXCLUDED.display_order,
        updated_at = NOW();
    `, [cm.code, cm.name, cm.icon, cm.cat, cm.desc, cm.order]);

    for (const s of cm.settings) {
      const exists = await pool.query(
        `SELECT id FROM public.tbl_control_panel_config WHERE module_code = $1 AND setting_key = $2 LIMIT 1`,
        [cm.code, s.key]
      );
      if (exists.rows.length === 0) {
        await pool.query(`
          INSERT INTO public.tbl_control_panel_config
            (module_code, setting_key, setting_label, setting_description, setting_type, setting_value, default_value, group_name, display_order, is_active)
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, true);
        `, [cm.code, s.key, s.label, s.desc, s.type, s.val, s.def, s.grp, s.ord]);
      }
    }
    console.log(`✓ Configured Control Panel Module: ${cm.name}`);
  }

  // ==========================================================================
  // 5. MENU HEADERS & ALL SUB-MENUS REGISTRATION
  // ==========================================================================
  console.log('\n--- 5. Registering Menu Headers & Sub-Menus ---');

  const menuCatalog = [
    {
      header: 'Customer & Vendor Management', code: 'partners', icon: 'Building2', order: 5,
      items: [
        { name: 'Customer Master', route: '/master/customer', icon: 'Building2', sidebar: false, desc: 'Enterprise shippers, credit limits, and billing jurisdictions' },
        { name: 'Customer Contact Master', route: '/master/customer-contact', icon: 'Users', sidebar: false, desc: 'Customer point-of-contact directory and site dispatch contacts' },
        { name: 'Customer Location Master', route: '/master/customer-location', icon: 'MapPin', sidebar: false, desc: 'Pickup plants, receiving warehouses, and customer delivery docks' },
        { name: 'Vendor / Transporter Master', route: '/master/vendor', icon: 'Truck', sidebar: false, desc: 'Third-party transport contractors and fleet partners' },
        { name: 'Supplier Master', route: '/master/supplier', icon: 'Briefcase', sidebar: false, desc: 'Fuel stations, spare parts, and workshop service suppliers' },
        { name: 'Vendor Vehicle Management', route: '/master/vendor-vehicle', icon: 'Truck', sidebar: false, desc: 'Contracted and market vehicles belonging to external transporters' },
        { name: 'External Driver Management', route: '/master/external-driver', icon: 'UserCheck', sidebar: false, desc: 'Third-party transporter driver profiles and licence tracking' },
      ],
    },
    {
      header: 'Route Management', code: 'routes', icon: 'Map', order: 6,
      items: [
        { name: 'Route Master', route: '/master/route', icon: 'Map', sidebar: false, desc: 'Standardized origin-to-destination transport corridors' },
        { name: 'Route Stop Master', route: '/master/route-stop', icon: 'MapPin', sidebar: false, desc: 'Ordered intermediate waypoints, checkposts, and transit hubs' },
        { name: 'Route Type Master', route: '/master/route-type', icon: 'Layers', sidebar: false, desc: 'Route classifications (Express Trunk, Hub-to-Spoke, Milk-Run)' },
        { name: 'Route Schedule', route: '/master/route-schedule', icon: 'Calendar', sidebar: false, desc: 'Recurring dispatch timetables and departure frequencies' },
        { name: 'Route Distance Configuration', route: '/master/route-distance', icon: 'SlidersHorizontal', sidebar: false, desc: 'Standard route distances, fuel norms, and toll cost benchmarks' },
        { name: 'Restricted Route Configuration', route: '/master/restricted-route', icon: 'AlertTriangle', sidebar: false, desc: 'Curfews, weight limits, and vehicle-type corridor restrictions' },
      ],
    },
    {
      header: 'Driver Management', code: 'drivers', icon: 'UserCheck', order: 7,
      items: [
        { name: 'Driver Profile', route: '/drivers/profile', icon: 'UserCheck', sidebar: false, desc: 'Unified internal employee & external transporter driver directory' },
        { name: 'Licence Type Master', route: '/master/licence-type', icon: 'CreditCard', sidebar: false, desc: 'Commercial driving licence classes and hazmat endorsements' },
        { name: 'Driver Licence Details', route: '/master/driver-licence', icon: 'FileText', sidebar: false, desc: 'Track driver licence numbers, issuing RTOs, and expiry dates' },
        { name: 'Driver Document Management', route: '/master/driver-document', icon: 'FileText', sidebar: false, desc: 'Driver medical fitness, police clearance, and compliance records' },
        { name: 'Driver Availability', route: '/drivers/availability', icon: 'Clock', sidebar: false, desc: 'Real-time driver duty availability (Available, On Trip, Leave)' },
        { name: 'Driver Assignment History', route: '/drivers/assignments', icon: 'Briefcase', sidebar: false, desc: 'Historical vehicle and trip allocations per driver' },
        { name: 'Driver Performance', route: '/drivers/performance', icon: 'Award', sidebar: false, desc: 'On-time delivery, safety, fuel economy, and customer ratings' },
      ],
    },
    {
      header: 'Order & Shipment Management', code: 'orders', icon: 'Package', order: 8,
      items: [
        { name: 'Transport Order', route: '/orders/transport-orders', icon: 'Package', sidebar: true, desc: 'Create and track customer freight transport bookings' },
        { name: 'Shipment Management', route: '/orders/shipments', icon: 'Package', sidebar: false, desc: 'Manage cargo items, quantities, weight, and shipment lifecycle' },
        { name: 'Cargo Type Master', route: '/master/cargo-type', icon: 'Layers', sidebar: false, desc: 'Dry, fragile, refrigerated cold-chain, and hazmat cargo types' },
        { name: 'Unit of Measurement Master', route: '/master/uom', icon: 'SlidersHorizontal', sidebar: false, desc: 'Weight, volume, and packaging units (MT, KG, CFT, Pallet)' },
        { name: 'Load Planning', route: '/orders/load-planning', icon: 'Layers', sidebar: false, desc: 'Consolidate shipments and validate vehicle payload/volume utilization' },
        { name: 'Order Allocation', route: '/orders/allocation', icon: 'GitBranch', sidebar: false, desc: 'Allocate orders to branches, regions, own fleet, or transporters' },
        { name: 'Pickup Scheduling', route: '/orders/pickup-scheduling', icon: 'Calendar', sidebar: false, desc: 'Schedule origin loading slots and pickup timestamps' },
        { name: 'Delivery Scheduling', route: '/orders/delivery-scheduling', icon: 'Calendar', sidebar: false, desc: 'Schedule destination unloading windows and ETA targets' },
        { name: 'Order Cancellation', route: '/orders/cancellation', icon: 'XCircle', sidebar: false, desc: 'Cancel orders with mandatory reason and release allocations' },
      ],
    },
    {
      header: 'Trip Planning & Management', code: 'trips', icon: 'Navigation', order: 9,
      items: [
        { name: 'Trip Planning', route: '/trips/planning', icon: 'Navigation', sidebar: true, desc: 'Plan multi-shipment trips across branches and routes' },
        { name: 'Trip Creation', route: '/trips/create', icon: 'PlusCircle', sidebar: false, desc: 'Create company fleet or third-party transporter trips' },
        { name: 'Vehicle Assignment', route: '/trips/vehicle-assignment', icon: 'Truck', sidebar: false, desc: 'Assign owned or vendor vehicles with capacity checks' },
        { name: 'Driver Assignment', route: '/trips/driver-assignment', icon: 'UserCheck', sidebar: false, desc: 'Assign internal employee or external transporter drivers' },
        { name: 'Shipment Assignment', route: '/trips/shipment-assignment', icon: 'Package', sidebar: false, desc: 'Attach pending orders and shipments onto planned trips' },
        { name: 'Trip Approval', route: '/trips/approval', icon: 'CheckCircle2', sidebar: false, desc: 'Review and approve or reject trips pending clearance' },
        { name: 'Trip Cancellation', route: '/trips/cancellation', icon: 'XCircle', sidebar: false, desc: 'Cancel scheduled trips and release vehicles, drivers & shipments' },
        { name: 'Trip History', route: '/trips/history', icon: 'Clock', sidebar: false, desc: 'Full historical log of completed and cancelled trips' },
      ],
    },
    {
      header: 'Approval Workflow', code: 'approvals', icon: 'CheckCircle2', order: 10,
      items: [
        { name: 'Approval Workflow Configuration', route: '/approvals/configuration', icon: 'SlidersHorizontal', sidebar: false, desc: 'Define multi-level approval rules by module and amount thresholds' },
        { name: 'Approval Level Master', route: '/master/approval-level', icon: 'Layers', sidebar: false, desc: 'Configure hierarchical approval tiers (L1, L2, L3)' },
        { name: 'Approval Assignment', route: '/approvals/assignment', icon: 'Users', sidebar: false, desc: 'Assign roles or employees to approve workflow levels' },
        { name: 'Pending Approvals', route: '/approvals/pending', icon: 'CheckCircle2', sidebar: false, desc: 'Unified approval inbox for trips, maintenance, and expenses' },
        { name: 'Approval History', route: '/approvals/history', icon: 'FileText', sidebar: false, desc: 'Complete audit trail of approval and rejection decisions' },
      ],
    },
    {
      header: 'Dispatch Management', code: 'dispatch', icon: 'Send', order: 11,
      items: [
        { name: 'Dispatch Planning', route: '/dispatch/planning', icon: 'Send', sidebar: true, desc: 'Prepare approved trips for yard gate-out dispatch' },
        { name: 'Pending Dispatch', route: '/dispatch/pending', icon: 'Clock', sidebar: false, desc: 'Queue of approved trips awaiting physical gate-out' },
        { name: 'Dispatch Confirmation', route: '/dispatch/confirmation', icon: 'CheckCircle2', sidebar: false, desc: 'Verify vehicle docs, driver licence, seals & confirm dispatch' },
        { name: 'Dispatch History', route: '/dispatch/history', icon: 'FileText', sidebar: false, desc: 'Audit log of confirmed dispatches and compliance checks' },
      ],
    },
    {
      header: 'Trip Execution & Delivery', code: 'execution', icon: 'Truck', order: 12,
      items: [
        { name: 'Trip Start', route: '/execution/start', icon: 'Navigation', sidebar: true, desc: 'Record starting odometer and transition trip to In-Transit' },
        { name: 'Trip Tracking', route: '/execution/tracking', icon: 'MapPin', sidebar: false, desc: 'Log live transit checkpoints, coordinates, and speed updates' },
        { name: 'Stop Arrival / Departure', route: '/execution/stops', icon: 'Map', sidebar: false, desc: 'Check in and out at scheduled route waypoints' },
        { name: 'Pickup Confirmation', route: '/execution/pickup', icon: 'Package', sidebar: false, desc: 'Confirm cargo loading completion at origin site' },
        { name: 'Delivery Confirmation', route: '/execution/delivery', icon: 'CheckCircle2', sidebar: false, desc: 'Confirm consignment handover at destination dock' },
        { name: 'Proof of Delivery', route: '/execution/pod', icon: 'FileText', sidebar: false, desc: 'Capture receiver name, signature/OTP reference, and POD status' },
        { name: 'Trip Incident Management', route: '/execution/incidents', icon: 'AlertTriangle', sidebar: false, desc: 'Log and resolve en-route breakdowns, accidents, or cargo issues' },
        { name: 'Delay Management', route: '/execution/delays', icon: 'Clock', sidebar: false, desc: 'Record delay causes, minutes lost, and revised ETAs' },
        { name: 'Trip Closure', route: '/execution/closure', icon: 'Shield', sidebar: false, desc: 'Finalize end odometer and release vehicle & driver back to Available' },
      ],
    },
    {
      header: 'Vehicle Maintenance', code: 'maintenance', icon: 'Wrench', order: 13,
      items: [
        { name: 'Maintenance Schedule', route: '/maintenance/schedule', icon: 'Calendar', sidebar: true, desc: 'Preventive service intervals by kilometres and calendar days' },
        { name: 'Maintenance Request', route: '/maintenance/request', icon: 'Wrench', sidebar: false, desc: 'Raise preventive, breakdown, or tyre repair requests' },
        { name: 'Maintenance Approval', route: '/maintenance/approval', icon: 'CheckCircle2', sidebar: false, desc: 'Approve estimated repair budgets before workshop entry' },
        { name: 'Maintenance Work Order', route: '/maintenance/work-orders', icon: 'SlidersHorizontal', sidebar: false, desc: 'Track active workshop jobs and auto-lock vehicle availability' },
        { name: 'Maintenance History', route: '/maintenance/history', icon: 'FileText', sidebar: false, desc: 'Complete lifetime service ledger and repair cost history' },
        { name: 'Vehicle Inspection', route: '/maintenance/inspection', icon: 'CheckCircle2', sidebar: false, desc: 'Pre-trip, post-trip, and periodic safety inspection checklists' },
        { name: 'Service Provider Management', route: '/master/service-provider', icon: 'Building2', sidebar: false, desc: 'Manage authorized OEM garages and roadside repair vendors' },
      ],
    },
    {
      header: 'Fuel & Expense Management', code: 'fuel_expense', icon: 'Fuel', order: 14,
      items: [
        { name: 'Fuel Entry', route: '/fuel-expenses/fuel-entry', icon: 'Fuel', sidebar: true, desc: 'Record vehicle refuelling, rates, and auto-calculate mileage' },
        { name: 'Fuel Card Management', route: '/master/fuel-card', icon: 'CreditCard', sidebar: false, desc: 'Manage fleet petro cards, spend limits, and vehicle links' },
        { name: 'Fuel Consumption', route: '/fuel-expenses/consumption', icon: 'BarChart3', sidebar: false, desc: 'Monitor fuel litres, km/L efficiency, and cost per km' },
        { name: 'Toll Entry', route: '/fuel-expenses/toll', icon: 'DollarSign', sidebar: false, desc: 'Log FASTag and cash highway toll plaza expenses' },
        { name: 'Parking Expenses', route: '/fuel-expenses/parking', icon: 'DollarSign', sidebar: false, desc: 'Record yard, checkpost, and overnight parking charges' },
        { name: 'Driver Advance', route: '/fuel-expenses/advance', icon: 'DollarSign', sidebar: false, desc: 'Issue and settle trip cash advances to drivers' },
        { name: 'Trip Expenses', route: '/fuel-expenses/expenses', icon: 'FileText', sidebar: false, desc: 'Consolidated misc trip expenses (loading, bata, repairs)' },
        { name: 'Expense Approval', route: '/fuel-expenses/approval', icon: 'CheckCircle2', sidebar: false, desc: 'Review and approve or reject submitted trip expense claims' },
        { name: 'Trip Costing', route: '/fuel-expenses/costing', icon: 'BarChart3', sidebar: false, desc: 'Full trip P&L: freight revenue vs fuel, toll, vendor & misc costs' },
      ],
    },
    {
      header: 'Reports & Analytics', code: 'reports', icon: 'BarChart3', order: 15,
      items: [
        { name: 'Vehicle Utilization Report', route: '/reports/vehicle-utilization', icon: 'BarChart3', sidebar: true, desc: 'Trips, distance, and payload utilization across company & vendor vehicles' },
        { name: 'Vehicle Availability Report', route: '/reports/vehicle-availability', icon: 'Truck', sidebar: false, desc: 'Real-time fleet readiness breakdown across branches' },
        { name: 'Driver Performance Report', route: '/reports/driver-performance', icon: 'UserCheck', sidebar: false, desc: 'Driver safety, punctuality, trips completed, and rating analytics' },
        { name: 'Trip Summary Report', route: '/reports/trip-summary', icon: 'Navigation', sidebar: false, desc: 'Trip lifecycle status, distance, and mode distribution summary' },
        { name: 'Trip Delay Report', route: '/reports/trip-delay', icon: 'Clock', sidebar: false, desc: 'Delay frequency, minutes lost, and root-cause breakdown' },
        { name: 'Delivery Performance Report', route: '/reports/delivery-performance', icon: 'Package', sidebar: false, desc: 'On-time POD delivery rates vs partial/failed consignments' },
        { name: 'Fuel Consumption Report', route: '/reports/fuel-consumption', icon: 'Fuel', sidebar: false, desc: 'Vehicle-wise fuel spend, litres consumed, and average mileage' },
        { name: 'Maintenance Report', route: '/reports/maintenance', icon: 'Wrench', sidebar: false, desc: 'Preventive vs breakdown maintenance costs and downtime' },
        { name: 'Trip Cost Report', route: '/reports/trip-cost', icon: 'DollarSign', sidebar: false, desc: 'End-to-end trip revenue, expenses, and net margin analysis' },
        { name: 'Branch / Region Performance Reports', route: '/reports/branch-region', icon: 'Building2', sidebar: false, desc: 'Comparative volume, revenue, and trip count across branches & regions' },
        { name: 'Expense Reports', route: '/reports/expense', icon: 'FileText', sidebar: false, desc: 'Category-wise toll, parking, fuel, and advance settlement report' },
      ],
    },
    {
      header: 'Notifications & Alerts', code: 'alerts', icon: 'Bell', order: 16,
      items: [
        { name: 'Vehicle Document Expiry Alerts', route: '/alerts/vehicle-docs', icon: 'Bell', sidebar: true, desc: 'Expiring insurance, fitness, permit, and PUC certificates' },
        { name: 'Driver Licence Expiry Alerts', route: '/alerts/driver-licences', icon: 'AlertTriangle', sidebar: false, desc: 'Expiring internal & external driver driving licences' },
        { name: 'Maintenance Due Alerts', route: '/alerts/maintenance', icon: 'Wrench', sidebar: false, desc: 'Upcoming preventive service dates and odometer thresholds' },
        { name: 'Trip Approval Notifications', route: '/alerts/trip-approvals', icon: 'CheckCircle2', sidebar: false, desc: 'Trips awaiting managerial clearance before dispatch' },
        { name: 'Trip Delay Notifications', route: '/alerts/trip-delays', icon: 'Clock', sidebar: false, desc: 'Active delays and revised ETA warnings' },
        { name: 'Delivery Failure Notifications', route: '/alerts/delivery-failures', icon: 'XCircle', sidebar: false, desc: 'Failed or damaged POD delivery exceptions' },
        { name: 'Breakdown and Incident Notifications', route: '/alerts/incidents', icon: 'AlertTriangle', sidebar: false, desc: 'Open roadside breakdowns and transit safety incidents' },
        { name: 'Pending Approval Notifications', route: '/alerts/pending-approvals', icon: 'Bell', sidebar: false, desc: 'All pending approval tasks across Trips, Maintenance & Expenses' },
      ],
    },
  ];

  // Shift System Masters & Options after Alerts
  await pool.query(`UPDATE public.tbl_menu_mst_header SET display_order = 17 WHERE header_name = 'System Masters';`);
  await pool.query(`UPDATE public.tbl_menu_mst_header SET display_order = 18 WHERE header_name = 'Options';`);

  const allSubMenuIds = [];
  for (const cat of menuCatalog) {
    const hRes = await pool.query(`
      INSERT INTO public.tbl_menu_mst_header (header_name, header_code, icon_name, display_order, is_active)
      VALUES ($1, $2, $3, $4, true)
      ON CONFLICT (header_name) DO UPDATE SET
        header_code = EXCLUDED.header_code,
        icon_name = EXCLUDED.icon_name,
        display_order = EXCLUDED.display_order,
        updated_at = NOW()
      RETURNING header_id;
    `, [cat.header, cat.code, cat.icon, cat.order]);

    const headerId = hRes.rows[0].header_id;
    let itemOrd = 1;
    for (const sm of cat.items) {
      const existing = await pool.query(
        `SELECT sub_menu_id FROM public.tbl_sub_menu_mst WHERE route_path = $1 LIMIT 1;`,
        [sm.route]
      );
      let smId;
      if (existing.rows.length > 0) {
        smId = existing.rows[0].sub_menu_id;
        await pool.query(`
          UPDATE public.tbl_sub_menu_mst
          SET header_id = $1, sub_menu_name = $2, icon_name = $3, display_order = $4, is_sidebar_visible = $5, description = $6, is_active = true, updated_at = NOW()
          WHERE sub_menu_id = $7;
        `, [headerId, sm.name, sm.icon, itemOrd, sm.sidebar, sm.desc, smId]);
      } else {
        const ins = await pool.query(`
          INSERT INTO public.tbl_sub_menu_mst
            (header_id, sub_menu_name, route_path, icon_name, display_order, is_sidebar_visible, description, is_active)
          VALUES ($1, $2, $3, $4, $5, $6, $7, true)
          RETURNING sub_menu_id;
        `, [headerId, sm.name, sm.route, sm.icon, itemOrd, sm.sidebar, sm.desc]);
        smId = ins.rows[0].sub_menu_id;
      }
      allSubMenuIds.push(smId);
      itemOrd++;
    }
    console.log(`✓ Menu Header [${cat.header}]: ${cat.items.length} submenus registered`);
  }

  // ==========================================================================
  // 6. ROLE & EMPLOYEE MENU PERMISSIONS MAPPING
  // ==========================================================================
  console.log('\n--- 6. Granting Role & Employee Permissions ---');
  const adminRoleRes = await pool.query(`SELECT u_role_id FROM public.tbl_role_mst WHERE c_role_code = 'ADMIN' LIMIT 1;`);
  if (adminRoleRes.rows.length > 0) {
    const adminRoleId = adminRoleRes.rows[0].u_role_id;
    for (const smId of allSubMenuIds) {
      await pool.query(`
        INSERT INTO public.tbl_role_menu_mapping (role_id, role_code, sub_menu_id, can_view, can_add, can_edit, can_delete, is_active)
        VALUES ($1, 'ADMIN', $2, true, true, true, true, true)
        ON CONFLICT (role_code, sub_menu_id) DO UPDATE SET
          can_view = true, can_add = true, can_edit = true, can_delete = true, is_active = true, updated_at = NOW();
      `, [adminRoleId, smId]);
    }
  }

  const allEmps = await pool.query(`SELECT u_employee_id FROM public.tbl_employee_mst;`);
  for (const emp of allEmps.rows) {
    for (const smId of allSubMenuIds) {
      await pool.query(`
        INSERT INTO public.tbl_employee_menu_mapping (employee_id, sub_menu_id, is_granted, can_view, can_add, can_edit, can_delete, is_active)
        VALUES ($1, $2, true, true, true, true, true, true)
        ON CONFLICT (employee_id, sub_menu_id) DO UPDATE SET
          is_granted = true, can_view = true, can_add = true, can_edit = true, can_delete = true, is_active = true, updated_at = NOW();
      `, [emp.u_employee_id, smId]);
    }
  }

  console.log(`✓ Mapped ${allSubMenuIds.length} new submenus to ADMIN role and ${allEmps.rows.length} employee(s).`);
  console.log('\n=== ENTERPRISE TMS MODULES SETUP COMPLETED SUCCESSFULLY! ===');
  await pool.end();
}

setup().catch(err => {
  console.error('Setup failed:', err);
  pool.end();
  process.exit(1);
});
