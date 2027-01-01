import {canCloseVisit} from "../utils/visitCompletion.js";
import {isInventorySale} from "../utils/inventory.js";
import {lazy, Suspense, useEffect} from "react";
import {useBreakpoint} from "../hooks/useBreakpoint.js";
import PageHeader from "./PageHeader.jsx";
import VisitDetailsProvider from "./VisitDetailsProvider.jsx";
import "./pages/OperationsPage.css";
import ForbiddenScreen from "./ForbiddenScreen.jsx";
import {
  PERMISSIONS,
  canPerform,
  canViewPage,
  getDefaultPageForUser,
  hasPermission,
} from "../utils/permissions.js";

const routeLoaders = {
  more: () => import("./pages/MorePage.jsx"),
  today: () => import("./pages/TodayPage.jsx"),
  calendar: () => import("./pages/CalendarPage.jsx"),
  clients: () => import("./pages/ClientsPage.jsx"),
  club: () => import("./pages/ClubPage.jsx"),
  services: () => import("./pages/ServicesPage.jsx"),
  packages: () => import("./pages/PackagesPage.jsx"),
  masters: () => import("./EmployeesPage.jsx"),
  templates: () => import("./pages/MessageTemplatesPage.jsx"),
  operations: () => import("./pages/OperationsPage.jsx"),
  notes: () => import("./NotionNotesWorkspace.jsx"),
  inventory: () => import("./InventoryPanel.jsx"),
  requests: () => import("./WaitlistPanel.jsx"),
  "task-editor": () => import("./pages/TaskEditorPage.jsx"),
  import: () => import("./pages/ImportPage.jsx"),
  payments: () => import("./pages/PaymentsClientProfileRoute.jsx"),
  "my-earnings": () => import("./pages/MyEarningsPage.jsx"),
  statistics: () => import("./pages/StatisticsPage.jsx"),
  site: () => import("./pages/SitePage.jsx"),
  settings: () => import("./pages/SettingsPage.jsx"),
};

// eslint-disable-next-line react-refresh/only-export-components
export function preloadAppRoute(activePage) {
  const loader = routeLoaders[activePage] ?? routeLoaders.calendar;
  return loader();
}

const TodayPage = lazy(routeLoaders.today);
const MorePage = lazy(routeLoaders.more);
const CalendarPage = lazy(routeLoaders.calendar);
const ClientsPage = lazy(routeLoaders.clients);
const ClubPage = lazy(routeLoaders.club);
const ServicesPage = lazy(routeLoaders.services);
const PackagesPage = lazy(routeLoaders.packages);
const EmployeesPage = lazy(routeLoaders.masters);
const MessageTemplatesPage = lazy(routeLoaders.templates);
const OperationsPage = lazy(routeLoaders.operations);
const NotesWorkspace = lazy(routeLoaders.notes);
const InventoryPanel = lazy(routeLoaders.inventory);
const WaitlistPanel = lazy(routeLoaders.requests);
const TaskEditorPage = lazy(routeLoaders["task-editor"]);
const ImportPage = lazy(routeLoaders.import);
const PaymentsPage = lazy(routeLoaders.payments);
const MyEarningsPage = lazy(routeLoaders["my-earnings"]);
const StatisticsPage = lazy(routeLoaders.statistics);
const SitePage = lazy(routeLoaders.site);
const SettingsPage = lazy(routeLoaders.settings);

function SectionLoadingFallback() {
  return (
    <div className="section-loading-fallback" aria-live="polite" aria-busy="true">
      <span className="section-loading-spinner" aria-hidden="true" />
      <span className="section-loading-label">Загружаем раздел</span>
    </div>
  );
}

function PageSuspense({children}) {
  return (
    <Suspense fallback={<SectionLoadingFallback />}>
      {children}
    </Suspense>
  );
}

function OperationsSection({title,children,alertFocus,onAlertFocusHandled}) {
  const {isMobile}=useBreakpoint();
  useEffect(()=>{
    if (!alertFocus?.entityId) return undefined;
    const timer=window.setTimeout(()=>onAlertFocusHandled?.(),4500);
    return ()=>window.clearTimeout(timer);
  },[alertFocus,onAlertFocusHandled]);
  return <section className={`operations-page operations-workspace${isMobile?" operations-page-mobile nuar-daily-work":""}`}><PageHeader title={title}/>{children}</section>;
}

