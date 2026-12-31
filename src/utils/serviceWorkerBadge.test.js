import {readFileSync} from "node:fs";
import vm from "node:vm";
import {describe, expect, it, vi} from "vitest";

const script = readFileSync(new URL("../../public/sw.js", import.meta.url), "utf8");
const setup = () => {
  const listeners = new Map(), storage = new Map();
  const navigator = {setAppBadge:vi.fn(async()=>{}), clearAppBadge:vi.fn(async()=>{})};
  const showNotification = vi.fn(async()=>{}), postMessage=vi.fn();
  const self = {navigator,location:{origin:"https://crm.example.test"},caches:{open:async()=>({
    match:async key=>storage.get(key)?.clone(),put:async(key,value)=>{storage.set(key,value.clone());},
  })},registration:{showNotification},clients:{matchAll:async()=>[{postMessage}]},addEventListener:(type,fn)=>listeners.set(type,fn)};
  vm.runInNewContext(script,{self,URL,Response,JSON,Number,Date,Promise});
  const dispatch = async(type,params)=>{
    const promises=[];
    listeners.get(type)({...params,waitUntil:p=>promises.push(p)});
    await Promise.all(promises);
  };
  const sync=(accountId,snapshot)=>dispatch("message",{data:{type:"NUARR_ICON_BADGE_SYNC",accountId,snapshot}});
  const push=payload=>dispatch("push",{data:{json:()=>({title:"CRM",body:"Notification",...payload})}});
  return {navigator,showNotification,postMessage,sync,push};
};

describe("service worker badge snapshots",()=>{
  it("accepts background snapshots only for the bound account and rejects delayed updates",async()=>{
    const {navigator,showNotification,postMessage,sync,push}=setup();
    const when="2026-12-30T12:00:00Z";
    await sync("7",{count:1,updatedAt:Date.parse(when)});
    await push({badgeUserId:"7",badgeCount:2,badgeUpdatedAt:"2026-12-30T12:01:00Z"});
    expect(navigator.setAppBadge).toHaveBeenLastCalledWith(2);
    await push({badgeUserId:"7",badgeCount:9,badgeUpdatedAt:"2026-12-30T11:00:00Z"});
    await push({badgeUserId:"8",badgeCount:9,badgeUpdatedAt:"2026-12-30T12:03:00Z"});
    expect(navigator.setAppBadge).toHaveBeenLastCalledWith(2);
    await sync(null,null);
    expect(navigator.clearAppBadge).toHaveBeenCalledTimes(2);
    await push({badgeUserId:"7",badgeCount:4,badgeUpdatedAt:"2026-12-30T12:04:00Z"});
    expect(navigator.setAppBadge).toHaveBeenLastCalledWith(2);
    expect(showNotification).toHaveBeenCalledTimes(4);
    expect(postMessage).toHaveBeenLastCalledWith({type:"NUARR_PUSH_RECEIVED"});
  });
  it("shows notifications and does not invent a badge for legacy push payloads",async()=>{
    const {navigator,showNotification,sync,push}=setup();
    await sync("7",{count:0,updatedAt:1});
    await push({});
    expect(navigator.setAppBadge).not.toHaveBeenCalled();
    expect(showNotification).toHaveBeenCalledTimes(1);
  });
});
