import {describe, expect, it} from "vitest";
import {buildPaymentRows} from "./paymentRows.js";
import {buildOperatingResultRows} from "./financeReport.js";
import {
  buildFinanceStats,
  getVisitReceivedAmount,
  getVisitPayoutEstimate,
  normalizePaymentMethod,
} from "./finance.js";

const PERIOD_START = "2026-06-01";
const PERIOD_END = "2026-06-30";
const NOW = new Date("2026-06-15T12:00:00");

const employees = [{name: "Max", commissionRate: 40}];

const buildStats = (overrides = {}) =>
  buildFinanceStats({
    calendarEntries: [],
    clientPackages: [],
    employees,
    endDate: PERIOD_END,
    master: "",
    now: NOW,
    startDate: PERIOD_START,
    visits: [],
    ...overrides,
  });

const completedVisit = (overrides = {}) => ({
  amount: 500,
  commission: 0,
  commissionType: "Без комиссии",
  date: "04.06.2026",
  debt: 0,
  discount: 0,
  extra: 0,
  master: "Max",
  payment: "Наличные",
  status: "completed",
  time: "12:00",
  tip: 0,
  ...overrides,
});

describe("normalizePaymentMethod", () => {
  it("maps mono separately from ukrainian card", () => {
    expect(normalizePaymentMethod("monobank")).toBe("mono");
    expect(normalizePaymentMethod("Укр. карта")).toBe("ukrainianCard");
  });

  it("detects mixed cash and card payments", () => {
    expect(normalizePaymentMethod("Наличные + карта")).toBe("mixed");
  });
});