export default function AppRoutes({activePage, authUser = null, ...props}) {
  const user=authUser || props.authUser || null;
  return <VisitDetailsProvider key={activePage} user={user} routeProps={props}>
    <AppRouteContent activePage={activePage} authUser={authUser} {...props}/>
  </VisitDetailsProvider>;
}

function AppRouteContent({activePage, authUser = null, ...props}) {
  const user = authUser || props.authUser || null;
  const privateCalendarEntries = (props.calendarEntries ?? []).filter(
    (entry) => entry.restricted !== true,
  );

  // Enforce access control: if user is not authorized to view the requested page, show ForbiddenScreen
  if (user && !canViewPage(activePage, user)) {
    return (
      <ForbiddenScreen
        pageName={`разделу "${activePage}"`}
        onNavigate={() => props.setActivePage?.(getDefaultPageForUser(user))}
      />
    );
  }

  switch (activePage) {
    case "more":
      return <PageSuspense><MorePage user={user} waitlistEntries={props.waitlistEntries} onNavigate={props.setActivePage}/></PageSuspense>;
    case "today":
      return (
        <PageSuspense>
          <TodayPage
            alertSummary={props.alertSummary}
            alerts={props.alerts}
            appSettings={props.appSettings}
            calendarEntries={privateCalendarEntries}
            certificates={props.certificates}
            clientPackages={props.clientPackages}
            clientProfiles={props.clientProfiles}
            employees={props.activeEmployees}
            completedVisits={props.visits}
            supplies={props.supplies}
            tasks={props.tasks}
            visits={props.paymentRows}
            onAddTask={props.openCreateTask}
            onAddVisit={props.openCreateCalendarEntry}
            onChangeSupplyStock={props.changeSupplyStock}
            onCompleteTask={props.completeTask}
            onEditVisit={(entry) => props.requestCalendarAction(canCloseVisit(entry)?"complete":"edit", entry)}
            onOpenCalendar={() => props.setActivePage("calendar")}
            onOpenClients={() => props.setActivePage("clients")}
            onOpenOperations={() => props.setActivePage("operations")}
            onOpenInventory={() => props.setActivePage("inventory")}
            onOpenRequests={() => props.setActivePage(canViewPage("requests",user)?"requests":"operations")}
            onOpenPayments={() => props.setActivePage("payments")}
            onRemindVisit={props.remindCalendarClient}
          />
        </PageSuspense>
      );

    case "requests":
      return <PageSuspense><section className="operations-page operations-workspace"><PageHeader title="Заявки"/>
        <WaitlistPanel alertFocus={props.alertFocus} clientProfiles={props.clientProfiles} waitlistEntries={props.waitlistEntries}
          onAdd={props.openCreateWaitlistEntry} onBook={props.bookWaitlistEntryFromPanel} onEdit={props.openEditWaitlistEntry}
          onMessage={props.messageWaitlistEntryFromPanel} onMarkOffered={props.markWaitlistOffered} onRemove={props.removeWaitlistEntry}
          onReject={props.rejectWaitlistRequest} onRestore={props.restoreWaitlistEntry} onAlertFocusHandled={props.clearAlertFocus}/>
      </section></PageSuspense>;
    case "calendar":
      return (
        <PageSuspense>
          <CalendarPage
            alertFocus={props.alertFocus}
            canManageAll={hasPermission(user, PERMISSIONS.CALENDAR_MANAGE_ALL)}
            entries={props.calendarEntriesWithServiceColors}
            waitlistEntries={canViewPage("requests",user)?props.waitlistEntries:[]}
            onBookRequest={props.bookWaitlistEntryFromPanel}
            onRejectRequest={props.rejectWaitlistRequest}
            onMessageRequest={props.messageWaitlistEntryFromPanel}
            onOpenRequests={props.openRequestHistory}
            focusLoad={props.calendarFocusLoad}
            visits={props.visits}
            clients={props.clientProfiles}
            clientPackages={props.clientPackages}
            employees={props.activeEmployees}
            ownEmployeeId={user?.employeeId}
            settings={props.appSettings}
            onAdd={props.openCreateCalendarEntry}
            onAlertFocusHandled={props.clearAlertFocus}
            onEdit={(entry) => props.requestCalendarAction("edit", entry)}
            onComplete={(entry)=>props.requestCalendarAction("complete",entry)}
            onDelete={(entry) => props.requestCalendarAction("delete", entry)}
            onMove={props.moveCalendarEntry}
            onRemind={props.remindCalendarClient}
            onStatus={props.updateCalendarEntryStatus}
            overlayOpen={props.calendarEntryModalOpen}
          />
        </PageSuspense>
      );

    case "payments": {
      const canManageCash = hasPermission(user, PERMISSIONS.FINANCE_DAY_CLOSE);
      return (
        <PageSuspense>
          <PaymentsPage
            calendarEntries={privateCalendarEntries}
            clientProfiles={props.clientProfiles}
            closeDay={props.closeDay}
            completedVisits={props.visits}
            dayCloseRecords={props.dayCloseRecords}
            filters={props.paymentFilters}
            masters={props.masters}
            openActionMenuId={props.openPaymentActionMenuId}
            qualityFocusToken={props.paymentQualityFocusToken}
            reopenDayClose={props.reopenDayClose}
            removeDayClose={props.removeDayClose}
            visits={props.filteredPaymentRows}
            canManageDayClose={canManageCash}
            canViewSalonStats={hasPermission(user, PERMISSIONS.FINANCE_VIEW_SALON_STATS)}
            canAddPayment={canManageCash}
            canEditVisit={(visit) => {
              if (isInventorySale(visit)) return false;
              if (visit.recordType === "operation") return canManageCash;
              if (!visit.calendarEntryId && canManageCash) return true;
              return canPerform("edit", "calendar_entry", visit, user);
            }}
            canDeleteVisit={(visit) => !isInventorySale(visit) && canManageCash && (
              !visit.calendarEntryId || hasPermission(user, PERMISSIONS.CALENDAR_DELETE)
            )}
            onAddPayment={props.openCreatePayment}
            onDeleteVisit={props.deletePaymentRow}
            onEditVisit={props.editPaymentRow}
            onFilterChange={props.onPaymentFilterChange}
            onOpenCalendarIssue={props.openCalendarIssue}
            onOpenClient={hasPermission(user, PERMISSIONS.CLIENTS_VIEW) ? props.openClientFromJournal : undefined}
            profileProps={{
              clients: props.clientProfiles,
              visits: props.visits,
              calendarEntries: privateCalendarEntries,
              clientPackages: props.clientPackages,
              certificates: props.certificates,
              communicationLog: props.communicationLog,
              employees: props.employees,
              inactiveClientDays: props.inactiveClientDays,
              appSettings: props.appSettings,
              onAddVisit: props.openCreateCalendarEntry,
              onOpenAppointment: canViewPage("calendar",user)?props.openClientAppointment:undefined,
              onMessageClient: props.openClientMessageTemplates,
              onEditClient: canPerform("manage", "client", null, user) ? props.openEditClient : null,
              onUpdateClientNote: canPerform("manage", "client", null, user) ? props.updateClientNote : null,
            }}
            onResetFilters={props.onPaymentFiltersReset}
            onToggleActionMenu={props.setOpenPaymentActionMenuId}
          />
        </PageSuspense>
      );
    }

    case "my-earnings":
      return (
        <PageSuspense>
          <MyEarningsPage
            authUser={user}
            visits={props.paymentRows || props.visits}
            pushNotification={props.pushNotification}
          />
        </PageSuspense>
      );

    case "clients": {
      const canManageClients = canPerform("manage", "client", null, user);
      const canDeleteClients = canPerform("delete", "client", null, user);

      return (
        <PageSuspense>
          <ClientsPage
            canMergeClients={user?.role === "owner"}
            alertFocus={props.alertFocus}
            visits={props.visits}
            calendarEntries={privateCalendarEntries}
            clients={props.clientProfiles}
            clientPackages={props.clientPackages}
            certificates={props.certificates}
            communicationLog={props.communicationLog}
            employees={props.employees}
            inactiveClientDays={props.inactiveClientDays}
            onAddClient={canManageClients ? props.openCreateClient : null}
            onAddVisit={props.openCreateCalendarEntry}
            onOpenAppointment={canViewPage("calendar",user)?props.openClientAppointment:undefined}
            onAlertFocusHandled={props.clearAlertFocus}
            appSettings={props.appSettings}
            onMessageClient={props.openClientMessageTemplates}
            onEditClient={canManageClients ? props.openEditClient : null}
            onUpdateClientNote={canManageClients ? props.updateClientNote : null}
            onDeleteClient={canDeleteClients ? props.requestDeleteClient : null}
          />
        </PageSuspense>
      );
    }

    case "club":
      return (
        <PageSuspense>
          <ClubPage
            clients={props.clientProfiles}
            pushNotification={props.pushNotification}
          />
        </PageSuspense>
      );

    case "services": {
      const canManageCatalog = canPerform("manage", "service", null, user);
      return (
        <PageSuspense>
          <ServicesPage
            services={props.serviceCatalog}
            serviceCategories={props.serviceCategories}
            employees={props.employees || props.activeEmployees}
            canManageCatalog={canManageCatalog}
            onSaveService={props.saveService}
            onDuplicateService={props.duplicateService}
            onToggleStatus={props.toggleServiceStatus}
            onAdd={props.openCreateService}
            onCreateCategory={props.createServiceCategory}
            onDeleteCategory={props.deleteServiceCategory}
            onEdit={props.openEditService}
            onDelete={props.requestDeleteService}
            onMoveServiceToCategory={props.moveServiceToCategory}
            onRenameCategory={props.renameServiceCategory}
            onReorder={props.reorderServices}
            appSettings={props.appSettings}
          />
        </PageSuspense>
      );
    }

    case "packages":
      return (
        <PageSuspense>
          <PackagesPage
            canManagePackages={hasPermission(user, PERMISSIONS.CATALOG_MANAGE)}
            canManageSales={
              hasPermission(user, PERMISSIONS.CLIENTS_MANAGE) ||
              hasPermission(user, PERMISSIONS.FINANCE_DAY_CLOSE)
            }
            canViewSalonStats={hasPermission(user, PERMISSIONS.FINANCE_VIEW_SALON_STATS)}
            packages={props.packagesCatalog}
            clientPackages={props.clientPackages}
            clientProfiles={props.clientProfiles ?? props.clients ?? []}
            clients={props.clients ?? props.clientProfiles ?? []}
            certificates={props.certificates}
            certificateSalesSummary={props.certificateSalesSummary}
            packageSalesIncome={props.packageSalesIncome}
            onAdd={props.openCreatePackage}
            onEdit={props.openEditPackage}
            onDelete={props.requestDeletePackage}
            onSellPackage={props.openCreateClientPackage}
            onSellCertificate={props.openCreateCertificate}
            onEditClientPackage={props.openEditClientPackage}
            onDeleteClientPackage={props.requestDeleteClientPackage}
            onEditCertificate={props.openEditCertificate}
            onDeleteCertificate={props.requestDeleteCertificate}
          />
        </PageSuspense>
      );

    case "masters":
      return (
        <PageSuspense>
          <EmployeesPage
            calendarEntries={privateCalendarEntries}
            clientProfiles={props.clientProfiles}
            completedVisits={props.visits}
            employees={props.employeeStats}
            getDailyPayrollReport={props.getDailyPayrollReport}
            getPayrollReport={props.getPayrollReport}
            markAllDailyPayoutsPaid={props.markAllDailyPayoutsPaid}
            markPayrollPaid={props.markPayrollPaid}
            payrollEmployees={props.payrollEmployees}
            payrollRecords={props.payrollRecords}
            removePayrollRecord={props.removePayrollRecord}
            reopenPayrollRecord={props.reopenPayrollRecord}
            setVisitMasterPayoutPaid={props.setVisitMasterPayoutPaid}
            pushNotification={props.pushNotification}
            onAdd={props.openCreateEmployee}
            onEdit={props.openEditEmployee}
            onDelete={props.requestDeleteEmployee}
            onOpenPayments={props.openPaymentQualityCheck}
          />
        </PageSuspense>
      );

    case "templates":
      return (
        <PageSuspense>
          <MessageTemplatesPage
            key={props.preferredMessageClientId || "templates"}
            appSettings={props.appSettings}
            bulkSms={props.bulkSms}
            calendarEntries={props.calendarEntries}
            clients={props.clientProfiles}
            employees={props.employees}
            masters={props.masters}
            preferredClientId={props.preferredMessageClientId}
            setMessageTemplates={props.setMessageTemplates}
            templates={props.messageTemplates}
            services={props.serviceCatalog}
            onAdd={props.openCreateMessageTemplate}
            onClearPreferredClient={props.clearPreferredMessageClientId}
            onDelete={props.requestDeleteMessageTemplate}
            onEdit={props.openEditMessageTemplate}
            onMessageSent={props.logClientMessage}
            onNotify={props.pushNotification}
          />
        </PageSuspense>
      );

    case "notes":
      return <PageSuspense><OperationsSection title="Заметки">
        <NotesWorkspace notes={(props.tasks??[]).filter(task=>task.type==="note")}
          onAddNote={props.addQuickNote} onDeleteNote={props.requestDeleteTask} onUpdateNote={props.updateNote}/>
      </OperationsSection></PageSuspense>;
    case "inventory":
      return <PageSuspense><OperationsSection title="Склад" alertFocus={props.alertFocus} onAlertFocusHandled={props.clearAlertFocus}>
        <InventoryPanel supplies={props.supplies} canManageTasks={hasPermission(user,PERMISSIONS.TASKS_MANAGE)}
          canAdjustInventory={hasPermission(user,PERMISSIONS.TASKS_MANAGE)||["owner","admin","manager","staff"].includes(String(user?.role??"").toLowerCase())}
          canManageProductSales={hasPermission(user,PERMISSIONS.TASKS_MANAGE)&&hasPermission(user,PERMISSIONS.FINANCE_DAY_CLOSE)}
          canViewProductMargin={hasPermission(user,PERMISSIONS.TASKS_MANAGE)&&hasPermission(user,PERMISSIONS.FINANCE_VIEW_SALON_STATS)}
          onAddSupply={props.openCreateSupply} onEditSupply={props.openEditSupply} onDeleteSupply={props.requestDeleteSupply}
          onInventoryMovement={props.saveInventoryMovement}/>
      </OperationsSection></PageSuspense>;
    case "operations":
      return (
        <PageSuspense>
          <><OperationsPage
            separateRequests={canViewPage("requests",user)}
            onOpenRequests={()=>props.setActivePage("requests")}
            onOpenInventory={()=>props.setActivePage("inventory")}
            onOpenNotes={()=>props.setActivePage("notes")}
            canManageTasks={hasPermission(user, PERMISSIONS.TASKS_MANAGE)}
            alertFocus={props.alertFocus}
            tasks={props.tasks}
            supplies={props.supplies}
            employees={props.employees}
            waitlistEntries={props.waitlistEntries}
            onAddTask={props.openCreateTask}
            onAddWaitlistEntry={props.openCreateWaitlistEntry}
            onAlertFocusHandled={props.clearAlertFocus}
            onBookWaitlistEntry={props.bookWaitlistEntryFromPanel}
            onCompleteTask={props.completeTask}
            onBulkDeleteTasks={canPerform("delete", "tasks", null, user) ? props.deleteTaskTemplates : undefined}
            onDeleteTask={props.requestDeleteTask}
            onEditTask={props.openEditTask}
            onEditWaitlistEntry={props.openEditWaitlistEntry}
            onMessageWaitlistEntry={props.messageWaitlistEntryFromPanel}
            onMarkWaitlistOffered={props.markWaitlistOffered}
            onMoveTask={props.moveTaskToDate}
            onUndoTaskMove={props.undoTaskMove}
            onTransferChecklistItem={props.transferChecklistItemToDate}
            onMoveTaskTemplateToArea={props.moveTaskTemplateToArea}
            onRenameTaskArea={props.renameTaskArea}
            onInitializeAcquisitionPlan={props.initializeAcquisitionPlan}
            onRemoveWaitlistEntry={props.removeWaitlistEntry}
            onRestoreWaitlistEntry={props.restoreWaitlistEntry}
            serviceCatalog={props.serviceCatalog}
            clientProfiles={props.clientProfiles}
            openClientMessageTemplates={props.openClientMessageTemplates}
            onReorderTasks={props.reorderTasks}
            onSetMainTask={props.setMainTask}
            onSaveTaskOccurrence={props.saveTaskOccurrence}
            onSetTaskTemplateArchived={props.setTaskTemplateArchived}
          />{props.taskModalOpen && props.editingTask?.type !== "note" ? <TaskEditorPage employees={props.activeEmployees} task={props.editingTask} onClose={props.closeTaskEditor} onDirtyChange={props.onTaskEditorDirtyChange} onSubmit={props.handleTaskSubmit} /> : null}</>
        </PageSuspense>
      );

    case "import":
      return (
        <PageSuspense>
          <ImportPage
            booksyGmailSync={props.booksyGmailSync}
            calendarEntries={props.calendarEntries}
            documents={props.importDocuments}
            onDeleteDocuments={props.deleteImportDocuments}
          />
        </PageSuspense>
      );

    case "statistics":
      return (
        <PageSuspense>
          <StatisticsPage
            authUser={user}
            canViewSalonStats={hasPermission(user, PERMISSIONS.FINANCE_VIEW_SALON_STATS)}
            visits={props.visits}
            calendarEntries={privateCalendarEntries}
            certificates={props.certificates}
            clientPackages={props.clientPackages}
            clients={props.clientProfiles}
            employees={props.employees}
          />
        </PageSuspense>
      );

    case "site":
      return (
        <PageSuspense>
          <SitePage waitlistEntries={props.waitlistEntries} />
        </PageSuspense>
      );

    case "settings":
      return (
        <PageSuspense>
          <SettingsPage
            authUser={user}
            employees={props.employees}
            cloudConflict={props.cloudConflict}
            cloudEnabled={props.cloudEnabled}
            cloudHydrated={props.cloudHydrated}
            cloudLoadError={props.cloudLoadError}
            cloudSyncing={props.cloudSyncing}
            lastCloudSyncAt={props.lastCloudSyncAt}
            lastCloudSyncError={props.lastCloudSyncError}
            settings={props.appSettings}
            sharedSettingsLoadRevision={props.sharedSettingsLoadRevision}
            reviewRequests={props.reviewRequests}
            inactiveFollowUp={props.inactiveFollowUp}
            smsReminders={props.smsReminders}
            telegramDigest={props.telegramDigest}
            pushNotification={props.pushNotification}
            onApplyRemoteSnapshot={props.handleApplyRemoteSnapshot}
            onForceCloudSave={props.handleForceCloudSave}
            onOverwriteRemoteSnapshot={props.handleOverwriteRemoteSnapshot}
            onSubmit={props.handleSettingsSubmit}
            onReset={props.resetSettings}
            onExportData={props.exportDataBackup}
            onImportData={props.importDataBackup}
          />
        </PageSuspense>
      );

    default:
      if (canViewPage("statistics", user)) {
        return (
          <PageSuspense>
            <StatisticsPage
              authUser={user}
              canViewSalonStats={hasPermission(user, PERMISSIONS.FINANCE_VIEW_SALON_STATS)}
              visits={props.visits}
              calendarEntries={privateCalendarEntries}
              certificates={props.certificates}
              clientPackages={props.clientPackages}
              clients={props.clientProfiles}
              employees={props.employees}
            />
          </PageSuspense>
        );
      }

      return (
        <ForbiddenScreen
          pageName="запрошенной странице"
          onNavigate={() => props.setActivePage?.(getDefaultPageForUser(user))}
        />
      );
  }
}
