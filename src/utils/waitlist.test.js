import {describe, expect, it} from "vitest";
import {
  buildWaitlistEntry,
  findWaitlistMatches,
  isWaitlistEntryActive,
  isWaitlistEntryCompleted,
  isWaitlistEntryDeleted,
  isWaitlistEntryOffered,
  matchesWaitlistPreferences,
  parseWaitlistEntryDetails,
} from "./waitlist.js";

describe("waitlist", () => {
  const clients = [{id: "c1", name: "Anna"}];

  it("creates waitlist entry for linked client", () => {
    const entry = buildWaitlistEntry({
      client: clients[0],
      clientProfiles: clients,
      createId: () => "w1",
      preferredDate: "2026-06-15",
      preferredMaster: "Kasia",
    });

    expect(entry?.clientId).toBe("c1");
    expect(entry?.status).toBe("active");
  });

  it("matches slot by date master and time", () => {
    expect(
      matchesWaitlistPreferences(
        {
          status: "active",
          preferredDate: "2026-06-15",
          preferredMaster: "Kasia",
          preferredTimeFrom: "10:00",
          preferredTimeTo: "14:00",
        },
        {
          date: "2026-06-15",
          time: "12:00",
          master: "Kasia",
          service: "Relaks",
        },
      ),
    ).toBe(true);

    expect(
      matchesWaitlistPreferences(
        {
          status: "active",
          preferredDate: "2026-06-15",
          preferredMaster: "Kasia",
          preferredTimeFrom: "10:00",
          preferredTimeTo: "11:00",
        },
        {
          date: "2026-06-15",
          time: "12:00",
          master: "Kasia",
        },
      ),
    ).toBe(false);
  });

  it("finds waitlist matches excluding cancelled client", () => {
    const matches = findWaitlistMatches({
      excludeClientId: "c9",
      slot: {
        date: "2026-06-15",
        time: "12:00",
        master: "Kasia",
        service: "Relaks",
      },
      waitlistEntries: [
        {
          id: "w1",
          clientId: "c1",
          clientName: "Anna",
          status: "active",
          createdAt: "2026-06-01T10:00:00.000Z",
          preferredMaster: "Kasia",
        },
        {
          id: "w2",
          clientId: "c9",
          clientName: "Cancelled",
          status: "active",
          createdAt: "2026-06-02T10:00:00.000Z",
        },
      ],
    });

    expect(matches).toHaveLength(1);
    expect(matches[0].clientName).toBe("Anna");
  });

  it("parses site booking entry details correctly", () => {
    const rawEntry = {
      id: 101,
      clientName: "Test Client",
      note: "Телефон: +48000000000\nEmail: customer@example.invalid\nКомментарий: Тестовый комментарий\nЗаявка сайта: 00000000-0000-4000-8000-000000000001",
      payload: {
        source: "site-booking",
        clientPhone: "+48000000000",
        clientEmail: "customer@example.invalid",
        bookedPrice: 310,
        durationMinutes: 75,
        siteBookingRequestId: "00000000-0000-4000-8000-000000000001",
      },
      preferredDate: "2026-10-20",
      preferredMaster: "Max",
      preferredService: "Masaż sportowy",
      preferredTimeFrom: "08:15",
      preferredTimeTo: "09:30",
      status: "active",
    };

    const parsed = parseWaitlistEntryDetails(rawEntry, []);
    expect(parsed.clientName).toBe("Test Client");
    expect(parsed.clientPhone).toBe("+48000000000");
    expect(parsed.clientEmail).toBe("customer@example.invalid");
    expect(parsed.clientComment).toBe("Тестовый комментарий");
    expect(parsed.siteBookingRequestId).toBe("00000000-0000-4000-8000-000000000001");
    expect(parsed.source).toBe("site");
    expect(parsed.durationMinutes).toBe(75);
    expect(parsed.bookedPrice).toBe(310);
    expect(parsed.isActive).toBe(true);
    expect(parsed.isDeleted).toBe(false);
  });

  it("identifies deleted, booked, and offered statuses correctly", () => {
    expect(isWaitlistEntryActive({ status: "active" })).toBe(true);
    expect(isWaitlistEntryActive({ status: "offered" })).toBe(false);
    expect(isWaitlistEntryActive({ status: "booked" })).toBe(false);
    expect(isWaitlistEntryActive({ status: "deleted" })).toBe(false);
    expect(isWaitlistEntryActive({ status: "active", payload: { deletedAt: "2026-10-19T10:00:00Z" } })).toBe(false);

    expect(isWaitlistEntryDeleted({ status: "deleted" })).toBe(true);
    expect(isWaitlistEntryDeleted({ status: "active", payload: { deletedAt: "2026-10-19T10:00:00Z" } })).toBe(true);

    expect(isWaitlistEntryOffered({ status: "offered" })).toBe(true);
    expect(isWaitlistEntryCompleted({ status: "booked" })).toBe(true);
    expect(isWaitlistEntryCompleted({ status: "completed" })).toBe(true);
  });
});