describe("buildFinanceStats", () => {
  it("returns zero totals for empty data", () => {
    const stats = buildStats();

    expect(stats.grossRevenue).toBe(0);
    expect(stats.receivedRevenue).toBe(0);
    expect(stats.netProfit).toBe(0);
    expect(stats.completedAppointments).toHaveLength(0);
  });

  it("counts completed cash visit in period", () => {
    const stats = buildStats({
      visits: [completedVisit()],
    });

    expect(stats.grossRevenue).toBe(500);
    expect(stats.discountedRevenue).toBe(500);
    expect(stats.serviceReceived).toBe(500);
    expect(stats.receivedRevenue).toBe(500);
    expect(stats.cashReceived).toBe(500);
    expect(stats.employeePayouts).toBe(200);
    expect(stats.netProfit).toBe(300);
    expect(stats.completedAppointments).toHaveLength(1);
  });

  it("uses saved paired earnings of both participants regardless of current rates", () => {
    const stats = buildStats({
      employees: [{id: 1, name: "Max", commissionRate: 60}, {id: 2, name: "Oksana", commissionRate: 90}],
      visits: [completedVisit({service: "Masaż dla dwojga", secondaryMaster: "Oksana", employeeEarnings: [
        {employeeId: 1, amount: "100.50"}, {employeeId: 2, amount: "80"},
      ]})],
    });
    expect(stats.employeePayouts).toBe(180.5);
    expect(stats.netProfit).toBe(319.5);
    expect(stats.provisionalPayoutCount).toBe(0);
  });

  it("keeps recorded zero owner costs and historical nonzero earnings", () => {
    const owner = {id: 3, name: "Owner", commissionRate: 90, payrollSettings: {compensationMode: "owner"}};
    const stats = buildStats({employees: [owner], visits: [
      completedVisit({master: "Owner", employeeEarnings: [{employeeId: 3, amount: "0"}]}),
      completedVisit({master: "Owner", employeeEarnings: [{employeeId: 3, amount: "70"}]}),
    ]});
    expect(stats.employeePayouts).toBe(70);
    expect(stats.provisionalPayoutCount).toBe(0);
  });

  it("keeps a saved package sale earning and labels incomplete payouts as preliminary", () => {
    const stats = buildStats({
      visits: [completedVisit()],
      clientPackages: [{purchaseDate: "04.06.2026", master: "Max", price: 600, recordedEmployeePayout: "90"}],
    });
    expect(stats.packageSalePayouts).toBe(90);
    expect(stats.employeePayouts).toBe(290);
    expect(stats.provisionalPayoutCount).toBe(1);
  });

  it("estimates only the missing participant of a partial earnings snapshot", () => {
    const stats = buildStats({
      employees: [{id: 1, name: "Max", commissionRate: 60}, {id: 2, name: "Oksana", commissionRate: 40}],
      visits: [completedVisit({service: "Masaż dla dwojga", secondaryMaster: "Oksana", employeeEarnings: [{employeeId: 1, amount: "80"}]})],
    });
    expect(stats.employeePayouts).toBe(180);
    expect(stats.provisionalPayoutCount).toBe(1);
  });

  it("ignores visits outside selected period", () => {
    const stats = buildStats({
      visits: [completedVisit({date: "15.05.2026"})],
    });

    expect(stats.grossRevenue).toBe(0);
    expect(stats.completedAppointments).toHaveLength(0);
  });

  it("ignores cancelled visits in revenue", () => {
    const stats = buildStats({
      visits: [completedVisit({status: "cancelled"})],
    });

    expect(stats.grossRevenue).toBe(0);
    expect(getVisitReceivedAmount(completedVisit({status: "cancelled"}))).toBe(0);
  });

  it("tracks debt only for visits in period", () => {
    const stats = buildStats({
      visits: [
        completedVisit({debt: 200, paidAmount: 300}),
        completedVisit({date: "10.07.2026", debt: 100}),
      ],
    });

    expect(stats.debtAmount).toBe(200);
    expect(stats.debtVisits).toHaveLength(1);
    expect(stats.outstandingDebts).toBe(300);
    expect(stats.serviceReceived).toBe(300);
  });

  it("counts manual paidAmount discount in finance stats", () => {
    const stats = buildStats({
      visits: [completedVisit({amount: 400, paidAmount: 370})],
    });

    expect(stats.grossRevenue).toBe(400);
    expect(stats.discountedRevenue).toBe(370);
    expect(stats.discounts).toBe(30);
    expect(stats.serviceReceived).toBe(370);
  });

  it("counts manual percent discount as the displayed received amount", () => {
    const visit = completedVisit({amount: 370, discount: 40, paidAmount: ""});
    const stats = buildStats({visits: [visit]});

    expect(getVisitReceivedAmount(visit)).toBe(222);
    expect(stats.discountedRevenue).toBe(222);
    expect(stats.discounts).toBe(148);
    expect(stats.serviceReceived).toBe(222);
  });

  it("counts mixed payment amounts in finance stats", () => {
    const stats = buildStats({
      visits: [
        completedVisit({
          cashAmount: 200,
          cardAmount: 170,
          payment: "Наличные + карта",
        }),
      ],
    });

    expect(stats.discountedRevenue).toBe(370);
    expect(stats.serviceReceived).toBe(370);
    expect(stats.cashReceived).toBe(200);
    expect(stats.cardReceived).toBe(170);
    expect(stats.receivedRevenue).toBe(370);
  });

  it("keeps unallocated mixed payments out of cash and card totals", () => {
    const stats = buildStats({
      visits: [
        completedVisit({amount: 200, discount: 10, debt: 30, payment: "Cash", cashAmount: 0, cardAmount: 0}),
        completedVisit({amount: 200, paidAmount: 180, payment: "Gotówka + karta", cashAmount: 60, cardAmount: 120, tip: 20, extra: 10}),
        completedVisit({amount: 100, paidAmount: 0, payment: "Cash"}),
        completedVisit({amount: 100, paidAmount: 80, payment: "Наличные + карта", cashAmount: 20, cardAmount: 10}),
      ],
      clientPackages: [
        {purchaseDate: "04.06.2026", price: 250, payment: "Наличные + карта", cashAmount: 100, cardAmount: 100},
      ],
    });

    expect(stats.receivedRevenue).toBe(690);
    expect(stats.paymentsByMethod).toMatchObject({cash: 210, card: 120, mixed: 360});
    expect(stats.visitPaymentsByMethod.mixed).toBe(110);
    expect(stats.packagePaymentsByMethod.mixed).toBe(250);
  });

  it("filters by master", () => {
    const stats = buildStats({
      master: "Anna",
      visits: [
        completedVisit({master: "Max"}),
        completedVisit({master: "Anna", amount: 300}),
      ],
    });

    expect(stats.grossRevenue).toBe(300);
    expect(stats.completedAppointments).toHaveLength(1);
  });

  it("excludes package service amount but keeps tips", () => {
    const stats = buildStats({
      visits: [completedVisit({payment: "Пакет", tip: 50})],
    });

    expect(stats.grossRevenue).toBe(0);
    expect(stats.serviceReceived).toBe(50);
    expect(stats.tips).toBe(50);
    expect(stats.paymentsByMethod.package).toBe(50);
  });

  it("adds sold client packages to received revenue", () => {
    const stats = buildStats({
      clientPackages: [
        {
          id: "pkg-1",
          master: "Max",
          payment: "Карта",
          price: 1200,
          purchaseDate: "10.06.2026",
          totalVisits: 6,
        },
      ],
    });

    expect(stats.packageIncome).toBe(1200);
    expect(stats.receivedRevenue).toBe(1200);
    expect(stats.cardReceived).toBe(1200);
    expect(stats.packageSalePayouts).toBe(480);
    expect(stats.netProfit).toBe(720);
  });

  it("keeps visit payments separate from package sales in payment breakdown", () => {
    const stats = buildStats({
      visits: [completedVisit({payment: "Карта", amount: 500})],
      clientPackages: [
        {
          id: "pkg-1",
          master: "Max",
          payment: "Карта",
          price: 1200,
          purchaseDate: "10.06.2026",
          totalVisits: 6,
        },
      ],
    });

    expect(stats.visitPaymentsByMethod.card).toBe(500);
    expect(stats.packagePaymentsByMethod.card).toBe(1200);
    expect(stats.paymentsByMethod.card).toBe(1700);
  });

  it("tracks mixed package sales separately", () => {
    const stats = buildStats({
      clientPackages: [
        {
          id: "pkg-1",
          master: "Max",
          payment: "Наличные + карта",
          price: 900,
          purchaseDate: "10.06.2026",
          totalVisits: 6,
        },
      ],
    });

    expect(stats.packageIncome).toBe(900);
    expect(stats.packagePaymentsByMethod.mixed).toBe(900);
    expect(stats.paymentsByMethod.mixed).toBe(900);
    expect(stats.receivedRevenue).toBe(900);
  });

  it("splits mixed package sales into cash and card when amounts are set", () => {
    const stats = buildStats({
      clientPackages: [
        {
          id: "pkg-1",
          cardAmount: 500,
          cashAmount: 400,
          master: "Max",
          payment: "Наличные + карта",
          price: 900,
          purchaseDate: "10.06.2026",
          totalVisits: 6,
        },
      ],
    });

    expect(stats.packageIncome).toBe(900);
    expect(stats.packagePaymentsByMethod.cash).toBe(400);
    expect(stats.packagePaymentsByMethod.card).toBe(500);
    expect(stats.packagePaymentsByMethod.mixed).toBe(0);
    expect(stats.cashReceived).toBe(400);
    expect(stats.cardReceived).toBe(500);
    expect(stats.receivedRevenue).toBe(900);
  });

  it("subtracts expense operations from net profit", () => {
    const stats = buildStats({
      visits: [
        completedVisit(),
        {
          amount: -150,
          date: "05.06.2026",
          extra: -150,
          master: "Max",
          payment: "Наличные",
          recordType: "operation",
          service: "Расход на расходники",
          status: "completed",
          time: "10:00",
        },
      ],
    });

    expect(stats.expenses).toBe(150);
    expect(stats.operationsIncome).toBe(0);
    expect(stats.receivedRevenue).toBe(500);
    expect(stats.netProfit).toBe(150);
  });

  it("counts certificate sale operations", () => {
    const stats = buildStats({
      visits: [
        {
          amount: 400,
          date: "06.06.2026",
          master: "Max",
          payment: "Наличные",
          recordType: "operation",
          service: "Продажа сертификата",
          status: "completed",
          time: "11:00",
        },
      ],
    });

    expect(stats.certificateIncome).toBe(400);
    expect(stats.operationsIncome).toBe(400);
    expect(stats.receivedRevenue).toBe(400);
  });

  it("splits mixed certificate sale operations into cash and card", () => {
    const stats = buildStats({
      visits: [
        {
          amount: 400,
          cardAmount: 250,
          cashAmount: 150,
          date: "06.06.2026",
          master: "Max",
          payment: "Наличные + карта",
          recordType: "operation",
          service: "Продажа сертификата",
          status: "completed",
          time: "11:00",
        },
      ],
    });

    expect(stats.certificateIncome).toBe(400);
    expect(stats.cashReceived).toBe(150);
    expect(stats.cardReceived).toBe(250);
    expect(stats.paymentsByMethod.mixed).toBe(0);
    expect(stats.receivedRevenue).toBe(400);
  });

  it("builds forecast from future calendar entries in period", () => {
    const stats = buildStats({
      calendarEntries: [
        {
          amount: 300,
          date: "20.06.2026",
          discount: 0,
          extra: 0,
          kind: "visit",
          master: "Max",
          payment: "Наличные",
          status: "planned",
          time: "14:00",
          tip: 0,
        },
      ],
    });

    expect(stats.forecastVisits).toHaveLength(1);
    expect(stats.forecastRevenue).toBe(300);
  });

  it("groups mono payments separately", () => {
    const stats = buildStats({
      visits: [completedVisit({payment: "Mono", amount: 250})],
    });

    expect(stats.paymentsByMethod.mono).toBe(250);
    expect(stats.paymentsByMethod.ukrainianCard).toBe(0);
  });

  it("excludes barter from gross revenue", () => {
    const stats = buildStats({
      visits: [completedVisit({payment: "Бартер", amount: 600})],
    });

    expect(stats.grossRevenue).toBe(0);
    expect(stats.serviceReceived).toBe(0);
    expect(stats.paymentsByMethod.barter).toBe(0);
  });
});

