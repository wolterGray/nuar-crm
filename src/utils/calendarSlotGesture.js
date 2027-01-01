// A chooser inserted under a still-held finger can receive the compatibility
// click from that same gesture. Only a fresh press inside the chooser may act.
export function createCalendarSlotClickGate() {
  let intent = null;
  return {
    reset() { intent = null; },
    pointerDown(target, event) {
      intent = event.isPrimary !== false && (event.button === undefined || event.button === 0)
        ? {target, pointerId: event.pointerId, released: false} : null;
    },
    pointerUp(target, event) {
      if (!intent || intent.pointerId !== event.pointerId) return;
      if (intent.target !== target) intent = null;
      else intent.released = true;
    },
    pointerCancel(event) {
      if (intent && intent.pointerId === event.pointerId) intent = null;
    },
    keyDown(target, event) {
      if (!event.repeat && (event.key === "Enter" || event.key === " ")) intent = {target, released: true};
    },
    consume(target) {
      const allowed = intent !== null && intent.released && intent.target === target;
      intent = null;
      return allowed;
    },
  };
}
