// Display an exact cash-based operating result; the rows reconcile with the
// existing journal total and never treat discounts/debts as additional outflows.
export const buildOperatingResultRows = (stats) => [
  ["Оплата услуг", stats.servicePaymentIncome],
  ["Чаевые", stats.tips],
  ["Дополнительные суммы визитов", stats.extras],
  ["Продажи пакетов", stats.packageIncome],
  ["Продажи сертификатов", stats.certificateIncome],
  ["Прочие поступления", stats.otherOperationsIncome],
  ["Начисления мастерам", -stats.employeePayouts],
  ["Комиссии платформ", -stats.platformCommission],
  ["Учтённые расходы", -stats.expenses],
];

export const getPaymentQualitySignals = (stats) => ({
  unspecified: {
    count: stats.paymentRecordsByMethod?.unspecified ?? 0,
    amount: stats.paymentsByMethod?.unspecified ?? 0,
  },
  mixed: {
    count: stats.paymentRecordsByMethod?.mixed ?? 0,
    amount: stats.paymentsByMethod?.mixed ?? 0,
  },
});
