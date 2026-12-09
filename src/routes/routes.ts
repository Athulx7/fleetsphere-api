import { Router } from 'express';
import { AuthController } from '../controllers/authController.js';
import { EmployeeController } from '../controllers/employeeController.js';
import { DynamicMasterController } from '../controllers/dynamicMasterController.js';
import { MenuMasterController } from '../controllers/menuMasterController.js';
import { UserManagementController } from '../controllers/userManagementController.js';
import { ControlPanelController } from '../controllers/controlPanelController.js';
import { UserThemeController } from '../controllers/userThemeController.js';
import { DriverManagementController } from '../controllers/driverManagementController.js';
import { OrderShipmentController } from '../controllers/orderShipmentController.js';
import { TripWorkflowController } from '../controllers/tripWorkflowController.js';
import { ApprovalController } from '../controllers/approvalController.js';
import { DispatchController } from '../controllers/dispatchController.js';
import { TripExecutionController } from '../controllers/tripExecutionController.js';
import { MaintenanceController } from '../controllers/maintenanceController.js';
import { FuelExpenseController } from '../controllers/fuelExpenseController.js';
import { ReportsAlertsController } from '../controllers/reportsAlertsController.js';
import { requireMenuPermission } from '../utils/tmsHelpers.js';
import {
  authenticateToken,
  resolveTenantDatabase,
  requirePermission,
} from '../middleware/authMiddleware.js';

const router = Router();

// ============================================================================
// 1. Authentication Routes (/api/auth)
// ============================================================================
router.post('/auth/login', AuthController.login);
router.post('/auth/logout', AuthController.logout);
router.get(
  '/auth/me',
  authenticateToken,
  resolveTenantDatabase,
  AuthController.getMe
);

// ============================================================================
// 2. Employee Routes (/api/employees)
// ============================================================================
router.get(
  '/employees',
  authenticateToken,
  resolveTenantDatabase,
  requirePermission('employee.view'),
  EmployeeController.getEmployees
);

router.post(
  '/employees',
  authenticateToken,
  resolveTenantDatabase,
  requirePermission('employee.create'),
  EmployeeController.createEmployee
);

// ============================================================================
// 3. Dynamic Master Routes (/api/dynamic-master)
// ============================================================================
// Metadata & Schema
router.get(
  '/dynamic-master/:masterCode/metadata',
  authenticateToken,
  resolveTenantDatabase,
  DynamicMasterController.getMetadata
);

// Dropdown Options Lookup
router.get(
  '/dynamic-master/:masterCode/dropdown/:columnName',
  authenticateToken,
  resolveTenantDatabase,
  DynamicMasterController.getDropdownOptions
);

// Next Auto Code
router.get(
  '/dynamic-master/:masterCode/next-code/:columnName',
  authenticateToken,
  resolveTenantDatabase,
  DynamicMasterController.getNextCode
);

// Master CRUD
router.get(
  '/dynamic-master/:masterCode',
  authenticateToken,
  resolveTenantDatabase,
  DynamicMasterController.getList
);

router.get(
  '/dynamic-master/:masterCode/:id',
  authenticateToken,
  resolveTenantDatabase,
  DynamicMasterController.getRecordById
);

router.post(
  '/dynamic-master/:masterCode',
  authenticateToken,
  resolveTenantDatabase,
  DynamicMasterController.createRecord
);

router.put(
  '/dynamic-master/:masterCode/:id',
  authenticateToken,
  resolveTenantDatabase,
  DynamicMasterController.updateRecord
);

router.delete(
  '/dynamic-master/:masterCode/:id',
  authenticateToken,
  resolveTenantDatabase,
  DynamicMasterController.deleteRecord
);

// ============================================================================
// 4. Menu Master & Access Mapping Routes (/api/menus & /api/mainMenu)
// ============================================================================
// Dynamic User Menu Tree & Main Menu Grid
router.get(
  '/mainMenu',
  authenticateToken,
  resolveTenantDatabase,
  MenuMasterController.getMainMenu
);

router.get(
  '/menus/main-menu',
  authenticateToken,
  resolveTenantDatabase,
  MenuMasterController.getMainMenu
);

