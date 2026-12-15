import {createElement} from "react";
import {renderToStaticMarkup} from "react-dom/server";
import {describe, expect, it} from "vitest";
import NewClientForm, {
  DEFAULT_CLIENT_PREFERENCE,
  getClientPreferenceOptions,
} from "./NewClientForm.jsx";

describe("getClientPreferenceOptions", () => {
  it("uses current active employees as client master preferences", () => {
    expect(
      getClientPreferenceOptions([
        {id: 1, name: "Max"},
        {id: 2, name: "Olha"},
        {id: 3, name: "Алена"},
      ]),
    ).toEqual([DEFAULT_CLIENT_PREFERENCE, "Max", "Olha", "Алена"]);
  });

  it("keeps a saved legacy preference while editing a client", () => {
    expect(
      getClientPreferenceOptions([{id: 1, name: "Max"}], "Новая мастер"),
    ).toEqual([DEFAULT_CLIENT_PREFERENCE, "Max", "Новая мастер"]);
  });
});

it("omits protected contact inputs on edits and keeps them on new cards", () => {
  const render = (client) => renderToStaticMarkup(createElement(NewClientForm, {
    canViewClientContacts: false, client, onSubmit: () => {},
  }));
  const existing = render({id: 7, name: "Client", phone: "500•••00", email: "cl•••@example.test"});
  const creating = render(null);
  for (const field of ["phone", "email", "instagram", "telegram"]) {
    expect(existing).not.toContain(`name="${field}"`);
    expect(creating).toContain(`name="${field}"`);
  }
});
