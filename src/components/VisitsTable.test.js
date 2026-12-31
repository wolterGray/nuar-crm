import {createElement} from "react";
import {renderToStaticMarkup} from "react-dom/server";
import {describe, expect, it} from "vitest";
import {MobileVisitExpansion} from "./VisitsTable.jsx";

const visit = {id: 42, amount: 280, discount: 10, tip: 20, extra: 15, note: "Тестовая заметка"};
const render = (overrides = {}) => renderToStaticMarkup(createElement(MobileVisitExpansion, {
  id: "details-42", expanded: true, visit, debt: 50, linkedClient: {id: 7}, onOpenClient: () => {}, ...overrides,
}));

describe("Mobile visit expansion", () => {
  it("preserves all financial detail fields, note and profile action", () => {
    const html = render();
    for (const label of ["Стоимость", "Скидка", "Комиссия", "Чаевые", "Доп. сумма", "Долг", "Тестовая заметка", "Профиль клиента"]) expect(html).toContain(label);
    expect(html).toContain('id="details-42"');
    expect(html).toContain('aria-hidden="false"');
    expect(html).toContain("is-expanded");
    expect(html).not.toContain('inert=""');
  });
  it("keeps collapsed details unavailable for taps and accessibility navigation", () => {
    const html = render({expanded: false});
    expect(html).toContain('aria-hidden="true"');
    expect(html).toContain('inert=""');
    expect(html).not.toContain("is-expanded");
  });
  it("does not offer a profile action for an unlinked client or missing permission", () => {
    expect(render({linkedClient: null})).not.toContain("Профиль клиента");
    expect(render({onOpenClient: undefined})).not.toContain("Профиль клиента");
  });
});
