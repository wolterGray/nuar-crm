import {useCallback} from "react";
import {parseSettingsForm, parseSiteBookingNotifyForm, resetAppearanceSettings} from "../utils/settingsForm.js";

export function useAppSettingsHandlers({
  appSettings,
  defaultAppSettings,
  pushNotification,
  setAppSettings,
}) {
  const handleSettingsSubmit = useCallback(
    (event) => {
      event.preventDefault();
      const form = new FormData(event.currentTarget);

      setAppSettings(parseSettingsForm(form, appSettings, defaultAppSettings));
      pushNotification({
        title: "Настройки применены",
        message: "Изменения отображаются в этой вкладке",
      });
    },
    [appSettings, defaultAppSettings, pushNotification, setAppSettings],
  );

  const handleSiteSettingsSubmit = useCallback(
    (event) => {
      event.preventDefault();
      const form = new FormData(event.currentTarget);

      setAppSettings(parseSiteBookingNotifyForm(form, appSettings));
      pushNotification({
        title: "Настройки сайта обновлены",
        message: "Изменения отображаются в этой вкладке",
      });
    },
    [appSettings, pushNotification, setAppSettings],
  );

  const resetSettings = useCallback(() => {
    if (
      typeof window !== "undefined" &&
      typeof window.confirm === "function" &&
      !window.confirm(
        "Сбросить цветовую тему и компактный режим? Календарь, уведомления, сообщения и интеграции не изменятся.",
      )
    ) {
      return false;
    }

    setAppSettings((current) => resetAppearanceSettings(current, defaultAppSettings));
    pushNotification({
      title: "Настройки интерфейса сброшены",
      message: "Восстановлены тема и компактный режим. Остальные настройки сохранены.",
    });
    return true;
  }, [defaultAppSettings, pushNotification, setAppSettings]);

  return {
    handleSettingsSubmit,
    handleSiteSettingsSubmit,
    resetSettings,
  };
}