describe("reconciled operating report", () => {
  const operation = (overrides = {}) => completedVisit({
    recordType: "operation", amount: 0, extra: 280, master: "", service: "Продажа сертификата", ...overrides,
  });

  it("counts a linked certificate sale once, based on the journal receipt", () => {
    const stats = buildStats({
      visits: [operation({id: 42, certificateId: 7}), completedVisit({payment: "Сертификат", amount: 280, paidAmount: 0})],
      certificates: [{id: 7, saleVisitId: "42", purchaseDate: "04.06.2026", nominal: 280}],
    });
    expect(stats.receivedRevenue).toBe(280);
    expect(stats.certificateIncome).toBe(280);
    expect(stats.otherOperationsIncome).toBe(0);
    expect(stats.certificateSaleCount).toBe(1);
    expect(stats.unlinkedCertificates).toHaveLength(0);
    expect(stats.visitPaymentsByMethod.cash).toBe(0);
    expect(stats.operationPaymentsByMethod.cash).toBe(280);
  });

  it("does not invent a payment from a certificate card without a sale", () => {
    const stats = buildStats({certificates: [{id: 7, purchaseDate: "04.06.2026", nominal: 280}]});
    expect(stats.receivedRevenue).toBe(0);
    expect(stats.certificateIncome).toBe(0);
    expect(stats.unlinkedCertificates).toHaveLength(1);
  });

  it("reconciles independent receipt sources and deductions without double counting tips, discounts, debt or assets", async () => {
    const {buildOperatingResultRows, getPaymentQualitySignals} = await import("./financeReport.js");
    const stats = buildStats({
      visits: [
        completedVisit({amount: 400, paidAmount: 300, debt: 50, tip: 10, extra: 20, payment: "Mono", commission: 15, employeeEarnings: [{amount: 100}]}),
        completedVisit({payment: "Пакет", paidAmount: 0, amount: 200}),
        operation({id: 42, extra: 280}),
        operation({extra: 50, service: "Прочее поступление", payment: "Не указано"}),
        operation({extra: 100, service: "Расход на аренду"}),
        completedVisit({payment: "Не указано", paidAmount: 0, debt: 500}),
      ],
      clientPackages: [{purchaseDate: "04.06.2026", price: 600, payment: "Не указано", recordedEmployeePayout: 90}],
    });
    expect(stats.servicePaymentIncome).toBe(300);
    expect(stats.serviceReceived).toBe(330);
    expect(stats.certificateIncome).toBe(280);
    expect(stats.otherOperationsIncome).toBe(50);
    expect(stats.expenses).toBe(100);
    expect(stats.receivedRevenue).toBe(1260);
    expect(stats.netProfit).toBe(955);
    expect(stats.discounts).toBe(50);
    expect(stats.visitPaymentsByMethod.mono).toBe(330);
    expect(stats.operationPaymentsByMethod.cash).toBe(280);
    expect(getPaymentQualitySignals(stats).unspecified).toEqual({count: 2, amount: 650});
    expect(Object.values(stats.paymentsByMethod).reduce((a,b) => a+b, 0)).toBe(stats.receivedRevenue);
    expect(buildOperatingResultRows(stats).reduce((sum, [,amount]) => sum+amount, 0)).toBe(stats.netProfit);
  });
});

