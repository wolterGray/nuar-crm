import {useMemo, useRef, useState} from "react";
import {paymentMethods} from "../constants/paymentMethods.js";
import ClientAutocomplete from "./ClientAutocomplete.jsx";
import {toInputDate} from "../utils/formatters.jsx";
import {computePackageExpiryDate, getAssetBusinessDate} from "../utils/assetSale.js";
import {Button, Field, Input, Select} from "./ui/index.js";

const packagePaymentMethods = paymentMethods.filter(
  (method) => method !== "Пакет" && method !== "Сертификат",
);

function ClientPackageForm({
  clients,
  employees = [],
  packages,
  clientPackage,
  onSubmit,
}) {
  const editing = Boolean(clientPackage?.id);
  const availableTemplates = packages.filter((item) => item.active !== false && !["Архив", "Неактивен"].includes(item.status));
  const options = editing ? packages : availableTemplates;
  const [selectedPackageId, setSelectedPackageId] = useState(
    clientPackage?.packageId ?? options[0]?.id ?? "",
  );
  const [purchaseDate, setPurchaseDate] = useState(toInputDate(clientPackage?.purchaseDate) || (editing ? "" : getAssetBusinessDate()));
  const [expiryOverride, setExpiryOverride] = useState(editing ? toInputDate(clientPackage?.expiryDate) : null);
  const submitLock = useRef(false);
  const [saving, setSaving] = useState(false);
  const submit = async (event) => {
    event.preventDefault();
    if (submitLock.current) return;
    submitLock.current = true;
    setSaving(true);
    try { await onSubmit?.(event); }
    finally { submitLock.current = false; setSaving(false); }
  };
  const [selectedPayment, setSelectedPayment] = useState(
    clientPackage?.payment ?? "Не указано",
  );
  const selectedPackage = useMemo(
    () =>
      packages.find((packageItem) => String(packageItem.id) === String(selectedPackageId)),
    [packages, selectedPackageId],
  );
  const totalVisits =
    clientPackage?.totalVisits ?? selectedPackage?.visitsCount ?? "";
  const remainingVisits = clientPackage?.remainingVisits ?? totalVisits;
  const price = editing ? clientPackage?.price ?? "" : selectedPackage?.price ?? "";
  const expiryDate = expiryOverride ?? computePackageExpiryDate(purchaseDate, selectedPackage?.validityDays);

  return (
    <section className="panel package-form-panel package-form-sheet-root">
      <h2>{editing ? "Остаток пакета" : "Продать пакет"}</h2>
      <form className="catalog-form asset-sale-form" onSubmit={submit}>
        <Field label="Клиент">
          <ClientAutocomplete
            clients={clients}
            defaultValue={clientPackage?.client ?? ""}
            id="package-client-options"
            required
          />
        </Field>
        <Field label="Пакет">
          {clientPackage?.id && (
            <input
              name="packageTemplateId"
              type="hidden"
              value={clientPackage.packageId}
            />
          )}
          <Select
            name="packageTemplateId"
            value={selectedPackageId}
            disabled={Boolean(clientPackage?.id)}
            required
            onChange={(event) => {setSelectedPackageId(event.target.value); setExpiryOverride(null);}}>
            {editing && !options.some((item) => String(item.id) === String(selectedPackageId)) ? <option value={selectedPackageId}>{clientPackage.packageName || "Исторический пакет"}</option> : null}
            {!editing && options.length === 0 ? <option value="">Нет активных шаблонов</option> : null}
            {options.map((packageItem) => (
              <option key={packageItem.id} value={packageItem.id}>
                {packageItem.name}
              </option>
            ))}
          </Select>
        </Field>
        <div className="form-split">
          <Field label="Дата покупки">
            <Input
              name="purchaseDate"
              type="date"
              value={purchaseDate}
              required={!editing}
              onChange={(event) => setPurchaseDate(event.target.value)}
            />
          </Field>
          <Field label="Кто продал">
            <Select name="master" defaultValue={clientPackage?.master ?? ""}>
              <option value="">Не указан</option>
              {clientPackage?.master && !employees.some((employee) => employee.name === clientPackage.master) ? <option value={clientPackage.master}>{clientPackage.master} (история)</option> : null}
              {employees.map((employee) => (
                <option key={employee.id} value={employee.name}>
                  {employee.name}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        <Field label="Действует до" description={expiryDate ? "Списание возможно включительно до этой даты." : "Без ограничения срока, если дата не задана."}>
          <Input name="expiryDate" type="date" min={purchaseDate || undefined} value={expiryDate} onChange={(event) => setExpiryOverride(event.target.value)} />
        </Field>
        <div className="form-split">
          <Field label="Оплата">
            <Select
              name="payment"
              value={selectedPayment}
              onChange={(event) => setSelectedPayment(event.target.value)}>
              {selectedPayment && !packagePaymentMethods.includes(selectedPayment) ? <option value={selectedPayment}>{selectedPayment}</option> : null}
              {packagePaymentMethods.map((method) => (
                <option key={method}>{method}</option>
              ))}
            </Select>
          </Field>
          <Field label="Сумма продажи, zł" description={!editing ? "Цена из шаблона, можно изменить вручную." : undefined}>
            <Input key={editing ? clientPackage.id : selectedPackageId} name="price" type="number" inputMode="decimal" min="0" step="0.01" required={!editing || price !== ""} defaultValue={price} placeholder="0" />
          </Field>
        </div>
        {selectedPayment === "Наличные + карта" && (
          <div className="form-split">
            <Field label="Наличными">
              <Input
                name="cashAmount"
                defaultValue={clientPackage?.cashAmount ?? ""}
                placeholder="0"
              />
            </Field>
            <Field label="Картой">
              <Input
                name="cardAmount"
                defaultValue={clientPackage?.cardAmount ?? ""}
                placeholder="0"
              />
            </Field>
          </div>
        )}
        <div className="form-split" key={selectedPackageId}>
          <Field label="Всего визитов">
            <Input
              name="totalVisits"
              type="number" min="1" step="1" required
              defaultValue={totalVisits}
              placeholder="0"
            />
          </Field>
          <Field label="Остаток">
            <Input
              name="remainingVisits"
              type="number" min="0" step="1" required
              defaultValue={remainingVisits}
              placeholder="0"
            />
          </Field>
        </div>
        <Field
          description="Пауза запрещает списание. Нулевой остаток переводится в архив."
          label="Статус">
          <Select name="status" defaultValue={clientPackage?.status ?? "Активен"}>
            <option>Активен</option>
            <option>Пауза</option>
            <option>Архив</option>
            {clientPackage?.status === "Закончился" ? <option>Закончился</option> : null}
          </Select>
        </Field>
        <Button
          className="crm-primary-action package-form-submit"
          size="lg"
          disabled={!editing && !selectedPackageId}
          isLoading={saving}
          type="submit"
          variant="primary">
          {editing ? "Сохранить изменения" : "Продать пакет"}
        </Button>
      </form>
    </section>
  );
}

export default ClientPackageForm;
