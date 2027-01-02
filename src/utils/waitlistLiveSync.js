import {isWaitlistEntryBookable,parseWaitlistEntryDetails} from "./waitlist.js";

const key=entry=>String(entry?.id??"");
const version=entry=>Date.parse(entry?.updatedAt||"");

// The endpoint returns the whole authorized queue, not merely new requests.
// Keep a local mutation completed during this read, but not stale cached rows
// missing from the server snapshot. All persisted server records have versions.
export function reconcileWaitlistSnapshot(current, incoming, atStart=current) {
  const prior=new Map(atStart.map(entry=>[key(entry),entry]));
  const local=new Map(current.map(entry=>[key(entry),entry]));
  const seen=new Set();
  const next=[];
  for(const remote of incoming){
    const id=key(remote);
    if(!id||seen.has(id))continue;
    seen.add(id);
    const latest=local.get(id);
    const changed=latest&&latest!==prior.get(id);
    next.push(changed&&version(latest)>version(remote)?latest:remote);
  }
  for(const latest of current){
    const id=key(latest);
    // A successful new entry created while the request was in flight may
    // not yet be represented by that earlier snapshot.
    if(id&&!seen.has(id)&&!prior.has(id)&&Number.isFinite(version(latest)))next.push(latest);
  }
  return next.length===current.length && next.every((entry,index)=>entry===current[index]||JSON.stringify(entry)===JSON.stringify(current[index]))?current:next;
}

export const pendingRequestCount=entries=>entries.filter(isWaitlistEntryBookable).length;

// An online request may create a new client after the CRM loaded its roster.
export function missingWaitlistClientIds(entries, clients=[]) {
  const known=new Set(clients.map(client=>String(client.id)));
  const ids=new Set();
  for(const entry of entries){
    const id=String(entry.clientId??"");
    if(isWaitlistEntryBookable(entry)&&/^[1-9]\d*$/.test(id)&&!known.has(id))ids.add(id);
  }
  return [...ids];
}
// Hydration fills missing profiles only; never overwrite local edits.
export function appendMissingWaitlistClients(current, fetched) {
  const known=new Set(current.map(client=>String(client.id)));
  const missing=fetched.filter(client=>{
    if(!client?.id||known.has(String(client.id)))return false;
    known.add(String(client.id));return true;
  });
  return missing.length?[...current,...missing]:current;
}

// A request may appear before the polling worker has hydrated its linked client.
// Fetch only the authoritative ID, never create a second profile or guess by name.
export async function resolveWaitlistBookingClient(entry,clients,fetchById) {
  const existing=parseWaitlistEntryDetails(entry,clients).linkedClient;
  if(existing?.id) return existing;
  const id=String(entry?.clientId??"");
  if(!/^[1-9]\d*$/.test(id)) return null;
  const response=await fetchById(id);
  return String(response?.data?.id??"")===id ? response.data : null;
}

// A request confirmed on another device must become a visit in this calendar.
// Only hydrate transitions we observed; never reload historical data on every poll.
export function newlyBookedCalendarEntryIds(previous,incoming) {
  const pending=new Set(previous.filter(isWaitlistEntryBookable).map(key));
  return [...new Set(incoming.filter(entry=>pending.has(key(entry))&&String(entry.status).toLowerCase()==="booked")
    .map(entry=>String(entry.payload?.linkedCalendarEntryId??"" )).filter(id=>/^[1-9]\d*$/.test(id)))];
}
export function appendNewlyBookedCalendarEntries(current,remote,ids) {
  const wanted=new Set(ids.map(String));
  const known=new Set(current.map(key));
  const added=remote.filter(entry=>wanted.has(key(entry))&&!known.has(key(entry)));
  return added.length?[...current,...added]:current;
}