router.get(
  '/menus/user-menu',
  authenticateToken,
  resolveTenantDatabase,
  MenuMasterController.getUserMenuTree
);

// Auxiliary lists for mapping
router.get(
  '/menus/roles',
  authenticateToken,
  resolveTenantDatabase,
  MenuMasterController.getRoles
);

router.get(
  '/menus/employees',
  authenticateToken,
  resolveTenantDatabase,
  MenuMasterController.getEmployees
);

router.get(
  '/menus/designations',
  authenticateToken,
  resolveTenantDatabase,
  MenuMasterController.getDesignations
);

// Menu Headers CRUD
router.get(
  '/menus/headers',
  authenticateToken,
  resolveTenantDatabase,
  MenuMasterController.getHeaders
);

router.post(
  '/menus/headers',
  authenticateToken,
  resolveTenantDatabase,
  MenuMasterController.createHeader
);

router.put(
  '/menus/headers/:headerId',
  authenticateToken,
  resolveTenantDatabase,
  MenuMasterController.updateHeader
);

router.delete(
  '/menus/headers/:headerId',
  authenticateToken,
  resolveTenantDatabase,
  MenuMasterController.deleteHeader
);

// Sub-Menus CRUD
router.get(
  '/menus/sub-menus',
  authenticateToken,
  resolveTenantDatabase,
  MenuMasterController.getSubMenus
);

router.post(
  '/menus/sub-menus',
  authenticateToken,
  resolveTenantDatabase,
  MenuMasterController.createSubMenu
);

router.put(
  '/menus/sub-menus-batch',
  authenticateToken,
  resolveTenantDatabase,
  MenuMasterController.updateSubMenuBatch
);

router.put(
  '/menus/sub-menus/:subMenuId',
  authenticateToken,
  resolveTenantDatabase,
  MenuMasterController.updateSubMenu
);

router.delete(
  '/menus/sub-menus/:subMenuId',
  authenticateToken,
  resolveTenantDatabase,
  MenuMasterController.deleteSubMenu
);

// Role Menu Mappings
router.get(
  '/menus/mappings/role/:roleCode',
  authenticateToken,
  resolveTenantDatabase,
  MenuMasterController.getRoleMappings
);

router.post(
  '/menus/mappings/role',
  authenticateToken,
  resolveTenantDatabase,
  MenuMasterController.saveRoleMappings
);

// Employee Menu Mappings
router.get(
  '/menus/mappings/employee/:employeeId',
  authenticateToken,
  resolveTenantDatabase,
  MenuMasterController.getEmployeeMappings
);

router.post(
  '/menus/mappings/employee',
  authenticateToken,
  resolveTenantDatabase,
  MenuMasterController.saveEmployeeMappings
);

// ============================================================================
// 5. User Management & Provisioning Routes (/api/user-management)
// ============================================================================
router.get(
  '/user-management',
  authenticateToken,
  resolveTenantDatabase,
  UserManagementController.getUsers
);

router.get(
  '/user-management/stats',
  authenticateToken,
  resolveTenantDatabase,
  UserManagementController.getStats
);

router.get(
  '/user-management/config',
  authenticateToken,
  resolveTenantDatabase,
  UserManagementController.getConfig
);

router.put(
  '/user-management/config',
  authenticateToken,
  resolveTenantDatabase,
  UserManagementController.updateConfig
);

router.get(
  '/user-management/validate-employee/:empCode',
  authenticateToken,
  resolveTenantDatabase,
  UserManagementController.validateEmployee
);

router.get(
  '/user-management/next-code',
  authenticateToken,
  resolveTenantDatabase,
  UserManagementController.getNextCode
);

router.get(
  '/user-management/dropdowns',
  authenticateToken,
  resolveTenantDatabase,
  UserManagementController.getDropdowns
);

router.get(
  '/user-management/:id',
  authenticateToken,
  resolveTenantDatabase,
  UserManagementController.getUserById
);

router.post(
  '/user-management',
  authenticateToken,
  resolveTenantDatabase,
  UserManagementController.createUser
);

router.put(
  '/user-management/:id',
  authenticateToken,
  resolveTenantDatabase,
  UserManagementController.updateUser
);

router.post(
  '/user-management/:id/close',
  authenticateToken,
  resolveTenantDatabase,
  UserManagementController.closeUser
);

