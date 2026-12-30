import {describe, expect, it} from "vitest";
import {groupMobileNotes, noteCountLabel} from "./mobileNotes.js";

describe("mobile note groups", () => {
  it("keeps pinned notes separate and sorts newest first without mutating notes", () => {
    const notes = [
      {id: 1, createdAt: "2026-12-01"},
      {id: 2, updatedAt: "2026-12-30", payload: {isPinned: true}},
      {id: 3, createdAt: "2026-12-29"},
      {id: 4, createdAt: "2026-12-01", payload: {isPinned: true}},
      {id: 5, createdAt: "invalid"},
    ];
    const result = groupMobileNotes(notes);
    expect(result.pinned.map((n) => n.id)).toEqual([2, 4]);
    expect(result.recent.map((n) => n.id)).toEqual([3, 1, 5]);
    expect(notes.map((n) => n.id)).toEqual([1, 2, 3, 4, 5]);
  });
  it("handles no notes", () => expect(groupMobileNotes([])).toEqual({pinned: [], recent: []}));
});

it("uses Russian count forms", () => {
  expect([0, 1, 2, 5, 11, 21].map(noteCountLabel)).toEqual(["0 заметок", "1 заметка", "2 заметки", "5 заметок", "11 заметок", "21 заметка"]);
});
