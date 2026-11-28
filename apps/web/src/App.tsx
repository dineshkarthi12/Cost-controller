import { createBrowserRouter, Navigate, Outlet, RouterProvider, useLocation } from 'react-router';
import { useAuth } from './lib/auth';
import { lazyNamed } from './lib/lazyPage';
import { useLang } from './lib/i18n';
import { AppShell } from './components/layout/AppShell';
import { LoadingBlock, PermissionDenied } from './components/ui';
import { moduleRoutes, type TabDef } from './features/modules';
import { AcceptInvitationPage, AccountPage, ForgotPasswordPage, LoginPage, MfaPage, ResetPasswordPage, SignupPage } from './features/auth/AuthPages';
const DashboardPage = lazyNamed(() => import('./features/dashboard/DashboardPage'), 'DashboardPage');
const TodayPage = lazyNamed(() => import('./features/today/TodayPage'), 'TodayPage');
const ProjectDetailPage = lazyNamed(() => import('./features/projects/ProjectsPage'), 'ProjectDetailPage');
const ProjectsPage = lazyNamed(() => import('./features/projects/ProjectsPage'), 'ProjectsPage');
const ApprovalsPage = lazyNamed(() => import('./features/approvals/ApprovalsPage'), 'ApprovalsPage');
const TasksPage = lazyNamed(() => import('./features/tasks/TasksPage'), 'TasksPage');
const TeamPage = lazyNamed(() => import('./features/team/TeamPage'), 'TeamPage');
const NotificationsPage = lazyNamed(() => import('./features/notifications/NotificationsPage'), 'NotificationsPage');
const EvidencePage = lazyNamed(() => import('./features/evidence/EvidencePage'), 'EvidencePage');
const BudgetPage = lazyNamed(() => import('./features/finance/BudgetPages'), 'BudgetPage');
const CashFlowPage = lazyNamed(() => import('./features/finance/BudgetPages'), 'CashFlowPage');
const ForecastPage = lazyNamed(() => import('./features/finance/BudgetPages'), 'ForecastPage');
const LedgerPage = lazyNamed(() => import('./features/finance/BudgetPages'), 'LedgerPage');
const InvoiceNewPage = lazyNamed(() => import('./features/finance/PayablesPages'), 'InvoiceNewPage');
const PaymentNewPage = lazyNamed(() => import('./features/finance/PayablesPages'), 'PaymentNewPage');
const PayablesOverview = lazyNamed(() => import('./features/finance/PayablesPages'), 'PayablesOverview');
const Gstr2bPage = lazyNamed(() => import('./features/finance/PayablesPages'), 'Gstr2bPage');
const BankReconPage = lazyNamed(() => import('./features/finance/PayablesPages'), 'BankReconPage');
const MonthEndPage = lazyNamed(() => import('./features/finance/MonthEndPage'), 'MonthEndPage');
const PeriodDetailPage = lazyNamed(() => import('./features/finance/MonthEndPage'), 'PeriodDetailPage');
const GrnNewPage = lazyNamed(() => import('./features/procurement/ProcurementPages'), 'GrnNewPage');
const RfqDetailPage = lazyNamed(() => import('./features/procurement/ProcurementPages'), 'RfqDetailPage');
const RfqListPage = lazyNamed(() => import('./features/procurement/ProcurementPages'), 'RfqListPage');
const PoValidationPage = lazyNamed(() => import('./features/procurement/PoValidation'), 'PoValidationPage');
const InventoryPage = lazyNamed(() => import('./features/stock/InventoryPage'), 'InventoryPage');
const ClientBillDetail = lazyNamed(() => import('./features/commercial/BillingPages'), 'ClientBillDetail');
const ClientBillingPage = lazyNamed(() => import('./features/commercial/BillingPages'), 'ClientBillingPage');
const ContractorBillDetail = lazyNamed(() => import('./features/commercial/BillingPages'), 'ContractorBillDetail');
const ContractorBillsPage = lazyNamed(() => import('./features/commercial/BillingPages'), 'ContractorBillsPage');
const SubcontractSummary = lazyNamed(() => import('./features/commercial/BillingPages'), 'SubcontractSummary');
const AttendancePage = lazyNamed(() => import('./features/site/SitePages'), 'AttendancePage');
const EquipmentUtilisation = lazyNamed(() => import('./features/site/SitePages'), 'EquipmentUtilisation');
const ProgressPage = lazyNamed(() => import('./features/site/SitePages'), 'ProgressPage');
const SchedulePage = lazyNamed(() => import('./features/site/SitePages'), 'SchedulePage');
const VerificationQueuePage = lazyNamed(() => import('./features/site/SitePages'), 'VerificationQueuePage');
const PayrollPage = lazyNamed(() => import('./features/site/PayrollPage'), 'PayrollPage');
const DailyLabourPage = lazyNamed(() => import('./features/site/LabourReportPages'), 'DailyLabourPage');
const LabourSummaryPage = lazyNamed(() => import('./features/site/LabourReportPages'), 'LabourSummaryPage');
const ImportButton = lazyNamed(() => import('./features/admin/ImportDialog'), 'ImportButton', null);
const MaterialPresetButton = lazyNamed(() => import('./features/materials/MaterialPresets'), 'MaterialPresetButton', null);
const MaterialRatesPage = lazyNamed(() => import('./features/materials/MaterialRatesPage'), 'MaterialRatesPage');
const SupplierRatingPage = lazyNamed(() => import('./features/materials/SupplierRatingPage'), 'SupplierRatingPage');
const BoqSheet = lazyNamed(() => import('./features/commercial/BoqSheet'), 'BoqSheet');
const DailyPackPage = lazyNamed(() => import('./features/share/DailyPackPage'), 'DailyPackPage');
const BomPage = lazyNamed(() => import('./features/commercial/BomPage'), 'BomPage');
const TakeoffSheetPage = lazyNamed(() => import('./features/commercial/TakeoffSheetPage'), 'TakeoffSheetPage');
const EstimateBenchmarksPage = lazyNamed(() => import('./features/commercial/EstimatePages'), 'EstimateBenchmarksPage');
const EstimateSummaryPage = lazyNamed(() => import('./features/commercial/EstimatePages'), 'EstimateSummaryPage');
const EstimateVersionsPage = lazyNamed(() => import('./features/commercial/EstimatePages'), 'EstimateVersionsPage');
const WhatIfPage = lazyNamed(() => import('./features/commercial/EstimatePages'), 'WhatIfPage');
const CurrentRatesPage = lazyNamed(() => import('./features/commercial/RateAnalysisPages'), 'CurrentRatesPage');
const RateAnalysisPage = lazyNamed(() => import('./features/commercial/RateAnalysisPages'), 'RateAnalysisPage');
const RateChangesPage = lazyNamed(() => import('./features/commercial/RateAnalysisPages'), 'RateChangesPage');
const RateLibraryList = lazyNamed(() => import('./features/commercial/RateAnalysisPages'), 'RateLibraryList');
const RateTemplatePage = lazyNamed(() => import('./features/commercial/RateAnalysisPages'), 'RateTemplatePage');
const TenderDetailPage = lazyNamed(() => import('./features/tenders/TenderPages'), 'TenderDetailPage');
const TenderRegisterPage = lazyNamed(() => import('./features/tenders/TenderPages'), 'TenderRegisterPage');
const MaterialCostPage = lazyNamed(() => import('./features/commercial/MaterialCostPage'), 'MaterialCostPage');
const MyWorkReportPage = lazyNamed(() => import('./features/tasks/WorkReportPages'), 'MyWorkReportPage');
const TeamWorkReportsPage = lazyNamed(() => import('./features/tasks/WorkReportPages'), 'TeamWorkReportsPage');
const WorkReportSummaryPage = lazyNamed(() => import('./features/tasks/WorkReportPages'), 'WorkReportSummaryPage');
const AuditPage = lazyNamed(() => import('./features/admin/AdminPages'), 'AuditPage');
const IntegrationsPage = lazyNamed(() => import('./features/admin/AdminPages'), 'IntegrationsPage');
const SettingsPage = lazyNamed(() => import('./features/admin/AdminPages'), 'SettingsPage');
const SubscriptionPage = lazyNamed(() => import('./features/subscription/SubscriptionPage'), 'SubscriptionPage');
const PlatformPage = lazyNamed(() => import('./features/platform/PlatformPages'), 'PlatformPage');
const PlatformCompanyPage = lazyNamed(() => import('./features/platform/PlatformPages'), 'PlatformCompanyPage');
const UsersPage = lazyNamed(() => import('./features/admin/AdminPages'), 'UsersPage');
const ReportsPage = lazyNamed(() => import('./features/reports/ReportsPage'), 'ReportsPage');
const CloseoutPage = lazyNamed(() => import('./features/closeout/CloseoutPage'), 'CloseoutPage');
const ResourceList = lazyNamed(() => import('./features/resources/ResourceViews'), 'ResourceList');