router.post(
  '/user-management/:id/reopen',
  authenticateToken,
  resolveTenantDatabase,
  UserManagementController.reopenUser
);

router.delete(
  '/user-management/:id',
  authenticateToken,
  resolveTenantDatabase,
  UserManagementController.deleteUser
);

// ============================================================================
// 6. Control Panel & Setup Module Routes (/api/control-panel & /api/setup-module)
// ============================================================================
router.get(
  '/control-panel/modules',
  authenticateToken,
  resolveTenantDatabase,
  ControlPanelController.getModules
);

router.get(
  '/control-panel/modules/:moduleCode',
  authenticateToken,
  resolveTenantDatabase,
  ControlPanelController.getModuleSettings
);

router.put(
  '/control-panel/modules/:moduleCode',
  authenticateToken,
  resolveTenantDatabase,
  ControlPanelController.updateModuleSettings
);

router.post(
  '/control-panel/modules/:moduleCode/reset',
  authenticateToken,
  resolveTenantDatabase,
  ControlPanelController.resetModuleSettings
);

router.get(
  '/setup-module/overview',
  authenticateToken,
  resolveTenantDatabase,
  ControlPanelController.getSetupOverview
);

// ============================================================================
// 7. User Theme Style & Personalize Routes (/api/user/theme-preferences)
// Available for ALL authenticated users
// ============================================================================
router.get(
  '/user/theme-preferences',
  authenticateToken,
  resolveTenantDatabase,
  UserThemeController.getPreferences
);

router.post(
  '/user/theme-preferences',
  authenticateToken,
  resolveTenantDatabase,
  UserThemeController.savePreferences
);

router.delete(
  '/user/theme-preferences',
  authenticateToken,
  resolveTenantDatabase,
  UserThemeController.resetPreferences
);

// ============================================================================
// 8. Driver Management Routes (/api/drivers)
// ============================================================================
router.get('/drivers/profiles', authenticateToken, resolveTenantDatabase, requireMenuPermission('/drivers', 'view'), DriverManagementController.getProfiles);
router.put('/drivers/availability', authenticateToken, resolveTenantDatabase, requireMenuPermission('/drivers', 'edit'), DriverManagementController.updateAvailability);
router.get('/drivers/assignment-history', authenticateToken, resolveTenantDatabase, requireMenuPermission('/drivers', 'view'), DriverManagementController.getAssignmentHistory);
router.get('/drivers/performance', authenticateToken, resolveTenantDatabase, requireMenuPermission('/drivers', 'view'), DriverManagementController.getPerformance);
router.post('/drivers/performance', authenticateToken, resolveTenantDatabase, requireMenuPermission('/drivers', 'add'), DriverManagementController.addPerformanceLog);

// ============================================================================
// 9. Order & Shipment Management Routes (/api/orders & /api/shipments)
// ============================================================================
router.get('/orders/lookups', authenticateToken, resolveTenantDatabase, requireMenuPermission('/orders', 'view'), OrderShipmentController.getLookups);
router.get('/orders', authenticateToken, resolveTenantDatabase, requireMenuPermission('/orders', 'view'), OrderShipmentController.getOrders);
router.post('/orders', authenticateToken, resolveTenantDatabase, requireMenuPermission('/orders', 'add'), OrderShipmentController.createOrder);
router.put('/orders/:id/allocate', authenticateToken, resolveTenantDatabase, requireMenuPermission('/orders', 'edit'), OrderShipmentController.allocateOrder);
router.put('/orders/:id/schedule', authenticateToken, resolveTenantDatabase, requireMenuPermission('/orders', 'edit'), OrderShipmentController.scheduleOrder);
router.put('/orders/:id/cancel', authenticateToken, resolveTenantDatabase, requireMenuPermission('/orders', 'edit'), OrderShipmentController.cancelOrder);
router.post('/orders/load-plan-check', authenticateToken, resolveTenantDatabase, requireMenuPermission('/orders', 'view'), OrderShipmentController.checkLoadPlan);
router.get('/shipments', authenticateToken, resolveTenantDatabase, requireMenuPermission('/orders', 'view'), OrderShipmentController.getShipments);
router.post('/shipments', authenticateToken, resolveTenantDatabase, requireMenuPermission('/orders', 'add'), OrderShipmentController.createShipment);

