const test = require('node:test');
const assert = require('node:assert/strict');
const {phoneKey,buildMergedProfile,planRows,parsePair,loadClientMergePlan,applyClientMerge,publicPreview,assertLiveClientReference} = require('../services/clientMergeService');
const t = new Date('2026-12-01T10:00:00Z');
const row = (id,values)=>({id,updatedAt:t,...values});
const main = row(1,{name:'Demo Client',phone:'+48 555 000 111',email:null,source:'Не указано',note:'Existing note',tags:'VIP',createdAt:t});
const dupe = row(2,{name:'Demo C.',phone:'555000111',email:'demo@example.invalid',source:'Google',note:'Second note',tags:'site',createdAt:new Date('2026-11-01T00:00Z')});
const pair = {targetId:1,sourceId:2};
const auth = {auth:{id:'1'}};

function fixture() {
  const db = {
    client:[main,dupe],
    visit:[row(10,{clientId:2,payload:{clientId:2,client:'Demo C.',paidAmount:280,receipt:'unchanged'},notes:'visit note'}),row(11,{clientId:1,payload:{clientId:1,paidAmount:200}})],
    calendarEntry:[row(12,{payload:{clientId:'2',client:'Demo C.',date:'2027-01-02',duration:90}})],
    clientPackage:[row(13,{clientId:2,clientName:'Demo C.',payload:{clientId:2,price:1490,remainingVisits:3},price:1490,remainingVisits:3})],
    certificate:[row(14,{clientId:2,clientName:'Demo C.',recipientId:2,recipientName:'Demo C.',payload:{clientId:2,recipientId:2,nominal:280},remainingBalance:280}),row(15,{clientId:99,clientName:'Buyer',recipientId:2,recipientName:'Demo C.',payload:{clientId:99,recipientId:2}})],
    waitlistEntry:[row(16,{clientId:2,clientName:'Demo C.',payload:{clientId:2,clientName:'Demo C.',bookedPrice:280}})],
    communicationLog:[row(17,{clientId:2,clientName:'Demo C.',payload:{clientId:2,body:'unchanged message'}})],
    notificationEvent:[row(18,{clientId:2,clientName:'Demo C.',status:'seen',payload:{clientId:2}})],
    loyaltyCard:[row(19,{clientId:2,isActive:true,stamps:4})],loyaltyChest:[row(20,{clientId:2,status:'available'})],loyaltyReward:[row(21,{clientId:2,status:'available'})],
    site:[{id:'site-demo',clientId:'2',updatedAt:'2026-12-01 10:00:00.123456+00'}],
    auditLog:[],
  };
  const state=structuredClone(db), tx={};
  const match=(record,where={})=>Object.entries(where).every(([key,v])=>v?.in ? v.in.includes(record[key]) : v instanceof Date ? record[key]?.getTime()===v.getTime() : record[key]===v);
  for (const model of Object.keys(state).filter(k=>!['site','auditLog'].includes(k))) {
    tx[model]={
      findUnique:async({where})=>structuredClone(state[model].find(r=>match(r,where))??null),
      findMany:async({where,select})=>state[model].filter(r=>match(r,where)).map(r=>Object.fromEntries(Object.keys(select??r).filter(k=>Object.hasOwn(r,k)).map(k=>[k,structuredClone(r[k])]))),
      count:async({where})=>state[model].filter(r=>match(r,where)).length,
      updateMany:async({where,data})=>{let count=0;for(const r of state[model]) if(match(r,where)){Object.assign(r,structuredClone(data));count++;}return {count};},
      deleteMany:async({where})=>{const before=state[model].length;state[model]=state[model].filter(r=>!match(r,where));return {count:before-state[model].length};},
    };
  }
  tx.auditLog={create:async({data})=>{state.auditLog.push(data);return data;}};
  tx.$queryRaw=async(strings,...args)=>{
    const sql=strings.join('?');
    if(sql.includes('to_regclass')) return [{name:'site_booking_requests'}];
    if(sql.includes('site_booking_requests')) return state.site.filter(r=>args.includes(r.clientId));
    if(sql.includes('for key share')) return state.client.filter(r=>r.id===args[0]);
    if(sql.includes('for update')) return state.client.filter(r=>args.includes(r.id));
    throw new Error('Unexpected raw query');
  };
  tx.$executeRaw=async(strings,target,id,updatedAt,source)=>{
    assert.match(strings.join('?'),/jsonb_set/);
    const r=state.site.find(r=>r.id===id&&r.clientId===source&&r.updatedAt===updatedAt);
    if (!r) return 0;
    r.clientId=String(target);return 1;
  };
  return {state,tx};
}

