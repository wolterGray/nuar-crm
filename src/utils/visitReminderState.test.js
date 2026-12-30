import {describe,expect,it} from "vitest";
import {claimVisitPopup, makeVisitPopupKey, visitPopupSignature, keepCurrentVisitPopup} from "./visitReminderState.js";
const makeStorage=()=>{const entries=new Map();return {getItem:k=>entries.get(k),setItem:(k,v)=>entries.set(k,v),entries};};
const reminder={reminderKey:'40:2026-12-30:19:00',client:'Synthetic client',clientId:7,status:'scheduled',master:'Therapist',service:'Classic massage'};
describe('visit popup deduplication',()=>{
  it('only claims once per visit/slot/account on the browser, even after reload',()=>{
    const storage=makeStorage(), time=100000;
    expect(claimVisitPopup({userId:1,reminder,memory:new Map(),storage,now:time})).toBe(true);
    expect(claimVisitPopup({userId:1,reminder,memory:new Map(),storage,now:time+10})).toBe(false);
    expect(claimVisitPopup({userId:2,reminder,memory:new Map(),storage,now:time+10})).toBe(true);
    expect(claimVisitPopup({userId:1,reminder:{...reminder,reminderKey:'40:2026-12-30:19:30'},storage,now:time+20})).toBe(true);
    expect(JSON.stringify([...storage.entries.values()])).not.toContain('Synthetic client');
  });
  it('handles unavailable storage without local-session repeats',()=>{
    const storage={getItem(){throw Error('disabled')},setItem(){throw Error('disabled')}};
    const memory=new Map();
    expect(claimVisitPopup({userId:1,reminder,storage,memory,now:100})).toBe(true);
    expect(claimVisitPopup({userId:1,reminder,storage,memory,now:110})).toBe(false);
    expect(claimVisitPopup({userId:null,reminder,memory,now:110})).toBe(false);
  });
  it('prunes queued or visible prompts after cancellation, reschedule or changed client and keeps other notices',()=>{
    const key=makeVisitPopupKey(1,reminder),signature=visitPopupSignature(reminder);
    const toast={meta:{visitPopupKey:key,visitPopupSignature:signature}};
    expect(keepCurrentVisitPopup(toast,new Map([[key,signature]]))).toBe(true);
    expect(keepCurrentVisitPopup(toast,new Map())).toBe(false);
    expect(keepCurrentVisitPopup(toast,new Map([[key,visitPopupSignature({...reminder,clientId:8})]]))).toBe(false);
    expect(keepCurrentVisitPopup({title:'other'},new Map())).toBe(true);
  });
});
