import {afterEach, describe, expect, it, vi} from "vitest";
import {
  correctLoyaltyBalance,
  createLoyaltyRewardTemplate,
  createClientLoyaltyCard,
  deleteLoyaltyCard,
  deleteLoyaltyGift,
  deleteLoyaltyRewardTemplate,
  earnLoyaltyStamp,
  openLoyaltyChest,
  redeemIssuedLoyaltyReward,
  redeemLoyaltyReward,
  reissueLoyaltyLink,
  updateLoyaltyCardLanguage,
  updateLoyaltyCardStatus,
  updateLoyaltyRewardTemplate,
  awardLoyaltyGift,
} from "./loyalty.js";

describe("loyalty mutation retries", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it.each([
    ["create card", () => createClientLoyaltyCard(4, {cardLanguage: "pl"})],
    ["open chest", () => openLoyaltyChest(7, 9)],
    ["earn stamp", () => earnLoyaltyStamp(7, {description: "Visit"})],
    ["redeem reward", () => redeemLoyaltyReward(7, {description: "Reward"})],
    ["correct balance", () => correctLoyaltyBalance(7, {amount: -1, description: "Fix"})],
    ["create reward template", () => createLoyaltyRewardTemplate({name: "Gift", tier: "DEFAULT"})],
    ["update reward template", () => updateLoyaltyRewardTemplate(3, {name: "Gift", tier: "DEFAULT"})],
    ["delete reward template", () => deleteLoyaltyRewardTemplate(3)],
    ["award gift", () => awardLoyaltyGift(7, {name: "Gift"})],
    ["delete gift", () => deleteLoyaltyGift(11)],
    ["redeem issued gift", () => redeemIssuedLoyaltyReward(11, {visitId: 42})],
    ["reissue card link", () => reissueLoyaltyLink(7)],
    ["update card language", () => updateLoyaltyCardLanguage(7, {cardLanguage: "pl"})],
    ["update card status", () => updateLoyaltyCardStatus(7, {isActive: false})],
    ["delete card", () => deleteLoyaltyCard(7)],
  ])("sends an idempotency key for %s", async (_label, mutation) => {
    const fetchMock = vi.fn().mockResolvedValue({
      json: async () => ({data: {}, success: true}),
      ok: true,
    });
    vi.stubGlobal("fetch", fetchMock);

    await mutation();

    expect(fetchMock.mock.calls[0][1].headers["Idempotency-Key"]).toBeTruthy();
  });

  it.each([deleteLoyaltyRewardTemplate, deleteLoyaltyGift, deleteLoyaltyCard])(
    "sends the reviewed version and distinguishes it in the retry key",
    async (remove) => {
      const fetchMock = vi.fn().mockResolvedValue({
        json: async () => ({success: true}),
        ok: true,
      });
      vi.stubGlobal("fetch", fetchMock);
      const original = "2026-12-14T10:00:00.000Z";
      const refreshed = "2026-12-14T10:01:00.000Z";
      await remove(7, original);
      await remove(7, original);
      await remove(7, refreshed);

      const [first, retry, fresh] = fetchMock.mock.calls.map(([, options]) => options.headers);
      expect(first["X-Expected-Updated-At"]).toBe(original);
      expect(retry["Idempotency-Key"]).toBe(first["Idempotency-Key"]);
      expect(fresh["X-Expected-Updated-At"]).toBe(refreshed);
      expect(fresh["Idempotency-Key"]).not.toBe(first["Idempotency-Key"]);
    },
  );
});
