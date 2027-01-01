import {describe, expect, it} from "vitest";
import {createCalendarSlotClickGate} from "./calendarSlotGesture.js";

const finger = {isPrimary:true, button:0, pointerId:7};
describe("calendar long-press chooser", () => {
  it.each(["reserve", "visit", "backdrop"])("does not accept the initiating finger's retargeted release/click (%s), even after a long hold", (target) => {
    const gate = createCalendarSlotClickGate();
    gate.reset();
    gate.pointerUp(target, finger);
    expect(gate.consume(target)).toBe(false);
    expect(gate.consume(target)).toBe(false);
  });
  it.each(["reserve", "visit", "backdrop"])("accepts a fresh deliberate tap immediately (%s), only once", (target) => {
    const gate = createCalendarSlotClickGate();
    gate.reset();
    expect(gate.consume(target)).toBe(false);
    gate.pointerDown(target, finger);
    gate.pointerUp(target, finger);
    expect(gate.consume(target)).toBe(true);
    expect(gate.consume(target)).toBe(false);
  });
  it("does not accept a canceled tap or a press on a different target", () => {
    const gate = createCalendarSlotClickGate();
    gate.pointerDown("reserve", finger);
    gate.pointerCancel(finger);
    expect(gate.consume("reserve")).toBe(false);
    gate.pointerDown("visit", finger);
    gate.pointerUp("visit", finger);
    expect(gate.consume("reserve")).toBe(false);
    expect(gate.consume("visit")).toBe(false);
  });
  it("requires a fresh matching release before action", () => {
    const gate = createCalendarSlotClickGate();
    gate.pointerDown("reserve", finger);
    expect(gate.consume("reserve")).toBe(false);
    gate.pointerDown("reserve", finger);
    gate.pointerUp("visit", finger);
    expect(gate.consume("reserve")).toBe(false);
  });
  it("keeps keyboard activation, rejects secondary touch and alternate mouse buttons", () => {
    const gate = createCalendarSlotClickGate();
    gate.pointerDown("reserve", {...finger, isPrimary:false});
    expect(gate.consume("reserve")).toBe(false);
    gate.pointerDown("visit", {...finger, button:2});
    expect(gate.consume("visit")).toBe(false);
    gate.keyDown("visit", {key:"Enter"});
    expect(gate.consume("visit")).toBe(true);
    gate.keyDown("reserve", {key:" "});
    expect(gate.consume("reserve")).toBe(true);
  });
});
