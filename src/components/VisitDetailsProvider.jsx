import {lazy,Suspense,useCallback,useEffect,useRef,useState} from "react";
import {useBreakpoint} from "../hooks/useBreakpoint.js";
import {canPerform,canViewPage,hasPermission,PERMISSIONS} from "../utils/permissions.js";
import {hasUnknownVisitPayment,resolveVisitDetail} from "../utils/visitDetailModel.js";
import {canCloseVisit} from "../utils/visitCompletion.js";
import {VisitDetailsContext} from "./useVisitDetails.js";
import MobileCalendarVisitDetails from "./MobileCalendarVisitDetails.jsx";
import JournalClientProfileSurface from "./pages/clients/JournalClientProfileSurface.jsx";
import IconButton from "./ui/IconButton.jsx";

const ClientsPage = lazy(()=>import("./pages/ClientsPage.jsx"));
const profileBackLabel = "К карточке визита";

export default function VisitDetailsProvider({children,user,routeProps}) {
  const {isMobile} = useBreakpoint();
  const [selected,setSelected] = useState(null);
  const [showProfile,setShowProfile] = useState(false);
  const triggerRef=useRef(null);
  const frameRef=useRef(null);

  const close=useCallback((restore=true)=>{
    setShowProfile(false);
    setSelected(null);
    const trigger=triggerRef.current;
    triggerRef.current=null;
    if (restore && trigger && frameRef.current===null) {
      frameRef.current=window.requestAnimationFrame(()=>{
        frameRef.current=null;
        if(trigger.isConnected) trigger.focus({preventScroll:true});
      });
    }
  },[]);
  const closeProfile=useCallback((restore=true)=>{
    if (restore === false) close(false);
    else setShowProfile(false);
  },[close]);
  useEffect(()=>{
    if(isMobile || !selected) return undefined;
    const timer=window.setTimeout(()=>close(false),0);
    return ()=>window.clearTimeout(timer);
  },[isMobile,selected,close]);
  useEffect(()=>()=>{if(frameRef.current!==null)window.cancelAnimationFrame(frameRef.current);},[]);
  const open=useCallback((record,{source="calendar",trigger,canEdit,canDelete}={})=>{
    if(!isMobile || !record || record.restricted || ["operation","package_sale"].includes(record.recordType))return false;
    triggerRef.current=trigger || (typeof document!=="undefined" ? document.activeElement : null);
    setShowProfile(false);
    setSelected({record,source,canEdit,canDelete});
    return true;
  },[isMobile]);

  const journalSource=selected?.source==="journal";
  // A refresh may replace or delete a selected record while details are open.
  // Read the current exact record and never silently resurrect a stale object.
  const currentRecords=journalSource ? routeProps.paymentRows : routeProps.calendarEntries;
  const currentRecord=selected && (Array.isArray(currentRecords)
    ? currentRecords.find(item=>String(item.id)===String(selected.record.id))
    : selected.record);
  const model=currentRecord && isMobile ? resolveVisitDetail({
    ...selected,record:currentRecord,
    calendarEntries:routeProps.calendarEntries,
    visits:routeProps.visits,
    paymentRows:routeProps.paymentRows,
    clients:routeProps.clientProfiles,
  }) : null;
  useEffect(()=>{
    if(!selected || !isMobile || model) return undefined;
    const timer=window.setTimeout(()=>close(false),0);
    return ()=>window.clearTimeout(timer);
  },[selected,isMobile,model,close]);
  const canViewProfile=Boolean(model?.client && hasPermission(user,PERMISSIONS.CLIENTS_VIEW));
  const canViewContacts=hasPermission(user,PERMISSIONS.CLIENTS_VIEW_CONTACTS);
  const canMessage=Boolean(model?.client && canViewContacts && canViewPage("templates",user) && routeProps.openClientMessageTemplates);
  const canManageCash=hasPermission(user,PERMISSIONS.FINANCE_DAY_CLOSE);
  const canEdit=Boolean(model && !model.conflicting && (journalSource
    ? selected.canEdit && !currentRecord.readOnly &&
      ((!currentRecord.calendarEntryId && canManageCash) || canPerform("edit","calendar_entry",currentRecord,user)) && routeProps.editPaymentRow
    : model.calendar && canPerform("edit","calendar_entry",model.calendar,user) && routeProps.requestCalendarAction));
  const canDelete=Boolean(model && !model.conflicting && (journalSource
    ? selected.canDelete && !currentRecord.readOnly && canManageCash &&
      (!currentRecord.calendarEntryId || hasPermission(user,PERMISSIONS.CALENDAR_DELETE)) && routeProps.deletePaymentRow
    : model.calendar && canPerform("delete","calendar_entry",model.calendar,user) && routeProps.requestCalendarAction));
  const canCancel=Boolean(model?.calendar && canPerform("status","calendar_entry",model.calendar,user) && routeProps.updateCalendarEntryStatus);
  const canAdd=Boolean(model?.client && canPerform("create","calendar_entry",null,user) && routeProps.openCreateCalendarEntry);
  const run=callback=>()=>{close(false);callback();};
  const showPaymentWarning=Boolean(model && ["completed","needs_closing"].includes(model.displayStatus) && hasUnknownVisitPayment(model.entry));
  const canManageClient=canPerform("manage","client",null,user);

  return <VisitDetailsContext.Provider value={open}>
    <div style={{display:"contents"}} inert={Boolean(model)||undefined}>{children}</div>
    {model && (!showProfile || !canViewProfile) && <MobileCalendarVisitDetails
      entry={model.entry} clientName={model.client?.name || model.entry.client}
      clientContact={canViewContacts?model.client?.phone || model.entry.phone:""}
      serviceName={model.serviceName} endTime={model.endTime} displayStatus={model.displayStatus}
      employeeEarnings={model.employeeEarnings.filter(earning=>canPerform("view_all","payouts",null,user) ||
        (canPerform("view_own","payouts",null,user) && user?.employeeId!=null && String(earning.employeeId??earning.employee?.id)===String(user.employeeId)))}
      showFinancialDetails={model.displayStatus==="completed" || Boolean(model.journal) || [model.entry.discount,model.entry.extra,model.entry.tip].some(value=>Number(value)>0)} showPaymentWarning={showPaymentWarning}
      canMessage={canMessage}
      onClose={close}
      onEdit={canEdit ? run(()=>journalSource ? routeProps.editPaymentRow(currentRecord) : routeProps.requestCalendarAction("edit",model.calendar)):undefined}
      onDelete={canDelete ? run(()=>journalSource ? routeProps.deletePaymentRow(currentRecord) : routeProps.requestCalendarAction("delete",model.calendar)):undefined}
      onComplete={canEdit && canCloseVisit(model.calendar) ? run(()=>routeProps.requestCalendarAction("complete",model.calendar)):undefined}
      onNoShow={canCancel && canCloseVisit(model.calendar) ? run(()=>routeProps.updateCalendarEntryStatus(model.calendar,"no_show")):undefined}
      onCancel={canCancel ? run(()=>routeProps.updateCalendarEntryStatus(model.calendar,"cancelled")):undefined}
      onAdd={canAdd ? run(()=>routeProps.openCreateCalendarEntry({kind:"visit",client:model.client.name,clientId:model.client.id})):undefined}
      onRemind={canMessage ? run(()=>model.calendar && routeProps.remindCalendarClient ? routeProps.remindCalendarClient(model.calendar) : routeProps.openClientMessageTemplates(model.client)):undefined}
      onOpenProfile={canViewProfile ? ()=>setShowProfile(true):undefined}
    />}
    {model && showProfile && canViewProfile && <Suspense fallback={<JournalClientProfileSurface>
      <div className="journal-client-profile-loading"><IconButton label={profileBackLabel} icon="chevronLeft" variant="ghost" onClick={()=>closeProfile()}/><p role="status">Загружаем профиль клиента…</p></div>
    </JournalClientProfileSurface>}>
      <ClientsPage clients={canViewContacts ? routeProps.clientProfiles : (routeProps.clientProfiles??[]).map(client=>({...client,phone:"",email:"",telegram:"",instagram:""}))} visits={routeProps.visits}
        calendarEntries={(routeProps.calendarEntries??[]).filter(entry=>entry.restricted!==true)}
        clientPackages={routeProps.clientPackages} certificates={routeProps.certificates}
        communicationLog={routeProps.communicationLog} employees={routeProps.employees}
        inactiveClientDays={routeProps.inactiveClientDays} appSettings={routeProps.appSettings}
        profileOnlyClientId={model.client.id} profileBackLabel={profileBackLabel} onCloseProfile={closeProfile}
        onAddVisit={canPerform("create","calendar_entry",null,user)?routeProps.openCreateCalendarEntry:undefined} onMessageClient={canViewContacts && canViewPage("templates",user)?routeProps.openClientMessageTemplates:undefined}
        onEditClient={canManageClient?routeProps.openEditClient:null}
        onUpdateClientNote={canManageClient?routeProps.updateClientNote:null}
        onOpenAppointment={canViewPage("calendar",user)&&routeProps.openClientAppointment?(appointment)=>{close(false);routeProps.openClientAppointment(appointment);}:undefined}/>
    </Suspense>}
  </VisitDetailsContext.Provider>;
}
