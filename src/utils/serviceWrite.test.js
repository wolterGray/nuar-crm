import {expect, it} from "vitest";
import {serviceWriteFields} from "./serviceWrite.js";

it("uses the reviewed row version even when the previous write's version is echoed", () => {
  const row = {name: "Masaż Lomi Lomi", updatedAt: "v2", expectedUpdatedAt: "v1", payload: {expectedUpdatedAt: "v1"}};
  expect(serviceWriteFields({...row, siteVisible: true}, row)).toEqual({
    name: row.name, siteVisible: true, expectedUpdatedAt: "v2",
  });
});
