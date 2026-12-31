import {useEffect,useMemo,useRef,useState} from "react";
import {AppIcon,Button,Field,IconButton,Input,Select,Textarea} from "./ui/index.js";
import {RowActionsMenu} from "./RowActionMenuPortal.jsx";
import {formatMoney} from "../utils/formatters.jsx";
import {getSupplyStockStatus,getSupplyStockStatusLabel,isSupplyLowStock} from "../utils/supplyStock.js";
import {openSupplyOrderUrl} from "../utils/supplyOrder.js";
import {inventoryKind,inventoryMovements,retailPrice,summarizeInventoryProducts,voidedSaleIds} from "../utils/inventory.js";
import {getWarsawTodayInput} from "../utils/operationsPlanner.js";
import {useBreakpoint} from "../hooks/useBreakpoint.js";
import {mobileStockState} from "../utils/mobileInventory.js";
import "./InventoryPanel.css";

const types={opening:"Начальный остаток",receipt:"Поступление",writeoff:"Списание",count:"Инвентаризация",sale:"Продажа",voidSale:"Отмена продажи",costCorrection:"Коррекция себестоимости"};
const payments=["Наличные","Карта","BLIK","Наличные + карта","Укр. карта","Mono","Крипта"];
const amount=(value)=>Number.isFinite(Number(value))?Number(value):0;
const dateLabel=(date)=>String(date??"").split("-").reverse().join(".");
const getStockLabel=(item)=>item.stock==null?"—":`${item.stock} ${item.unit||"шт."}`;

function MovementForm({item,action,onSave,onCancel}) {
  const product=inventoryKind(item)==="product";
  const type=action.type;
  const [quantity,setQuantity]=useState(type==="count"?item.stock??"":"1");
  const [price,setPrice]=useState(retailPrice(item)??"");
  const [payment,setPayment]=useState("");
  const [saving,setSaving]=useState(false);
  const [error,setError]=useState("");
  const lock=useRef(false);
  const formRef=useRef(null);
  useEffect(()=>{formRef.current?.scrollIntoView({block:"nearest",behavior:"auto"});},[]);
  const total=Math.round(amount(quantity)*Math.round(amount(price)*100))/100;
  const margin=total-Math.round(amount(quantity)*Math.round(amount(item.cost)*100))/100;
  const submit=async(e)=>{
    e.preventDefault();
    if(lock.current)return;
    const form=new FormData(e.currentTarget);
    const payload={type,note:String(form.get("note")??"").trim()};
    if(type==="voidSale")payload.saleId=action.sale.id;
    else payload.quantity=quantity;
    if(type==="receipt"&&product)payload.receiptUnitCost=form.get("receiptUnitCost");
    if(type==="sale")Object.assign(payload,{unitPrice:price,payment,...(payment==="Наличные + карта"?{cashAmount:form.get("cashAmount"),cardAmount:form.get("cardAmount")}:{})});
    lock.current=true;setSaving(true);setError("");
    try{await onSave(item,payload);onCancel();}
    catch(error){setError(error?.message||"Движение не сохранено. Повторите попытку.");}
    finally{lock.current=false;setSaving(false);}
  };
  return <form ref={formRef} className="inventory-movement-form" onSubmit={submit}>
    <strong>{types[type]} · {item.name}</strong>
    {type==="voidSale"?<p className="inventory-help">Отменяется запись об оплате {formatMoney(action.sale.totalCents/100)} и восстанавливается {action.sale.quantity} шт. Проведите реальный возврат денег отдельно. В закрытой смене отмена недоступна.</p>:
      <Field label={type==="count"?"Фактическое количество на складе":"Количество"}>
        <Input type="number" step={product?"1":"0.001"} min={type==="count"?"0":product?"1":"0.001"} max={["sale","writeoff"].includes(type)?Number(item.stock):undefined}
          value={quantity} onChange={(e)=>setQuantity(e.target.value)} required inputMode="decimal"/>
      </Field>}
    {type==="receipt"&&product?<Field label="Закупочная стоимость поступления за единицу, zł" description="Обновим средневзвешенную себестоимость остатков; прошлые продажи не изменятся.">
      <Input name="receiptUnitCost" type="number" step="0.01" min="0" defaultValue={item.cost??""} required inputMode="decimal"/>
    </Field>:null}
    {type==="sale"?<>
      <Field label="Цена за единицу, zł"><Input type="number" step="0.01" min="0.01" value={price} onChange={(e)=>setPrice(e.target.value)} required inputMode="decimal"/></Field>
      <Field label="Способ оплаты"><Select value={payment} onChange={(e)=>setPayment(e.target.value)} required>
        <option value="">Выберите способ</option>{payments.map(method=><option key={method}>{method}</option>)}
      </Select></Field>
      {payment==="Наличные + карта"?<div className="form-split"><Field label="Наличными"><Input name="cashAmount" type="number" min="0.01" step="0.01" required/></Field>
        <Field label="Картой"><Input name="cardAmount" type="number" min="0.01" step="0.01" required/></Field></div>:null}
      <div className="inventory-sale-total"><span>К оплате <strong>{formatMoney(total)}</strong></span><span>Валовая маржа <strong>{formatMoney(margin)}</strong></span></div>
      <small className="inventory-help">Продажа будет записана в кассовый журнал за сегодня. Сумма не списывается повторно как расход.</small>
    </>:null}
    <Field label={["count","writeoff","voidSale"].includes(type)?"Причина":"Комментарий"}>
      <Textarea name="note" rows="2" maxLength="500" required={["count","writeoff","voidSale"].includes(type)}/>
    </Field>
    {error?<p role="alert" className="inventory-error">{error}</p>:null}
    <div className="inventory-actions"><Button type="button" disabled={saving} onClick={onCancel} variant="secondary">Отмена</Button>
      <Button type="submit" isLoading={saving} variant="primary">{type==="sale"?"Подтвердить оплату":type==="voidSale"?"Отменить продажу":"Сохранить движение"}</Button></div>
  </form>;
}

