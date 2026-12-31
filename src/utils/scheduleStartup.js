import {canViewPage, hasPermission, PERMISSIONS} from "./permissions.js";

const canViewCalendar = user => hasPermission(user, PERMISSIONS.CALENDAR_VIEW_ALL) ||
  hasPermission(user, PERMISSIONS.CALENDAR_VIEW_ASSIGNED);

const neededResources = user => {
  if (!user?.id || !canViewCalendar(user)) return [];
  return [
    "visits",
    "employees",
    ...(hasPermission(user, PERMISSIONS.CLIENTS_VIEW) ? ["clients"] : []),
    ...(hasPermission(user, PERMISSIONS.CATALOG_VIEW) || hasPermission(user, PERMISSIONS.CATALOG_MANAGE) ? ["services"] : []),
    ...(canViewPage("requests", user) ? ["requests"] : []),
  ];
};

export function getScheduleStartupKey(user) {
  const resources = neededResources(user);
  return resources.length ? [user.id, user.role, user.employeeId ?? "", hasPermission(user, PERMISSIONS.CALENDAR_VIEW_ALL), hasPermission(user, PERMISSIONS.CLIENTS_VIEW_CONTACTS), ...resources].join(":") : null;
}

export function updateScheduleStartup(state, key, resource, ok) {
  // Ignore responses for an account that has since signed out or switched users.
  if (state.key !== key || state.resources[resource] === "ready") return state;
  return {...state, resources: {...state.resources, [resource]: ok ? "ready" : "error"}};
}

export function getScheduleStartupStatus(state, user, activePage) {
  const key = getScheduleStartupKey(user);
  if (!key || !["calendar", "today", "payments"].includes(activePage) || !canViewPage(activePage, user)) {
    return "ready";
  }
  if (state.key !== key) return "loading";
  const required = neededResources(user).filter(resource => activePage !== "payments" || resource !== "requests");
  if (required.every(resource => state.resources[resource] === "ready")) return "ready";
  if (state.timedOut || required.some(resource => state.resources[resource] === "error")) return "error";
  return "loading";
}
