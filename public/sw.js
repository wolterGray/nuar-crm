const DEFAULT_URL = "/";

const BADGE_STATE_CACHE = "nuarr-icon-badge-state-v1";
const badgeStateKey = () => new URL("/.nuarr-icon-badge-state", self.location.origin).href;
let badgeQueue = Promise.resolve();
const queueBadge = (task) => {
  const result = badgeQueue.then(task);
  badgeQueue = result.catch(() => {});
  return result;
};
const readBadgeState = async () => {
  const cache = await self.caches.open(BADGE_STATE_CACHE);
  const state = await cache.match(badgeStateKey());
  return {cache, state: state ? await state.json() : null};
};
const applyBadge = async (count) => {
  if (typeof self.navigator?.setAppBadge !== "function") return;
  try {
    if (count === 0 && typeof self.navigator.clearAppBadge === "function") await self.navigator.clearAppBadge();
    else await self.navigator.setAppBadge(count);
  } catch { /* Badge permission or OS preference can be disabled. */ }
};
const validBadgeSnapshot = (snapshot) => snapshot && Number.isSafeInteger(snapshot.count) && snapshot.count >= 0 && Number.isFinite(snapshot.updatedAt);

// Auth state is persisted in small, non-fetching CacheStorage metadata so a
// service-worker restart or a late push for a previously logged-in user cannot
// produce another account's badge. No credentials or client details are stored.
self.addEventListener("message", (event) => {
  if (event.data?.type !== "NUARR_ICON_BADGE_SYNC") return;
  const accountId = event.data.accountId == null ? null : String(event.data.accountId);
  const snapshot = event.data.snapshot;
  event.waitUntil(queueBadge(async () => {
    const {cache, state} = await readBadgeState();
    const changed = !state || state.accountId !== accountId;
    let next = changed ? {accountId, updatedAt:null} : state;
    if (changed) await applyBadge(0);
    if (accountId && validBadgeSnapshot(snapshot) && (next.updatedAt == null || snapshot.updatedAt >= next.updatedAt)) {
      await applyBadge(snapshot.count);
      next = {...next, updatedAt:snapshot.updatedAt};
    }
    await cache.put(badgeStateKey(), new Response(JSON.stringify(next), {headers:{"Content-Type":"application/json"}}));
  }).catch(() => {}));
});

const syncPushBadge = (payload) => queueBadge(async () => {
  if (payload.badgeUserId == null) return;
  const {cache, state} = await readBadgeState();
  if (!state?.accountId || state.accountId !== String(payload.badgeUserId)) return;
  const snapshot = {count:payload.badgeCount, updatedAt:Date.parse(payload.badgeUpdatedAt)};
  if (!validBadgeSnapshot(snapshot) || (state.updatedAt != null && snapshot.updatedAt < state.updatedAt)) return;
  await applyBadge(snapshot.count);
  await cache.put(badgeStateKey(), new Response(JSON.stringify({...state, updatedAt:snapshot.updatedAt}), {headers:{"Content-Type":"application/json"}}));
});

self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener("push", (event) => {
  let payload = {};
  try {
    payload = event.data?.json() || {};
  } catch {
    payload = {body: event.data?.text() || "Новое уведомление"};
  }

  const title = payload.title || "NUARR CRM";
  const options = {
    body: payload.body || "Откройте CRM, чтобы посмотреть детали.",
    data: {url: payload.url || DEFAULT_URL},
    icon: "/pwa-icon-192.png?v=2",
    badge: "/pwa-icon-192.png?v=2",
    tag: payload.tag || undefined,
    renotify: Boolean(payload.renotify),
  };

  // iOS requires a visible notification for each push; updating the badge
  // is supplemental and must never suppress it.
  event.waitUntil(Promise.all([
    self.registration.showNotification(title, options),
    syncPushBadge(payload).catch(() => {}),
    // Same-origin open windows can refresh their authenticated inbox promptly.
    // No push payload, customer information, or recipient ID is forwarded.
    self.clients.matchAll({type:"window", includeUncontrolled:true}).then(clients => {
      for (const client of clients) client.postMessage({type:"NUARR_PUSH_RECEIVED"});
    }).catch(() => {}),
  ]));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const targetUrl = new URL(event.notification.data?.url || DEFAULT_URL, self.location.origin).href;

  event.waitUntil(
    self.clients.matchAll({type: "window", includeUncontrolled: true}).then(async (clients) => {
      const sameOriginClient = clients.find((client) => {
        try {
          return new URL(client.url).origin === self.location.origin;
        } catch {
          return false;
        }
      });

      if (sameOriginClient) {
        await sameOriginClient.navigate(targetUrl);
        return sameOriginClient.focus();
      }
      return self.clients.openWindow(targetUrl);
    }),
  );
});
