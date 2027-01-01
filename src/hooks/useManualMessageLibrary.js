import {useEffect,useState} from "react";
import {MESSAGE_TEMPLATE_PURPOSES} from "../utils/messageTemplates.js";
import {createMessageTemplate,deleteMessageTemplate,fetchMessageTemplates,updateMessageTemplate} from "../api/operations.js";
import {manualTemplateList,templateMutationData,invalidTemplateVariables} from "../utils/manualMessageTemplates.js";

export const messageLibraryApi={read:fetchMessageTemplates,create:createMessageTemplate,update:updateMessageTemplate,remove:deleteMessageTemplate};
export default function useManualMessageLibrary({setMessageTemplates,api=messageLibraryApi,enabled=true}={}) {
  const [records,setRecords]=useState([]);
  const [loading,setLoading]=useState(enabled);
  const [error,setError]=useState("");
  const [attempt,setAttempt]=useState(0);
  useEffect(()=>{
    if (!enabled) return;
    let active=true;
    api.read().then(response=>{
      if(!active)return;
      if(!Array.isArray(response?.data))throw Error("Некорректный ответ библиотеки");
      setRecords(response.data);setMessageTemplates?.(response.data);setError("");setLoading(false);
    }).catch(err=>{if(active){setError(err.message||"Не удалось загрузить шаблоны");setLoading(false);}});
    return ()=>{active=false;};
  },[api,attempt,setMessageTemplates,enabled]);
  const reload=()=>{setLoading(true);setError("");setAttempt(n=>n+1);};
  const save=async template=>{
    if (!enabled) throw Error("Библиотека недоступна");
    const data=templateMutationData(template);
    if(!data.name || !data.body)throw Error("Укажите название и текст хотя бы на одном языке");
    const invalid=invalidTemplateVariables(data.translations);
    if(invalid.length)throw Error("Неизвестные переменные: "+invalid.join(", "));
    if (template.id && !template.updatedAt) throw Error("Обновите список перед изменением шаблона");
    const result=template.id?await api.update(template.id,data):await api.create(data);
    const saved=result?.data;
    if(!saved || !Number.isInteger(Number(saved.id)))throw Error("Сервер не подтвердил сохранение");
    const apply=old=>old.some(item=>String(item.id)===String(saved.id))?old.map(item=>String(item.id)===String(saved.id)?saved:item):[...old,saved];
    setRecords(apply);setMessageTemplates?.(apply);
    return saved;
  };
  const remove=async template=>{
    if (!enabled) throw Error("Библиотека недоступна");
    if(!template.id||!template.updatedAt)throw Error("Обновите список перед удалением шаблона");
    await api.remove(template.id,template.updatedAt);
    const apply=old=>old.filter(item=>String(item.id)!==String(template.id));
    setRecords(apply);setMessageTemplates?.(apply);
  };
  return {templates:enabled ? manualTemplateList(records) : [],automaticTemplates:records.filter(record=>record.purpose && record.purpose!=="general" && Object.hasOwn(MESSAGE_TEMPLATE_PURPOSES,record.purpose)),loading:enabled && loading,error:enabled ? error : "",reload,save,remove};
}
