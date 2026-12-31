import {describe, expect, it} from "vitest";
import {filterMobileWaitlist, mobileWaitlistDuration} from "./mobileWaitlist.js";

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
