import LoginPage from "./LoginPage.jsx";
import SystemScreen from "./SystemScreen.jsx";
import ToastStack from "./ToastStack.jsx";
import {getPathFromPage, isSupportedAppPath} from "../utils/appRouting.js";

export default function AppGate({
  appSettings,
  authReady,
  authSession,
  children,
  closeNotification,
  cloudHydrated,
  cloudLoadError,
  handleCancelRecovery,
  handleGoogleLogin,
  handleLogin,
  handleLogout,
  handleResetPassword,
  handleUpdatePassword,
  initialRouteReady,
  scheduleStartupStatus = "ready",
  notifications,
  passwordRecovery,
  resetToken,
}) {
  const currentPath = window.location.pathname;

  if (!isSupportedAppPath(currentPath)) {
    return (
      <SystemScreen
        actionLabel="На главную"
        message="Такой страницы в CRM нет. Вернитесь к рабочему интерфейсу."
        mode="not-found"
        settings={appSettings}
        title="Страница не найдена"
        onAction={() => {
          window.history.replaceState({page: "calendar"}, "", getPathFromPage("calendar"));
          window.location.reload();
        }}
      />
    );
  }

  // Password recovery route must display immediately without waiting for DB cloud hydration
  if (passwordRecovery) {
    return (
      <>
        <LoginPage
          isRecovery={true}
          resetToken={resetToken}
          settings={appSettings}
          onCancelRecovery={handleCancelRecovery}
          onGoogleLogin={handleGoogleLogin}
          onResetPassword={handleResetPassword}
          onSubmit={handleLogin}
          onUpdatePassword={handleUpdatePassword}
          showGoogleLogin={false}
          showPasswordReset={false}
        />
        <ToastStack notifications={notifications} onClose={closeNotification} />
      </>
    );
  }

  if (!authReady || (authSession && (!cloudHydrated || !initialRouteReady || scheduleStartupStatus !== "ready"))) {
    const hasCloudError = Boolean(authReady && authSession && cloudLoadError);
    const hasScheduleError = Boolean(authReady && authSession && scheduleStartupStatus === "error");
    const hasError = hasCloudError || hasScheduleError;

    return (
      <SystemScreen
        actionLabel={hasError ? "Повторить" : undefined}
        message={
          hasCloudError
            ? cloudLoadError
            : hasScheduleError
              ? "Не удалось получить актуальное расписание. Проверьте подключение и повторите загрузку."
              : scheduleStartupStatus === "loading" && authReady
                ? "Получаем актуальные записи и рабочий график."
                : "Подключаем защищённую сессию и актуальные данные CRM."
        }
        mode={hasError ? "error" : "loading"}
        settings={appSettings}
        title={hasCloudError ? "Не удалось загрузить базу" : hasScheduleError ? "Не удалось загрузить расписание" : "Загружаем CRM"}
        onAction={hasError ? () => window.location.reload() : undefined}
        onLogout={hasError ? handleLogout : undefined}
      />
    );
  }

  if (!authSession) {
    return (
      <>
        <LoginPage
          isRecovery={false}
          settings={appSettings}
          onGoogleLogin={handleGoogleLogin}
          onResetPassword={handleResetPassword}
          onSubmit={handleLogin}
          onUpdatePassword={handleUpdatePassword}
          showGoogleLogin={false}
          showPasswordReset={false}
        />
        <ToastStack notifications={notifications} onClose={closeNotification} />
      </>
    );
  }

  return children;
}