// ============================================================================
// 10. Trip Planning & Management Routes (/api/trips)
// ============================================================================
router.get('/trips/lookups', authenticateToken, resolveTenantDatabase, requireMenuPermission('/trips', 'view'), TripWorkflowController.getLookups);
router.get('/trips', authenticateToken, resolveTenantDatabase, requireMenuPermission('/trips', 'view'), TripWorkflowController.getTrips);
router.post('/trips', authenticateToken, resolveTenantDatabase, requireMenuPermission('/trips', 'add'), TripWorkflowController.createTrip);
router.put('/trips/:id/assign-vehicle', authenticateToken, resolveTenantDatabase, requireMenuPermission('/trips', 'edit'), TripWorkflowController.assignVehicle);
router.put('/trips/:id/assign-driver', authenticateToken, resolveTenantDatabase, requireMenuPermission('/trips', 'edit'), TripWorkflowController.assignDriver);
router.put('/trips/:id/assign-shipments', authenticateToken, resolveTenantDatabase, requireMenuPermission('/trips', 'edit'), TripWorkflowController.assignShipments);
router.put('/trips/:id/approve', authenticateToken, resolveTenantDatabase, requireMenuPermission('/trips', 'edit'), TripWorkflowController.approveTrip);
router.put('/trips/:id/cancel', authenticateToken, resolveTenantDatabase, requireMenuPermission('/trips', 'edit'), TripWorkflowController.cancelTrip);

// ============================================================================
// 11. Approval Workflow Routes (/api/approvals)
// ============================================================================
router.get('/approvals/configs', authenticateToken, resolveTenantDatabase, requireMenuPermission('/approvals', 'view'), ApprovalController.getConfigs);
router.post('/approvals/configs', authenticateToken, resolveTenantDatabase, requireMenuPermission('/approvals', 'add'), ApprovalController.saveConfig);
router.post('/approvals/assignments', authenticateToken, resolveTenantDatabase, requireMenuPermission('/approvals', 'add'), ApprovalController.saveAssignment);
router.delete('/approvals/assignments/:id', authenticateToken, resolveTenantDatabase, requireMenuPermission('/approvals', 'delete'), ApprovalController.deleteAssignment);
router.get('/approvals/pending', authenticateToken, resolveTenantDatabase, requireMenuPermission('/approvals', 'view'), ApprovalController.getPending);
router.get('/approvals/history', authenticateToken, resolveTenantDatabase, requireMenuPermission('/approvals', 'view'), ApprovalController.getHistory);
router.post('/approvals/:id/decide', authenticateToken, resolveTenantDatabase, requireMenuPermission('/approvals', 'edit'), ApprovalController.decide);

// ============================================================================
// 12. Dispatch Management Routes (/api/dispatch)
// ============================================================================
router.get('/dispatch', authenticateToken, resolveTenantDatabase, requireMenuPermission('/dispatch', 'view'), DispatchController.getDispatches);
router.post('/dispatch/plan', authenticateToken, resolveTenantDatabase, requireMenuPermission('/dispatch', 'add'), DispatchController.planDispatch);
router.post('/dispatch/:id/confirm', authenticateToken, resolveTenantDatabase, requireMenuPermission('/dispatch', 'edit'), DispatchController.confirmDispatch);

