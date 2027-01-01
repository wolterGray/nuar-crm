import {describe, expect, it} from "vitest";
import {buildIntegrationHealth} from "./integrationHealth.js";

describe("integrationHealth", () => {
  it("marks enabled and configured automations as ok", () => {
    const report = buildIntegrationHealth({
      now: new Date("2026-06-23T10:00:00Z"),
      settings: {
        gmailBooksySyncEnabled: true,
        gmailClientId: "client-id",
        smsEnabled: true,
        smsRemindersEnabled: true,
        telegramEnabled: true,
        telegramDigestEnabled: true,
      },
      smsReminders: {
        status: {
          configured: true,
          dueCount: 0,
          lastRunAt: "2026-06-23T09:30:00Z",
        },
      },
      telegramDigest: {
        status: {
          lastRunAt: "2026-06-23T07:00:00Z",
          telegramChatIdConfigured: true,
          telegramTokenConfigured: true,
        },
      },
    });

    expect(report.items.find((item) => item.id === "sms-reminders")?.state).toBe(
      "ok",
    );
    expect(report.items.find((item) => item.id === "telegram-digest")?.state).toBe(
      "ok",
    );
    expect(report.items.find((item) => item.id === "gmail-oauth")?.state).toBe(
      "ok",
    );
  });

  it("recognizes disabled integrations without treating an empty SMS queue as a failed worker", () => {
    const report = buildIntegrationHealth({
      now: new Date("2026-06-23T10:00:00Z"),
      settings: {
        gmailBooksySyncEnabled: false,
        smsEnabled: true,
        smsRemindersEnabled: true,
        telegramDigestEnabled: false,
      },
      smsReminders: {
        status: {
          configured: true,
          lastRunAt: "2026-06-23T01:00:00Z",
        },
      },
    });

    expect(report.items.find((item) => item.id === "telegram-digest")?.state).toBe(
      "off",
    );
    expect(report.items.find((item) => item.id === "telegram-digest")?.diagnostic).toContain(
      "Включите автоматизацию",
    );
    const smsHealth = report.items.find((item) => item.id === "sms-reminders");

    expect(smsHealth?.state).toBe("ok");
    expect(smsHealth?.diagnostic).toContain("не является ошибкой");
    expect(report.items.find((item) => item.id === "gmail-oauth")?.state).toBe(
      "off",
    );
  });

  it("warns when Gmail Booksy sync is enabled without Client ID", () => {
    const report = buildIntegrationHealth({
      settings: {
        gmailBooksySyncEnabled: true,
        gmailClientId: "",
      },
    });

    expect(report.items.find((item) => item.id === "gmail-oauth")?.state).toBe(
      "warning",
    );
  });
  it("does not interpret an unverified SMS status as a missing token", () => {
    const report = buildIntegrationHealth({settings:{smsEnabled:true,smsRemindersEnabled:true},
      smsReminders:{status:{checked:false,configured:false,error:""}}});
    expect(report.items.find(item=>item.id==="sms-reminders")).toMatchObject({state:"warning",message:"Статус не проверен"});
  });

});
