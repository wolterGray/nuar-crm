import {afterEach, describe, expect, it, vi} from "vitest";
import {disablePushSubscription, registerPushSubscription, updatePushPreferences} from "./pushNotifications.js";

const response = () => ({json: async () => ({data: {}, success: true}), ok: true, status: 200});

describe("push notification mutation retries", () => {
  afterEach(() => vi.unstubAllGlobals());

  it.each([
    ["preferences", () => updatePushPreferences({pushNewVisits: false})],
    ["registration", () => registerPushSubscription({toJSON: () => ({endpoint: "https://push.test/device", keys: {auth: "auth", p256dh: "key"}})}, {platform: "ios"})],
    ["disable", () => disablePushSubscription("https://push.test/device")],
  ])("reuses an idempotency key for %s", async (_label, mutation) => {
    const fetchMock = vi.fn().mockImplementation(async () => response());
    vi.stubGlobal("fetch", fetchMock);
    await mutation();
    await mutation();
    const firstKey = fetchMock.mock.calls[0][1].headers["Idempotency-Key"];
    expect(firstKey).toBeTruthy();
    expect(fetchMock.mock.calls[1][1].headers["Idempotency-Key"]).toBe(firstKey);
  });
});
