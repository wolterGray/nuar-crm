import {createElement} from "react";
import {describe, expect, it} from "vitest";
import {renderToStaticMarkup} from "react-dom/server";
import NotificationBell from "./NotificationBell.jsx";

describe("NotificationBell", () => {
  it("renders an accessible, unbadged trigger with no notifications", () => {
    const html = renderToStaticMarkup(createElement(NotificationBell, {count: 0, isOpen: false}));
    expect(html).toContain('aria-label="Центр уведомлений"');
    expect(html).toContain('aria-expanded="false"');
    expect(html).not.toContain('nuarr-notification-badge');
  });

  it("caps the visual badge while retaining the actual accessible count", () => {
    const html = renderToStaticMarkup(createElement(NotificationBell, {count: 140, isOpen: true}));
    expect(html).toContain('aria-label="Уведомления: 140"');
    expect(html).toContain('aria-expanded="true"');
    expect(html).toContain('aria-hidden="true">99+</span>');
    expect(html).not.toContain('notification-trigger client-alert-button');
  });
});
