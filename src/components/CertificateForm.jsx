import {useMemo, useRef, useState} from "react";
import {paymentMethods} from "../constants/paymentMethods.js";
import ClientAutocomplete from "./ClientAutocomplete.jsx";
import {computeCertificateExpiryDate, generateCertificateCode, getCertificateStatusAt} from "../utils/certificates.js";
import {toInputDate} from "../utils/formatters.jsx";
import {getAssetBusinessDate} from "../utils/assetSale.js";
import {Button, Field, Input, Select, Textarea} from "./ui/index.js";

const certificatePaymentMethods = paymentMethods.filter(
  (method) => method !== "Пакет" && method !== "Сертификат",
);

function CertificateForm({
  certificate,
  certificates = [],
  clients,
  employees = [],
  onSubmit,
}) {
  const [validityDays, setValidityDays] = useState(
    certificate?.validityDays ?? 365,
  );
  const [selectedPayment, setSelectedPayment] = useState(
    certificate?.payment ?? "Не указано",
  );
  const editing = Boolean(certificate?.id);
  const [purchaseDate, setPurchaseDate] = useState(toInputDate(certificate?.purchaseDate) || (editing ? "" : getAssetBusinessDate()));
  const [expiryOverride, setExpiryOverride] = useState(editing ? toInputDate(certificate?.expiryDate) : null);
  const expiryDate = expiryOverride ?? toInputDate(computeCertificateExpiryDate(purchaseDate, validityDays));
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
  const generatedCode = useMemo(
    () =>
      certificate?.code ??
      generateCertificateCode(certificates.map((item) => item.code)),
    [certificate?.code, certificates],
  );

  return (
    <section className="panel package-form-panel package-form-sheet-root">
      <h2>{certificate ? "Редактировать сертификат" : "Продать сертификат"}</h2>
      <form className="catalog-form asset-sale-form" onSubmit={submit}>
        <Field
          description={!certificate ? "Код генерируется автоматически при продаже." : undefined}
          label="Код сертификата">
          <Input
            name="code"
            defaultValue={generatedCode}
            placeholder="NUARR-XXXXXX"
            readOnly={!certificate}
          />
        </Field>
        <Field label="Покупатель">
          <ClientAutocomplete
            clients={clients}
            defaultValue={certificate?.client ?? ""}
            id="certificate-client-options"
            required
          />
        </Field>
        <Field
          description="Кому можно предъявить сертификат при визите."
          label="Получатель">
          <ClientAutocomplete
            clients={clients}
            defaultValue={certificate?.recipient ?? certificate?.client ?? ""}
            name="recipient"
            id="certificate-recipient-options"
            placeholder="Если пусто — совпадает с покупателем"
          />
        </Field>
        <div className="form-split">
          <Field label="Номинал">
            <Input
              name="nominal"
              type="number" min="0.01" step="0.01" inputMode="decimal"
              defaultValue={certificate?.nominal ?? ""}
              placeholder="500"
              required
            />
          </Field>
          {certificate ? (
            <Field label="Остаток">
              <Input
                name="remainingBalance"
                type="number" min="0" step="0.01" inputMode="decimal" required
                defaultValue={certificate?.remainingBalance ?? ""}
                placeholder="0"
              />
            </Field>
          ) : (
            <Field label="Срок действия, дней">
              <Input
                name="validityDays"
                type="number" min="1" step="1"
                value={validityDays}
                placeholder="365"
                onChange={(event) => {setValidityDays(event.target.value); setExpiryOverride(null);}}
              />
            </Field>
          )}
        </div>
        <div className="form-split">
          <Field label="Дата продажи">
            <Input
              name="purchaseDate"
              type="date"
              value={purchaseDate}
              required={!editing}
              onChange={(event) => setPurchaseDate(event.target.value)}
            />
          </Field>
          <Field label="Срок действия">
            <Input
              name="expiryDate"
              type="date"
              value={expiryDate}
              min={purchaseDate || undefined}
              required={!editing}
              onChange={(event) => setExpiryOverride(event.target.value)}
            />
          </Field>
        </div>
        <div className="form-split">
          <Field label="Оплата">
            <Select
              name="payment"
              value={selectedPayment}
              onChange={(event) => setSelectedPayment(event.target.value)}>
              {selectedPayment && !certificatePaymentMethods.includes(selectedPayment) ? <option value={selectedPayment}>{selectedPayment}</option> : null}
              {certificatePaymentMethods.map((method) => (
                <option key={method}>{method}</option>
              ))}
            </Select>
          </Field>
          <Field label="Кто продал">
            <Select name="master" defaultValue={certificate?.master ?? ""}>
              <option value="">Не указан</option>
              {certificate?.master && !employees.some((employee) => employee.name === certificate.master) ? <option value={certificate.master}>{certificate.master} (история)</option> : null}
              {employees.map((employee) => (
                <option key={employee.id} value={employee.name}>
                  {employee.name}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        {selectedPayment === "Наличные + карта" && (
          <div className="form-split">
            <Field label="Наличными">
              <Input
                name="cashAmount"
                defaultValue={certificate?.cashAmount ?? ""}
                placeholder="0"
              />
            </Field>
            <Field label="Картой">
              <Input
                name="cardAmount"
                defaultValue={certificate?.cardAmount ?? ""}
                placeholder="0"
              />
            </Field>
          </div>
        )}
        {certificate ? (
          <Field label="Статус" description="Для продления измените срок действия и выберите активный статус.">
            <Select name="status" defaultValue={["Активен", "Частично", "Погашен", "Просрочен", "Архив"].includes(getCertificateStatusAt(certificate)) ? getCertificateStatusAt(certificate) : certificate.status ?? "Активен"}>
              <option>Активен</option>
              <option>Частично</option>
              <option>Погашен</option>
              <option>Просрочен</option>
              <option>Архив</option>
            </Select>
          </Field>
        ) : null}
        <Field label="Заметка">
          <Textarea
            name="note"
            defaultValue={certificate?.note ?? ""}
            placeholder="Повод, упаковка, комментарий"
            rows="3"
          />
        </Field>
        <Button
          className="crm-primary-action package-form-submit"
          size="lg"
          isLoading={saving}
          type="submit"
          variant="primary">
          {certificate ? "Сохранить сертификат" : "Продать сертификат"}
        </Button>
      </form>
    </section>
  );
}

export default CertificateForm;
