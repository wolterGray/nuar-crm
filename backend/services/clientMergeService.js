const {createHash} = require('node:crypto');
const {staleWriteError} = require('../domain/optimisticConcurrency');

const fail = (message, status = 409) => Object.assign(new Error(message), {status});
const clean = value => String(value ?? '').trim();
const nameKey = value => clean(value).toLowerCase().replaceAll('ё', 'е');
const phoneKey = value => {
  const raw = clean(value);
  if (!raw || /[•*]/.test(raw)) return '';
  let digits = raw.replace(/\D/g, '');
  if (digits.startsWith('00')) digits = digits.slice(2);
  if (digits.length === 9 && !raw.startsWith('+') && !raw.startsWith('00')) digits = '48' + digits;
  return digits.length >= 9 && digits.length <= 15 ? digits : '';
};
const emailKey = value => clean(value).toLowerCase();
const json = value => JSON.parse(JSON.stringify(value));
const isObject = value => value && typeof value === 'object' && !Array.isArray(value);
const idKey = value => clean(value);
const comparable = (field, value) => field === 'phone' ? (phoneKey(value) || clean(value))
  : field === 'email' ? emailKey(value) : nameKey(value);
const unknownSource = value => ['', 'не указано', 'неизвестно', 'визит'].includes(nameKey(value));
const profileFields = ['name','messageName','phone','email','birthday','instagram','telegram','source','messageLanguage','preference','status'];

function parsePair(input) {
  const targetId = Number(input?.targetId), sourceId = Number(input?.sourceId);
  if (!Number.isSafeInteger(targetId) || !Number.isSafeInteger(sourceId) || targetId <= 0 || sourceId <= 0 || targetId === sourceId) {
    throw fail('Выберите две разные карточки клиента', 422);
  }
  return {sourceId, targetId};
}

function buildMergedProfile(target, source) {
  const data = {};
  const conflicts = [];
  for (const field of profileFields) {
    const a = target[field], b = source[field];
    const missing = field === 'source' ? unknownSource : value => !clean(value);
    data[field] = missing(a) && !missing(b) ? b : a;
    if (!missing(a) && !missing(b) && comparable(field,a) !== comparable(field,b)) conflicts.push(field);
  }
  const notes = [...new Set([clean(target.note),clean(source.note)].filter(Boolean))];
  data.note = notes.join('\n\n--- Примечание из объединённой карточки ---\n') || null;
  data.tags = [...new Set([target.tags,source.tags].flatMap(v => clean(v).split(/[,;\n]+/).map(x => x.trim())).filter(Boolean))].join(', ') || null;
  // Keep the earliest profile creation date and preserve all competing values in the owner audit.
  data.createdAt = new Date(Math.min(new Date(target.createdAt).getTime(),new Date(source.createdAt).getTime()));
  return {data, conflicts};
}

const roles = {
  client: {id:'clientId', names:['client','clientName']},
  recipient: {id:'recipientId', names:['recipient','recipientName']},
};
// The CRM has relational columns AND historic JSON snapshots. Treat disagreements as
// a blocker rather than guessing which person owns a payment or appointment.
const payloadLayers = record => {
  const layers = [];
  let layer = record.payload;
  while (isObject(layer) && layers.length < 20) {
    layers.push(layer); layer = layer.payload;
  }
  return layers;
};
function getReference(record, role) {
  const {id,names} = roles[role];
  const layers = [record,...payloadLayers(record)];
  const ids = [...new Set(layers.flatMap(layer => [layer[id],isObject(layer[names[0]]) ? layer[names[0]].id : null]).map(idKey).filter(Boolean))];
  const nameKeys = [...new Set(layers.flatMap(layer => names.map(key => isObject(layer[key]) ? layer[key].name : layer[key])).map(nameKey).filter(Boolean))];
  return {ids, nameKeys};
}
function relinkPayload(payload, role, target) {
  const {id,names} = roles[role];
  if (!isObject(payload)) return payload;
  const next = {...payload, [id]:target.id};
  for (const key of names) if (Object.hasOwn(payload,key)) {
    next[key] = isObject(payload[key]) ? {...payload[key],id:target.id,name:target.name} : target.name;
  }
  if (isObject(payload.payload)) next.payload = relinkPayload(payload.payload,role,target);
  return next;
}
const configs = [
  {model:'visit', label:'Журнал визитов и операций', roles:['client'], payload:true},
  {model:'calendarEntry', label:'Записи календаря', roles:['client'], payload:true, jsonOnly:true},
  {model:'clientPackage', label:'Абонементы', roles:['client'], payload:true, names:true},
  {model:'certificate', label:'Сертификаты', roles:['client','recipient'], payload:true,names:true},
  {model:'waitlistEntry', label:'Заявки и очередь', roles:['client'],payload:true,names:true},
  {model:'communicationLog', label:'История сообщений', roles:['client'],payload:true},
  {model:'notificationEvent', label:'Уведомления', roles:['client'],payload:true},
  {model:'loyaltyCard', label:'Карты лояльности', roles:['client']},
  {model:'loyaltyChest', label:'Бонусные сундуки', roles:['client']},
  {model:'loyaltyReward', label:'Награды', roles:['client']},
];

