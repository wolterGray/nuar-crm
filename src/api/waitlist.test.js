import {beforeEach, describe, expect, it, vi} from "vitest";

const authenticatedFetch = vi.fn();
const getAuthToken = vi.fn(async () => "token");

vi.mock("./authenticatedFetch.js", () => ({authenticatedFetch}));
vi.mock("../hooks/useAuth.js", () => ({
  getAuthToken,
  notifyAuthTokenRejected: vi.fn(),
}));

const okResponse = () => ({
  json: async () => ({data: {id: 7}, success: true}),
  ok: true,
  status: 200,
});

describe("waitlist API mutation safety", () => {
  beforeEach(() => {
    authenticatedFetch.mockReset();
    authenticatedFetch.mockResolvedValue(okResponse());
  });

  it("keeps reads free of mutation keys and reuses a create key on retry", async () => {
    const {createWaitlistEntry, fetchWaitlist} = await import("./waitlist.js");
    const payload = {clientId: 3, clientName: "Client"};

    await fetchWaitlist();
    await createWaitlistEntry(payload);
    await createWaitlistEntry({...payload});

    expect(authenticatedFetch.mock.calls[0][1].headers["Idempotency-Key"]).toBeUndefined();
    const firstKey = authenticatedFetch.mock.calls[1][1].headers["Idempotency-Key"];
    expect(firstKey).toBeTruthy();
    expect(authenticatedFetch.mock.calls[2][1].headers["Idempotency-Key"]).toBe(firstKey);
  });

  it("sends the visible version when deleting and restoring", async () => {
    const {deleteWaitlistEntry, restoreWaitlistEntry} = await import("./waitlist.js");
    const updatedAt = "2026-12-07T15:00:00.000Z";

    await deleteWaitlistEntry(7, updatedAt);
    await restoreWaitlistEntry(7, updatedAt);

    expect(authenticatedFetch.mock.calls[0][1].headers["X-Expected-Updated-At"]).toBe(updatedAt);
    expect(authenticatedFetch.mock.calls[1][1].headers["X-Expected-Updated-At"]).toBe(updatedAt);
    expect(authenticatedFetch.mock.calls[0][1].headers["Idempotency-Key"]).toBeTruthy();
    expect(authenticatedFetch.mock.calls[1][1].headers["Idempotency-Key"]).toBeTruthy();
  });

  it("preserves the record version and reuses the retry key for updates", async () => {
    const {updateWaitlistEntry} = await import("./waitlist.js");
    const updatedAt = "2026-12-07T15:00:00.000Z";

    await updateWaitlistEntry(7, {note: "Updated", updatedAt});
    await updateWaitlistEntry(7, {note: "Updated", updatedAt});

    const [[, first], [, second]] = authenticatedFetch.mock.calls;
    expect(JSON.parse(first.body).updatedAt).toBe(updatedAt);
    expect(first.headers["Idempotency-Key"]).toBeTruthy();
    expect(second.headers["Idempotency-Key"]).toBe(first.headers["Idempotency-Key"]);
  });
});
