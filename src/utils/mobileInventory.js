import {isSupplyLowStock, getSupplyStockStatus, getSupplyStockStatusLabel} from "./supplyStock.js";

export function mobileStockState(item) {
  if (item.stock == null) return {needsCheck: true, label: "Нужен пересчёт", status: "unknown"};
  const status = getSupplyStockStatus(item);
  return {
    needsCheck: isSupplyLowStock(item) || status === "out",
    label: getSupplyStockStatusLabel(status) || "В наличии",
    status,
  };
}
