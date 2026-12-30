import {useCallback} from "react";
import {attachClientLink} from "../utils/clientLinks.js";
import {
  computeCertificateExpiryDate,
  generateCertificateCode,
  syncCertificateStatus,
} from "../utils/certificates.js";
import {formatMoney, toDisplayDate} from "../utils/formatters.jsx";
import {toVisitNumber} from "../utils/visits.jsx";
import {areAssetSaleDatesValid, parseSaleAmount} from "../utils/assetSale.js";
import {
  deleteCertificate,
  sellCertificate,
  updateCertificate,
} from "../api/financial.js";

export function useCertificateHandlers({
  certificates,
  clientProfiles,
  editingCertificate,
  pushNotification,
  requestEntityDelete,
  setCertificateModalOpen,
  setCertificates,
  setEditingCertificate,
  setVisits,
}) {
  const openCreateCertificate = useCallback(() => {
    setEditingCertificate(null);
    setCertificateModalOpen(true);
  }, [setCertificateModalOpen, setEditingCertificate]);

  const openEditCertificate = useCallback(
    (certificate) => {
      setEditingCertificate(certificate);
      setCertificateModalOpen(true);
    },
    [setCertificateModalOpen, setEditingCertificate],
  );

  const handleCertificateSubmit = useCallback(
    async (event) => {
      event.preventDefault();
      const form = new FormData(event.currentTarget);
      const nominal = parseSaleAmount(form.get("nominal"));
      const remainingBalance = editingCertificate
        ? parseSaleAmount(form.get("remainingBalance"))
        : nominal;
      const payment = String(form.get("payment") ?? "Не указано");
      const isMixedPayment = payment === "Наличные + карта";
      const cashAmount = isMixedPayment
        ? Math.max(0, toVisitNumber(form.get("cashAmount")))
        : 0;
      const cardAmount = isMixedPayment
        ? Math.max(0, toVisitNumber(form.get("cardAmount")))
        : 0;
      const validityDays = Number(form.get("validityDays")) || 365;
      const purchaseDate = toDisplayDate(form.get("purchaseDate"));
      const expiryDate = toDisplayDate(form.get("expiryDate")) || (!editingCertificate ? computeCertificateExpiryDate(purchaseDate, validityDays) : "");
      const buyer = attachClientLink(clientProfiles, {
        client: String(form.get("client") ?? "").trim(),
      });
      const recipientName = String(form.get("recipient") ?? "").trim();
      const recipient = recipientName
        ? attachClientLink(clientProfiles, {client: recipientName})
        : buyer;
      const code =
        String(form.get("code") ?? "").trim() ||
        editingCertificate?.code ||
        generateCertificateCode(certificates.map((item) => item.code));

      const dateChanged = !editingCertificate || purchaseDate !== toDisplayDate(editingCertificate.purchaseDate) ||
        expiryDate !== toDisplayDate(editingCertificate.expiryDate);
      if (nominal == null || nominal <= 0 || remainingBalance == null || remainingBalance > nominal || !buyer.client ||
          (dateChanged && !areAssetSaleDatesValid(purchaseDate, expiryDate, !editingCertificate || Boolean(purchaseDate)))) {
        pushNotification({title: "Проверьте данные сертификата", message: "Укажите покупателя, номинал, остаток и корректные даты.", persist: false});
        return;
      }

      if (isMixedPayment && Math.abs(cashAmount + cardAmount - nominal) > 0.01) {
        pushNotification({
          title: "Оплата не сходится",
          message: `Наличные + карта должны дать ${formatMoney(nominal)}. Сейчас ${formatMoney(cashAmount + cardAmount)}.`,
          persist: false,
        });
        return;
      }

      const certificate = syncCertificateStatus({
        ...(editingCertificate?.id ? {id: editingCertificate.id} : {}),
        ...(editingCertificate?.updatedAt
          ? {expectedUpdatedAt: editingCertificate.updatedAt}
          : {}),
        code,
        client: buyer.client,
        clientId: buyer.clientId || "",
        recipient: recipient.client,
        recipientId: recipient.clientId || "",
        nominal,
        remainingBalance,
        purchaseDate,
        expiryDate,
        payment,
        cashAmount,
        cardAmount,
        master: String(form.get("master") ?? "").trim(),
        status: String(form.get("status") ?? "Активен"),
        note: String(form.get("note") ?? "").trim(),
        saleVisitId: editingCertificate?.saleVisitId ?? "",
      });

      if (editingCertificate) {
        let savedCertificate;
        try {
          const response = await updateCertificate(editingCertificate.id, certificate);
          const {saleVisit, ...updatedCertificate} = response?.data ?? certificate;
          savedCertificate = updatedCertificate;
          if (saleVisit) {
            setVisits((current) => current.map((item) => item.id === saleVisit.id ? saleVisit : item));
          }
        } catch (error) {
          pushNotification({
            title: "Сертификат не обновлён",
            message: error?.message || "Backend не принял сертификат",
            persist: false,
          });
          return;
        }

        setCertificates((current) =>
          current.map((item) =>
            item.id === savedCertificate.id ? savedCertificate : item,
          ),
        );
        pushNotification({
          title: "Сертификат обновлён",
          message: `${savedCertificate.code} · ${savedCertificate.client}`,
        });
      } else {
        const saleVisitPayload = attachClientLink(clientProfiles, {
          amount: 0,
          client: certificate.client,
          clientId: certificate.clientId,
          commission: 0,
          commissionType: "Без комиссии",
          date: certificate.purchaseDate,
          debt: 0,
          discount: 0,
          duration: "",
          extra: nominal,
          master: certificate.master,
          note: certificate.note,
          packageName: "",
          packageSessionsUsed: 0,
          packageUsageId: "",
          payment: certificate.payment,
          cashAmount,
          cardAmount,
          recordType: "operation",
          service: "Продажа сертификата",
          tip: 0,
        });
        let savedCertificate = certificate;
        let savedVisit = saleVisitPayload;

        try {
          const response = await sellCertificate({
            certificate,
            visit: saleVisitPayload,
          });
          savedCertificate = response?.data?.certificate ?? certificate;
          savedVisit = response?.data?.visit ?? saleVisitPayload;
        } catch (error) {
          pushNotification({
            title: "Сертификат не продан",
            message: error?.message || "Backend не принял продажу сертификата",
            persist: false,
          });
          return;
        }

        setCertificates((current) => [
          savedCertificate,
          ...current,
        ]);
        setVisits((current) => [savedVisit, ...current]);
        pushNotification({
          title: "Сертификат продан",
          message: `${certificate.code} · ${nominal} zł`,
        });
      }

      setCertificateModalOpen(false);
      setEditingCertificate(null);
    },
    [
      certificates,
      clientProfiles,
      editingCertificate,
      pushNotification,
      setCertificateModalOpen,
      setCertificates,
      setEditingCertificate,
      setVisits,
    ],
  );

  const requestDeleteCertificate = useCallback(
    (certificate) => {
      requestEntityDelete("certificate", certificate);
    },
    [requestEntityDelete],
  );

  const performDeleteCertificate = useCallback(
    async (certificate) => {
      try {
        const response = await deleteCertificate(certificate.id, certificate.updatedAt);
        const deletedSaleVisitId = response?.data?.deletedSaleVisitId;
        if (deletedSaleVisitId) {
          setVisits((current) => current.filter((item) => item.id !== deletedSaleVisitId));
        }
      } catch (error) {
        pushNotification({
          title: "Сертификат не удалён",
          message: error?.message || "Backend не удалил сертификат",
          persist: false,
        });
        return;
      }

      setCertificates((current) =>
        current.filter((item) => item.id !== certificate.id),
      );
      pushNotification({
        title: "Сертификат удалён",
        message: `${certificate.code} · ${certificate.client}`,
      });
    },
    [pushNotification, setCertificates, setVisits],
  );

  return {
    handleCertificateSubmit,
    openCreateCertificate,
    openEditCertificate,
    performDeleteCertificate,
    requestDeleteCertificate,
  };
}
