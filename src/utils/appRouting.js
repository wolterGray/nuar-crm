import {navItems} from "../constants/navigation.js";

export const APP_PAGE_PATHS = {
  more: "/more",
  today: "/today",
  calendar: "/calendar",
  clients: "/clients",
  club: "/club",
  payments: "/payments",
  "my-earnings": "/my-earnings",
  operations: "/operations",
  notes: "/notes",
  inventory: "/inventory",
  requests: "/requests",
  services: "/services",
  packages: "/packages",
  masters: "/masters",
  templates: "/templates",
  import: "/import",
  statistics: "/statistics",
  settings: "/settings",
  site: "/site",
};

const PATH_TO_PAGE = Object.fromEntries(
  Object.entries(APP_PAGE_PATHS).map(([page, path]) => [path, page]),
);

export const KNOWN_APP_PAGES = new Set([
  ...navItems.map((item) => item.page),
  "site",
  "more",
  "my-earnings",
]);

export const isKnownAppPage = (page) => KNOWN_APP_PAGES.has(page);

export const normalizeAppPath = (pathname = "") => {
  const trimmed = String(pathname ?? "").trim();

  if (!trimmed || trimmed === "/") {
    return "/";
  }

  return trimmed.replace(/\/+$/, "") || "/";
};

export const getPathFromPage = (page) => {
  if (!isKnownAppPage(page)) {
    return APP_PAGE_PATHS.calendar;
  }

  return APP_PAGE_PATHS[page] ?? APP_PAGE_PATHS.calendar;
};

export const getPageFromPath = (pathname = "") => {
  const normalized = normalizeAppPath(pathname);

  if (normalized === "/") {
    return null;
  }

  return PATH_TO_PAGE[normalized] ?? null;
};

export const isResetPasswordPath = (pathname = "") =>
  normalizeAppPath(pathname) === "/reset-password";

export const isSupportedAppPath = (pathname = "") => {
  const normalized = normalizeAppPath(pathname);

  if (normalized === "/" || isResetPasswordPath(normalized)) {
    return true;
  }

  return getPageFromPath(normalized) !== null;
};

export const resolveInitialPage = ({
  pathname = typeof window !== "undefined" ? window.location.pathname : "/",
  storedPage = "calendar",
} = {}) => {
  if (isResetPasswordPath(pathname)) {
    return storedPage;
  }

  return getPageFromPath(pathname) ?? storedPage;
};
