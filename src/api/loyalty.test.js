import {afterEach, describe, expect, it, vi} from "vitest";
import {
  correctLoyaltyBalance,
  createLoyaltyRewardTemplate,
  createClientLoyaltyCard,
  deleteLoyaltyGift,
  deleteLoyaltyRewardTemplate,
  earnLoyaltyStamp,
  openLoyaltyChest,
  redeemLoyaltyReward,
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
  ])("sends an idempotency key for %s", async (_label, mutation) => {
    const fetchMock = vi.fn().mockResolvedValue({
      json: async () => ({data: {}, success: true}),
      ok: true,
    });
    vi.stubGlobal("fetch", fetchMock);

    await mutation();

    expect(fetchMock.mock.calls[0][1].headers["Idempotency-Key"]).toBeTruthy();
  });
});
