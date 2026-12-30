import {createElement} from "react";
import {renderToStaticMarkup} from "react-dom/server";
import {describe, expect, it} from "vitest";
import {MobileAppHeader, MobileHeaderContent} from "./MobileAppHeader.jsx";
import {PageNotificationsProvider} from "./PageNotifications.jsx";

describe("MobileAppHeader", () => {
  it.each(["today", "calendar", "payments", "clients", "operations", "services", "my-earnings"])(
    "owns exactly one notification slot independently of %s page content",
    (page) => {
      const html = renderToStaticMarkup(createElement(PageNotificationsProvider, {onSlotChange: () => {}},
        createElement(MobileAppHeader, {enabled: true, page},
          createElement("section", null, "Page body"))));
      expect(html.match(/nuarr-notifications-slot/g)).toHaveLength(1);
      expect(html).toContain("nuarr-mobile-app-header");
      expect(html).toContain("Page body");
    },
  );

  it("does not insert the mobile slot or header on desktop", () => {
    const html = renderToStaticMarkup(createElement(MobileAppHeader, {enabled: false, page: "today"},
      createElement("section", null, "Page body")));
    expect(html).toBe("<section>Page body</section>");
  });

  it("allows a lazy route to render before the mobile portal is mounted", () => {
    expect(renderToStaticMarkup(createElement(MobileHeaderContent, {title: "Сегодня"}))).toBe("");
  });
});
