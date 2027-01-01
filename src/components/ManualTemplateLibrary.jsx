import {useState,useRef} from "react";
import {Button,Field,Input,Select,Textarea,IconButton} from "./ui/index.js";
import {MobileHeaderContent} from "./MobileAppHeader.jsx";
import {useBreakpoint} from "../hooks/useBreakpoint.js";
import {emptyManualTemplate,MESSAGE_VARIABLES,renderManualTemplate} from "../utils/manualMessageTemplates.js";
import {QUICK_MESSAGE_LANGUAGES} from "../utils/quickClientMessages.js";
import useManualMessageLibrary from "../hooks/useManualMessageLibrary.js";
import "./QuickClientMessage.css";

export function TemplateLanguages({language,onChange,translations}) {
  return <div className="quick-message-languages" role="group" aria-label="Язык сообщения">
    {QUICK_MESSAGE_LANGUAGES.map(item=><Button key={item.code} variant="ghost" size="sm" aria-pressed={language===item.code} onClick={()=>onChange(item.code)}>{item.label}{translations && !translations[item.code] ? <small aria-label="Нет текста" className="template-no-translation"> ·</small> : null}</Button>)}
  </div>;
}

export function ManualTemplateEditor({template,library,onClose,onSaved,context={}}) {
  const [form,setForm]=useState(()=>template || emptyManualTemplate());
  const [lang,setLang]=useState(()=>QUICK_MESSAGE_LANGUAGES.find(item=>template?.translations?.[item.code])?.code || "pl");
  const [saving,setSaving]=useState(false);
  const [error,setError]=useState("");
  const [preview,setPreview]=useState(false);
  const changed=JSON.stringify(form)!==JSON.stringify(template || emptyManualTemplate());
  const ref=useRef(null);
  const update=(key,value)=>setForm(current=>({...current,[key]:value}));
  const text=form.translations[lang] || "";
  const setText=value=>setForm(current=>({...current,translations:{...current.translations,[lang]:value}}));
  const insert=key=>{
    const input=ref.current;
    const start=input?.selectionStart ?? text.length;
    const end=input?.selectionEnd ?? start;
    const token="{"+key+"}";
    setText(text.slice(0,start)+token+text.slice(end));
    requestAnimationFrame(()=>{input?.focus();input?.setSelectionRange(start+token.length,start+token.length);});
  };
  const submit=async next=>{
    setSaving(true);setError("");
    try {const saved=await library.save(next);onSaved?.(saved);}
    catch(err){setError(err.message || "Не удалось сохранить шаблон");}
    finally{setSaving(false);}
  };
  const remove=async()=>{
    if(!window.confirm(`Удалить шаблон «${form.name}»? Это не удалит историю сообщений.`))return;
    setSaving(true);setError("");
    try{await library.remove(form);onSaved?.(null);}
    catch(err){setError(err.message || "Не удалось удалить шаблон");}
    finally{setSaving(false);}
  };
  const previewContext=context.client ? context : {client:{name:"Anna Kowalska"},appointment:{kind:"visit",date:"2099-12-31",time:"14:30",service:"Masaż relaksacyjny",master:"Oksana",duration:90,amount:280,status:"confirmed"},settings:context.settings};
  const shown=renderManualTemplate({template:{...form,archived:false},language:lang,...previewContext});
  return <div className="manual-template-editor">
    <div className="template-editor-heading"><IconButton icon="chevronLeft" label="Назад к шаблонам" onClick={()=>{if(!changed||window.confirm("Выйти без сохранения изменений?"))onClose();}}/><h3>{template?"Редактировать шаблон":"Новый шаблон"}</h3></div>
    <Field label="Название"><Input value={form.name} placeholder="Например, напоминание" onChange={event=>update("name",event.target.value)}/></Field>
    <TemplateLanguages language={lang} onChange={setLang} translations={form.translations}/>
    <Field label="Текст шаблона"><Textarea ref={ref} value={text} rows={6} onChange={event=>setText(event.target.value)} placeholder="Введите текст или добавьте переменные…"/></Field>
    <details className="template-variable-details"><summary>Вставить данные клиента и визита</summary>
      <div className="template-variable-chips">{MESSAGE_VARIABLES.map(([key,label])=><Button key={key} size="sm" variant="secondary" onClick={()=>insert(key)}>{label}</Button>)}</div>
    </details>
    <button className="template-link" type="button" onClick={()=>setPreview(v=>!v)}>{preview?"Скрыть предпросмотр":"Посмотреть предпросмотр"}</button>
    {preview&&<div className="template-preview"><small>{context.client?"Для текущего клиента":"Пример с тестовыми данными"}</small><p>{shown.text || shown.reason}</p>{shown.missing.length>0&&<small>Не заполнено: {shown.missing.join(", ")}</small>}</div>}
    <label className="template-check"><input type="checkbox" checked={form.pinned} onChange={e=>update("pinned",e.target.checked)}/> Закрепить в быстрых шаблонах</label>
    <Field label="Когда доступен"><Select value={form.scope} onChange={e=>update("scope",e.target.value)}><option value="any">Для любого сообщения</option><option value="upcoming">Только предстоящий визит</option></Select></Field>
    {error&&<p role="alert" className="quick-message-note">{error}</p>}
    <Button variant="primary" fullWidth disabled={saving||!form.name.trim()||!Object.values(form.translations).some(t=>t.trim())} onClick={()=>submit(form)}>{saving?"Сохранение…":"Сохранить шаблон"}</Button>
    {template&&<div className="template-editor-actions"><Button variant="ghost" disabled={saving} onClick={()=>submit({...form,archived:!form.archived,pinned:form.archived?form.pinned:false})}>{form.archived?"Восстановить":"В архив"}</Button><Button variant="danger" disabled={saving} onClick={remove}>Удалить</Button></div>}
  </div>;
}

