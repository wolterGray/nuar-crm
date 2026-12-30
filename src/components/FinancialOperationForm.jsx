import {useEffect, useState} from "react";
import ClientAutocomplete from "./ClientAutocomplete.jsx";
import {paymentMethods} from "../constants/paymentMethods.js";
import {fetchDayClosePreview} from "../api/financial.js";
import {getTodayInput} from "../utils/dateHelpers.js";
import {toInputDate} from "../utils/formatters.jsx";
import {getExpenseOperationAmount, isExpenseOperation} from "../utils/finance.js";
import {Button, Field, Input, Select, Textarea} from "./ui/index.js";

const incomeTypes = ["Доплата", "Продажа сертификата", "Прочее поступление"];
const expenseTypes = [
  "Расход: аренда",
  "Расход: расходники и закупки",
  "Расход: подписки и сервисы",
  "Расход: коммунальные услуги",
  "Расход: реклама",
  "Расход: налоги и сборы",
  "Расход: прочее",
];
const expensePaymentMethods = ["Наличные", "Карта", "Банковский перевод", "BLIK", "Mono", "Укр. карта", "Крипта", "Не указано"];

function FinancialOperationForm({clients, operation, onSubmit}) {
  const existingType = isExpenseOperation(operation) && !isExpenseOperation({recordType: "operation", service: operation?.service})
    ? "Расход: прочее" : operation?.service;
  const [operationType, setOperationType] = useState(existingType || "Доплата");
  const [payment, setPayment] = useState(operation?.payment ?? "Наличные");
  const [cashSource, setCashSource] = useState(operation ? (operation.cashDrawerExpense ? "drawer" : "outside") : "");
  const [expenseCapability, setExpenseCapability] = useState("loading");
  const expense = isExpenseOperation({recordType: "operation", service: operationType});
  const expenseOptions = isExpenseOperation(operation) && !expenseTypes.includes(existingType)
    ? [...expenseTypes, existingType]
    : expenseTypes;

  useEffect(() => {
    let active = true;
    fetchDayClosePreview(getTodayInput()).then(({data}) => {
      if (active) setExpenseCapability(data?.supportsExpenseRecording === true ? "ready" : "unavailable");
    }).catch(() => {
      if (active) setExpenseCapability("unavailable");
    });
    return () => {active = false;};
  }, []);

  const onTypeChange = (event) => {
    const next = event.target.value;
    const nextExpense = isExpenseOperation({recordType: "operation", service: next});
    if (nextExpense !== expense) {
      setPayment(nextExpense ? "" : "Наличные");
      setCashSource("");
    }
    setOperationType(next);
  };
  const supported = expenseCapability === "ready";
  const submit = (event) => {
    if (expense && (!supported || !payment || (payment === "Наличные" && !cashSource))) {
      event.preventDefault();
      return;
    }
    onSubmit(event);
  };

  return (
    <form className="financial-operation-form" key={operation?.id ?? "new"} onSubmit={submit}>
      <Field label="Тип операции">
        <Select name="operationType" value={operationType} onChange={onTypeChange}>
          <optgroup label="Поступления">
            {[...new Set([...incomeTypes, ...(!isExpenseOperation(operation) && existingType ? [existingType] : [])])].map((type) => <option key={type}>{type}</option>)}
          </optgroup>
          <optgroup label="Расходы" disabled={!supported}>
            {expenseOptions.map((type) => <option key={type}>{type}</option>)}
          </optgroup>
        </Select>
      </Field>
      {!supported ? <p className="text-xs text-muted-foreground" role="status">{expenseCapability === "loading" ? "Проверяем доступность учёта расходов…" : "Учёт расходов станет доступен после обновления сервера. Поступления работают как раньше."}</p> : null}
      {!expense ? (
        <Field label="Клиент">
          <ClientAutocomplete clients={clients} defaultValue={operation?.client ?? ""} id="financial-operation-client-options" name="client" placeholder="Необязательно" />
        </Field>
      ) : (
        <p className="text-xs text-muted-foreground">Записывайте фактически оплаченные расходы. Выплаты мастерам и комиссии за визиты уже учтены в отчёте; повторно их не добавляйте.</p>
      )}
      <Field label="Дата">
        <Input name="date" type="date" defaultValue={operation ? toInputDate(operation.date) : getTodayInput()} required />
      </Field>
      <Field label="Способ оплаты">
        <Select name="payment" value={payment} required onChange={(event) => {setPayment(event.target.value); setCashSource("");}}>
          <option value="" disabled>Выберите способ</option>
          {[...new Set([...(expense ? expensePaymentMethods : paymentMethods.filter((item) => item !== "Наличные + карта")), ...(operation?.payment ? [operation.payment] : [])])].map((item) => <option key={item}>{item}</option>)}
        </Select>
      </Field>
      {expense && payment === "Наличные" ? (
        <Field label="Источник наличных" description="Только деньги из кассы уменьшают остаток при закрытии смены.">
          <Select name="cashSource" value={cashSource} onChange={(event) => setCashSource(event.target.value)} required>
            <option value="" disabled>Выберите источник</option>
            <option value="drawer">Из кассы студии</option>
            <option value="outside">Вне кассы (личные средства)</option>
          </Select>
        </Field>
      ) : null}
      <Field label={expense ? "Сумма расхода" : "Сумма"}>
        <Input min="0.01" name="extra" placeholder="0" step="0.01" type="number" defaultValue={operation ? (isExpenseOperation(operation) ? getExpenseOperationAmount(operation) : operation.extra || operation.amount || "") : ""} required />
      </Field>
      <Field className="financial-operation-note" label="Комментарий">
        <Textarea name="note" placeholder={expense ? "Например: счёт за аренду, номер чека или поставщик" : "Например: доплата за обёртывание"} defaultValue={operation?.note ?? ""} />
      </Field>
      <Button className="crm-primary-action" size="lg" type="submit" variant="primary" disabled={expense && !supported}>
        {operation ? "Сохранить" : expense ? "Записать расход" : "Добавить поступление"}
      </Button>
    </form>
  );
}

export default FinancialOperationForm;
