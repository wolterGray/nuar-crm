import {getAssetBusinessDate, getAssetDateIssue} from "./assetSale.js";

export const ARCHIVED_CLIENT_PACKAGE_STATUSES = new Set(["Архив", "Закончился"]);

export const isArchivedClientPackage = (packageItem) => {
  if (!packageItem) {
    return true;
  }

  const status = String(packageItem.status ?? "");

  if (ARCHIVED_CLIENT_PACKAGE_STATUSES.has(status) || getAssetDateIssue(packageItem) === "expired") {
    return true;
  }

  return (Number(packageItem.remainingVisits) || 0) <= 0;
};

export const isActiveClientPackage = (packageItem) =>
  !isArchivedClientPackage(packageItem);

export const resolveClientPackageStatus = (
  remainingVisits,
  status = "Активен",
) => {
  const remaining = Number(remainingVisits) || 0;
  const normalizedStatus = String(status ?? "Активен");

  if (remaining <= 0) {
    return "Архив";
  }

  if (ARCHIVED_CLIENT_PACKAGE_STATUSES.has(normalizedStatus)) {
    return "Активен";
  }

  return normalizedStatus;
};

export const syncClientPackageStatus = (packageItem) => ({
  ...packageItem,
  status: resolveClientPackageStatus(
    packageItem.remainingVisits,
    packageItem.status,
  ),
});

export const getPackageStatusAt = (item, date = getAssetBusinessDate()) => {
  if (!item || Number(item.remainingVisits ?? item.payload?.remainingVisits) <= 0) return "Архив";
  const rawStatus = String(item.status ?? item.payload?.status ?? "Активен");
  const status = ({active:"Активен", paused:"Пауза", archived:"Архив", finished:"Закончился"})[rawStatus.toLowerCase()] ?? rawStatus;
  if (ARCHIVED_CLIENT_PACKAGE_STATUSES.has(status)) return status;
  const issue = getAssetDateIssue(item, date);
  if (issue === "expired") return "Просрочен";
  if (issue === "not_purchased") return "Не начался";
  if (issue === "invalid") return "Уточнить срок";
  return status;
};

export const isRedeemableClientPackage = (item, date = getAssetBusinessDate()) =>
  Boolean(item && Number(item.remainingVisits ?? item.payload?.remainingVisits) > 0 && getPackageStatusAt(item, date) === "Активен");
