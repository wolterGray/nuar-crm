import {beforeEach, expect, it, vi} from "vitest";
import {
  disableUser,
  enableUser,
  resetUserPassword,
  revokeUserSessions,
  unlockUserLogin,
  updateUser,
} from "./users.js";
import {authenticatedFetch} from "./authenticatedFetch.js";

vi.mock("./authenticatedFetch.js", () => ({authenticatedFetch: vi.fn()}));
vi.mock("../hooks/useAuth.js", () => ({
  getAuthToken: vi.fn(async () => "token"),
  notifyAuthTokenRejected: vi.fn(),
}));

beforeEach(() => {
  authenticatedFetch.mockReset();
  authenticatedFetch.mockResolvedValue({ok: true, json: async () => ({success: true})});
});

it("sends the version reviewed when changing access and credentials", async () => {
  const version = "2026-12-14T10:00:00.000Z";
  await updateUser(4, {role: "manager"}, version);
  await disableUser(4, version);
  await enableUser(4, version);
  await unlockUserLogin(4, version);
  await revokeUserSessions(4, version);
  await resetUserPassword(4, {method: "link"}, version);

  expect(authenticatedFetch).toHaveBeenCalledTimes(6);
  for (const [, options] of authenticatedFetch.mock.calls) {
    expect(options.headers["X-Expected-Updated-At"]).toBe(version);
  }
});

it("does not retry a reviewed password reset through the legacy fallback", async () => {
  authenticatedFetch.mockResolvedValue({ok: false, status: 404, json: async () => ({error: "Missing user"})});
  await expect(resetUserPassword(4, {method: "link"}, "2026-12-14T10:00:00.000Z"))
    .rejects.toMatchObject({status: 404});
  expect(authenticatedFetch).toHaveBeenCalledTimes(1);
});
