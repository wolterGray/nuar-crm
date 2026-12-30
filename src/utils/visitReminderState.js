// A reminder is an on-screen prompt, not proof of sending a message. The
// stored marker contains only an account ID and visit slot key, never contacts.
const RETENTION_MS = 48*60*60*1000;
const MAX_MARKERS = 250;
const storageKey = (userId) => `nuarr:visit-popup:v1:${String(userId)}`;
export const makeVisitPopupKey = (userId, reminder) =>
  userId && reminder?.reminderKey ? `${String(userId)}:${reminder.reminderKey}` : "";
export const visitPopupSignature = (reminder) => JSON.stringify([
  reminder?.status, reminder?.clientId, reminder?.client, reminder?.master,
  reminder?.secondaryMaster, reminder?.service,
]);
export const claimVisitPopup = ({userId, reminder, memory = new Map(), storage, now = Date.now()}) => {
  const key = makeVisitPopupKey(userId, reminder);
  if (!key) return false;
  for (const [previous, at] of memory) if (now-at>RETENTION_MS) memory.delete(previous);
  if (memory.has(key)) return false;
  let markers = {};
  try {
    const saved = JSON.parse(storage?.getItem(storageKey(userId)) ?? '{}');
    if (saved && typeof saved === 'object' && !Array.isArray(saved)) {
      markers = Object.fromEntries(Object.entries(saved).filter(([,at]) => typeof at === 'number' && at<=now && now-at<=RETENTION_MS));
    }
  } catch { /* browser storage blocked: same-session protection still works */ }
  if (Object.hasOwn(markers,reminder.reminderKey)) {memory.set(key,now);return false;}
  memory.set(key,now);
  markers[reminder.reminderKey] = now;
  try {
    const bounded = Object.fromEntries(Object.entries(markers).sort((a,b)=>b[1]-a[1]).slice(0,MAX_MARKERS));
    storage?.setItem(storageKey(userId),JSON.stringify(bounded));
  } catch { /* harmless fallback to in-memory dedupe */ }
  return true;
};

export const keepCurrentVisitPopup = (notification, allowed) => {
  const key=notification?.meta?.visitPopupKey;
  return !key || allowed.get(key)===notification.meta.visitPopupSignature;
};
