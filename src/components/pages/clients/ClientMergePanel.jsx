import {useEffect, useRef, useState} from "react";
import Button from "../../ui/Button.jsx";
import Select from "../../ui/Select.jsx";
import {fetchClientMergePreview,mergeClients} from "../../../api/clients.js";

const fields = {
  name:"Имя",messageName:"Имя для SMS",phone:"Телефон",email:"Email",birthday:"Дата рождения",
  instagram:"Instagram",telegram:"Telegram",source:"Источник",messageLanguage:"Язык SMS",
  preference:"Предпочтение",status:"Статус",tags:"Теги",note:"Заметки",
};
const valueText = value => String(value ?? "").trim() || "—";

export default function ClientMergePanel({group,onBack,onComplete,previewRequest=fetchClientMergePreview,mergeRequest=mergeClients}) {
  const [targetId,setTargetId] = useState(String(group.clients[0].id));
  const [sourceId,setSourceId] = useState(String(group.clients[1].id));
  const [preview,setPreview] = useState(null);
  const [error,setError] = useState("");
  const [confirmed,setConfirmed] = useState(false);
  const [loading,setLoading] = useState(true);
  const [busy,setBusy] = useState(false);
  const [retry,setRetry] = useState(0);
  const lock=useRef(false);
  useEffect(()=>{
    let current=true;
    async function load() {
      setLoading(true);setPreview(null);setError("");setConfirmed(false);
      try {
        const response=await previewRequest(targetId,sourceId);
        if(current) setPreview(response.data);
      } catch(err) {
        if(current) setError(err.message || "Не удалось сравнить карточки");
      } finally {
        if(current) setLoading(false);
      }
    }
    load();
    return ()=>{current=false;};
  },[targetId,sourceId,retry,previewRequest]);

  const choose=(isTarget,id)=>{
    if (busy) return;
    if (isTarget) {
      if(id===sourceId) setSourceId(targetId);
      setTargetId(id);
    } else {
      if(id===targetId) setTargetId(sourceId);
      setSourceId(id);
    }
    setConfirmed(false);setPreview(null);setError("");
  };
  const submit=async()=>{
    if(lock.current || !confirmed || !preview || preview.blockers.length) return;
    lock.current=true;setBusy(true);setError("");
    try {
      await mergeRequest(preview);
      onComplete?.();
    } catch(err) {
      setError(err.message || "Объединение не выполнено");
      setConfirmed(false);setBusy(false);lock.current=false;
    }
  };
  return <section aria-label="Сравнение клиентских карточек" className="client-merge-panel">
    <div className="client-merge-intro">
      <Button variant="ghost" size="sm" onClick={onBack} disabled={busy}>← К списку совпадений</Button>
      <p>Проверьте, что это один человек. Совпадающие имя или телефон сами по себе этого не доказывают.</p>
    </div>
    <div className="client-merge-choice">
      <label>Основная карточка<Select aria-label="Основная карточка" value={targetId} onChange={e=>choose(true,e.target.value)} disabled={busy}>
        {group.clients.map(c=><option key={c.id} value={c.id}>{c.name} · №{c.id}</option>)}
      </Select></label>
      <label>Объединить с основной<Select aria-label="Вторая карточка" value={sourceId} onChange={e=>choose(false,e.target.value)} disabled={busy}>
        {group.clients.map(c=><option key={c.id} value={c.id}>{c.name} · №{c.id}</option>)}
      </Select></label>
    </div>
    {loading && <p role="status">Проверяем связанные записи…</p>}
    {error && <div role="alert" className="client-merge-warning">{error}<Button size="sm" variant="subtle" disabled={busy} onClick={()=>setRetry(x=>x+1)}>Проверить заново</Button></div>}
    {preview && <div className="client-merge-details">
      <div className="client-merge-section">
        <h3>Что останется в карточке</h3>
        <p>Основные значения остаются; пустые поля заполнятся из второй. Обе заметки и теги сохранятся. Различающиеся исходные значения будут в журнале действий владельца.</p>
        <div className="client-merge-grid" aria-label="Сравнение полей">
          <div className="client-merge-colheads"><span>Поле</span><strong>Основная</strong><strong>Вторая</strong></div>
          {Object.entries(fields).filter(([field])=>field==='name'||preview.target[field]||preview.source[field]).map(([field,label])=>{
            const conflict=preview.conflicts.includes(field);
            return <div key={field} className={`client-merge-row ${conflict?"is-conflict":""}`}>
              <span>{label}{conflict&&<small>Различаются</small>}</span>
              <span>{valueText(preview.target[field])}</span><span>{valueText(preview.source[field])}</span>
              {valueText(preview.merged[field])!==valueText(preview.target[field])&&<small className="client-merge-final">После: {valueText(preview.merged[field])}</small>}
            </div>;
          })}
        </div>
      </div>
      <div className="client-merge-section">
        <h3>Связанные записи</h3>
        <div className="client-merge-grid">
          <div className="client-merge-colheads"><span>Раздел</span><strong>Основная</strong><strong>Вторая</strong></div>
          {preview.counts.filter(c=>c.target||c.source).map(c=><div className="client-merge-row" key={c.label}><span>{c.label}</span><strong>{c.target}</strong><strong>{c.source}</strong></div>)}
        </div>
        <p>Визиты, оплаты, остатки абонементов и сертификатов не пересчитываются. Сохраняются связи и история.</p>
      </div>
      {preview.blockers.length>0?<div role="alert" className="client-merge-warning"><strong>Объединение пока недоступно</strong><ul>{preview.blockers.map(b=><li key={b}>{b}</li>)}</ul></div>:
       <label className="client-merge-confirm"><input type="checkbox" checked={confirmed} disabled={busy} onChange={e=>setConfirmed(e.target.checked)}/> <span>Подтверждаю, что это один человек. Второй профиль исчезнет из списка; записи перейдут в основную карточку. Исходные данные сохранятся в журнале.</span></label>}
      <Button variant="primary" fullWidth disabled={!confirmed||!!preview.blockers.length||!!error||loading} isLoading={busy} onClick={submit}>Объединить карточки</Button>
    </div>}
  </section>;
}
