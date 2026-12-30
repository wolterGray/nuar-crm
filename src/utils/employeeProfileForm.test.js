import {describe, expect, it} from "vitest";
import {getPreservedEmployeeProfileFields} from "./employeeProfileForm.js";

describe("employee form preserves fields not shown in the editor", () => {
  it("keeps existing email, calendar color and service assignments", () => {
    const existing = {id: 7, name: "Example", email: "test@example.test", color: "violet", services: [1, 2], commissionRate: 40};
    expect(getPreservedEmployeeProfileFields(existing)).toEqual({email: existing.email, color: existing.color, services: existing.services});
  });

  it("preserves explicit null and empty values without inventing fields", () => {
    expect(getPreservedEmployeeProfileFields({email: null, services: [], color: undefined})).toEqual({email: null, services: []});
    expect(getPreservedEmployeeProfileFields(null)).toEqual({});
  });
});
