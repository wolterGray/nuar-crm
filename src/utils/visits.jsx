import {
  getExpenseOperationAmount,
  isExpenseOperation,
  getVisitDebtAmount,
  getVisitDiscountedAmount,
  getVisitEmployeePayout,
  getVisitNetProfit,
  getVisitPlatformCommission,
  getVisitReceivedAmount,
  isBarterVisit,
  isPackageVisit,
  toFinanceNumber,
} from "./finance.js";

export const toVisitNumber = toFinanceNumber;

export const getDiscountedServiceAmount = getVisitDiscountedAmount;

export const isPackagePayment = isPackageVisit;

export const isBarterPayment = isBarterVisit;

export const getVisitCommission = getVisitPlatformCommission;

export const getVisitDebt = getVisitDebtAmount;

export const getEmployeePayoutBase = getVisitDiscountedAmount;

export const getEmployeePayout = getVisitEmployeePayout;

export const getVisitTransactionTotal = (visit) =>
  isExpenseOperation(visit) ? -getExpenseOperationAmount(visit) : getVisitReceivedAmount(visit);

export const getVisitTotal = getVisitNetProfit;
