import {describe, expect, it} from "vitest";
import {buildFinancialQualityReport} from "./financialQuality.js";

describe("financialQuality", () => {
  it("flags completed calendar entries without a completed visit", () => {
    const report = buildFinancialQualityReport({
      calendarEntries: [
        {
          id: 1,
          kind: "visit",
          date: "2026-09-28",
          time: "10:00",
          client: "Anna",
          status: "completed",
        },
      ],
      completedVisits: [],
    });

    expect(report.issues[0]).toMatchObject({
      priority: "critical",
      type: "missing_completed_visit",
    });
  });

  it("flags completed visits without employee earnings", () => {
    const report = buildFinancialQualityReport({
      calendarEntries: [
        {
          id: 1,
          kind: "visit",
          date: "2026-09-28",
          time: "10:00",
          client: "Anna",
          status: "completed",
          visitId: 11,
        },
      ],
      completedVisits: [{id: 11, employeeEarnings: []}],
    });

    expect(report.issues[0]).toMatchObject({
      id: "missing-earning-1",
      type: "missing_earning",
    });
  });

  it("flags paired visits with too few earnings", () => {
    const report = buildFinancialQualityReport({
      calendarEntries: [
        {
          id: 1,
          kind: "visit",
          date: "2026-09-28",
          time: "10:00",
          client: "Anna",
          master: "Natali",
          parallelEmployees: [{name: "Natali"}, {name: "Max"}],
          status: "completed",
          visitId: 11,
        },
      ],
      completedVisits: [{id: 11, employeeEarnings: [{id: 100, employeeId: 1}]}],
    });

    expect(report.issues[0]).toMatchObject({
      id: "missing-paired-earning-1",
      type: "missing_paired_earning",
    });
  });

  it("flags package and certificate payments without selected source", () => {
    const report = buildFinancialQualityReport({
      calendarEntries: [
        {
          id: 1,
          kind: "visit",
          date: "2026-09-28",
          payment: "Пакет",
          status: "completed",
          visitId: 11,
        },
        {
          id: 2,
          kind: "visit",
          date: "2026-09-28",
          payment: "Сертификат",
          status: "completed",
          visitId: 12,
        },
      ],
      completedVisits: [
        {id: 11, employeeEarnings: [{id: 100}]},
        {id: 12, employeeEarnings: [{id: 101}]},
      ],
    });

    expect(report.issues.map((issue) => issue.type)).toEqual([
      "missing_package_link",
      "missing_certificate_link",
    ]);
  });

  const completedEntry = {id: 1, kind: "visit", date: "2026-09-28", status: "completed", visitId: 11};
  const reportFor = (entry, visit) => buildFinancialQualityReport({
    calendarEntries: [{...completedEntry, ...entry}],
    completedVisits: [{id: 11, employeeEarnings: [], ...visit}],
  });

  it("does not require a second earning on a visit paid with a package", () => {
    const report = reportFor({payment: "Пакет"}, {payload: {payment: "Пакет", packageUsageId: 21}});
    expect(report.issues).toEqual([]);
  });

  it("exempts paired and legacy package visits with stored usage even without a payment label", () => {
    const report = reportFor({parallelParticipants: 2}, {
      payload: {packageUsageId: 21, packageSessionsUsed: 1},
    });
    expect(report.issues).toEqual([]);
  });

  it("still flags an unlinked package but not a missing visit earning", () => {
    const report = reportFor({}, {payload: {payment: "Pakiet"}});
    expect(report.issues.map((issue) => issue.type)).toEqual(["missing_package_link"]);
  });

  it("exempts barter while retaining certificate earnings and usage validation", () => {
    expect(reportFor({}, {payload: {payment: "Бартер"}}).issues).toEqual([]);
    expect(reportFor({}, {payload: {payment: "Сертификат"}}).issues.map((issue) => issue.type))
      .toEqual(["missing_earning", "missing_certificate_link"]);
  });

  it("does not hide missing cash earnings when only the calendar still says package", () => {
    const report = reportFor({payment: "Пакет", packageUsageId: 21}, {payload: {payment: "Наличные"}});
    expect(report.issues.map((issue) => issue.type)).toEqual(["missing_earning"]);
  });

  it("still flags missing completed visit records for package bookings", () => {
    const report = buildFinancialQualityReport({calendarEntries: [{...completedEntry, payment: "Пакет", packageUsageId: 21}]});
    expect(report.issues.map((issue) => issue.type)).toEqual(["missing_completed_visit"]);
  });

});

it("does not demand wage rows from an owner or a standby therapist outside CRM",()=>{
  const roster=[{id:1,name:"Ольга",payrollSettings:{compensationMode:"owner"}},{id:2,name:"Оксана"}];
  const base={id:1,kind:"visit",date:"2027-01-02",status:"completed",visitId:11};
  const report=(entry,visit)=>buildFinancialQualityReport({employees:roster,calendarEntries:[{...base,...entry}],completedVisits:[{id:11,...visit}]});
  expect(report({master:"Ольга"},{employeeEarnings:[]}).issues).toEqual([]);
  expect(report({master:"Оксана",parallelParticipants:2,secondMasterMode:"standby",standbyCompensation:120},{
    employeeEarnings:[{employeeId:2,amount:80}]}).issues).toEqual([]);
  expect(report({master:"Ольга",parallelParticipants:2,secondMasterMode:"standby",standbyCompensation:120},{employeeEarnings:[]}).issues).toEqual([]);
  expect(report({master:"Оксана",parallelParticipants:2,secondMasterMode:"standby"},{employeeEarnings:[{employeeId:2,amount:80}]}).issues.map(i=>i.type)).toEqual(["missing_standby_compensation"]);
  expect(report({master:"Ольга",secondaryMaster:"Оксана",parallelParticipants:2},{employeeEarnings:[{employeeId:1,amount:0}]}).issues.map(i=>i.type)).toEqual(["missing_earning"]);
});
