import {useState,useRef} from 'react';
import {Button, Input, Select} from './ui/index.js';
import {formatMoney,toDisplayDate} from '../utils/formatters.jsx';
import {getEntryMasters} from '../utils/parallelVisits.js';
import {findClientById,findClientByName,matchesClientRecord} from '../utils/clientLinks.js';
import {isRedeemableClientPackage} from '../utils/clientPackages.js';
import {getActiveCertificatesForClient} from '../utils/certificates.js';
import {agreedVisitAmount,buildCompletionPayment,COMPLETION_METHODS} from '../utils/visitCompletion.js';
import '../styles/visit-completion.css';

export default function VisitCompletionForm({entry,clients,clientPackages,certificates,onSubmit,canViewStandbyCompensation=false}) {
  let agreed=0, priceError='';
  try {agreed=agreedVisitAmount(entry);} catch(error) {priceError=error.message;}
  const [values,setValues]=useState(()=>({method:'',paidAmount:String(entry.paidAmount!==undefined&&entry.paidAmount!==null&&String(entry.paidAmount).trim()!==''?entry.paidAmount:agreed),cashAmount:String(entry.cashAmount??''),cardAmount:String(entry.cardAmount??''),tip:String(entry.tip||''),extra:String(entry.extra||''),packageId:entry.packageUsageId??'',certificateId:entry.certificateUsageId??''}));
  const [error,setError]=useState('');const [busy,setBusy]=useState(false);const pending=useRef(false);
  const client=entry.clientId?findClientById(clients,entry.clientId):findClientByName(clients,entry.client);
  const packages=client?clientPackages.filter(item=>matchesClientRecord(item,clients,client)&&isRedeemableClientPackage(item,entry.date)):[];
  const activeCerts=client?getActiveCertificatesForClient(certificates,clients,client,entry.date):[];
  const update=(key,v)=>{setValues(current=>({...current,[key]:v}));setError('');};
  let preview;try{preview=buildCompletionPayment(entry,values,{packages,certificates:activeCerts,canViewStandbyCompensation});}catch{preview=null;}
  const primaryMethods=['Наличные','Карта','BLIK','Пакет','Сертификат','Долг'];
  const chooseMethod=method=>{setValues(current=>({...current,method,...(method==='Пакет'&&packages.length===1?{packageId:packages[0].id}:{}),...(method==='Сертификат'&&activeCerts.length===1?{certificateId:activeCerts[0].id}:{})}));setError('');};
  const ordinary=values.method&&!['Долг','Пакет','Сертификат','Бартер','Наличные + карта'].includes(values.method);
  const submit=async(e)=>{e.preventDefault();if(pending.current||priceError)return;let payment;try{payment=buildCompletionPayment(entry,values,{packages,certificates:activeCerts,canViewStandbyCompensation});}catch(err){setError(err.message);return;}
    pending.current=true;setBusy(true);try {const success=await onSubmit({completionPayment:payment});if(!success)setError('Визит не завершён. Проверьте сообщение CRM и обновите запись при необходимости.');}catch(err){setError(err.message||'Не удалось завершить визит.');}finally{pending.current=false;setBusy(false);}};
  return <form className="visit-completion-form" onSubmit={submit}><div className="visit-completion-content">
    <section className="visit-completion-summary"><span>{toDisplayDate(entry.date)} · {entry.time} · {entry.duration} мин</span><h3>{entry.client}</h3><span>{entry.service} · {getEntryMasters(entry).join(' / ')}</span><div><span>Согласованная стоимость{Number(entry.discount)>0?` · скидка ${entry.discount}%`:''}</span><strong>{priceError?'—':formatMoney(agreed)}</strong></div></section>
    <fieldset className="visit-completion-methods"><legend>Как клиент рассчитался?</legend><p>Выберите фактическую оплату. До сохранения деньги и начисления не проводятся.</p><div className="visit-completion-options">{primaryMethods.map(method=><Button key={method} type="button" variant={values.method===method?'primary':'secondary'} aria-pressed={values.method===method} onClick={()=>chooseMethod(method)} disabled={busy}>{method}</Button>)}</div><label className="visit-completion-other">Другой способ<Select value={primaryMethods.includes(values.method)?"":values.method} onChange={event=>chooseMethod(event.target.value)} disabled={busy}><option value="">Выбрать</option>{COMPLETION_METHODS.filter(method=>!primaryMethods.includes(method)).map(method=><option key={method}>{method}</option>)}</Select></label></fieldset>
    {ordinary&&<label className="visit-completion-field">Получено за массаж, zł<Input type="number" min="0" step="0.01" value={values.paidAmount} onChange={e=>update('paidAmount',e.target.value)} disabled={busy}/></label>}
    {values.method==='Наличные + карта'&&<div className="visit-completion-pair"><label>Наличные, zł<Input type="number" min="0" step="0.01" value={values.cashAmount} onChange={e=>update('cashAmount',e.target.value)} disabled={busy}/></label><label>Карта, zł<Input type="number" min="0" step="0.01" value={values.cardAmount} onChange={e=>update('cardAmount',e.target.value)} disabled={busy}/></label></div>}
    {values.method==='Пакет'&&<label>Пакет<Select value={values.packageId} onChange={e=>update('packageId',e.target.value)} disabled={busy}><option value="">Выберите пакет</option>{packages.map(item=><option key={item.id} value={item.id}>{item.packageName} · {item.remainingVisits} виз.</option>)}</Select></label>}
    {values.method==='Сертификат'&&<label>Сертификат<Select value={values.certificateId} onChange={e=>update('certificateId',e.target.value)} disabled={busy}><option value="">Выберите сертификат</option>{activeCerts.map(item=><option key={item.id} value={item.id}>{item.code} · {formatMoney(item.remainingBalance)}</option>)}</Select></label>}
    {ordinary&&<details className="visit-completion-extras"><summary>Чаевые и доплата{(Number(values.tip)||Number(values.extra))>0?' · указаны':''}</summary><div className="visit-completion-pair"><label>Чаевые, zł<Input type="number" min="0" step="0.01" value={values.tip} onChange={e=>update('tip',e.target.value)} disabled={busy}/></label><label>Доплата, zł<Input type="number" min="0" step="0.01" value={values.extra} onChange={e=>update('extra',e.target.value)} disabled={busy}/></label></div></details>}
    {values.method&&!ordinary&&(Number(values.tip)>0||Number(values.extra)>0)&&<p className="visit-completion-hint">В записи есть чаевые или доплата. Проверьте их через редактирование записи перед расчётом этим способом.</p>}
    {values.method==='Долг'&&<p className="visit-completion-hint">Оплата не получена. Долг клиента: {formatMoney(agreed)}. Начисление рассчитывается по действующим правилам CRM.</p>}
    {preview&&<dl className="visit-completion-results"><div><dt>Получено сейчас</dt><dd>{formatMoney(Number(preview.paidAmount||0)+preview.tip+preview.extra)}</dd></div>{preview.debt>0&&<div><dt>Остаток долга</dt><dd>{formatMoney(preview.debt)}</dd></div>}{preview.packageUsageId&&<div><dt>Списание из пакета</dt><dd>{preview.packageSessionsUsed} виз.</dd></div>}{preview.certificateUsageId&&<div><dt>Списание сертификата</dt><dd>{formatMoney(preview.certificateAmountUsed)}</dd></div>}</dl>}
    {(error||priceError)&&<p role="alert" className="visit-completion-error">{error||priceError}</p>}
    </div><div className="visit-completion-footer"><Button type="submit" variant="primary" disabled={busy||!values.method||Boolean(priceError)}>{busy?'Сохраняем…':'Завершить визит'}</Button></div>
  </form>;
}
