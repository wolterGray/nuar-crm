import {beforeEach, describe, expect, it, vi} from "vitest";

const authenticatedFetch = vi.fn();
const getAuthToken = vi.fn(async () => "token");

vi.mock("./authenticatedFetch.js", () => ({authenticatedFetch}));
vi.mock("../hooks/useAuth.js", () => ({
  getAuthToken,
  notifyAuthTokenRejected: vi.fn(),
}));

const okResponse = () => ({
  json: async () => ({data: {}, success: true}),
  ok: true,
  status: 200,
});

describe("employee payouts API", () => {
  beforeEach(() => {
    authenticatedFetch.mockReset();
    authenticatedFetch.mockResolvedValue(okResponse());
  });

  it("uses a stable idempotency key when creating a payout", async () => {
    const {createEmployeePayout} = await import("./employeePayouts.js");
    const payload = {
      employeeId: 7,
      earnings: [{id: 11, updatedAt: "2026-12-14T10:00:00.000Z"}],
    };

    await createEmployeePayout(payload);
    await createEmployeePayout({...payload});

    const firstHeaders = authenticatedFetch.mock.calls[0][1].headers;
    const secondHeaders = authenticatedFetch.mock.calls[1][1].headers;
    expect(JSON.parse(authenticatedFetch.mock.calls[0][1].body)).toEqual(payload);
    expect(firstHeaders["Idempotency-Key"]).toBeTruthy();
    expect(secondHeaders["Idempotency-Key"]).toBe(firstHeaders["Idempotency-Key"]);
  });

  it("sends the visible record version when cancelling and deleting", async () => {
    const {cancelEmployeePayout, deleteEmployeePayout} = await import("./employeePayouts.js");
    const updatedAt = "2026-12-07T12:00:00.000Z";

    await cancelEmployeePayout(4, {}, updatedAt);
    await deleteEmployeePayout(4, updatedAt);
    await cancelEmployeePayout(4, {}, "2026-12-07T12:01:00.000Z");

    expect(authenticatedFetch.mock.calls[0][1].headers["X-Expected-Updated-At"]).toBe(updatedAt);
    expect(authenticatedFetch.mock.calls[1][1].headers["X-Expected-Updated-At"]).toBe(updatedAt);
    expect(authenticatedFetch.mock.calls[0][1].headers["Idempotency-Key"]).toBeTruthy();
    expect(authenticatedFetch.mock.calls[1][1].headers["Idempotency-Key"]).toBeTruthy();
    expect(authenticatedFetch.mock.calls[2][1].headers["Idempotency-Key"])
      .not.toBe(authenticatedFetch.mock.calls[0][1].headers["Idempotency-Key"]);
  });

  it("deletes payout history with one atomic batch request", async () => {
    const {deleteEmployeePayouts} = await import("./employeePayouts.js");
    const payouts = [
      {id: 3, updatedAt: "2026-12-07T12:00:00.000Z"},
      {id: 5, updatedAt: "2026-12-07T12:01:00.000Z"},
    ];

    await deleteEmployeePayouts(payouts);

    expect(authenticatedFetch).toHaveBeenCalledTimes(1);
    expect(authenticatedFetch.mock.calls[0][0]).toContain("/api/employee-payouts/delete-batch");
    expect(authenticatedFetch.mock.calls[0][1]).toMatchObject({
      body: JSON.stringify({payouts}),
      method: "POST",
    });
  });
});
