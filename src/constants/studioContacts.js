export const STUDIO_DEFAULT_CONTACTS = Object.freeze({
  address: "ul. Świętojerska 5/7, Warszawa",
  phone: "+48 572 201 114",
  website: "nuarr.pl",
  bookingUrl: "nuarr.pl",
  instagram: "@nuarr_pl",
});

// The exact obsolete factory address is not a custom studio address.
export function resolveStudioAddress(settings = {}) {
  const value = String(settings?.studioAddress ?? "").trim();
  const oldDefault = /^(?:(?:Warszawa\s*,?\s*)?ul\.\s*)?z[lł]ota\s+44(?:\s*,?\s*Warszawa)?$/iu;
  return !value || oldDefault.test(value) ? STUDIO_DEFAULT_CONTACTS.address : value;
}

export function resolveStudioPhone(settings = {}) {
  // A notification recipient is not necessarily a customer-facing studio number.
  return String(settings?.studioPhone ?? "").trim() || STUDIO_DEFAULT_CONTACTS.phone;
}
