import {useState,useRef} from "react";
import {Button, Field, Input, Select, Textarea} from "./ui/index.js";
import {inventoryKind,retailPrice} from "../utils/inventory.js";

function SupplyForm({supply, onSubmit}) {
  const [kind,setKind]=useState(inventoryKind(supply));
  const [saving,setSaving]=useState(false);
  const lock=useRef(false);
  const submit=async(event)=>{
    event.preventDefault();
    if(lock.current)return;
    lock.current=true;setSaving(true);
    try{await onSubmit?.(event);}finally{lock.current=false;setSaving(false);}
  };
  return (
    <form className="catalog-form" onSubmit={submit}>
      <Field label="Категория">
        <Select name="inventoryKind" value={kind} onChange={(e)=>setKind(e.target.value)}>
          <option value="consumable">Расходный материал</option>
          <option value="product">Товар для продажи</option>
        </Select>
      </Field>
      <Field label="Название" required>
        <Input name="name" defaultValue={supply?.name ?? ""} placeholder={kind==="product"?"THALGO · название и объём":"Например: массажное масло"} required />
      </Field>
      <div className="form-split">
        {supply?.id ? <Field label="Фактический остаток" description="Для изменения остатка используйте «Движение».">
          <Input value={supply.stock??"Не указан"} readOnly />
        </Field>:<Field label="Начальный фактический остаток" description="Не указывайте количество без пересчёта.">
          <Input min="0" name="stock" type="number" step={kind==="product"?"1":"0.001"} placeholder="Не пересчитан" defaultValue="" />
        </Field>}
        <Field label="Минимальный остаток">
          <Input min="0" name="minStock" type="number" step={kind==="product"?"1":"0.001"} defaultValue={supply?.minStock ?? 0} required />
        </Field>
      </div>
      <div className="form-split">
        <Field label="Единица">
          {kind==="product"?<Input name="unit" value="шт." readOnly/>:<Select name="unit" defaultValue={supply?.unit ?? "шт."}>
            <option>шт.</option><option>л</option><option>мл</option><option>уп.</option><option>рулон</option>
          </Select>}
        </Field>
        <Field label="Закупочная стоимость за единицу, zł" description={kind==="product"?"Фактическая стоимость покупки, не цена продажи.":undefined}>
          <Input min="0" name="cost" type="number" step="0.01" defaultValue={supply?.cost ?? ""} required={kind==="product"} />
        </Field>
      </div>
      {kind==="product"?<Field label="Розничная цена, zł">
        <Input min="0.01" name="retailPrice" type="number" step="0.01" defaultValue={retailPrice(supply)??""} required />
      </Field>:null}
      <Field label="Комментарий">
        <Textarea name="note" defaultValue={supply?.note ?? ""} rows="2" />
      </Field>
      <Field label="Ссылка на заказ">
        <Input name="orderUrl" defaultValue={supply?.orderUrl ?? ""} inputMode="url" placeholder="https://shop.pl/product/123" type="url" />
      </Field>
      <Button className="submit-button" fullWidth type="submit" variant="primary" isLoading={saving}>
        {supply?.id ? "Сохранить" : "Добавить позицию"}
      </Button>
    </form>
  );
}

export default SupplyForm;
