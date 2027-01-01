import {getVisitReceivedAmount, isCancelledVisit, isExpenseOperation, toFinanceNumber} from "./finance.js";
import {formatAppDate} from "./dateUtils.js";

const cents = value => Math.round(Math.max(0, toFinanceNumber(value)) * 100);
const accessible = item => item && item.restricted !== true;
const recorded = visit => accessible(visit) && !isCancelledVisit(visit) && !isExpenseOperation(visit);
const displayDate = date => formatAppDate(date, "dd.MM.yyyy") || "—";
const sortDate = date => formatAppDate(date, "yyyy-MM-dd") || "";

// Use customer receipts, never salon profit (which deducts staff wages and platform fees).
// The caller passes only deduplicated completed visits, linked income operations and package purchases.
export function getClientVisitReceipt(visit) {
  return recorded(visit) && visit.isPlanned !== true && !["operation","package_sale"].includes(visit.recordType) ? cents(getVisitReceivedAmount(visit)) / 100 : null;
}

export function buildClientPaymentSummary({completedVisits = [], operations = [], packages = []} = {}) {
  const rows = [];
  const seen = new Set();
  let visitCents = 0;
  let paidVisitCount = 0;
  const add = (kind, item, amountCents, {date, service, payment}) => {
    if (amountCents <= 0) return false;
    const id = item.id == null || item.id === "" ? `${kind}-legacy-${rows.length}` : `${kind}-${item.id}`;
    if (seen.has(id)) return false;
    seen.add(id);
    rows.push({id,date:displayDate(date),sortDate:sortDate(date),service,payment:payment || "Не указано",total:amountCents/100});
    return true;
  };

  for (const visit of completedVisits) {
    if (!recorded(visit) || ["operation","package_sale"].includes(visit.recordType) || visit.isPlanned === true) continue;
    const amount = cents(getVisitReceivedAmount(visit));
    if (add("visit",visit,amount,{date:visit.date || visit.inputDate,service:visit.service || "Визит",payment:visit.payment})) {
      visitCents += amount;
      paidVisitCount++;
    }
  }
  for (const item of operations) {
    if (!recorded(item) || item.recordType !== "operation") continue;
    add("operation", item, cents(getVisitReceivedAmount(item)), {
      date:item.date || item.inputDate,service:item.service || "Операция",payment:item.payment,
    });
  }
  // Package purchase is the ledger's sale record; visits redeemed against it are not a second payment.
  for (const item of packages) {
    if (!accessible(item)) continue;
    add("package", item, cents(item.price ?? item.payload?.price), {
      date:item.purchaseDate ?? item.payload?.purchaseDate,
      service:`Покупка пакета: ${item.packageName || item.name || "Пакет"}`,
      payment:item.payment ?? item.payload?.payment,
    });
  }
  rows.sort((a,b)=>b.sortDate.localeCompare(a.sortDate) || a.id.localeCompare(b.id));
  return {
    paymentHistory:rows.map(({sortDate: _sortDate,...row})=>row),
    totalIncome:rows.reduce((sum,row)=>sum+cents(row.total),0)/100,
    averageCheck:paidVisitCount ? Math.round(visitCents / paidVisitCount)/100 : 0,
    paidVisitCount,
  };
}
