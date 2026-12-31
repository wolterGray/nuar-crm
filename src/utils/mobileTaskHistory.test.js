import {describe, expect, it} from "vitest";
import {groupMobileTaskHistory} from "./mobileTaskHistory.js";

describe("mobile task history", () => {
  it("groups date records newest first while preserving same-day order and status", () => {
    const entries = [
      {date:"2026-12-29",task:{id:1},record:{status:"completed"}},
      {date:"2026-12-30",task:{id:2},record:{status:"cancelled"}},
      {date:"2026-12-29",task:{id:3},record:{status:"moved"}},
    ];
    const grouped=groupMobileTaskHistory(entries);
    expect(grouped.map(g=>g.date)).toEqual(["2026-12-30","2026-12-29"]);
    expect(grouped[1].records).toEqual([entries[0],entries[2]]);
    expect(entries[0].task.id).toBe(1);
  });
  it("handles empty history",()=>expect(groupMobileTaskHistory([])).toEqual([]));
});
