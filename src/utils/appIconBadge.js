// The browser and service worker share a badge lifecycle; only a server-provided,
// authenticated unread snapshot can set a number. No incrementing local guesses.
export const normalizeBadgeSnapshot = (accountId, counts) => {
  if (!accountId || String(counts?.badgeUserId) !== String(accountId)) return null;
  if (!Number.isSafeInteger(counts?.unread) || counts.unread < 0) return null;
  const updatedAt = Date.parse(counts.badgeUpdatedAt);
  if (!Number.isFinite(updatedAt)) return null;
  return {count: counts.unread, updatedAt};
};

// In-app notification visibility is separate from device Push preferences.
// A disabled inbox clears/unbinds only the icon badge; it does not unsubscribe.
export const getIconBadgeAccount = ({authReady, userId, notificationsEnabled}) =>
  authReady && notificationsEnabled && userId != null ? String(userId) : null;

let generation = 0;
let latestAccount = null;
let latestSnapshot = null;

export const syncAppIconBadge = async (accountId, counts, browser = globalThis.navigator) => {
  const userId = accountId == null || accountId === "" ? null : String(accountId);
  const accountChanged = userId !== latestAccount;
  if (accountChanged) latestSnapshot = null;
  latestAccount = userId;
  const snapshot = normalizeBadgeSnapshot(userId, counts);
  if (snapshot && (!latestSnapshot || snapshot.updatedAt >= latestSnapshot.updatedAt)) latestSnapshot = snapshot;
  const request = ++generation;
  try {
    const registration = await browser?.serviceWorker?.getRegistration?.("/");
    if (request !== generation) return;
    const worker = browser?.serviceWorker?.controller || registration?.active;
    if (worker?.postMessage) {
      worker.postMessage({type:"NUARR_ICON_BADGE_SYNC", accountId:latestAccount, snapshot:latestSnapshot});
    } else if (typeof browser?.setAppBadge !== "function") {
      return;
    } else if (latestSnapshot?.count > 0) {
      await browser.setAppBadge(latestSnapshot.count);
    } else if (latestSnapshot || !latestAccount || accountChanged) {
      if (typeof browser.clearAppBadge === "function") await browser.clearAppBadge();
      else await browser.setAppBadge(0);
    }
  } catch {
    // Unsupported, blocked or OS-controlled badge permissions are non-fatal.
  }
};