function planRows(config, rows, target, source) {
  const changes = [], conflicts = [];
  const counts = {target:0,source:0};
  const sourceKey = String(source.id), targetKey = String(target.id);
  const names = new Set([nameKey(source.name),nameKey(target.name)].filter(Boolean));
  for (const row of rows) {
    let patch = {}, fromSource = false, fromTarget = false;
    for (const role of config.roles) {
      const ref = getReference(row, role);
      const related = ref.ids.includes(sourceKey) || ref.ids.includes(targetKey);
      if (ref.ids.length > 1 && related) { conflicts.push({id:row.id,role,type:'conflicting-id'}); continue; }
      if (!ref.ids.length && ref.nameKeys.some(name => names.has(name))) {
        conflicts.push({id:row.id,role,type:'unlinked'}); continue;
      }
      if (ref.ids.includes(targetKey)) fromTarget = true;
      if (!ref.ids.includes(sourceKey)) continue;
      fromSource = true;
      const fields = roles[role];
      if (!config.jsonOnly) patch[fields.id] = target.id;
      if (config.names && Object.hasOwn(row,fields.names[1])) patch[fields.names[1]] = target.name;
      if (config.payload && (config.jsonOnly || isObject(row.payload))) {
        patch.payload = relinkPayload(patch.payload ?? row.payload,role,target);
      }
    }
    if (fromTarget) counts.target++;
    if (fromSource) {
      counts.source++;
      changes.push({id:row.id, original:row, patch});
    }
  }
  return {changes,conflicts,counts};
}

async function loadClientMergePlan(tx, input) {
  const {sourceId,targetId} = parsePair(input);
  const [target,source] = await Promise.all([tx.client.findUnique({where:{id:targetId}}),tx.client.findUnique({where:{id:sourceId}})]);
  if (!target || !source) throw fail('Одна из карточек уже отсутствует. Обновите список.',404);
  const {data, conflicts} = buildMergedProfile(target,source);
  const results = [];
  const blockers = [];
  // Relational + legacy name-only rows are checked in the same consistent snapshot.
  // Read only identity columns, versions and existing JSON for the merge plan.
  for (const config of configs) {
    const select = {id:true,updatedAt:true};
    for (const role of config.roles) {
      if (!config.jsonOnly) select[roles[role].id] = true;
      if (config.names || ['communicationLog','notificationEvent'].includes(config.model)) select[roles[role].names[1]] = true;
    }
    if (config.payload) select.payload = true;
    if (config.model === 'loyaltyCard') select.isActive = true;
    if (config.model === 'notificationEvent') select.status = true;
    const where = config.payload ? undefined : {clientId:{in:[targetId,sourceId]}};
    const rows = await tx[config.model].findMany({where,select,orderBy:{id:'asc'}});
    const result = planRows(config,rows,target,source);
    results.push({...result,model:config.model,label:config.label});
    if (result.conflicts.length) blockers.push(`${config.label}: ${result.conflicts.length} записей без однозначной связи с карточкой. Сначала уточните их.`);
    if (config.model === 'loyaltyCard' && rows.filter(row => row.isActive).length > 1) {
      blockers.push('У обеих карточек активные карты лояльности. Сначала уточните бонусы, чтобы не потерять накопления.');
    }
    if (config.model === 'notificationEvent' && phoneKey(source.phone) !== phoneKey(data.phone) &&
        result.changes.some(change => ['new','seen'].includes(change.original.status))) {
      blockers.push('Есть активные уведомления с другим контактом. Сначала проверьте уведомления.');
    }
  }
  // Website requests are kept in a legacy SQL table outside the Prisma schema.
  const table = await tx.$queryRaw`select to_regclass('site_booking_requests')::text as name`;
  let siteRows = [];
  if (table[0]?.name) {
    siteRows = await tx.$queryRaw`
      select id, updated_at::text as "updatedAt", payload->>'clientId' as "clientId"
      from site_booking_requests
      where payload->>'clientId' in (${String(sourceId)}, ${String(targetId)})
      order by id
    `;
  }
  const website = siteRows.filter(row => row.clientId === String(sourceId));
  const counts = results.map(({label,counts})=>({label,...counts}));
  counts.push({label:'Заявки сайта',source:website.length,target:siteRows.length-website.length});
  // Preview token includes profiles, all candidate row versions, proposed changes and blockers.
  const token = createHash('sha256').update(JSON.stringify({target,source,data,results:results.map(({model,changes,conflicts,counts})=>({model,changes:changes.map(({id,original,patch})=>({id,updatedAt:original.updatedAt,patch})),conflicts,counts})),siteRows,blockers})).digest('hex');
  return {target,source,data,conflicts,blockers,counts,token,results,website};
}

