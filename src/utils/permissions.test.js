import {describe, expect, it} from "vitest";
import {navGroups} from "../constants/navigation.js";
import {
  PERMISSIONS,
  ROLE_DEFAULT_PERMISSIONS,
  canPerform,
  canViewPage,
  canUseLegacyTaskWorkspace,
  dailyTasksForUser,
  isLegacyTaskWorkspaceRetired,
  resolveLegacyOperationsPage,
  getAllowedMobileNav,
  getAllowedNavigation,
  getMoreNavigationItems,
  getDefaultPageForUser,
  hasPermission,
} from "./permissions.js";

describe("Frontend RBAC: permissions.js", () => {
  const ownerUser = {
    id: 1,
    email: "owner@nuarr.pl",
    role: "owner",
  };

  const adminUser = {
    id: 2,
    email: "admin@nuarr.pl",
    role: "admin",
  };

  const staffUser = {
    id: 3,
    email: "master@nuarr.pl",
    role: "staff",
    employeeId: 10,
  };

  const readonlyUser = {
    id: 4,
    email: "auditor@nuarr.pl",
    role: "readonly",
  };

  describe("hasPermission", () => {
    it("owner has all permissions unconditionally", () => {
      expect(hasPermission(ownerUser, PERMISSIONS.CALENDAR_DELETE)).toBe(true);
      expect(hasPermission(ownerUser, PERMISSIONS.USERS_MANAGE)).toBe(true);
      expect(hasPermission(ownerUser, PERMISSIONS.FINANCE_VIEW_SALON_STATS)).toBe(true);
    });

    it("local-admin fallback user has all permissions", () => {
      const localAdmin = {id: "local-admin", role: "owner"};
      expect(hasPermission(localAdmin, PERMISSIONS.USERS_MANAGE)).toBe(true);
    });

    it("staff has assigned permissions but lacks salon management and delete", () => {
      expect(hasPermission(staffUser, PERMISSIONS.CALENDAR_VIEW_ASSIGNED)).toBe(true);
      expect(hasPermission(staffUser, PERMISSIONS.PAYOUTS_VIEW_OWN)).toBe(true);
      expect(hasPermission(staffUser, PERMISSIONS.TASKS_MANAGE)).toBe(false);

      // Forbidden for staff by default
      expect(hasPermission(staffUser, PERMISSIONS.CALENDAR_VIEW_ALL)).toBe(false);
      expect(hasPermission(staffUser, PERMISSIONS.CALENDAR_DELETE)).toBe(false);
      expect(hasPermission(staffUser, PERMISSIONS.CLIENTS_VIEW_CONTACTS)).toBe(true);
      expect(hasPermission(staffUser, PERMISSIONS.CLIENTS_MANAGE)).toBe(true);
      expect(hasPermission(staffUser, PERMISSIONS.CLIENTS_DELETE)).toBe(false);
      expect(hasPermission(staffUser, PERMISSIONS.FINANCE_VIEW_SALON_STATS)).toBe(false);
      expect(hasPermission(staffUser, PERMISSIONS.PAYOUTS_VIEW_ALL)).toBe(false);
      expect(hasPermission(staffUser, PERMISSIONS.CATALOG_VIEW)).toBe(true);
      expect(hasPermission(staffUser, PERMISSIONS.CATALOG_MANAGE)).toBe(false);
      expect(hasPermission(staffUser, PERMISSIONS.USERS_MANAGE)).toBe(false);
    });

    it("unknown or missing role fails closed", () => {
      expect(hasPermission({id: 99}, PERMISSIONS.CALENDAR_VIEW_ASSIGNED)).toBe(false);
      expect(hasPermission({id: 100, role: "unknown"}, PERMISSIONS.CATALOG_VIEW)).toBe(false);
    });

    it("custom override takes precedence over role defaults", () => {
      const customStaff = {
        ...staffUser,
        effectivePermissions: {
          ...ROLE_DEFAULT_PERMISSIONS.staff,
          [PERMISSIONS.CATALOG_VIEW]: true,
          [PERMISSIONS.CLIENTS_VIEW_CONTACTS]: true,
        },
      };

      expect(hasPermission(customStaff, PERMISSIONS.CATALOG_VIEW)).toBe(true);
      expect(hasPermission(customStaff, PERMISSIONS.CLIENTS_VIEW_CONTACTS)).toBe(true);
      expect(hasPermission(customStaff, PERMISSIONS.CATALOG_MANAGE)).toBe(false);
    });
  });

  describe("canViewPage", () => {
    it("owner can view all application pages", () => {
      const pages = [
        "today",
        "calendar",
        "clients",
        "club",
        "payments",
        "my-earnings",
        "operations",
        "services",
        "packages",
        "masters",
        "templates",
        "import",
        "statistics",
        "site",
        "settings",
      ];
      pages.forEach((page) => {
        expect(canViewPage(page, ownerUser)).toBe(true);
      });
    });

    it("staff can only view allowed operational pages and my-earnings", () => {
      expect(canViewPage("today", staffUser)).toBe(true);
      expect(canViewPage("calendar", staffUser)).toBe(true);
      expect(canViewPage("clients", staffUser)).toBe(true);
      expect(canViewPage("payments", staffUser)).toBe(true);
      expect(canViewPage("my-earnings", staffUser)).toBe(true);
      expect(canViewPage("operations", staffUser)).toBe(true);
      expect(canViewPage("settings", staffUser)).toBe(true);

      // Staff can view own client cards/packages/services and own statistics
      expect(canViewPage("services", staffUser)).toBe(true);
      expect(canViewPage("packages", staffUser)).toBe(true);
      expect(canViewPage("statistics", staffUser)).toBe(true);
      expect(canViewPage("club", staffUser)).toBe(true);

      // Staff cannot view masters management, site CMS, templates, or import
      expect(canViewPage("masters", staffUser)).toBe(false);
      expect(canViewPage("templates", staffUser)).toBe(false);
      expect(canViewPage("import", staffUser)).toBe(false);
      expect(canViewPage("site", staffUser)).toBe(false);
    });

    it("readonly user can view calendar and catalog but not edit or view finance", () => {
      expect(canViewPage("today", readonlyUser)).toBe(true);
      expect(canViewPage("calendar", readonlyUser)).toBe(true);
      expect(canViewPage("clients", readonlyUser)).toBe(true);
      expect(canViewPage("services", readonlyUser)).toBe(true);

      expect(canViewPage("payments", readonlyUser)).toBe(false);
      expect(canViewPage("my-earnings", readonlyUser)).toBe(false);
      expect(canViewPage("operations", readonlyUser)).toBe(false);
      expect(canViewPage("notes", readonlyUser)).toBe(false);
      expect(canViewPage("inventory", readonlyUser)).toBe(false);
      expect(canViewPage("packages", readonlyUser)).toBe(false);
      expect(canViewPage("masters", readonlyUser)).toBe(false);
    });
  });

  describe("canPerform granular actions", () => {
    it("reserves task deletion for the owner", () => {
      expect(canPerform("delete", "tasks", null, adminUser)).toBe(false);
      expect(canPerform("delete", "tasks", null, ownerUser)).toBe(true);
    });

    it("service catalog permissions", () => {
      expect(canPerform("view", "service", null, staffUser)).toBe(true);
      expect(canPerform("create", "service", null, staffUser)).toBe(false);

      expect(canPerform("view", "service", null, adminUser)).toBe(true);
      expect(canPerform("edit", "service", null, adminUser)).toBe(true);
    });

    it("clients contacts protection", () => {
      expect(canPerform("view", "client", null, staffUser)).toBe(true);
      expect(canPerform("view_contacts", "client", null, staffUser)).toBe(true);
      expect(canPerform("delete", "client", null, staffUser)).toBe(false);

      expect(canPerform("view_contacts", "client", null, adminUser)).toBe(true);
      expect(canPerform("delete", "client", null, adminUser)).toBe(true);
    });

    it("calendar entry ownership checks", () => {
      const ownVisit = {employeeId: 10};
      const otherVisit = {employeeId: 20};

      expect(canPerform("create", "calendar_entry", null, staffUser)).toBe(true);
      expect(canPerform("edit", "calendar_entry", ownVisit, staffUser)).toBe(true);
      expect(canPerform("edit", "calendar_entry", otherVisit, staffUser)).toBe(false);
      expect(canPerform("delete", "calendar_entry", ownVisit, staffUser)).toBe(false);

      expect(canPerform("edit", "calendar_entry", otherVisit, adminUser)).toBe(true);
      expect(canPerform("delete", "calendar_entry", otherVisit, adminUser)).toBe(true);
    });
  });

  describe("getDefaultPageForUser", () => {
    it("returns today for owner and staff", () => {
      expect(getDefaultPageForUser(ownerUser)).toBe("today");
      expect(getDefaultPageForUser(staffUser)).toBe("today");
    });

    it("returns settings if user has no operational access", () => {
      const restrictedUser = {
        id: 99,
        role: "custom",
        effectivePermissions: {},
      };
      expect(getDefaultPageForUser(restrictedUser)).toBe("settings");
    });
  });

  describe("retired owner planner and independent request permissions", () => {
    it("only retires the owner planner, not delegated task management or records", () => {
      const records = [{id: 1, type: "note"}, {id: 2, type: "task"}];
      const manager = {id: 5, role: "manager"};
      expect(isLegacyTaskWorkspaceRetired(ownerUser)).toBe(true);
      expect(isLegacyTaskWorkspaceRetired({id: "local-admin", role: "admin"})).toBe(true);
      expect(isLegacyTaskWorkspaceRetired(adminUser)).toBe(false);
      expect(resolveLegacyOperationsPage("operations", ownerUser)).toBe("requests");
      expect(resolveLegacyOperationsPage("operations", staffUser)).toBe("operations");
      expect(resolveLegacyOperationsPage("operations", adminUser)).toBe("operations");
      expect(resolveLegacyOperationsPage("notes", ownerUser)).toBe("notes");
      expect(canUseLegacyTaskWorkspace(manager)).toBe(true);
      expect(dailyTasksForUser(records, ownerUser)).toEqual([]);
      expect(dailyTasksForUser(records, adminUser)).toBe(records);
      expect(dailyTasksForUser(records, manager)).toBe(records);
      expect(dailyTasksForUser(records, staffUser)).toEqual([]);
      expect(records).toHaveLength(2);
    });

    it("allows authorized booking managers without granting operations, notes or inventory", () => {
      const bookingManager = {id: 6, role: "custom", effectivePermissions: {
        [PERMISSIONS.CALENDAR_VIEW_ALL]: true,
        [PERMISSIONS.CALENDAR_MANAGE_ALL]: true,
      }};
      expect(canViewPage("requests", bookingManager)).toBe(true);
      expect(canViewPage("operations", bookingManager)).toBe(false);
      expect(canViewPage("notes", bookingManager)).toBe(false);
      expect(canViewPage("inventory", bookingManager)).toBe(false);
      expect(getMoreNavigationItems(bookingManager).map(item=>item.page)).toContain("requests");
      expect(canViewPage("requests", readonlyUser)).toBe(false);
      expect(canViewPage("requests", staffUser)).toBe(false);
      expect(canViewPage("operations", staffUser)).toBe(true);
      expect(canViewPage("requests", ownerUser)).toBe(true);
      expect(canViewPage("requests", adminUser)).toBe(true);
      expect(canViewPage("requests", {id: 7, role: "manager"})).toBe(true);
    });
  });

  describe("getAllowedNavigation", () => {
    it("owner gets all navigation groups without modification", () => {
      const allowed = getAllowedNavigation(navGroups, ownerUser);
      expect(allowed.length).toBe(navGroups.length-1);
      const allPages = allowed.flatMap((g) => g.items.map((i) => i.page));
      expect(allPages).toContain("today");
      expect(allPages).toContain("payments");
      expect(allPages).toContain("services");
      expect(allPages).toContain("settings");
      expect(allPages).not.toContain("operations");
      expect(canViewPage("operations",ownerUser)).toBe(true);
    });

    it("staff receives tailored groups: no empty groups, 'Мой расчёт' replacing masters, and 'Мои клиенты'", () => {
      const allowed = getAllowedNavigation(navGroups, staffUser);

      // Verify no empty groups exist
      allowed.forEach((group) => {
        expect(group.items.length).toBeGreaterThan(0);
      });

      const allPages = allowed.flatMap((g) => g.items.map((i) => i.page));
      expect(allPages).toContain("today");
      expect(allPages).toContain("calendar");
      expect(allPages).toContain("clients");
      expect(allPages).toContain("payments");
      expect(allPages).toContain("my-earnings");
      expect(allPages).toContain("operations");
      expect(allPages).toContain("notes");
      expect(allPages).toContain("inventory");
      expect(allPages).toContain("services");
      expect(allPages).toContain("packages");
      expect(allPages).toContain("statistics");
      expect(allPages).toContain("settings");

      // Staff must NOT have masters management, site CMS, templates, or import
      expect(allPages).not.toContain("masters");
      expect(allPages).not.toContain("site");
      expect(allPages).not.toContain("templates");
      expect(allPages).not.toContain("import");

      // Check tailored labels
      const clientItem = allowed.flatMap((g) => g.items).find((i) => i.page === "clients");
      expect(clientItem.label).toBe("Мои клиенты");

      const earningsItem = allowed.flatMap((g) => g.items).find((i) => i.page === "my-earnings");
      expect(earningsItem.label).toBe("Мой расчёт");

      const settingsItem = allowed.flatMap((g) => g.items).find((i) => i.page === "settings");
      expect(settingsItem.label).toBe("Профиль");
    });
  });

  describe("full-screen More menu", ()=>{
    it("keeps all important owner screens directly reachable without primary duplicates or hidden tasks",()=>{
      expect(getMoreNavigationItems(ownerUser).map(item=>item.page)).toEqual([
        "requests","inventory","notes","masters","club","packages","services","templates","import","statistics","site","settings",
      ]);
      expect(canViewPage("more",ownerUser)).toBe(true);
    });
    it("does not give staff hidden owner pages",()=>{
      const pages=getMoreNavigationItems(staffUser).map(item=>item.page);
      expect(pages).toContain("operations");
      expect(pages).toContain("inventory");
      expect(pages).not.toContain("site");
      expect(pages).not.toContain("templates");
    });
  });
  describe("getAllowedMobileNav", () => {
    it("owner receives full mobile bottom bar with 'Визиты'", () => {
      const mobile = getAllowedMobileNav(ownerUser);
      expect(mobile.map((m) => m.page)).toEqual([
        "today",
        "calendar",
        "payments",
        "clients",
      ]);
      expect(mobile.find((m) => m.page === "payments").label).toBe("Визиты");
    });

    it("staff receives mobile bottom bar with 'Визиты' and 'Мои клиенты'", () => {
      const mobile = getAllowedMobileNav(staffUser);
      expect(mobile.map((m) => m.page)).toEqual([
        "today",
        "calendar",
        "payments",
        "clients",
      ]);
      expect(mobile.find((m) => m.page === "payments").label).toBe("Визиты");
      expect(mobile.find((m) => m.page === "clients").label).toBe("Мои клиенты");
    });
  });
});