it("shows expenses as outgoing journal amounts rather than receipts", async () => {
  const {getVisitTransactionTotal} = await import("./visits.jsx");
  const {getVisitNetProfit} = await import("./finance.js");
  const expense = {recordType: "operation", service: "Расход: аренда", date: "04.06.2026", extra: 125.5, payment: "Карта", status: "completed"};
  expect(getVisitReceivedAmount(expense)).toBe(0);
  expect(getVisitTransactionTotal(expense)).toBe(-125.5);
  expect(getVisitNetProfit(expense)).toBe(-125.5);
  const stats = buildStats({visits: [expense]});
  expect(stats.receivedRevenue).toBe(0);
  expect(stats.expenses).toBe(125.5);
  expect(stats.netProfit).toBe(-125.5);
});

it("pending server payroll is a cost without receipt and is replaced by settled payroll, never counted twice", () => {
  const entry = {
    id: 700, kind:"visit", date:"2026-12-31",time:"16:00",duration:60,status:"scheduled",
    service:"Massage",master:"Master",amount:200,
    pendingEmployeeEarnings:[{id:800,employeeId:9,amount:"80"}],
  };
  const common = {startDate:"2026-12-31",endDate:"2026-12-31",now:new Date("2026-12-31T18:00:00Z")};
  const pending = buildFinanceStats({...common,visits:[],calendarEntries:[entry]});
  expect(pending.receivedRevenue).toBe(0);
  expect(pending.employeePayouts).toBe(80);
  expect(pending.pendingEmployeePayouts).toBe(80);
  expect(pending.netProfit).toBe(-80);
  const settled = buildFinanceStats({...common,calendarEntries:[entry],visits:[{
    id:701,calendarEntryId:700,date:entry.date,status:"completed",master:"Master",service:"Massage",
    amount:200,paidAmount:120,payment:"Наличные",employeeEarnings:[{id:800,employeeId:9,amount:"80"}],
  }]});
  expect(settled.receivedRevenue).toBe(120);
  expect(settled.employeePayouts).toBe(80);
  expect(settled.pendingEmployeePayouts).toBe(0);
  expect(settled.netProfit).toBe(40);
});


