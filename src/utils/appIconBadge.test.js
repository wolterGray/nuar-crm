import {describe,expect,it,vi} from "vitest";
import {getIconBadgeAccount,normalizeBadgeSnapshot,syncAppIconBadge} from "./appIconBadge.js";

const now="2026-12-30T12:00:00Z";
describe("installed app icon badge",()=>{
  it("disables only the app badge when notifications are disabled, without binding a logged-out user",()=>{
    expect(getIconBadgeAccount({authReady:true,userId:7,notificationsEnabled:true})).toBe("7");
    expect(getIconBadgeAccount({authReady:true,userId:7,notificationsEnabled:false})).toBeNull();
    expect(getIconBadgeAccount({authReady:false,userId:7,notificationsEnabled:true})).toBeNull();
  });
  it("only accepts matching authenticated, exact count snapshots",()=>{
    expect(normalizeBadgeSnapshot(7,{badgeUserId:"7",unread:2,badgeUpdatedAt:now})).toEqual({count:2,updatedAt:Date.parse(now)});
    expect(normalizeBadgeSnapshot(7,{badgeUserId:"8",unread:99,badgeUpdatedAt:now})).toBeNull();
    expect(normalizeBadgeSnapshot(7,{badgeUserId:"7",unread:-1,badgeUpdatedAt:now})).toBeNull();
    expect(normalizeBadgeSnapshot(7,{badgeUserId:"7",unread:2,badgeUpdatedAt:"invalid"})).toBeNull();
  });
  it("binds the service worker to the account, ignores older counts and clears logout",async()=>{
    const postMessage=vi.fn();
    const navigator={setAppBadge:vi.fn(),serviceWorker:{getRegistration:async()=>({active:{postMessage}})}};
    await syncAppIconBadge(7,{badgeUserId:"7",unread:3,badgeUpdatedAt:now},navigator);
    expect(postMessage).toHaveBeenLastCalledWith({type:"NUARR_ICON_BADGE_SYNC",accountId:"7",snapshot:{count:3,updatedAt:Date.parse(now)}});
    await syncAppIconBadge(7,{badgeUserId:"7",unread:1,badgeUpdatedAt:"2026-12-30T11:00:00Z"},navigator);
    expect(postMessage.mock.lastCall[0].snapshot.count).toBe(3);
    await syncAppIconBadge(null,null,navigator);
    expect(postMessage).toHaveBeenLastCalledWith({type:"NUARR_ICON_BADGE_SYNC",accountId:null,snapshot:null});
  });
  it("binds the authenticated worker even if the foreground does not expose the Badging API",async()=>{
    const postMessage=vi.fn();
    const browser={serviceWorker:{getRegistration:async()=>({active:{postMessage}})}};
    await syncAppIconBadge(45,{badgeUserId:"45",unread:2,badgeUpdatedAt:now},browser);
    expect(postMessage).toHaveBeenLastCalledWith({type:"NUARR_ICON_BADGE_SYNC",accountId:"45",snapshot:{count:2,updatedAt:Date.parse(now)}});
    await syncAppIconBadge(null,null,browser);
    expect(postMessage).toHaveBeenLastCalledWith({type:"NUARR_ICON_BADGE_SYNC",accountId:null,snapshot:null});
  });
  it("feature detects badge API, clears zero and tolerates OS rejection",async()=>{
    const navigator={setAppBadge:vi.fn().mockRejectedValue(new Error("blocked")),clearAppBadge:vi.fn()};
    await syncAppIconBadge(99,{badgeUserId:"99",unread:3,badgeUpdatedAt:now},navigator);
    expect(navigator.setAppBadge).toHaveBeenCalledWith(3);
    await syncAppIconBadge(99,{badgeUserId:"99",unread:0,badgeUpdatedAt:"2026-12-30T12:01:00Z"},navigator);
    expect(navigator.clearAppBadge).toHaveBeenCalled();
    await syncAppIconBadge(null,null,{});
  });
});