const publicPreview = plan => ({
  target:plan.target,source:plan.source,merged:plan.data,conflicts:plan.conflicts,
  blockers:plan.blockers,counts:plan.counts,token:plan.token,
});

async function applyClientMerge(tx, req, input) {
  if (input?.confirmed !== true || !/^[a-f0-9]{64}$/.test(input?.token ?? '')) throw fail('Сначала проверьте сравнение и подтвердите объединение',422);
  const {sourceId,targetId} = parsePair(input);
  await tx.$queryRaw`select id from "Client" where id in (${sourceId}, ${targetId}) order by id for update`;
  const plan = await loadClientMergePlan(tx,input);
  if (plan.token !== input.token) throw staleWriteError();
  if (plan.blockers.length) throw fail(plan.blockers.join(' '));
  // Save exact source/target profile snapshots plus reversible link metadata in the audit
  // before making any change. Unlike best-effort auditing this write must succeed.
  await tx.auditLog.create({data:{
    action:'merge clients',entity:'Client',entityId:String(plan.target.id),
    actorId:String(req.auth?.sub || req.auth?.id || 'unknown'),
    before:json({target:plan.target,source:plan.source,links:plan.results.flatMap(({model,changes})=>changes.map(({id,original})=>({model,id,clientId:original.clientId,recipientId:original.recipientId,clientName:original.clientName,recipientName:original.recipientName,payload:original.payload}))),siteRequests:plan.website.map(row=>row.id)}),
    after:json({targetId:plan.target.id,sourceId:plan.source.id,merged:plan.data,counts:plan.counts}),
  }});
  for (const {model,changes} of plan.results) for (const {id,patch,original} of changes) {
    const result = await tx[model].updateMany({where:{id,updatedAt:original.updatedAt},data:{...patch,updatedAt:new Date(Math.max(Date.now(),new Date(original.updatedAt).getTime()+1))}});
    if (result.count !== 1) throw staleWriteError();
  }
  for (const row of plan.website) {
    const count = await tx.$executeRaw`
      update site_booking_requests set payload = jsonb_set(payload,'{clientId}',to_jsonb(${plan.target.id}::integer),true), updated_at = now()
      where id = ${row.id} and updated_at = ${row.updatedAt}::timestamptz and payload->>'clientId' = ${String(plan.source.id)}
    `;
    if (Number(count) !== 1) throw staleWriteError();
  }
  // All Prisma relations have been transferred; ensure none remain before deleting
  // a duplicate (including cascading loyalty relations).
  for (const {model,roles:relations,jsonOnly} of configs) {
    if (jsonOnly) continue;
    for (const role of relations) {
      if (await tx[model].count({where:{[roles[role].id]:plan.source.id}})) throw fail('Остались связанные записи. Объединение отменено.');
    }
  }
  const deleted = await tx.client.deleteMany({where:{id:plan.source.id,updatedAt:plan.source.updatedAt}});
  if (deleted.count !== 1) throw staleWriteError();
  // Deleting first frees the unique email when the primary profile had none.
  const saved = await tx.client.updateMany({where:{id:plan.target.id,updatedAt:plan.target.updatedAt},data:{...plan.data,updatedAt:new Date(Math.max(Date.now(),new Date(plan.target.updatedAt).getTime()+1))}});
  if (saved.count !== 1) throw staleWriteError();
  return {targetId:plan.target.id,sourceId:plan.source.id,counts:plan.counts};
}
async function assertLiveClientReference(tx, ref) {
  if (ref === null || ref === undefined || ref === '') return;
  const id = Number(ref);
  if (!Number.isSafeInteger(id) || id <= 0) throw fail('Некорректная ссылка на клиента',422);
  const rows = await tx.$queryRaw`select id from "Client" where id = ${id} for key share`;
  if (!rows.length) throw fail('Карточка клиента изменилась или объединена. Обновите CRM и выберите клиента заново.');
}
module.exports = {assertLiveClientReference,phoneKey,emailKey,parsePair,buildMergedProfile,planRows,loadClientMergePlan,applyClientMerge,publicPreview};
