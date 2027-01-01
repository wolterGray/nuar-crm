import {useMemo, useRef, useState} from "react";
import MobileSheet from "./MobileSheet.jsx";
import {Button, Field, Input, Select, Textarea, IconButton} from "./ui/index.js";
import {MobileHeaderContent} from "./MobileAppHeader.jsx";
import {useBreakpoint} from "../hooks/useBreakpoint.js";
import {formatAppDate} from "../utils/dateUtils.js";
import {appointmentBelongsToClient, getQuickMessageAppointments, getQuickMessagePhone, quickMessageLanguage, quickServiceLabel, resolveQuickMessageName} from "../utils/quickClientMessages.js";
import {emptyManualTemplate,renderManualTemplate,hasUnresolvedTemplateTokens} from "../utils/manualMessageTemplates.js";
import useManualMessageLibrary from "../hooks/useManualMessageLibrary.js";
import {ManualTemplateEditor,ManualTemplateList,TemplateLanguages} from "./ManualTemplateLibrary.jsx";
import "./QuickClientMessage.css";

function MessageEditor({client, appointment, settings, services, onAdvanced, library, libraryEnabled, reactivation = false, onRecordContact}) {
  const [language,setLanguage] = useState(() => quickMessageLanguage(client));
  const [templateId,setTemplateId] = useState(reactivation ? "custom" : null);
  const [view,setView] = useState("compose");
  const [showMorePinned,setShowMorePinned]=useState(false);
  const [editing,setEditing] = useState(null);
  const [drafts,setDrafts] = useState({});
  const [name,setName] = useState(() => resolveQuickMessageName(client));
  const [feedback,setFeedback] = useState("");
  const [contactStatus,setContactStatus] = useState("idle");
  const [contactError,setContactError] = useState("");
  const contactAttempt = useRef(null);
  const contactBusy = useRef(false);
  const markContact = async () => {
    if (!client?.id || !onRecordContact || contactBusy.current || contactStatus === "saved") return;
    if (!contactAttempt.current) contactAttempt.current = {
      key: globalThis.crypto?.randomUUID?.() || `contact-${Date.now()}-${Math.random().toString(36).slice(2)}`,
      entry: {clientId:Number(client.id),clientName:client.name,channel:"Вручную",templateName:"Контакт по возврату",status:"contacted"}
    };
    contactBusy.current = true;
    setContactError("");
    setContactStatus("saving");
    try {
      await onRecordContact(contactAttempt.current.entry,contactAttempt.current.key);
      setContactStatus("saved");
    } catch (error) {
      setContactError(error?.message || "Не удалось записать контакт");
      setContactStatus("idle");
    } finally {contactBusy.current = false;}
  };
  const templates=library.templates.filter(template=>!template.archived);
  const pinnedAll=templates.filter(template=>template.pinned);
  const pinned=showMorePinned?pinnedAll:pinnedAll.slice(0,4);
  const selected=templateId===null ? (appointment ? pinned[0] : pinned.find(item=>item.scope!=="upcoming")) || null : templates.find(template=>String(template.id)===String(templateId)) || null;
  const context={client,appointment,settings,services,messageName:name};
  const {text,reason,missing}=renderManualTemplate({template:selected,language,...context});
  const draftKey=language+":"+(selected?.id||"custom")+":"+(selected?.updatedAt||"");
  const body=drafts[draftKey] ?? text;
  const canSend=Boolean(body.trim()&&!hasUnresolvedTemplateTokens(body)&&!library.loading&&!(selected&&reason&&drafts[draftKey]==null));
  const phone = getQuickMessagePhone(client);
  const whatsappPhone = phone.startsWith("+") ? phone.slice(1) : phone.startsWith("00") ? phone.slice(2) : /^48\d{9}$/.test(phone) ? phone : "";
  const telegramUsername=String(client?.telegram||"").trim().replace(/^@/,"");
  const telegramTarget=/^[A-Za-z0-9_]{5,32}$/.test(telegramUsername) ? telegramUsername : whatsappPhone ? "+"+whatsappPhone : "";
  const reset = () => setFeedback("");
  const choose=template=>{setTemplateId(template?.id ?? "custom");setView("compose");reset();};
  const edit=template=>{setEditing(template);setView("edit");};
  const copy = async () => {
    if(!canSend)return;
    try {await navigator.clipboard.writeText(body);setFeedback("Скопировано. Сообщение ещё не отправлено.");}
    catch {setFeedback("Не удалось скопировать. Выделите текст вручную.");}
  };
  const openTelegram = async () => {
    if (!telegramTarget || !canSend) return;
    try {
      const copying = navigator.clipboard.writeText(body);
      window.open(`https://t.me/${telegramTarget}`,"_blank","noopener,noreferrer");
      await copying;
      setFeedback("Текст скопирован. Вставьте его в Telegram и отправьте вручную.");
    } catch {setFeedback("Не удалось скопировать. Выделите текст вручную.");}
  };
  const open = channel => {
    if (!phone || !canSend) return;
    if (channel === "sms") {
      const separator = /iPhone|iPad|iPod/.test(navigator.userAgent) ? "&" : "?";
      window.location.href = `sms:${phone}${separator}body=${encodeURIComponent(body)}`;
    } else if(whatsappPhone) {
      window.open(`https://wa.me/${whatsappPhone}?text=${encodeURIComponent(body)}`,"_blank","noopener,noreferrer");
    }
    setFeedback("Открыт черновик. Отправьте сообщение в приложении.");
  };
  if(view==="edit")return <ManualTemplateEditor key={editing?.id||"new"} template={editing?.id?editing:null} library={library} context={context} onClose={()=>setView("list")} onSaved={saved=>{choose(saved);if(saved?.archived)setTemplateId("custom");}}/>;
  if(view==="list")return <div className="quick-message-editor">
    <Button variant="ghost" leftIcon="chevronLeft" onClick={()=>setView("compose")}>К сообщению</Button>
    <ManualTemplateList library={library} selecting onSelect={choose} onEdit={edit} onCreate={()=>edit(emptyManualTemplate())}/>
  </div>;
  return <div className="quick-message-editor">
    {reactivation && <p className="quick-message-note">Проверьте разрешение на контакт и историю общения. Сообщение не отправляется автоматически.</p>}
    {libraryEnabled && <>
    <TemplateLanguages language={language} onChange={code=>{setLanguage(code);reset();}} translations={selected?.translations}/>
    <div className="quick-template-heading"><strong>Шаблоны</strong><div><Button size="sm" variant="ghost" onClick={()=>setView("list")}>Все →</Button><IconButton icon="plus" label="Новый шаблон" disabled={library.loading||Boolean(library.error)} onClick={()=>edit(emptyManualTemplate())}/>{selected&&<IconButton icon="edit" label="Редактировать шаблон" onClick={()=>edit(selected)}/>}</div></div>
    {library.loading?<p role="status">Загружаем шаблоны…</p>:library.error?<div role="alert"><p>{library.error}</p><Button onClick={library.reload}>Повторить</Button></div>:
      pinned.length>0?<div className="quick-message-presets" role="group" aria-label="Закреплённые шаблоны">
        {pinned.map(item=><Button key={item.id} variant="secondary" aria-pressed={selected?.id===item.id} onClick={()=>choose(item)}>{item.name}</Button>)}
      </div>:<p className="quick-message-note">Нет закреплённых шаблонов. Выберите или создайте шаблон в библиотеке.</p>}
    {pinnedAll.length>4&&<Button variant="ghost" size="sm" onClick={()=>setShowMorePinned(v=>!v)}>{showMorePinned?"Свернуть закреплённые":`Ещё ${pinnedAll.length-4} закреплённых`}</Button>}
    {selected&&!pinned.some(item=>item.id===selected.id)&&<div className="quick-template-selected"><span>Выбран: {selected.name}</span></div>}
    {!selected&&templateId!=="custom"&&!library.loading&&!library.error&&<Button variant="secondary" size="sm" leftIcon="plus" onClick={()=>edit(emptyManualTemplate())}>Создать шаблон</Button>}
    <Button variant="ghost" size="sm" aria-pressed={templateId==="custom"} onClick={()=>choose(null)}>Свой текст</Button>
    </>}
    {selected && reason && <p role="status" className="quick-message-note">{reason}</p>}
    {missing.length>0&&hasUnresolvedTemplateTokens(body)&&<p role="status" className="quick-message-note">Заполните данные: {missing.join(", ")}.</p>}
    {client && <details className="quick-message-salutation"><summary>Обращение: <strong>{name || "без имени"}</strong></summary><Field label="Изменить для этого сообщения"><Input value={name} onChange={event=>{setName(event.target.value);setDrafts({});reset();}} placeholder="Без имени"/></Field></details>}
    <Field label="Сообщение"><Textarea value={body} rows={7} onChange={event=>{setDrafts(current=>({...current,[draftKey]:event.target.value}));setFeedback("");}} placeholder="Напишите сообщение…"/></Field>
    <div className="quick-message-actions">
      <Button variant="primary" leftIcon="copy" disabled={!canSend} onClick={copy}>Скопировать</Button>
      <Button variant="secondary" disabled={!phone || !canSend} onClick={()=>open("sms")}>SMS</Button>
      <Button variant="secondary" disabled={!whatsappPhone || !canSend} title={!whatsappPhone ? "Для WhatsApp нужен номер с кодом страны" : undefined} onClick={()=>open("whatsapp")}>WhatsApp</Button>
    </div>
    {telegramTarget && <Button className="quick-telegram-action" size="sm" variant="ghost" disabled={!canSend} onClick={openTelegram}>Скопировать и открыть Telegram</Button>}
    <p className="quick-message-note" role="status">{feedback || "Предпросмотр. Ничего не отправляется автоматически."}</p>
    {reactivation && onRecordContact && <div className="quick-contact-record">
      <Button variant="secondary" size="sm" disabled={contactStatus==="saving"||contactStatus==="saved"} onClick={markContact}>{contactStatus==="saved"?"Контакт отмечен":contactStatus==="saving"?"Сохраняем…":"Я связался с клиентом"}</Button>
      <p className="quick-message-note">Отметьте только после фактического контакта. Это запись в истории, не отправка сообщения.</p>
      {contactError && <p role="alert">{contactError}</p>}
    </div>}
    {onAdvanced && <Button variant="ghost" size="sm" onClick={onAdvanced}>Библиотека шаблонов →</Button>}
  </div>;
}

