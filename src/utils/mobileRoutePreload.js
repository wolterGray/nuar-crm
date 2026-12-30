// Warm only common, allowed code chunks when the mobile browser is idle.
// This imports components, not customer data, and respects constrained links.
export function scheduleMobileRoutePreload({host, connection, routes, preload, initialPage, canView}) {
  if (connection?.saveData || /^(slow-)?2g$/.test(connection?.effectiveType || "")) return () => {};
  const pending = routes.filter(page => page !== initialPage && canView(page));
  let stopped = false;
  let id = null;
  const idleAvailable = typeof host.requestIdleCallback === "function" && typeof host.cancelIdleCallback === "function";
  const schedule = () => {
    if (stopped || !pending.length) return;
    const run = () => {
      id = null;
      if (stopped) return;
      const page = pending.shift();
      Promise.resolve().then(() => !stopped && preload(page)).catch(() => {}).finally(schedule);
    };
    id = idleAvailable ? host.requestIdleCallback(run, {timeout: 2000}) : host.setTimeout(run, 450);
  };
  schedule();
  return () => {
    stopped = true;
    if (id !== null) {
      if (idleAvailable) host.cancelIdleCallback(id);
      else host.clearTimeout(id);
    }
  };
}
