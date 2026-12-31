import {describe, expect, it} from "vitest";
import {filterMobileWaitlist, mobileWaitlistDuration, getMobileWaitlistView} from "./mobileWaitlist.js";

describe("mobile queue search", () => {
  const entries = [
    {id: 1, clientName: "Анна", status: "active", preferredService: "Ломи-Ломи", preferredMaster: "Оксана", payload:{source:"site-booking"}},
    {id: 2, clientName: "Мария", status: "booked", preferredService: "Классический"},
  ];
  it("searches visible data without changing status or ordering", () => {
    expect(filterMobileWaitlist(entries, [], "  ОКСАНА ").map(e=>e.id)).toEqual([1]);
    expect(filterMobileWaitlist(entries, [], "с сайта").map(e=>e.id)).toEqual([1]);
    expect(filterMobileWaitlist(entries, [], "мария").map(e=>e.id)).toEqual([2]);
    expect(filterMobileWaitlist(entries, [], "")).toBe(entries);
    expect(filterMobileWaitlist(entries.slice(0,1), [], "мария")).toEqual([]);
  });
});

it("does not show manual availability as massage duration", () => {
  expect(mobileWaitlistDuration({isSiteBooking:false,durationMinutes:180,rawEntry:{}})).toBeNull();
  expect(mobileWaitlistDuration({isSiteBooking:false,durationMinutes:180,rawEntry:{payload:{durationMinutes:90}}})).toBe(90);
  expect(mobileWaitlistDuration({isSiteBooking:true,durationMinutes:60})).toBe(60);
});

it("combines new and offered only, and keeps history and trash separate, newest first",()=>{
  const active=[{id:1,status:"active",preferredDate:"2027-01-02"}];
  const offered=[{id:2,status:"offered",preferredDate:"2027-01-01"}];
  const completed=[{id:3,status:"booked",preferredDate:"2026-12-01"},{id:4,status:"closed",preferredDate:"2026-12-30"}];
  const deleted=[{id:5,status:"deleted",preferredDate:"2026-12-29"}];
  const sets={active,offered,completed,deleted};
  const now=new Date("2026-12-31T08:00:00Z");
  expect(getMobileWaitlistView("active",sets,now).map(e=>e.id)).toEqual([2,1]);
  expect(getMobileWaitlistView("offered",sets,now).map(e=>e.id)).toEqual([2,1]);
  expect(getMobileWaitlistView("completed",sets,now).map(e=>e.id)).toEqual([4,3]);
  expect(getMobileWaitlistView("deleted",sets,now).map(e=>e.id)).toEqual([5]);
  expect(completed.map(e=>e.id)).toEqual([3,4]);
});
