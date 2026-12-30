import {getWarsawCloseDate} from "./dayClose.js";
import {formatAppDate, INPUT_DATE_FORMAT, parseAppDate, shiftAppDate} from "./dateUtils.js";

export const getAssetBusinessDate = getWarsawCloseDate;
export const getAssetDateInput = (value) => formatAppDate(value, INPUT_DATE_FORMAT);

export const computePackageExpiryDate = (purchaseDate, validityDays) => {
  const count = Number(validityDays);
  const date = getAssetDateInput(purchaseDate);
  if (!date || !Number.isSafeInteger(count) || count <= 0) return "";
  return formatAppDate(shiftAppDate(date, count), INPUT_DATE_FORMAT);
};

export const parseSaleAmount = (value) => {
  if (typeof value !== "string" && typeof value !== "number") return null;
  const raw = String(value).trim().replace(",", ".");
  if (!/^\d+(?:\.\d{1,2})?$/.test(raw)) return null;
  const amount = Number(raw);
  return Number.isFinite(amount) && amount >= 0 ? amount : null;
};

export const getAssetDateIssue = (asset, date = getAssetBusinessDate()) => {
  const day = getAssetDateInput(typeof date === "string" ? date : getAssetBusinessDate());
  const purchaseRaw = asset?.purchaseDate ?? asset?.payload?.purchaseDate;
  const expiryRaw = asset?.expiryDate ?? asset?.payload?.expiryDate;
  const purchase = getAssetDateInput(purchaseRaw);
  const expiry = getAssetDateInput(expiryRaw);
  if (!day || (purchaseRaw && !purchase) || (expiryRaw && !expiry)) return "invalid";
  if (purchase && day < purchase) return "not_purchased";
  if (expiry && day > expiry) return "expired";
  return "";
};

export const areAssetSaleDatesValid = (purchaseDate, expiryDate, requirePurchase = true) => {
  const purchase = getAssetDateInput(purchaseDate);
  const expiry = getAssetDateInput(expiryDate);
  return Boolean((!requirePurchase && !purchaseDate || purchase && parseAppDate(purchase)) &&
    (!expiryDate || expiry && (!purchase || expiry >= purchase)));
};
