import {useCallback} from "react";
import {
  createSupply,
  createInventoryMovement,
  deleteSupply,
  updateSupply,
} from "../api/supplies.js";

export function useSupplyHandlers({
  editingSupply,
  pushNotification,
  requestEntityDelete,
  setEditingSupply,
  setSupplies,
  setVisits,
  setSupplyModalOpen,
}) {
  const openCreateSupply = useCallback(() => {
    setEditingSupply(null);
    setSupplyModalOpen(true);
  }, [setEditingSupply, setSupplyModalOpen]);

  const openEditSupply = useCallback(
    (supply) => {
      setEditingSupply(supply);
      setSupplyModalOpen(true);
    },
    [setEditingSupply, setSupplyModalOpen],
  );

  const handleSupplySubmit = useCallback(
    async (event) => {
      event.preventDefault();
      const form = new FormData(event.currentTarget);
      const name = String(form.get("name") ?? "").trim();

      if (!name) {
        return;
      }

      const supply = {
        ...(editingSupply?.id ? {id: editingSupply.id, updatedAt: editingSupply.updatedAt} : {stock: form.get("stock")}),
        name,
        inventoryKind: form.get("inventoryKind"),
        minStock: form.get("minStock"),
        unit: form.get("unit") || "шт.",
        cost: form.get("cost") === "" ? null : form.get("cost"),
        retailPrice: form.get("retailPrice"),
        note: String(form.get("note") ?? "").trim(),
        orderUrl: String(form.get("orderUrl") ?? "").trim(),
      };
      let savedSupply;

      try {
        const response = editingSupply?.id
          ? await updateSupply(editingSupply.id, supply)
          : await createSupply(supply);
        savedSupply = response?.data ?? supply;
      } catch (error) {
        pushNotification({
          title: "Расходник не сохранён",
          message: error?.message || "Backend не принял изменения",
          persist: false,
        });
        return;
      }

      setSupplies((current) =>
        editingSupply?.id
          ? current.map((item) => (item.id === savedSupply.id ? savedSupply : item))
          : [savedSupply, ...current],
      );
      setSupplyModalOpen(false);
      setEditingSupply(null);
      pushNotification({title: "Расходник сохранён", message: savedSupply.name});
    },
    [
      editingSupply,
      pushNotification,
      setEditingSupply,
      setSupplies,
      setSupplyModalOpen,
    ],
  );

  const changeSupplyStock = useCallback(
    async (supply, difference) => {
      let savedSupply;
      try {
        const response = await updateSupply(supply.id, {
          stock: Math.max(0, Number(supply.stock) + difference),
          stockOnly: true,
          updatedAt: supply.updatedAt,
        });
        savedSupply = response.data;
      } catch (error) {
        pushNotification({
          title: "Остаток не обновлён",
          message: error?.message || "Backend не принял остаток",
          persist: false,
        });
        return;
      }

      setSupplies((current) =>
        current.map((item) =>
          item.id === supply.id ? savedSupply : item,
        ),
      );
    },
    [pushNotification, setSupplies],
  );

  const saveInventoryMovement = useCallback(async (supply, movement) => {
    const response = await createInventoryMovement(supply.id, {...movement, updatedAt:supply.updatedAt});
    const {supply:saved,visit}=response.data;
    setSupplies(current=>current.map(item=>item.id===saved.id?saved:item));
    if(visit) setVisits(current=>current.some(item=>item.id===visit.id)
      ? current.map(item=>item.id===visit.id?visit:item) : [visit,...current]);
    pushNotification({title:movement.type==="sale"?"Продажа записана":movement.type==="voidSale"?"Продажа отменена":"Остаток обновлён",message:saved.name,persist:false});
    return saved;
  },[setSupplies,setVisits,pushNotification]);

  const requestDeleteSupply = useCallback(
    (supply) => {
      requestEntityDelete("supply", supply);
    },
    [requestEntityDelete],
  );

  const performDeleteSupply = useCallback(
    async (supply) => {
      try {
        await deleteSupply(supply.id, supply.updatedAt);
      } catch (error) {
        pushNotification({
          title: "Расходник не удалён",
          message: error?.message || "Backend не удалил расходник",
          persist: false,
        });
        return;
      }

      setSupplies((current) => current.filter((item) => item.id !== supply.id));
      pushNotification({title: "Расходник удалён", message: supply.name});
    },
    [pushNotification, setSupplies],
  );

  return {
    saveInventoryMovement,
    changeSupplyStock,
    handleSupplySubmit,
    openCreateSupply,
    openEditSupply,
    performDeleteSupply,
    requestDeleteSupply,
  };
}