export default function QuickClientMessage({clients=[],calendarEntries=[],settings={},services=[],preferredClientId="",appointmentId="",onClose,onAdvanced,setMessageTemplates,api,libraryEnabled=true,reactivation=false,onRecordContact}) {
  const {isMobile}=useBreakpoint();
  const library=useManualMessageLibrary({setMessageTemplates,api,enabled:libraryEnabled});
  const [clientId,setClientId] = useState(String(preferredClientId || ""));
  const [query,setQuery] = useState("");
  const [selectedId,setSelectedId] = useState(String(appointmentId || ""));
  const client=clients.find(c=>String(c.id)===clientId) || null;
  const matches=useMemo(()=>query.trim() ? clients.filter(c=>[c.name,c.phone].some(v=>String(v||"").toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()))).slice(0,8):[],[query,clients]);
  const upcoming=getQuickMessageAppointments(client,calendarEntries,clients);
  const explicit=appointmentId ? calendarEntries.find(entry=>String(entry.id)===String(appointmentId) && appointmentBelongsToClient(entry,client,clients)) : null;
  const appointment=appointmentId ? explicit : selectedId==="none" ? null : upcoming.find(entry=>String(entry.id)===selectedId) || (upcoming.length===1 ? upcoming[0] : null);
  const appointmentLabel=entry=>`${formatAppDate(entry.date)} · ${entry.time || entry.startTime} · ${quickServiceLabel(entry,services) || "Массаж"}`;
  const visitPicker = !appointmentId && upcoming.length>0 && <Field label="Визит (необязательно)">
    <Select value={selectedId==="none"?"none":String(appointment?.id||"none")} onChange={event=>setSelectedId(event.target.value)}>
      <option value="none">Без визита</option>{upcoming.map(entry=><option key={entry.id} value={entry.id}>{appointmentLabel(entry)}</option>)}
    </Select>
  </Field>;
  const target = client && <div className="quick-message-target"><strong>{client.name}</strong><span>{appointment ? appointmentLabel(appointment) : "Без выбранного визита"}{client.phone ? ` · ${client.phone}` : ""}</span></div>;
  const content=<div className="quick-message-content">
    {onClose ? <>{target || <p role="status">Клиент недоступен.</p>}{visitPicker}</> : <>
      <Field label="Клиент"><Input value={query} onChange={event=>setQuery(event.target.value)} placeholder="Имя или телефон"/></Field>
      {matches.length>0 && <div className="quick-message-results">{matches.map(item=><Button key={item.id} variant="ghost" onClick={()=>{setClientId(String(item.id));setSelectedId("");setQuery("");}}>{item.name} {item.phone ? ` · ${item.phone}` : ""}</Button>)}</div>}
      {target}{visitPicker}
    </>}
    {(!onClose || (client && (!appointmentId || appointment))) ? <MessageEditor key={JSON.stringify([client?.id,client?.messageLanguage,client?.messageName,client?.name,appointment?.id,appointment?.date,appointment?.time,appointment?.status])} client={client} appointment={appointment} settings={settings} services={services} library={library} libraryEnabled={libraryEnabled} reactivation={reactivation} onRecordContact={onRecordContact} onAdvanced={onAdvanced ? ()=>onAdvanced(clientId) : undefined}/> : <p role="status">Запись изменилась или недоступна. Закройте окно и откройте нужный визит заново.</p>}
  </div>;
  if(onClose) return <MobileSheet isOpen title="Написать клиенту" labelledBy="quick-message-title" className="quick-message-sheet" onClose={onClose}>{content}</MobileSheet>;
  return <section className="quick-message-page" aria-label="Сообщения клиентам">{isMobile?<MobileHeaderContent title="Шаблоны"/>:<h1>Шаблоны</h1>}{content}</section>;
}
