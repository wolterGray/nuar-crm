import {createElement} from "react";
import {renderToStaticMarkup} from "react-dom/server";
import {describe, expect, it} from "vitest";
import EmployeeForm from "./EmployeeForm.jsx";

const render = (employee, canManageCompensation = true) => renderToStaticMarkup(createElement(EmployeeForm, {
  employee: {id: 1, name: "Test master", status: "Активен", commissionRate: 40, ...employee},
  canManageCompensation,
  onSubmit: () => {},
}));

describe("employee compensation form", () => {
  it("shows owner mode without commission or payroll frequency fields", () => {
    const html = render({payrollSettings: {compensationMode: "owner"}});
    expect(html).toContain('name="compensationMode"');
    expect(html).toContain('value="owner" selected=""');
    expect(html).not.toContain('name="commissionRate"');
    expect(html).not.toContain('name="payrollSchedule"');
    expect(html).toContain('name="shiftStart"');
  });

  it("preserves commission inputs for employees and does not expose them without permissions", () => {
    expect(render({})).toContain('name="commissionRate"');
    expect(render({})).toContain('name="payrollSchedule"');
    const restricted = render({}, false);
    expect(restricted).not.toContain('name="compensationMode"');
    expect(restricted).not.toContain('name="commissionRate"');
  });
});
