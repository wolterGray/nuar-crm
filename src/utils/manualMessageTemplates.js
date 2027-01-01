import {MESSAGE_TEMPLATE_PURPOSES} from "./messageTemplates.js";
import {QUICK_MESSAGE_LANGUAGES, quickMessageContext, canPrepareAppointmentMessage} from "./quickClientMessages.js";

export const MESSAGE_VARIABLES = [
  ["greeting","Приветствие"],["client_name","Имя"],["appointment_day","Сегодня / завтра"],["appointment_date","Дата"],["appointment_time","Время"],["service_name","Услуга"],["master_name","Мастер"],["duration","Минуты"],["price","Цена"],["studio_address","Адрес"],["studio_name","Студия"],["review_url","Ссылка на отзыв"],
];

const aliases={name:"client_name",date:"appointment_date",time:"appointment_time",service:"service_name",master:"master_name",address:"studio_address",studio:"studio_name",reviewUrl:"review_url"};
const blank=()=>Object.fromEntries(QUICK_MESSAGE_LANGUAGES.map(({code})=>[code,""]));
const asObject=v=>v && typeof v==="object"&&!Array.isArray(v)?v:{};
export function normalizeManualTemplate(record) {
  if (!record || !Number.isInteger(Number(record.id)) || Number(record.id)<=0) return null;
  // Automated messages have their own rules and never get turned into manual or pinned templates.
  if (record.purpose && record.purpose!=="general" && Object.hasOwn(MESSAGE_TEMPLATE_PURPOSES,record.purpose)) return null;

  const payload=asObject(record.payload);
  const nested=asObject(payload.payload);
  const translations={...blank()};
  const stored=asObject(record.translations || payload.translations || nested.translations);
  for(const {code,name} of QUICK_MESSAGE_LANGUAGES) translations[code]=String(stored[code] ?? (record.language===name ? record.body || "" : "")).trim();
  if (!Object.values(translations).some(Boolean)&&record.body) translations.pl=String(record.body).trim();
  return {...record, id:Number(record.id),translations,archived:Boolean(payload.archived ?? record.archived ?? nested.archived),pinned:Boolean(payload.pinned ?? record.pinned ?? nested.pinned),order:Number(payload.order ?? record.order ?? nested.order ?? 100),scope:payload.scope || record.scope || nested.scope || "any",category:payload.category || record.category || nested.category || "other"};
}
export const manualTemplateList=records=>(records||[]).map(normalizeManualTemplate).filter(Boolean).sort((a,b)=>(Number(b.pinned)-Number(a.pinned))||a.order-b.order||String(a.name).localeCompare(String(b.name),"ru"));
export const emptyManualTemplate=()=>({name:"",translations:blank(),pinned:false,archived:false,scope:"any",purpose:"general",order:100,channel:"SMS"});

export function templateMutationData(template) {
  const translations=Object.fromEntries(QUICK_MESSAGE_LANGUAGES.map(({code})=>[code,String(template.translations?.[code] || "").trim()]));
  const lang=QUICK_MESSAGE_LANGUAGES.find(({code})=>translations[code]);
  const data={name:String(template.name || "").trim(),channel:template.channel || "SMS",language:lang?.name || "Польский",body:lang?translations[lang.code]:"",audience:template.audience || "Все",purpose:template.purpose || "general",subject:template.subject || "",
    translations,pinned:Boolean(template.pinned),archived:Boolean(template.archived),scope:template.scope==="upcoming"?"upcoming":"any",order:Number.isFinite(template.order)?template.order:100,category:template.category || "other"};
  if(template.updatedAt) data.updatedAt=template.updatedAt;
  // Preserve unknown existing flat payload metadata without recursively storing payload in itself.
  const existing=asObject(template.payload);
  const {payload:discard, ...metadata}=existing;
  void discard;
  const {id:discardId, createdAt:discardCreated, ...safeMetadata}=metadata;
  void discardId;void discardCreated;
  return {...safeMetadata,...data};
}

export function renderManualTemplate({template,language,client,appointment,settings,services,messageName,now=new Date()}) {
  if (!template || template.archived) return {text:"",missing:[],reason:""};
  const body=template.translations?.[language] || "";
  if(!body) return {text:"",missing:[],reason:"Нет текста на этом языке. Выберите другой язык или добавьте перевод."};
  if(template.scope==="upcoming"&&!canPrepareAppointmentMessage(appointment,now)) return {text:"",missing:[],reason:"Этот шаблон предназначен для предстоящего визита."};
  const context=quickMessageContext({language,client,appointment,settings,services,messageName,now});
  const missing=[];
  const text=body.replace(/\{([a-zA-Z0-9_]+)\}/g,(token,key)=>{
    const actual=aliases[key]||key;
    const value=context[actual];
    if(value===undefined||value===null||String(value).trim()===""){
      missing.push(actual);return token;
    }
    return String(value);
  });
  return {text,missing:[...new Set(missing)],reason:""};
}
export const hasUnresolvedTemplateTokens=text=>/\{[a-zA-Z0-9_]+\}/.test(String(text||""));

export function invalidTemplateVariables(translations={}) {
  const valid=new Set(MESSAGE_VARIABLES.map(([key])=>key));
  return [...new Set(Object.values(translations).flatMap(body=>Array.from(String(body||"").matchAll(/\{([a-zA-Z0-9_]+)\}/g),match=>match[1])).filter(key=>!valid.has(aliases[key]||key)))];
}