it("reconciles the real journal projection: no synthetic package double counting, pending earning still counted", () => {
  const open = {id: 44, kind: "visit", status: "scheduled", date: "2026-06-14", time: "12:00", duration: 60, amount: 200, master: "Max", pendingEmployeeEarnings: [{id: 17, employeeId: 1, amount: "80"}]};
  const packages = [{id: 2, purchaseDate: "2026-06-14", master: "Max", price: 600, payment: "Карта", recordedEmployeePayout: 240}];
  const visits = [completedVisit({id: 5, date: "2026-06-14", amount: 300, employeeEarnings: [{id: 18, amount: "120"}]})];
  const now = new Date("2026-06-15T10:00:00Z");
  const raw = buildStats({calendarEntries: [open], visits, clientPackages: packages, now});
  const projected = buildStats({calendarEntries: [open], visits: buildPaymentRows([open], visits, packages, now), clientPackages: packages, now});
  for (const stats of [raw, projected]) {
    expect(stats.completedAppointments).toHaveLength(1);
    expect(stats.receivedRevenue).toBe(900);
    expect(stats.employeePayouts).toBe(440);
    expect(stats.pendingEmployeePayouts).toBe(80);
    expect(stats.unsettledRevenue).toBe(200);
    expect(stats.netProfit).toBe(460);
    expect(buildOperatingResultRows(stats).reduce((sum, [,amount]) => sum + amount, 0)).toBe(stats.netProfit);
  }
});

