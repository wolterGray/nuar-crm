import {describe, expect, it, vi} from "vitest";
import {scheduleMobileRoutePreload} from "./mobileRoutePreload.js";

const flush = () => new Promise(resolve => setTimeout(resolve, 0));
describe("mobile route preloading", () => {
  it("warms only permitted non-initial routes, sequentially", async () => {
    const callbacks=[];
    const host={requestIdleCallback:fn=>{callbacks.push(fn);return callbacks.length;},cancelIdleCallback:vi.fn()};
    const preload=vi.fn().mockResolvedValue(null);
    scheduleMobileRoutePreload({host,routes:["today","calendar","clients","payments"],initialPage:"today",canView:p=>p!=="payments",preload});
    expect(preload).not.toHaveBeenCalled(); callbacks.shift()(); await flush();
    expect(preload.mock.calls).toEqual([["calendar"]]); callbacks.shift()(); await flush();
    expect(preload.mock.calls).toEqual([["calendar"],["clients"]]);
  });
  it("does not warm routes for data saving or slow connections and cancels pending work", async () => {
    const host={requestIdleCallback:vi.fn(()=>9),cancelIdleCallback:vi.fn()};
    const preload=vi.fn();const args={host,routes:["calendar"],canView:()=>true,preload};
    scheduleMobileRoutePreload({...args,connection:{saveData:true}});
    scheduleMobileRoutePreload({...args,connection:{effectiveType:"2g"}});
    expect(host.requestIdleCallback).not.toHaveBeenCalled(); const stop=scheduleMobileRoutePreload(args);stop();
    expect(host.cancelIdleCallback).toHaveBeenCalledWith(9);expect(preload).not.toHaveBeenCalled();
  });
});