function RequireAuth() {
  const { me, loading } = useAuth();
  const location = useLocation();
  if (loading) return <div className="p-8"><LoadingBlock rows={6} /></div>;
  if (!me) return <Navigate to={`/login?next=${encodeURIComponent(location.pathname + location.search)}`} replace />;
  if (me.mfaEnrolmentRequired && location.pathname !== '/account') return <Navigate to="/account?mfa=required" replace />;
  return <Outlet />;
}

function Guard({ perm, children }: { perm: string; children: React.ReactNode }) {
  const { can } = useAuth();
  return can(perm) ? <>{children}</> : <PermissionDenied />;
}

const T = (label: string, path: string, resource?: string, extra: Partial<TabDef> = {}): TabDef => ({ label, path, resource, ...extra });

const MODULE_TABS: Record<string, TabDef[]> = {
  manpower: [T('Daily labour report', '/manpower/daily', undefined, { element: <DailyLabourPage /> }), T('Labour summary', '/manpower/summary', undefined, { element: <LabourSummaryPage /> }), T('Manpower reports', '/manpower', 'manpowerReports'), T('Attendance register', '/manpower/attendance', undefined, { element: <AttendancePage /> }), T('Payroll', '/manpower/payroll', undefined, { element: <PayrollPage /> }), T('Workers', '/manpower/workers', 'workers'), T('Labour norms', '/manpower/norms', 'labourNorms')],
  diary: [T('Daily site diary', '/site-diary', 'siteDiaries')],
  progress: [T('Progress overview', '/progress', undefined, { element: <ProgressPage /> }), T('Progress entries', '/progress/entries', 'progressEntries')],
  schedule: [T('Gantt & look-ahead', '/schedule', undefined, { element: <SchedulePage /> }), T('Activities', '/schedule/activities', 'activities')],
  equipment: [T('Equipment register', '/equipment', 'equipment'), T('Daily logs', '/equipment/logs', 'equipmentLogs'), T('Maintenance', '/equipment/maintenance', 'equipmentMaintenance'), T('Utilisation', '/equipment/utilisation', undefined, { element: <EquipmentUtilisation /> })],
  costcodes: [T('Cost codes', '/cost-codes', 'costCodes', { listProps: { actions: <ImportButton kind="COST_CODES" /> } }), T('WBS', '/cost-codes/wbs', 'wbsNodes')],
  boq: [T('BOQ items', '/boq', 'boqItems', { listProps: { actions: <ImportButton kind="BOQ" />, altView: { label: 'Excel view', element: <BoqSheet /> } } }), T('Rate analysis', '/boq/rate-analysis', undefined, { element: <RateAnalysisPage /> }), T('BOM', '/boq/bom', undefined, { element: <BomPage /> }), T('Material cost', '/boq/material-cost', undefined, { element: <MaterialCostPage /> })],
  takeoff: [T('Measurement sheet', '/takeoff', undefined, { element: <TakeoffSheetPage /> }), T('All take-off lines', '/takeoff/lines', 'takeoffs')],
  measurements: [T('Measurement book', '/measurements', 'measurements')],
  verification: [T('Verification queue', '/measurement-verification', undefined, { element: <VerificationQueuePage /> })],
  materials: [
    T('Materials', '/materials', 'materials', { listProps: { actions: <><MaterialPresetButton /><ImportButton kind="MATERIALS" /></> } }),
    T('Rates', '/materials/rates', undefined, { element: <MaterialRatesPage /> }),
    T('Units', '/materials/units', 'uoms'),
    T('Stores', '/materials/stores', 'stores'),
    T('Suppliers & parties', '/materials/parties', 'parties', { listProps: { actions: <ImportButton kind="SUPPLIERS" /> } }),
    T('Supplier rating', '/materials/supplier-rating', undefined, { element: <SupplierRatingPage />, anyOf: ['procurement.view'] }),
  ],
  mr: [T('MR', '/procurement/mr', 'mrs')],
  pr: [T('PR', '/procurement/pr', 'prs')],
  po: [T('PO', '/procurement/po', 'purchaseOrders', { listProps: { statusOptions: ['DRAFT', 'SUBMITTED', 'RETURNED', 'APPROVED', 'PARTIALLY_RECEIVED', 'RECEIVED', 'CLOSED', 'CANCELLED', 'REJECTED'] } })],
  grn: [T('GRN', '/procurement/grn', 'grns', { createElement: <GrnNewPage /> })],
  mir: [T('MIR', '/procurement/mir', 'mirs')],
  issues: [T('Issues & movements', '/stock/issues', 'materialIssues')],
  inventory: [T('Stock & reconciliation', '/stock', undefined, { element: <InventoryPage /> }), T('Physical counts', '/stock/counts', 'stockCounts')],
  expenses: [T('Expenses', '/expenses', 'expenses')],
  budget: [T('Budget control', '/budget', undefined, { element: <BudgetPage /> }), T('Revisions & transfers', '/budget/revisions', 'budgetRevisions'), T('Cost ledger', '/budget/ledger', undefined, { element: <LedgerPage /> })],
  forecast: [T('Cost forecast', '/forecast', undefined, { element: <ForecastPage /> })],
  cashflow: [T('Cash flow', '/cash-flow', undefined, { element: <CashFlowPage /> }), T('Cash flow plan', '/cash-flow/plan', 'cashFlowPlans')],
  payables: [
    T('Overview & aging', '/payables', undefined, { element: <PayablesOverview /> }),
    T('Supplier invoices', '/payables/invoices', 'supplierInvoices', { createElement: <InvoiceNewPage />, listProps: { statusOptions: ['DRAFT', 'SUBMITTED', 'EXCEPTION', 'RETURNED', 'APPROVED', 'PARTIALLY_PAID', 'PAID', 'REJECTED', 'CANCELLED'] } }),
    T('Payments & receipts', '/payables/payments', 'payments', { createElement: <PaymentNewPage /> }),
    T('GSTR-2B match', '/payables/gstr2b', undefined, { element: <Gstr2bPage /> }),
    T('Bank reconciliation', '/payables/bank', undefined, { element: <BankReconPage /> }),
  ],
  subcontractors: [
    T('Subcontractors', '/subcontractors', undefined, { element: <ResourceList resourceKey="parties" basePath="/materials/parties" title="Subcontractors" fixedFilters={{ kinds: 'SUBCONTRACTOR' }} /> }),
    T('Subcontracts', '/subcontractors/contracts', 'subcontracts'),
    T('Reconciliation', '/subcontractors/summary', undefined, { element: <SubcontractSummary /> }),
  ],
  subbills: [T('RA bills', '/subcontractor-bills', undefined, { element: <ContractorBillsPage /> })],
  clientbilling: [T('Client bills & receivables', '/client-billing', undefined, { element: <ClientBillingPage /> }), T('Payment milestones', '/client-billing/milestones', 'billingMilestones'), T('Credit & debit notes', '/client-billing/notes', 'creditNotes')],
  contracts: [T('Contracts', '/contracts', 'contracts')],
  variations: [T('Variations', '/variations', 'variations')],
  risks: [T('Risk register', '/risks', 'risks'), T('Claims & EOT', '/risks/claims', 'claims')],
  quality: [T('Inspections', '/quality', 'inspections'), T('NCR & rework', '/quality/ncrs', 'ncrs'), T('ITP templates', '/quality/templates', 'checklistTemplates')],
  safety: [T('Incidents & observations', '/safety', 'safetyIncidents'), T('Toolbox talks', '/safety/toolbox-talks', 'toolboxTalks')],
  documents: [T('Document register', '/documents', 'documents')],
  transmittals: [T('Transmittals', '/transmittals', 'transmittals'), T('RFIs & technical queries', '/transmittals/rfis', 'rfis')],
  tasks: [T('Tasks', '/tasks', 'tasks', { element: <TasksPage /> })],
  estimate: [T('Summary', '/estimate', undefined, { element: <EstimateSummaryPage /> }), T('What-if', '/estimate/what-if', undefined, { element: <WhatIfPage /> }), T('Versions', '/estimate/versions', undefined, { element: <EstimateVersionsPage /> }), T('Past projects', '/estimate/benchmarks', undefined, { element: <EstimateBenchmarksPage /> })],
  ratelibrary: [T('Rate library', '/rate-library', undefined, { element: <RateLibraryList /> }), T('Current rates', '/rate-library/current', undefined, { element: <CurrentRatesPage /> }), T('Rate changes', '/rate-library/changes', undefined, { element: <RateChangesPage /> })],
  dailypack: [T('Daily send', '/daily-pack', undefined, { element: <DailyPackPage /> })],
  workreports: [
    T('My report', '/work-reports', undefined, { element: <MyWorkReportPage />, anyOf: ['workreport.submit'] }),
    T('Team reports', '/work-reports/team', undefined, { element: <TeamWorkReportsPage />, anyOf: ['workreport.review'] }),
    T('Summary', '/work-reports/summary', undefined, { element: <WorkReportSummaryPage /> }),
  ],
};

