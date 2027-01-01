import {memo, useState, useCallback} from "react";
import MobileClientWorkspace from "./MobileClientWorkspace.jsx";
import ClientRowActions from "./ClientRowActions.jsx";

const formatInstagram = (raw) => {
  if (!raw) return null;
  const str = String(raw).trim();
  if (!str) return null;

  let username = str;
  try {
    if (str.includes("instagram.com/")) {
      const parts = str.split("instagram.com/")[1].split("/")[0].split("?")[0].trim();
      if (parts) username = parts;
    }
  } catch {
    // fallback
  }

  username = username.replace(/^@/, "");
  const cleanUrl = str.startsWith("http") ? str : `https://instagram.com/${username}`;
  const displayHandle = `@${username}`;

  return { displayHandle, url: cleanUrl };
};

function ClientWorkspace({
  client,
  isMobile,
  backLabel,
  onClose,
  onAddVisit,
  onOpenAppointment,
  onEditClient,
  onDeleteClient,
  onUpdateClientNote,
  onMessageClient,
  handleRepeatVisit,
  handleAddToWaitlist,
  communicationLog = [],
  formatMoney,
  formatAppointmentSummary,
}) {
  const [activeTab, setActiveTab] = useState("overview");
  const [visitHistoryFilter, setVisitHistoryFilter] = useState("all");
  const [copiedField, setCopiedField] = useState(null);
  const [noteSavedFeedback, setNoteSavedFeedback] = useState(false);
  const [openActionMenuId, setOpenActionMenuId] = useState(null);
  const copyToClipboard = useCallback((text, fieldKey) => {
    if (!text) return;
    navigator.clipboard.writeText(text);
    setCopiedField(fieldKey);
    setTimeout(() => setCopiedField(null), 1500);
  }, []);

  const handleNoteBlur = useCallback(async (event) => {
    const nextNote = event.target.value.trim();
    const currentNote = String(client?.note || "").trim();
    if (nextNote === currentNote) return;
    setNoteSavedFeedback(false);
    if (await onUpdateClientNote?.(client, nextNote)) {
      setNoteSavedFeedback(true);
      setTimeout(() => setNoteSavedFeedback(false), 2000);
    }
  }, [client, onUpdateClientNote]);

  if (!client) {
    return null;
  }

  // ClientsPage passes the already identity-scoped communication history.
  const clientCommunications = communicationLog.slice(0, 10);

  const filteredAppointments = client.appointments.filter((appointment) => {
    if (visitHistoryFilter === "all") return true;
    if (visitHistoryFilter === "future") return appointment.status === "Запланирован";
    return appointment.status === "Окончен";
  });

  // One responsive card keeps the information hierarchy and all visit/profile
  // callbacks identical on phone and desktop. Waitlist is available on either;
  // the existing destructive delete option remains desktop-only.
  const workspaceActions = (handleAddToWaitlist || (!isMobile && onDeleteClient)) ? <ClientRowActions
    client={client}
    handleAddToWaitlist={handleAddToWaitlist}
    handleMessageClient={onMessageClient}
    isWorkspace
    onDeleteClient={isMobile ? undefined : onDeleteClient}
    onEditClient={onEditClient}
    openClientMenuId={openActionMenuId}
    setOpenClientMenuId={setOpenActionMenuId}
  /> : null;

  return <MobileClientWorkspace
    client={client}
    activeTab={activeTab}
    setActiveTab={setActiveTab}
    visitHistoryFilter={visitHistoryFilter}
    setVisitHistoryFilter={setVisitHistoryFilter}
    filteredAppointments={filteredAppointments}
    clientCommunications={clientCommunications}
    copiedField={copiedField}
    copyToClipboard={copyToClipboard}
    noteSavedFeedback={noteSavedFeedback}
    handleNoteBlur={handleNoteBlur}
    formatInstagram={formatInstagram}
    formatMoney={formatMoney}
    formatAppointmentSummary={formatAppointmentSummary}
    onClose={onClose}
    backLabel={backLabel ?? (isMobile ? "Вернуться к клиентам" : "Закрыть профиль")}
    closeIcon={isMobile ? "chevronLeft" : "x"}
    workspaceActions={workspaceActions}
    onAddVisit={onAddVisit}
    onOpenAppointment={onOpenAppointment}
    onEditClient={onEditClient}
    onMessageClient={onMessageClient}
    onUpdateClientNote={onUpdateClientNote}
    handleRepeatVisit={handleRepeatVisit}
  />;
}

export default memo(ClientWorkspace);