export default function InventoryPanel({supplies=[],canManageTasks=false,canAdjustInventory=canManageTasks,canManageProductSales=false,canViewProductMargin=false,onAddSupply,onEditSupply,onDeleteSupply,onInventoryMovement}) {
  const {isMobile}=useBreakpoint();
  const [detailId,setDetailId]=useState(null);
  const [onlyCheck,setOnlyCheck]=useState(false);
  const [overviewOpen,setOverviewOpen]=useState(false);
  const [kind,setKind]=useState("all");
  const [query,setQuery]=useState("");
  const [month,setMonth]=useState(()=>getWarsawTodayInput().slice(0,7));
  const [expanded,setExpanded]=useState(null);
  const [action,setAction]=useState(null);
  const [openMenuId,setOpenMenuId]=useState(null);
  const counts=useMemo(()=>({consumable:supplies.filter(i=>inventoryKind(i)==="consumable").length,product:supplies.filter(i=>inventoryKind(i)==="product").length}),[supplies]);
  const margin=useMemo(()=>summarizeInventoryProducts(supplies,month),[supplies,month]);
  const shown=useMemo(()=>supplies.filter(item=>(kind==="all"||inventoryKind(item)===kind)&&String(item.name).toLowerCase().includes(query.trim().toLowerCase()))
    .sort((a,b)=>Number(isSupplyLowStock(b))-Number(isSupplyLowStock(a))||String(a.name).localeCompare(String(b.name))),[supplies,kind,query]);
  const needsCheck=supplies.filter(item=>mobileStockState(item).needsCheck).length;
  const mobileShown=shown.filter(item=>!onlyCheck||mobileStockState(item).needsCheck).sort((a,b)=>Number(mobileStockState(b).needsCheck)-Number(mobileStockState(a).needsCheck)||String(a.name).localeCompare(String(b.name)));
  const visibleItems=isMobile?mobileShown:shown;
  return <section className={isMobile?"inventory-panel nuar-mobile-stock":"panel operations-panel operations-panel-supplies inventory-panel"} aria-label="Склад и продажи">
    {isMobile?<div className="nuar-stock-top">
      <div className="nuar-stock-summary"><strong>{supplies.length}</strong><span>позиций на складе</span></div>
      <Button variant="ghost" className={`nuar-stock-check${onlyCheck?" is-active":""}`} aria-pressed={onlyCheck}
        onClick={()=>{setOnlyCheck(value=>!value);setDetailId(null);setAction(null);setExpanded(null);}}>
        <span className="nuar-stock-check-content"><AppIcon name="info" size="sm"/><span>К проверке</span><strong>{needsCheck}</strong></span>
      </Button>
    </div>:<div className="operations-panel-header">
      <div><AppIcon name="packagePlus" size="md"/><div><h2>Склад и продажи</h2><p>{supplies.length} позиций · {supplies.filter(isSupplyLowStock).length} к проверке</p></div></div>
      {canManageTasks?<Button leftIcon="plus" size="sm" variant="primary" onClick={onAddSupply}>Добавить</Button>:null}
    </div>}
    {isMobile&&canManageTasks?<Button className="nuar-stock-add" leftIcon="plus" variant="primary" onClick={onAddSupply}>Новая позиция</Button>:null}
    <div className="inventory-toolbar">
      <div className="inventory-tabs" role="group" aria-label="Категории склада">
        {[["all","Все",supplies.length],["consumable","Расходники",counts.consumable],["product","Товары",counts.product]].map(([key,label,count])=><button type="button" key={key} aria-pressed={kind===key} className={kind===key?"is-active":""}
          onClick={()=>{setKind(key);setAction(null);if(isMobile){setDetailId(null);setExpanded(null);}}}>{label} <small>{count}</small></button>)}
      </div>
      {isMobile?<div className="nuar-stock-search">
        <AppIcon name="search" size="sm"/><Input type="search" aria-label="Поиск позиции" placeholder="Поиск по названию" value={query} onChange={(e)=>setQuery(e.target.value)}/>
        {query?<IconButton label="Очистить поиск" icon="close" onClick={()=>setQuery("")}/>:null}
      </div>:<Input aria-label="Поиск позиции" placeholder="Поиск по названию" value={query} onChange={(e)=>setQuery(e.target.value)}/>}
    </div>
    {canViewProductMargin&&kind!=="consumable"?<div className="inventory-overview">
      {isMobile?<Button className="nuar-stock-sales-toggle" variant="ghost" aria-expanded={overviewOpen} onClick={()=>setOverviewOpen(value=>!value)}>
        <span className="nuar-stock-sales-content"><span><strong>Продажи товаров</strong><small>{month}</small></span><strong>{formatMoney(margin.revenue)}</strong><AppIcon name={overviewOpen?"chevronUp":"chevronDown"} size="sm"/></span>
      </Button>:null}
      {(!isMobile||overviewOpen)?<>
      <div className="inventory-overview-heading"><strong>{isMobile?"Период":"Продажи товаров"}</strong><Input aria-label="Месяц продаж" type="month" value={month} onChange={e=>setMonth(e.target.value||getWarsawTodayInput().slice(0,7))}/></div>
      <div className="inventory-kpis">
        <div><small>Выручка · {margin.count} опл.</small><strong>{formatMoney(margin.revenue)}</strong></div>
        <div><small>Себестоимость проданного</small><strong>{formatMoney(margin.cost)}</strong></div>
        <div><small>Валовая маржа</small><strong>{formatMoney(margin.margin)}</strong></div>
        <div><small>Остаток товаров по закупке</small><strong>{formatMoney(margin.stockCost)}</strong></div>
      </div>
      <small className="inventory-help">Маржа по сохранённой себестоимости. Закупки и касса учитываются отдельно.</small>
      </>:null}
    </div>:null}
    <div className="inventory-list">
      {visibleItems.map(item=>{
        const product=inventoryKind(item)==="product";
        const history=inventoryMovements(item);
        const voided=voidedSaleIds(history);
        const known=item.stock!==null&&item.stock!==undefined;
        const canMove=canAdjustInventory&&(!product||canManageTasks)&&Boolean(onInventoryMovement);
        const low=isSupplyLowStock(item)&&known;
        const mobileStatus=mobileStockState(item);
        const detailOpen=!isMobile||detailId===item.id;
        return <article className={`inventory-row${isMobile&&detailOpen?" is-detail-open":""}`} key={item.id}>
          {isMobile?<div className="nuar-stock-row-top">
            <button type="button" className="nuar-stock-row-button" aria-expanded={detailOpen} onClick={()=>{setDetailId(detailOpen?null:item.id);setAction(null);setExpanded(null);setOpenMenuId(null);}}>
              <span className="nuar-stock-icon"><AppIcon name={product?"gift":"package"} size="md"/></span>
              <span className="nuar-stock-copy"><strong>{item.name}</strong><small>{product?"Товар":"Расходник"}{product&&canManageTasks&&retailPrice(item)!=null?` · ${formatMoney(retailPrice(item))}`:""}</small></span>
              <span className={`nuar-stock-quantity is-${mobileStatus.status}`}><strong>{getStockLabel(item)}</strong><small>{mobileStatus.label}</small></span>
              <AppIcon name={detailOpen?"chevronUp":"chevronDown"} size="sm"/>
            </button>
          </div>:null}
          {detailOpen?<>
          <div className="inventory-row-head"><div className="inventory-row-title">{!isMobile?<><span className="inventory-kind">{product?"Товар":"Расходник"}</span><strong>{item.name}</strong></>:<span className="inventory-kind">Подробности</span>}
            {item.note?<small>{item.note}</small>:null}</div>
            {canManageTasks?<RowActionsMenu itemId={`stock-${item.id}`} openMenuId={openMenuId} setOpenMenuId={setOpenMenuId}
              extraActions={[{disabled:!item.orderUrl,icon:"external",label:"Заказать",onClick:()=>openSupplyOrderUrl(item.orderUrl)}]}
              onEdit={()=>onEditSupply(item)} onDelete={!history.length&&Number(item.stock||0)===0?()=>onDeleteSupply(item):undefined}/>:null}
          </div>
          <div className="inventory-row-main">
            {isMobile?<div><small>Минимальный запас</small><strong>{item.minStock??"—"} {item.unit||"шт."}</strong></div>:<div><small>В наличии</small><strong className={low?"inventory-low":""}>{getStockLabel(item)}</strong><small>{known?getSupplyStockStatusLabel(getSupplyStockStatus(item))||`Мин. ${item.minStock??0}`:"Нужна инвентаризация"}</small></div>}
            {canManageTasks?<div><small>Закупка / ед.</small><strong>{item.cost==null?"—":formatMoney(item.cost)}</strong></div>:null}
            {product&&canManageTasks?<div><small>Розница / ед.</small><strong>{retailPrice(item)==null?"—":formatMoney(retailPrice(item))}</strong></div>:null}
          </div>
          <div className="inventory-actions">
            {canMove&&known?<Button leftIcon="plus" size="sm" variant="secondary" onClick={()=>setAction({id:item.id,type:"receipt"})}>Приход</Button>:null}
            {canMove&&known&&Number(item.stock)>0?<Button size="sm" variant="secondary" onClick={()=>setAction({id:item.id,type:"writeoff"})}>Списать</Button>:null}
            {canMove?<Button size="sm" variant="secondary" onClick={()=>setAction({id:item.id,type:"count"})}>Пересчёт</Button>:null}
            {product&&canManageProductSales&&known&&Number(item.stock)>0&&retailPrice(item)!=null&&item.cost!=null?<Button size="sm" leftIcon="creditCard" variant="primary" onClick={()=>setAction({id:item.id,type:"sale"})}>Продать</Button>:null}
            {canManageTasks?<Button size="sm" variant="ghost" aria-expanded={expanded===item.id} onClick={()=>setExpanded(expanded===item.id?null:item.id)}>История ({history.length})</Button>:null}
          </div>
          {action?.id===item.id?<MovementForm key={`${item.id}-${action.type}-${action.sale?.id??""}`} item={item} action={action} onSave={onInventoryMovement} onCancel={()=>setAction(null)}/>:null}
          {expanded===item.id?<div className="inventory-history">
            {!history.length?<small>История пока пуста. Старый остаток сохранён без выдуманных движений.</small>:null}
            {[...history].reverse().map(entry=><div className="inventory-history-row" key={entry.id}>
              <div><strong>{types[entry.type]??entry.type}{voided.has(entry.id)?" · отменена":""}</strong><small>{dateLabel(entry.date)} · {entry.unknownBefore?"—":entry.before} → {entry.after} {entry.unit} {entry.note?`· ${entry.note}`:""}</small></div>
              {canViewProductMargin&&Number.isSafeInteger(entry.resultUnitCostCents)?<small>Себестоимость после: {formatMoney(entry.resultUnitCostCents/100)}</small>:null}
              {canViewProductMargin&&Number.isSafeInteger(entry.totalCents)?<div><strong>{formatMoney(entry.totalCents/100)}</strong><small>Маржа {formatMoney((entry.totalCents-entry.costCents)/100)}</small></div>:null}
              {entry.type==="sale"&&!voided.has(entry.id)&&canManageProductSales?<Button variant="ghost" size="sm" onClick={()=>setAction({id:item.id,type:"voidSale",sale:entry})}>Отменить</Button>:null}
            </div>)}
          </div>:null}
          </>:null}
        </article>;
      })}
      {!visibleItems.length?<div className="operations-empty">{query?"Ничего не найдено":isMobile&&onlyCheck?"Нет позиций к проверке":"Нет позиций в этой категории"}</div>:null}
    </div>
  </section>;
}