const generated = Object.entries(MODULE_TABS).flatMap(([k, tabs]) => moduleRoutes(k, tabs));

const router = createBrowserRouter([
  { path: '/login', element: <LoginPage /> },
  { path: '/mfa', element: <MfaPage /> },
  { path: '/forgot-password', element: <ForgotPasswordPage /> },
  { path: '/signup', element: <SignupPage /> },
  { path: '/reset-password', element: <ResetPasswordPage /> },
  { path: '/accept-invitation', element: <AcceptInvitationPage /> },
  {
    element: <RequireAuth />,
    children: [
      {
        element: <AppShell />,
        children: [
          { path: '/', element: <DashboardPage /> },
          { path: '/today', element: <TodayPage /> },
          { path: '/account', element: <AccountPage /> },
          { path: '/subscription', element: <SubscriptionPage /> },
          { path: '/platform', element: <PlatformPage /> },
          { path: '/platform/companies/:id', element: <PlatformCompanyPage /> },
          { path: '/projects', element: <ProjectsPage /> },
          { path: '/projects/:id', element: <ProjectDetailPage /> },
          { path: '/approvals', element: <ApprovalsPage /> },
          { path: '/tenders', element: <TenderRegisterPage /> },
          { path: '/tenders/:id', element: <TenderDetailPage /> },
          { path: '/rate-library/:id', element: <RateTemplatePage /> },
          { path: '/team', element: <TeamPage /> },
          { path: '/notifications', element: <NotificationsPage /> },
          { path: '/evidence', element: <EvidencePage /> },
          { path: '/po-validation', element: <PoValidationPage /> },
          { path: '/procurement/rfq', element: <RfqListPage /> },
          { path: '/procurement/rfq/:id', element: <RfqDetailPage /> },
          { path: '/subcontractor-bills/:id', element: <ContractorBillDetail /> },
          { path: '/client-billing/bills/:id', element: <ClientBillDetail /> },
          { path: '/month-end', element: <MonthEndPage /> },
          { path: '/month-end/:id', element: <PeriodDetailPage /> },
          { path: '/reports', element: <ReportsPage /> },
          { path: '/closeout', element: <CloseoutPage /> },
          { path: '/admin/users', element: <Guard perm="user.manage"><UsersPage /></Guard> },
          { path: '/admin/audit', element: <Guard perm="audit.view"><AuditPage /></Guard> },
          { path: '/admin/integrations', element: <Guard perm="integration.manage"><IntegrationsPage /></Guard> },
          { path: '/admin/settings', element: <SettingsPage /> },
          ...generated,
          { path: '*', element: <div className="p-8"><PermissionDenied message="This page does not exist." /></div> },
        ],
      },
    ],
  },
]);

export function App() {
  // A language change redraws every screen (texts are translated while drawing); the router keeps the page.
  const lang = useLang();
  return <RouterProvider key={lang} router={router} />;
}