it("separates Warsaw open, elapsed and fulfilled appointments without inventing receipts", () => {
  const base = {kind: "visit", status: "scheduled", date: "2026-06-15", time: "12:00", duration: 60, master: "Max", amount: 200};
  // 12:30 in Warsaw, 10:30 UTC. A session crossing now is not yet elapsed.
  const entries = [
    {...base,id:1}, {...base,id:2,time:"11:00",discount:10},
    {...base,id:3,time:"14:00",discount:20,paidAmount:0},
    {...base,id:4,time:"14:00",status:"cancelled"},
    {...base,id:5,time:"14:00",kind:"reservation"},
    {...base,id:6,time:"14:00",status:"pending"},
    {...base,id:7,time:"14:00",payment:"Пакет"},
    {...base,id:8,time:"14:00",certificateUsageId:3},
    {...base,id:9,time:"14:00",visitId:99},
    {...base,id:10,time:"14:00",restricted:true},
    {...base,id:11,time:"bad"},
    {...base,id:12,time:"14:00",status:"completed"},
    {...base,id:3,time:"14:00",discount:20},
  ];
  const stats = buildStats({calendarEntries:entries,now:new Date("2026-06-15T10:30:00Z")});
  expect(stats.receivedRevenue).toBe(0);
  expect(stats.netProfit).toBe(0);
  expect(stats.forecastVisits.map(v=>v.id)).toEqual([1,3,7,8]);
  expect(stats.forecastRevenue).toBe(360);
  expect(stats.unsettledVisits.map(v=>v.id)).toEqual([2,12]);
  expect(stats.unsettledRevenue).toBe(380);
  expect(stats.unclassifiedVisits.map(v=>v.id)).toEqual([11]);
});

it("never counts a completed synthetic calendar row as a receipt without a journal record", () => {
  const entry = {id:4,kind:"visit",status:"completed",date:"2026-06-14",time:"12:00",duration:60,amount:200,master:"Max"};
  const stats = buildStats({calendarEntries:[entry],visits:buildPaymentRows([entry],[],[])});
  expect(stats.receivedRevenue).toBe(0);
  expect(stats.unsettledVisits).toHaveLength(1);
});

it("counts manual standby cost once with saved regular primary salary, without guessing a second master",()=>{
  const {amount,provisional}=getVisitPayoutEstimate(completedVisit({service:"Masaż dla dwojga",secondMasterMode:"standby",standbyCompensation:125,parallelParticipants:2,employeeEarnings:[{employeeId:1,amount:80}]}),[]);
  expect({amount,provisional}).toEqual({amount:205,provisional:false});
});
