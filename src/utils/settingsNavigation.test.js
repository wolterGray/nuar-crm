import {describe, expect, it} from "vitest";
import {EDITABLE_SETTINGS_SECTIONS, filterSettingsGroups, getSettingsGroups} from "./settingsNavigation.js";

const ids = groups => groups.flatMap(group => group.items.map(item => item.id));
describe("settings directory", () => {
  it("includes each existing admin capability once, with separate communication screens", () => {
    const groups = getSettingsGroups({isSalonAdmin: true, canViewLogs: true});
    expect(ids(groups)).toEqual(["interface","calendar","display","notifications","push","automation","access","integrations","data","audit"]);
    expect([...EDITABLE_SETTINGS_SECTIONS].every(id => ids(groups).includes(id))).toBe(true);
  });
  it("keeps the restricted pages out of the directory", () => {
    expect(ids(getSettingsGroups({isSalonAdmin: false, canViewLogs: false}))).toEqual(["account","display","push"]);
    expect(ids(getSettingsGroups({isSalonAdmin: true, canViewLogs: false}))).not.toContain("audit");
  });
  it("finds section labels, aliases and multiple words without exposing restricted pages", () => {
    const owner = getSettingsGroups({isSalonAdmin: true, canViewLogs: true});
    expect(ids(filterSettingsGroups(owner, "  смс отзывы  "))).toEqual(["automation"]);
    expect(ids(filterSettingsGroups(owner, "АЙФОН"))).toEqual(["push"]);
    expect(ids(filterSettingsGroups(owner, "бэкап"))).toEqual(["data"]);
    expect(ids(filterSettingsGroups(owner, "неизвестное"))).toEqual([]);
    expect(ids(filterSettingsGroups(getSettingsGroups({isSalonAdmin: false, canViewLogs: false}), "бэкап"))).toEqual([]);
  });
});
