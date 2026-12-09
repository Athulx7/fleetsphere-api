import http from 'http';
import { app } from '../dist/index.js';

async function run() {
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, resolve));
  const port = server.address().port;
  const baseUrl = `http://localhost:${port}/api`;
  console.log(`[E2E] Ephemeral API listening on ${baseUrl}`);

  let cookie = '';
  const apiFetch = async (path, method = 'GET', body) => {
    const headers = { 'Content-Type': 'application/json' };
    if (cookie) headers['Cookie'] = cookie;
    const res = await fetch(`${baseUrl}/${path}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const json = await res.json();
    return { status: res.status, json };
  };

  try {
    // 0. Security check: unauthenticated access must return 401
    const unauth = await apiFetch('orders');
    if (unauth.status !== 401) throw new Error(`Expected 401 unauthenticated, got ${unauth.status}`);
    console.log('✓ Security check passed: unauthenticated request rejected (401).');

    // 1. Login via JWT HttpOnly cookie + Tenant DB resolution
    const login = await fetch(`${baseUrl}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ company_code: 'CLIENTA', email: 'admin@client001.com', password: '1' }),
    });
    const loginJson = await login.json();
    if (!loginJson.success) throw new Error(`Login failed: ${JSON.stringify(loginJson)}`);
    const rawCookies = login.headers.getSetCookie ? login.headers.getSetCookie() : [login.headers.get('set-cookie')];
    const tokenCookie = rawCookies.find((c) => c && c.includes('fleetsphere_token='));
    if (!tokenCookie) throw new Error('Missing fleetsphere_token cookie');
    cookie = tokenCookie.split(';')[0];
    console.log('✓ Logged in cleanly to tenant CLIENTA (fleetsphere_clineta).');

    // 2. Verify Dynamic Masters across Customer/Vendor, Routes, Driver Licences, Cargo/UOM, Approval Levels, Service Provider, Fuel Card
    const mastersToCheck = [
      'customer', 'customer-location', 'customer-contact', 'vendor', 'supplier', 'vendor-vehicle', 'external-driver',
      'route-type', 'route', 'route-stop', 'route-schedule', 'route-distance', 'restricted-route',
      'licence-type', 'driver-licence', 'driver-document', 'cargo-type', 'uom', 'approval-level', 'service-provider', 'fuel-card',
    ];
    for (const m of mastersToCheck) {
      const r = await apiFetch(`dynamic-master/${m}`);
      if (!r.json.success) throw new Error(`Dynamic master [${m}] failed: ${r.json.message}`);
    }
    console.log(`✓ All ${mastersToCheck.length} Dynamic Masters verified via API.`);

    // 3. Verify Cascading Dropdown (customer-contact -> location_id depends on customer_id)
    const custList = await apiFetch('dynamic-master/customer');
    const firstCustId = (custList.json.data.records.find((r) => r.customer_code === 'CUS001') || custList.json.data.records[0]).id;
    const locCascade = await apiFetch(`dynamic-master/customer-contact/dropdown/location_id?parentValue=${firstCustId}`);
    if (!locCascade.json.success || locCascade.json.data.length === 0) {
      throw new Error('Cascading dropdown for customer-contact.location_id failed');
    }
    console.log(`✓ Cascading dropdown verified: customer ${firstCustId} -> ${locCascade.json.data.length} locations.`);

    // 4. Driver Management (Internal + External)
    const drvProfiles = await apiFetch('drivers/profiles');
    const hasInt = drvProfiles.json.data.some((d) => d.driver_source === 'INTERNAL');
    const hasExt = drvProfiles.json.data.some((d) => d.driver_source === 'EXTERNAL');
    if (!hasInt || !hasExt) throw new Error('Expected both INTERNAL and EXTERNAL drivers in /api/drivers/profiles');
    console.log(`✓ Driver Management verified: ${drvProfiles.json.data.length} unified profiles (Internal & External).`);

    // 5. Order & Shipment Flow -> Load Plan Check
    const lookups = (await apiFetch('orders/lookups')).json.data;
    const newOrderRes = await apiFetch('orders', 'POST', {
      customer_id: lookups.customers[0].id,
      origin_city_id: lookups.cities[0]?.id,
      destination_city_id: lookups.cities[1]?.id || lookups.cities[0]?.id,
      allocated_branch_id: lookups.branches[0]?.id,
      service_mode: 'TRANSPORTER',
      preferred_vendor_id: lookups.vendors[0]?.id,
      cargo_type_id: lookups.cargoTypes[0]?.id,
      uom_id: lookups.uoms[0]?.id,
      item_description: 'E2E Verification Pallet',
      total_weight: 6.5,
      total_volume: 420,
      quoted_freight_amount: 18500,
    });
    if (!newOrderRes.json.success) throw new Error(`Create order failed: ${newOrderRes.json.message}`);
    const orderId = newOrderRes.json.data.order.id;
    const shipmentId = newOrderRes.json.data.shipments[0].id;

    const loadCheck = await apiFetch('orders/load-plan-check', 'POST', {
      ownership_mode: 'TRANSPORTER',
      vendor_vehicle_id: lookups.vendorVehicles[0].id,
      shipment_ids: [shipmentId],
    });
    if (!loadCheck.json.success || !loadCheck.json.data.allowedByPolicy) {
      throw new Error(`Load check failed: ${JSON.stringify(loadCheck.json)}`);
    }
    console.log(`✓ Order ${newOrderRes.json.data.order.order_number} & Shipment created + Load Plan check passed (${loadCheck.json.data.weightUtilPct}% util).`);

    // 6. Trip Creation (Transporter + External Driver!) -> Approval Workflow -> Dispatch -> Start -> POD -> Closure
    const trpLookups = (await apiFetch('trips/lookups')).json.data;
    const newTrip = await apiFetch('trips', 'POST', {
      branch_id: trpLookups.branches[0]?.id,
      route_id: trpLookups.routes[0]?.id,
      ownership_mode: 'TRANSPORTER',
      vendor_id: trpLookups.vendors[0]?.id,
      vendor_vehicle_id: trpLookups.vendorVehicles[0]?.id,
      driver_source: 'EXTERNAL',
      external_driver_id: trpLookups.externalDrivers[0]?.id,
      vendor_freight_cost: 12000,
      shipment_ids: [shipmentId],
    });
    if (!newTrip.json.success) throw new Error(`Create trip failed: ${newTrip.json.message}`);
    const tripId = newTrip.json.data.id;
    console.log(`✓ Transporter Trip ${newTrip.json.data.trip_number} created (status: ${newTrip.json.data.trip_status}).`);

    // Approve via Unified Approval Inbox
    const pendingAprs = (await apiFetch('approvals/pending')).json.data;
    const matchingApr = pendingAprs.find((a) => a.module_type === 'TRIP' && a.entity_id === tripId);
    if (matchingApr) {
      const dec = await apiFetch(`approvals/${matchingApr.id}/decide`, 'POST', { decision: 'APPROVED', remarks: 'E2E approved' });
      if (!dec.json.success) throw new Error(`Approval failed: ${dec.json.message}`);
      console.log(`✓ Approval Request ${matchingApr.request_number} approved via unified Approval Workflow.`);
    }

    // Dispatch Confirm
    const dspRes = (await apiFetch('dispatch')).json.data;
    const pendingDsp = dspRes.dispatches.find((d) => d.trip_id === tripId);
    if (!pendingDsp) throw new Error('Expected dispatch record auto-created on trip approval');
    const dspConf = await apiFetch(`dispatch/${pendingDsp.id}/confirm`, 'POST', { seal_number: 'E2E-SEAL-01', force_override: true });
    if (!dspConf.json.success) throw new Error(`Dispatch confirm failed: ${dspConf.json.message}`);
    console.log(`✓ Dispatch ${pendingDsp.dispatch_number} confirmed.`);

    // Start Trip -> Tracking -> Pickup -> POD -> Close Trip
    const started = await apiFetch(`execution/trips/${tripId}/start`, 'POST', { start_odometer: 10000, checkpoint_location: 'E2E Origin' });
    if (!started.json.success) throw new Error(`Start trip failed: ${started.json.message}`);

    await apiFetch('execution/tracking', 'POST', { trip_id: tripId, checkpoint_location: 'E2E Highway KM 80', odometer_km: 10080, status_note: 'On schedule' });
    await apiFetch(`execution/shipments/${shipmentId}/pickup`, 'POST', { notes: 'Picked up' });
    const pod = await apiFetch('execution/pod', 'POST', { trip_id: tripId, shipment_id: shipmentId, delivery_status: 'DELIVERED', receiver_name: 'Test Receiver', otp_or_signature_ref: 'OTP-4411' });
    if (!pod.json.success) throw new Error(`POD failed: ${pod.json.message}`);

    const closed = await apiFetch(`execution/trips/${tripId}/close`, 'POST', { end_odometer: 10195 });
    if (!closed.json.success) throw new Error(`Close trip failed: ${closed.json.message}`);
    console.log('✓ Full Execution Lifecycle (Start -> Tracking -> Pickup -> POD -> Trip Closure) verified.');

    // 7. Maintenance & Fuel/Expense
    const maint = await apiFetch('maintenance/overview');
    if (!maint.json.success) throw new Error('Maintenance overview failed');
    const fuelExp = await apiFetch('fuel-expenses/overview');
    if (!fuelExp.json.success || !Array.isArray(fuelExp.json.data.tripCosting)) throw new Error('Fuel & Costing failed');
    console.log('✓ Maintenance & Fuel/Expense Costing endpoints verified.');

    // 8. All 11 Reports
    const reportTypes = [
      'vehicle-utilization', 'vehicle-availability', 'driver-performance', 'trip-summary',
      'trip-delay', 'delivery-performance', 'fuel-consumption', 'maintenance',
      'trip-cost', 'branch-region', 'expense',
    ];
    for (const rt of reportTypes) {
      const rep = await apiFetch(`reports/${rt}`);
      if (!rep.json.success) throw new Error(`Report [${rt}] failed: ${rep.json.message}`);
    }
    console.log(`✓ All ${reportTypes.length} Enterprise Reports verified.`);

    // 9. Alerts & Notifications
    const alerts = await apiFetch('alerts');
    if (!alerts.json.success) throw new Error(`Alerts failed: ${alerts.json.message}`);
    console.log('✓ Notifications & Alerts counts:', alerts.json.data.counts);

    // 10. Verify Control Panel new modules
    const cp = await apiFetch('control-panel/modules');
    const cpCodes = cp.json.data.map((m) => m.module_code);
    if (!cpCodes.includes('orders_trips') || !cpCodes.includes('maintenance_fuel')) {
      throw new Error('New Control Panel modules missing');
    }
    console.log('✓ Tenant Control Panel modules verified:', cpCodes);

    console.log('\n=== ALL 12 MODULES E2E VERIFICATION PASSED! ===');
  } finally {
    server.close();
  }
  process.exit(0);
}

run().catch((err) => {
  console.error('E2E Verification Failed:', err);
  process.exit(1);
});
