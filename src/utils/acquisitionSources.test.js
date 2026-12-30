import {describe, expect, it} from "vitest";
import {buildAcquisitionReport, getBookingChannel, getPrimarySource, getSourceOptions, CLIENT_SOURCES} from "./acquisitionSources.js";
import {buildClientAppointmentRecords} from "./clientLifecycle.js";
import {processMailImports} from "./mailImport.js";
import {buildClientQualityReport} from "./clientQuality.js";
import {buildCalendarEntryFromForm, buildJournalVisitUpdateFromEntry} from "./calendarEntryForm.js";

describe("acquisition attribution", () => {
  it("does not invent a channel from a client's primary source", () => {
    expect(getBookingChannel({source: "Google"})).toBe("Не указано");
    expect(getBookingChannel({commissionType: "Booksy 45%", bookingChannel: "Booksy"})).toBe("Booksy Boost");
    expect(getBookingChannel({}, {externalSource: "site"})).toBe("Сайт");
    expect(getBookingChannel({bookingChannel: "Не указано"}, {externalSource: "Booksy"})).toBe("Booksy");
    expect(getBookingChannel({bookingChannel: "Реактивация базы"})).toBe("Реактивация базы");
    expect(getPrimarySource("Визит")).toBe("Не указано");
    expect(getSourceOptions(CLIENT_SOURCES, "Старый источник")).toContain("Старый источник");
    expect(buildClientQualityReport([{source:"Не указано"},{source:"Визит"}]).missingSource).toHaveLength(2);
  });
  it("keeps existing first acquisition on Booksy email import", () => {
    const client = {id: 1, name: "Test", email: "example@test.invalid", source: "Google"};
    let id = 10;
    const {nextClients, nextCalendarEntries} = processMailImports([
      {id: "mail", receivedAt: "2026-12-01", client: {name: "Test", email: client.email}, booking: {date:"2026-12-01", time:"10:00", master:"A", service:"Massage"}},
      {id: "new", receivedAt: "2026-12-02", client: {name: "New"}, booking: {date:"2026-12-02", time:"10:00", master:"A", service:"Massage"}},
    ], {calendarEntries: [], clientProfiles:[client], createLocalId: () => id++, getCalendarServiceColor: () => "", importDocuments: []});
    expect(nextClients.find((row) => row.id === 1)).toEqual(client);
    expect(nextClients.find((row) => row.name === "New").source).toBe("Booksy");
    expect(getBookingChannel(nextCalendarEntries[0])).toBe("Booksy");
  });
  it("propagates the channel from calendar form to journal while preserving import metadata", () => {
    const form = new FormData();
    for (const [key, value] of Object.entries({kind:"visit", date:"2026-12-01", time:"10:00", duration:"60", master:"A", client:"Test", serviceId:"1", bookingChannel:"Google"})) form.set(key,value);
    const entry = buildCalendarEntryFromForm(form, {
      clientPackages: [], clientProfiles: [], createLocalId: () => 1,
      editingCalendarEntry: {id: 1, externalSource: "Booksy", externalMessageId: "msg"},
      getCalendarServiceColor: () => "", serviceCatalog: [{id:1,name:"Massage"}],
    });
    expect(entry).toMatchObject({bookingChannel:"Google", externalSource:"Booksy", externalMessageId:"msg"});
    expect(buildJournalVisitUpdateFromEntry({id: 2}, entry, []).bookingChannel).toBe("Google");
  });
  it("deduplicates journal/calendar, keeps acquisition independent and uses saved payouts", () => {
    const clients = [{id:1, name:"Anna", source:"Google"}, {id:2,name:"Bob",source:""}];
    const visits = [
      {id:1, clientId:1, date:"2026-11-25", status:"completed", master:"A"},
      {id:2, calendarEntryId:20, clientId:1, date:"2026-12-01", status:"completed", master:"A", amount:200, paidAmount:200, payment:"Наличные", commissionType:"Booksy 45%", employeeEarnings:[{amount:80}]},
      {id:3, clientId:2, date:"2026-12-03", status:"completed", master:"A", amount:280, paidAmount:280, payment:"Карта", bookingChannel:"Реактивация базы", employeeEarnings:[{amount:112}]},
      {id:4, clientId:1, date:"2026-12-04", status:"cancelled", amount:999},
      {id:5, date:"2026-12-04", recordType:"operation", amount:999},
      {id:6, clientId:1, date:"2026-12-05", status:"completed", master:"A", amount:280, payment:"Пакет", bookingChannel:"Сайт"},
    ];
    const calendarEntries = [
      {id:20, visitId:2, clientId:1, kind:"visit", date:"2026-12-01", master:"A", status:"completed", externalSource:"Booksy"},
      {id:21, clientId:1, kind:"visit", date:"2026-12-07", master:"A", status:"completed", bookingChannel:"Телефон / мессенджер"},
      {id:22, clientId:1, kind:"visit", date:"2026-12-09", master:"A", status:"scheduled", bookingChannel:"Google"}
    ];
    const records = buildClientAppointmentRecords({clients, visits, calendarEntries, now:new Date("2026-12-30T12:00:00")});
    const report = buildAcquisitionReport({records, clients, employees:[{id:1,name:"A",commissionRate:99}], startDate:"2026-12-01",endDate:"2026-12-30"});
    expect(report.channels.reduce((sum,row) => sum + row.visits, 0)).toBe(4);
    expect(report.channels.find((row) => row.label === "Booksy Boost")).toMatchObject({visits:1, received:200, commission:111, payout:80, remaining:9, provisional:0});
    expect(report.channels.find((row) => row.label === "Реактивация базы")).toMatchObject({remaining:168,payout:112});
    expect(report.channels.find((row) => row.label === "Сайт")).toMatchObject({received:0,payout:0,remaining:0});
    expect(report.channels.find((row) => row.label === "Телефон / мессенджер")).toMatchObject({missingJournal:1,received:0});
    expect(report.sources.find((row) => row.label === "Google")).toMatchObject({clients:1,firstSeen:0,returning:1,visits:3});
    expect(report.sources.find((row) => row.label === "Не указано")).toMatchObject({clients:1,firstSeen:1,returning:0,visits:1});
  });
});