describe("waitlist request safety", () => {
  it("only opens a booking for an unresolved entry without a linked visit", async () => {
    const {isWaitlistEntryBookable} = await import("./waitlist.js");
    expect(isWaitlistEntryBookable({status:"active"})).toBe(true);
    expect(isWaitlistEntryBookable({status:"offered"})).toBe(true);
    for (const status of ["booked","closed","completed","deleted"]) expect(isWaitlistEntryBookable({status})).toBe(false);
    expect(isWaitlistEntryBookable({status:"active",payload:{linkedCalendarEntryId:123}})).toBe(false);
  });
  it("never resolves an explicit client id via another client's matching name", () => {
    const clients = [{id:1,name:"Same",phone:"111"},{id:2,name:"Same",phone:"222"}];
    expect(parseWaitlistEntryDetails({clientId:2,clientName:"Same"},clients).clientPhone).toBe("222");
    expect(parseWaitlistEntryDetails({clientId:3,clientName:"Same"},clients).linkedClient).toBeUndefined();
    expect(parseWaitlistEntryDetails({clientName:"Same"},clients).linkedClient).toBeUndefined();
    expect(parseWaitlistEntryDetails({note:"Комментарий: Позвонить позже"},[]).clientComment).toBe("Позвонить позже");
    expect(parseWaitlistEntryDetails({status:"closed"},[]).statusBadge.label).toBe("Закрыта");
  });
  it("flags elapsed and today's requests in Warsaw without changing their status", async () => {
    const {getWaitlistUrgency} = await import("./waitlist.js");
    const now = new Date("2026-12-30T10:00:00Z");
    const base={status:"active", preferredDate:"2026-12-30", payload:{source:"site-booking"}};
    expect(getWaitlistUrgency({...base,preferredTimeFrom:"10:30"},now).label).toBe("Срок прошёл");
    expect(getWaitlistUrgency({...base,preferredTimeFrom:"13:00"},now).label).toBe("Сегодня");
    expect(getWaitlistUrgency({...base,status:"booked"},now)).toBeNull();
    expect(getWaitlistUrgency({status:"active",createdAt:"2026-12-30T08:00:00Z"}, now).label).toBe("Требует внимания");
  });
  it("retains the booked client's id if another profile has the same name", async () => {
    const {buildCalendarEntryFromForm} = await import("./calendarEntryForm.js");
    const form = new FormData();
    Object.entries({kind:"visit", date:"2026-12-30", time:"13:00",duration:"60", master:"A", client:"Same", serviceId:"1", amount:"200",payment:"Не указано"}).forEach(([key,value])=>form.set(key,value));
    const result = buildCalendarEntryFromForm(form,{clientPackages:[],clientProfiles:[{id:1,name:"Same"},{id:2,name:"Same"}],createLocalId:()=>11,lockedWaitlistClientId:2,getCalendarServiceColor:()=>"",serviceCatalog:[{id:1,name:"Massage"}]});
    expect(result.clientId).toBe(2);
    expect(result.amount).toBe(200);
  });
});
