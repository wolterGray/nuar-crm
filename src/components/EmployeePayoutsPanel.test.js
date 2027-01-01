import {createElement} from "react";
import {renderToStaticMarkup} from "react-dom/server";
import {describe, expect, it} from "vitest";
import {EarningRow} from "./EmployeePayoutsPanel.jsx";

const earning = {id: 1, actualPrice: "280", commissionPercent: "40", amount: "112", visit: {payload: {date: "2026-12-29", time: "12:00", service: "Example service", client: "Example client"}}};
const render = (overrides = {}) => renderToStaticMarkup(createElement(EarningRow, {earning, checked: false, onToggle: () => {}, ...overrides}));

describe("compact payroll ledger row", () => {
  it("keeps date, service, client, calculation basis and saved amount with one accessible checkbox", () => {
    const html = render({checked: true});
    expect(html).toContain('type="checkbox"');
    expect(html).toContain('checked=""');
    expect(html).toContain('Example service');
    expect(html).toContain('Example client');
    expect(html).toContain('280');
    expect(html).toContain('40');
    expect(html).toContain('112');
    expect(html).not.toContain('Выплатить');
  });

  it("shows payment date rather than a payout action in the paid tab", () => {
    const html = render({paidView: true, earning: {...earning, payoutId: 7, payout: {paidAt: "2026-12-29T12:00:00Z"}}});
    expect(html).not.toContain('type="checkbox"');
    expect(html).toContain('29.12.2026');
    expect(html).toContain('112');
    expect(html).not.toContain('Выплатить');
  });

  it("disables selection when an owner or loading state is displayed", () => {
    expect(render({disabled: true})).toContain('disabled=""');
  });
});


it("uses the exact linked current name for pending earnings without changing amounts or guessing names", () => {
  const pending={...earning,settlementPending:true,visit:{payload:{...earning.visit.payload,clientId:9,client:"Old guest"}}};
  const profiles=[{id:9,name:"Current client"},{id:10,name:"Old guest"}];
  const html=render({earning:pending,clientProfiles:profiles});
  expect(html).toContain("Current client");
  expect(html).not.toContain("Old guest");
  expect(html).toContain("112");
  expect(render({earning:{...pending,visit:{payload:{...pending.visit.payload,clientId:99}}},clientProfiles:profiles})).toContain("Old guest");
  expect(render({earning:{...pending,visit:{payload:{...pending.visit.payload,clientId:undefined}}},clientProfiles:profiles})).not.toContain("Current client");
});