// ============================================================================
// 13. Trip Execution & Delivery Management Routes (/api/execution)
// ============================================================================
router.get('/execution/overview', authenticateToken, resolveTenantDatabase, requireMenuPermission('/execution', 'view'), TripExecutionController.getOverview);
router.post('/execution/trips/:id/start', authenticateToken, resolveTenantDatabase, requireMenuPermission('/execution', 'edit'), TripExecutionController.startTrip);
router.post('/execution/tracking', authenticateToken, resolveTenantDatabase, requireMenuPermission('/execution', 'add'), TripExecutionController.logTracking);
router.put('/execution/stops/:stopId', authenticateToken, resolveTenantDatabase, requireMenuPermission('/execution', 'edit'), TripExecutionController.updateStop);
router.post('/execution/shipments/:shipmentId/pickup', authenticateToken, resolveTenantDatabase, requireMenuPermission('/execution', 'edit'), TripExecutionController.confirmPickup);
router.post('/execution/pod', authenticateToken, resolveTenantDatabase, requireMenuPermission('/execution', 'add'), TripExecutionController.recordPod);
router.post('/execution/incidents', authenticateToken, resolveTenantDatabase, requireMenuPermission('/execution', 'add'), TripExecutionController.reportIncident);
router.put('/execution/incidents/:id/resolve', authenticateToken, resolveTenantDatabase, requireMenuPermission('/execution', 'edit'), TripExecutionController.resolveIncident);
router.post('/execution/delays', authenticateToken, resolveTenantDatabase, requireMenuPermission('/execution', 'add'), TripExecutionController.logDelay);
router.post('/execution/trips/:id/close', authenticateToken, resolveTenantDatabase, requireMenuPermission('/execution', 'edit'), TripExecutionController.closeTrip);

// ============================================================================
// 14. Vehicle Maintenance Management Routes (/api/maintenance)
// ============================================================================
router.get('/maintenance/overview', authenticateToken, resolveTenantDatabase, requireMenuPermission('/maintenance', 'view'), MaintenanceController.getOverview);
router.post('/maintenance/schedules', authenticateToken, resolveTenantDatabase, requireMenuPermission('/maintenance', 'add'), MaintenanceController.createSchedule);
router.post('/maintenance/requests', authenticateToken, resolveTenantDatabase, requireMenuPermission('/maintenance', 'add'), MaintenanceController.createRequest);
router.put('/maintenance/requests/:id/approve', authenticateToken, resolveTenantDatabase, requireMenuPermission('/maintenance', 'edit'), MaintenanceController.approveRequest);
router.post('/maintenance/work-orders', authenticateToken, resolveTenantDatabase, requireMenuPermission('/maintenance', 'add'), MaintenanceController.createWorkOrder);
router.put('/maintenance/work-orders/:id/complete', authenticateToken, resolveTenantDatabase, requireMenuPermission('/maintenance', 'edit'), MaintenanceController.completeWorkOrder);
router.post('/maintenance/inspections', authenticateToken, resolveTenantDatabase, requireMenuPermission('/maintenance', 'add'), MaintenanceController.recordInspection);

// ============================================================================
// 15. Fuel & Expense Management Routes (/api/fuel-expenses)
// ============================================================================
router.get('/fuel-expenses/overview', authenticateToken, resolveTenantDatabase, requireMenuPermission('/fuel-expenses', 'view'), FuelExpenseController.getOverview);
router.post('/fuel-expenses/fuel', authenticateToken, resolveTenantDatabase, requireMenuPermission('/fuel-expenses', 'add'), FuelExpenseController.addFuelEntry);
router.post('/fuel-expenses/advance', authenticateToken, resolveTenantDatabase, requireMenuPermission('/fuel-expenses', 'add'), FuelExpenseController.issueAdvance);
router.put('/fuel-expenses/advance/:id/settle', authenticateToken, resolveTenantDatabase, requireMenuPermission('/fuel-expenses', 'edit'), FuelExpenseController.settleAdvance);
router.post('/fuel-expenses/expense', authenticateToken, resolveTenantDatabase, requireMenuPermission('/fuel-expenses', 'add'), FuelExpenseController.addExpense);
router.put('/fuel-expenses/expense/:id/approve', authenticateToken, resolveTenantDatabase, requireMenuPermission('/fuel-expenses', 'edit'), FuelExpenseController.approveExpense);

// ============================================================================
// 16. Reports & Alerts Routes (/api/reports & /api/alerts)
// ============================================================================
router.get('/reports/filters', authenticateToken, resolveTenantDatabase, requireMenuPermission('/reports', 'view'), ReportsAlertsController.getFilterLookups);
router.get('/reports/:reportType', authenticateToken, resolveTenantDatabase, requireMenuPermission('/reports', 'view'), ReportsAlertsController.getReport);
router.get('/alerts', authenticateToken, resolveTenantDatabase, requireMenuPermission('/alerts', 'view'), ReportsAlertsController.getAlerts);

export default router;
