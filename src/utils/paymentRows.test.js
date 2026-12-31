import {describe, expect, it} from "vitest";
import {buildPaymentRows, filterPaymentRows, getPaymentRowClientName} from "./paymentRows.js";

describe("paymentRows", () => {
  it("merges calendar-only visits with journal visits", () => {
    const rows = buildPaymentRows(
      [
        {
          id: "cal-1",
          kind: "visit",
          client: "Anna",
          date: "2026-06-11",
          time: "12:00",
          duration: 60,
          status: "scheduled",
        },
      ],
      [],
      new Date("2026-06-11T10:00:00"),
    );

    expect(rows).toHaveLength(1);
    expect(rows[0].id).toBe("calendar-cal-1");
  });

  it("filters rows by master", () => {
    const filtered = filterPaymentRows(
      [{master: "Ola", client: "Anna", date: "11.06.2026", payment: "Наличные"}],
      {master: "Ola", payment: "", client: "", date: ""},
    );

    expect(filtered).toHaveLength(1);
  });

  it("includes package sales as read-only income rows", () => {
    const rows = buildPaymentRows([], [], [{
      id: 7,
      client: "Magda",
      master: "Max",
      packageName: "Пакет 6 визитов",
      payment: "Карта",
      price: 990,
      purchaseDate: "2026-10-24",
    }]);

    expect(rows).toEqual([expect.objectContaining({
      amount: 990,
      client: "Magda",
      date: "24.10.2026",
      master: "Max",
      paidAmount: 990,
      payment: "Карта",
      readOnly: true,
      recordType: "package_sale",
    })]);
  });
});

it("labels elapsed and cancelled calendar rows without inventing a financial status", () => {
  const now = new Date("2026-12-30T15:00:00");
  const base = {kind: "visit", date: "2026-12-30", time: "12:00", duration: 60, amount: 200, clientId: "client-a"};
  const rows = buildPaymentRows([{...base, id: "a", status: "scheduled"}, {...base, id: "b", status: "cancelled"}, {...base, id: "c", status: "completed", time: "14:00"}], [], now);
  expect(rows.map(row => row.displayStatus)).toEqual(["needs_closing", "cancelled", "completed"]);
  expect(rows[0].status).toBe("scheduled");
  expect(rows[0].isPlanned).toBe(true);
});

it("exposes a profile link only when client identities agree across linked records", () => {
  const calendar = {id: "c", kind: "visit", date: "2026-12-30", clientId: "a", status: "completed"};
  const row = {id: "j", calendarEntryId: "c", clientId: "b", amount: 200};
  expect(buildPaymentRows([calendar], [row])[0].profileClientId).toBeNull();
  expect(buildPaymentRows([calendar], [{...row, clientId: "a"}])[0].profileClientId).toBe("a");
  expect(buildPaymentRows([calendar], [{...row, clientId: ""}])[0].profileClientId).toBe("a");
});

it("uses the current profile label for journal previews and client filters, without rewriting receipt records", () => {
  const profiles = [{id: 7, name: "Current name"}, {id: 8, name: "Old name"}];
  const row = {client: "Old name", clientId: 7, amount: 270};
  expect(getPaymentRowClientName(row, profiles)).toBe("Current name");
  expect(filterPaymentRows([row], {client: "Current name"}, profiles)).toEqual([row]);
  expect(filterPaymentRows([row], {client: "Old name"}, profiles)).toEqual([]);
  const second = {client: "Old name", clientId: 8, amount: 190};
  expect(filterPaymentRows([row, second], {client: "Old name"}, profiles)).toEqual([second]);
  expect(getPaymentRowClientName({...row, profileClientId: null}, profiles)).toBe("Old name");
  expect(getPaymentRowClientName({...row, recordType: "package_sale"}, profiles)).toBe("Old name");
  expect(getPaymentRowClientName({...row, recordType: "operation"}, profiles)).toBe("Old name");
  expect(row.client).toBe("Old name");
});