test('phone normalization rejects masks and short values; recognizes local, +48 and 0048',()=>{
  assert.equal(phoneKey('555000111'),phoneKey('0048 555 000 111'));
  assert.equal(phoneKey('555000111'),phoneKey('+48 555 000 111'));
  assert.equal(phoneKey('555 ••• 11'),'');
  assert.equal(phoneKey('12345'),'');
  assert.notEqual(phoneKey('+123456789'),phoneKey('123456789'));
});
test('profile merge retains primary, fills empty fields, combines notes and tags, records conflicts',()=>{
  const {data,conflicts}=buildMergedProfile(main,dupe);
  assert.equal(data.name,main.name);assert.equal(data.email,dupe.email);assert.equal(data.source,'Google');
  assert.match(data.note,/Existing note.*\n[\s\S]*Second note/);assert.match(data.tags,/VIP, site/);
  assert.ok(conflicts.includes('name'));assert.ok(!conflicts.includes('phone'));
});
test('explicit source transfer preserves buyer/recipient roles, amount and JSON, blocks conflicting or unlinked IDs',()=>{
  const cfg={roles:['client','recipient'],payload:true,names:true};
  const result=planRows(cfg,[row(1,{clientId:4,recipientId:2,payload:{clientId:4,recipientId:2,nominal:300}}),row(2,{clientId:2,payload:{clientId:4}}),row(3,{clientId:null,clientName:'Demo C.'})],main,dupe);
  assert.equal(result.changes.length,1);assert.equal(result.changes[0].patch.recipientId,1);
  assert.equal(result.changes[0].patch.payload.clientId,4);assert.equal(result.changes[0].patch.payload.nominal,300);
  assert.equal(result.conflicts.length,2);
});
test('preview read only, complete atomic transfer updates every model plus website, no amount, stamps, or notes lost',async()=>{
  const {state,tx}=fixture();
  const before=structuredClone(state);
  const plan=await loadClientMergePlan(tx,pair);
  assert.deepEqual(state,before);assert.equal(plan.blockers.length,0);
  assert.equal(publicPreview(plan).results,undefined);
  await applyClientMerge(tx,auth,{...pair,confirmed:true,token:plan.token});
  assert.equal(state.client.length,1);assert.equal(state.client[0].email,dupe.email);
  assert.equal(state.visit[0].clientId,1);assert.equal(state.visit[0].payload.paidAmount,280);
  assert.equal(state.visit[0].notes,'visit note');
  assert.equal(state.calendarEntry[0].payload.clientId,1);assert.equal(state.calendarEntry[0].payload.duration,90);
  assert.equal(state.clientPackage[0].remainingVisits,3);assert.equal(state.clientPackage[0].price,1490);assert.equal(state.clientPackage[0].clientId,1);
  assert.equal(state.certificate[0].remainingBalance,280);assert.equal(state.certificate[0].recipientId,1);assert.equal(state.certificate[1].clientId,99);
  for(const key of ['waitlistEntry','communicationLog','notificationEvent','loyaltyChest','loyaltyReward','loyaltyCard']) assert.equal(state[key][0].clientId,1);
  assert.equal(state.loyaltyCard[0].stamps,4);assert.equal(state.site[0].clientId,'1');
  assert.equal(state.auditLog.length,1);assert.equal(state.auditLog[0].before.source.note,dupe.note);
});
test('requires a fresh preview and explicit confirmation; refuses stale row changes before any mutation',async()=>{
  const {state,tx}=fixture();
  const preview=await loadClientMergePlan(tx,pair);
  await assert.rejects(applyClientMerge(tx,auth,{...pair,token:preview.token}),/подтвердите/);
  state.visit[0].updatedAt=new Date('2026-12-02T00:00Z');
  await assert.rejects(applyClientMerge(tx,auth,{...pair,confirmed:true,token:preview.token}),{code:'STALE_WRITE'});
  assert.equal(state.client.length,2);assert.equal(state.auditLog.length,0);
});
test('refuses ambiguous legacy rows and two active loyalty cards; does not delete anything',async()=>{
  const {state,tx}=fixture();
  state.loyaltyCard.push(row(25,{clientId:1,isActive:true,stamps:2}));
  state.visit.push(row(99,{clientId:null,payload:{client:'Demo C.',paidAmount:300}}));
  const preview=await loadClientMergePlan(tx,pair);
  assert.equal(preview.blockers.length,2);
  await assert.rejects(applyClientMerge(tx,auth,{...pair,confirmed:true,token:preview.token}),/однозначной связи/);
  assert.equal(state.client.length,2);assert.equal(state.auditLog.length,0);
});
test('invalid pair and dangling calendar/waitlist client references rejected',async()=>{
  const {tx}=fixture();
  assert.throws(()=>parsePair({targetId:1,sourceId:1}),/разные/);
  await assertLiveClientReference(tx,2);
  await assert.rejects(assertLiveClientReference(tx,999),/обновите CRM/i);
});

test('both merge endpoints reject non-owner access before reading any client data',()=>{
  const router = require('../routes/clients');
  for(const path of ['/clients/merge-preview','/clients/merge']){
    const layer=router.stack.find(item=>item.route?.path===path);
    assert.ok(layer);
    const guard=layer.route.stack[0].handle;
    for(const role of ['staff','manager','admin','readonly']){
      let status=0,next=false;
      const res={status(code){status=code;return this;},json(){return this;}};
      guard({auth:{role}},res,()=>{next=true;});
      assert.equal(status,403);assert.equal(next,false);
    }
    let next=false;
    guard({auth:{role:'owner'}},{},()=>{next=true;});assert.equal(next,true);
  }
});