export function ManualTemplateList({library,onSelect,onEdit,onCreate,selecting=false}) {
  const [query,setQuery]=useState("");
  const [archive,setArchive]=useState(false);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const pin=async template=>{setBusy(true);setError("");try{await library.save({...template,pinned:!template.pinned});}catch(err){setError(err.message||"Не удалось изменить закрепление");}finally{setBusy(false);}};
  const visible=library.templates.filter(template=>(selecting?!template.archived:template.archived===archive)&&[template.name,...Object.values(template.translations)].some(value=>String(value).toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())));
  return <div className="manual-template-list">
    <div className="template-list-toolbar"><Input value={query} onChange={e=>setQuery(e.target.value)} placeholder="Найти шаблон" aria-label="Найти шаблон"/><Button variant="primary" leftIcon="plus" disabled={library.loading||Boolean(library.error)} onClick={onCreate}>Новый</Button></div>
    {!selecting&&<div className="template-list-filters"><Button variant={!archive?"secondary":"ghost"} size="sm" onClick={()=>setArchive(false)} aria-pressed={!archive}>Активные</Button><Button variant={archive?"secondary":"ghost"} size="sm" onClick={()=>setArchive(true)} aria-pressed={archive}>Архив</Button></div>}
    {error&&<p role="alert">{error}</p>}
    {library.loading?<p role="status">Загружаем шаблоны…</p>:library.error?<div role="alert"><p>{library.error}</p><Button onClick={library.reload}>Повторить</Button></div>:
      visible.length===0?<p className="quick-message-note">{query?"Ничего не найдено":"Нет шаблонов. Добавьте новый."}</p>:
      visible.map(template=><div key={template.id} className="template-library-row">
        <button type="button" className="template-row-main" onClick={()=>selecting?onSelect(template):onEdit(template)}>
          <strong>{template.name}</strong><small>{QUICK_MESSAGE_LANGUAGES.filter(l=>template.translations[l.code]).map(l=>l.label).join(" · ")}{template.pinned?" · Закреплён":""}</small>
        </button>
        {selecting&&<IconButton icon="edit" label={`Редактировать: ${template.name}`} onClick={()=>onEdit(template)}/>}
        {!selecting&&!archive&&<IconButton icon="star" variant="ghost" className="template-pin-button" disabled={busy} label={`${template.pinned?"Открепить":"Закрепить"}: ${template.name}`} aria-pressed={template.pinned} onClick={()=>pin(template)}/>}
        {!selecting&&<IconButton icon="chevronRight" label={`Редактировать: ${template.name}`} onClick={()=>onEdit(template)}/>}
      </div>)}
  </div>;
}

export default function ManualTemplateLibrary({setMessageTemplates,api,settings,preferredClientId,onCompose,onEditAutomation}) {
  const library=useManualMessageLibrary({setMessageTemplates,api});
  const [editing,setEditing]=useState(null);
  const {isMobile}=useBreakpoint();
  return <section className="quick-message-page" aria-label="Библиотека шаблонов">
    {isMobile?<MobileHeaderContent title="Шаблоны"/>:<h1>Шаблоны</h1>}
    {editing ? <ManualTemplateEditor key={editing.id||"new"} template={editing.id?editing:null} library={library} context={{settings}} onClose={()=>setEditing(null)} onSaved={()=>setEditing(null)}/> : <>
      {onCompose&&<Button variant="secondary" fullWidth leftIcon="message" onClick={()=>onCompose(preferredClientId)}>Написать клиенту</Button>}
      <ManualTemplateList library={library} onCreate={()=>setEditing(emptyManualTemplate())} onEdit={setEditing}/>
      {library.automaticTemplates.length>0&&onEditAutomation&&<details className="template-automatic-section"><summary>Автоматические сообщения · {library.automaticTemplates.length}</summary><p className="quick-message-note">Отдельные сценарии автоматизации, не быстрые шаблоны.</p>{library.automaticTemplates.map(item=><div key={item.id} className="template-library-row"><button type="button" className="template-row-main" onClick={()=>onEditAutomation(item)}><strong>{item.name}</strong><small>{item.language}</small></button><IconButton icon="edit" label={`Редактировать автоматический: ${item.name}`} onClick={()=>onEditAutomation(item)}/></div>)}<Button variant="ghost" onClick={library.reload}>Обновить список</Button></details>}
    </>}
  </section>;
}
