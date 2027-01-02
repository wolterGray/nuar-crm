import {useEffect,useRef} from "react";
import {fetchClientById} from "../api/clients.js";
import {fetchWaitlist} from "../api/waitlist.js";
import {appendMissingWaitlistClients,missingWaitlistClientIds,newlyBookedCalendarEntryIds,reconcileWaitlistSnapshot} from "../utils/waitlistLiveSync.js";

export function useWaitlistLiveSync({user,enabled,activePage,entries,setEntries,clientProfiles=[],setClientProfiles,canReadLinkedClients=false,onSnapshotReady,onBookedEntries}) {
  const entriesRef=useRef(entries);
  const refreshRef=useRef(null);
  const clientsRef=useRef(clientProfiles);
  useEffect(()=>{clientsRef.current=clientProfiles;},[clientProfiles]);
  useEffect(()=>{entriesRef.current=entries;},[entries]);

  useEffect(()=>{
    if(!enabled||!user?.id)return undefined;
    let active=true;
    let running=false;
    const pendingBookedIds=new Set();
    const refresh=async()=>{
      if(!active||running||document.visibilityState==="hidden"||navigator.onLine===false)return;
      running=true;
      const atStart=entriesRef.current;
      try{
        const response=await fetchWaitlist();
        if(active&&Array.isArray(response?.data)){
          for(const id of newlyBookedCalendarEntryIds(atStart,response.data))pendingBookedIds.add(id);
          if(onBookedEntries&&pendingBookedIds.size){
            // Make the booked visit visible before removing the pending calendar card.
            const ids=[...pendingBookedIds];
            try {
              if(await onBookedEntries(ids,()=>active))ids.forEach(id=>pendingBookedIds.delete(id));
            }catch{/* Retry hydration on the next queue poll. */}
          }
          if(!active)return;
          setEntries(current=>reconcileWaitlistSnapshot(current,response.data,atStart));
          onSnapshotReady?.();
          if(canReadLinkedClients&&setClientProfiles){
            const ids=missingWaitlistClientIds(response.data,clientsRef.current).slice(0,8);
            if(ids.length){
              const loaded=await Promise.allSettled(ids.map(id=>fetchClientById(id)));
              if(active){
                const clients=loaded.flatMap((result,index)=>result.status==="fulfilled"&&String(result.value?.data?.id)===ids[index]?[result.value.data]:[]);
                if(clients.length)setClientProfiles(current=>appendMissingWaitlistClients(current,clients));
              }
            }
          }
        }
      }catch{
        // A temporary connection failure must not wipe the last known queue.
      }finally{running=false;}
    };
    refreshRef.current=refresh;
    const interval=window.setInterval(refresh,25000);
    const onVisible=()=>{if(document.visibilityState==="visible")void refresh();};
    const onPush=event=>{if(event.data?.type==="NUARR_PUSH_RECEIVED")void refresh();};
    document.addEventListener("visibilitychange",onVisible);
    window.addEventListener("focus",refresh);
    window.addEventListener("online",refresh);
    navigator.serviceWorker?.addEventListener("message",onPush);
    return ()=>{
      active=false;
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange",onVisible);
      window.removeEventListener("focus",refresh);
      window.removeEventListener("online",refresh);
      navigator.serviceWorker?.removeEventListener("message",onPush);
      if(refreshRef.current===refresh)refreshRef.current=null;
    };
  },[enabled,user,setEntries,canReadLinkedClients,setClientProfiles,onSnapshotReady,onBookedEntries]);

  useEffect(()=>{
    if(["requests","calendar","operations"].includes(activePage))void refreshRef.current?.();
  },[activePage,user]);
  return entriesRef;
}
