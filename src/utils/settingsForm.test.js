import {describe, expect, it} from "vitest";
import {defaultAppSettings} from "../constants/appDefaults.js";
import {parseSettingsForm, parseSiteBookingNotifyForm, resetAppearanceSettings} from "./settingsForm.js";

const buildForm = (entries) => {
  const form = new FormData();

  for (const [key, value] of entries) {
    form.set(key, value);
  }

  return form;
};

describe("settingsForm", () => {
  it("keeps site booking notify settings when saving main settings form", () => {
    const appSettings = {
      ...defaultAppSettings,
      ownerNotifyPhone: "600123456",
      siteBookingNotifyTelegramEnabled: true,
      siteBookingNotifyWhatsappEnabled: true,
      telegramChatId: "123456789",
    };
    const form = buildForm([
      ["studioName", "NUAR"],
      ["studioAddress", "Warszawa, ul. Marszałkowska 10"],
      ["ownerName", "Owner"],
      ["colorTheme", "slate"],
      ["gmailBooksySyncEnabled", "on"],
      ["telegramDigestEnabled", "on"],
      ["telegramDigestTime", "08:00"],
    ]);

    expect(parseSettingsForm(form, appSettings, defaultAppSettings)).toMatchObject({
      studioName: "NUAR",
      studioAddress: "Warszawa, ul. Marszałkowska 10",
      gmailBooksySyncEnabled: true,
      siteBookingNotifyTelegramEnabled: true,
      siteBookingNotifyWhatsappEnabled: true,
      telegramChatId: "123456789",
      ownerNotifyPhone: "600123456",
    });
  });

  it("allows explicit disabling of Telegram booking notifications in the main editor", () => {
    const current = {...defaultAppSettings, siteBookingNotifyTelegramEnabled: true};
    const off = buildForm([["studioName", "NUARR"], ["siteBookingNotifyTelegramEnabled", ""]]);
    expect(parseSettingsForm(off, current, defaultAppSettings).siteBookingNotifyTelegramEnabled).toBe(false);
    const on = buildForm([["studioName", "NUARR"], ["siteBookingNotifyTelegramEnabled", "on"]]);
    on.append("siteBookingNotifyTelegramEnabled", "");
    expect(parseSettingsForm(on, current, defaultAppSettings).siteBookingNotifyTelegramEnabled).toBe(true);
  });

  it("updates site booking notify settings from site page form", () => {
    const appSettings = {
      ...defaultAppSettings,
      siteBookingNotifyTelegramEnabled: true,
      siteBookingNotifyWhatsappEnabled: true,
      telegramChatId: "123456789",
    };
    const form = buildForm([
      ["telegramChatId", "987654321"],
      ["siteBookingNotifyTelegramEnabled", "on"],
      ["ownerNotifyPhone", "500111222"],
    ]);

    expect(parseSiteBookingNotifyForm(form, appSettings)).toEqual({
      ...appSettings,
      ownerNotifyPhone: "500111222",
      siteBookingNotifyTelegramEnabled: true,
      siteBookingNotifyWhatsappEnabled: false,
      telegramChatId: "987654321",
    });
  });

  it("theme-only form submit (personal preference) keeps salon settings intact", () => {
    const appSettings = {...defaultAppSettings, studioName: "NUAR", colorTheme: "dark"};
    const form = buildForm([["colorTheme", "light"]]);

    const next = parseSettingsForm(form, appSettings, defaultAppSettings);
    expect(next.colorTheme).toBe("light");
    expect(next.studioName).toBe("NUAR");
  });
  it("only resets appearance without turning off enabled automations or changing studio contacts", () => {
    const current = {...defaultAppSettings, colorTheme:"light", compactMode:false, studioAddress:"A custom address",
      studioPhone:"+48 123 000 000", ownerNotifyPhone:"+48 999 000 000", smsRemindersEnabled:true,
      reviewRequestsEnabled:true, inactiveFollowUpEnabled:true, telegramDigestEnabled:true,
      calendarSlotMinutes:30, quietHoursStart:"19:30", customIntegrationFlag:"retain"};
    const next = resetAppearanceSettings(current, defaultAppSettings);
    expect(next).toEqual({...current,colorTheme:defaultAppSettings.colorTheme,
      theme:"dark",accentColor:next.accentColor,compactMode:defaultAppSettings.compactMode});
  });

  it("has the real studio default, replaces only the obsolete address, and preserves private notification recipients", () => {
    const current = {...defaultAppSettings, studioAddress:"Warszawa, ul. Złota 44", ownerNotifyPhone:"+48 999 000 000"};
    expect(parseSettingsForm(buildForm([["studioName","NUARR"]]), current, defaultAppSettings)).toMatchObject({
      studioAddress:"ul. Świętojerska 5/7, Warszawa", studioPhone:defaultAppSettings.studioPhone,
      ownerNotifyPhone:current.ownerNotifyPhone,
    });
    const updated = parseSettingsForm(buildForm([["studioName","NUARR"],["studioPhone","+48 123 000 000"],
      ["studioAddress","ul. Złota 440, Warszawa"]]), current, defaultAppSettings);
    expect(updated.studioAddress).toBe("ul. Złota 440, Warszawa");
    expect(updated.studioPhone).toBe("+48 123 000 000");
    expect(updated.ownerNotifyPhone).toBe(current.ownerNotifyPhone);
  });

});
