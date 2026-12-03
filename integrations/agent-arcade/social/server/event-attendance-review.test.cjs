'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {once}=require('node:events');
const {SocialStore}=require('./store.cjs');
const {createServer}=require('./http.cjs');
const events=require('./group-events.cjs');

test('a private RSVP review checks every same-instant registration again before committing',async t=>{
  const store=new SocialStore(':memory:');
  const server=createServer(store).listen(0,'127.0.0.1');
  t.after(async()=>{await new Promise(resolve=>server.close(resolve));store.db.close();});
  await once(server,'listening');
  const root='http://127.0.0.1:'+server.address().port+'/api/v1';
  const lin='lin_xiao',zhou='zhou_ning',chen='chen_yu',cookies=new Map();
  for(const [number,displayName] of [[lin,'林晓'],[zhou,'周宁'],[chen,'陈屿']]){
    const r=await fetch(root+'/register',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({number,displayName,password:'attendance-review-fixture'})});
    assert.equal(r.status,200);
    cookies.set(number,r.headers.get('set-cookie').split(';')[0]);
  }
  for(const person of [lin,chen])store.decide(zhou,store.request(person,zhou).id,true);
  const west=store.createGroup(lin,'东桥取物组',[zhou]).id;
  const north=store.createGroup(chen,'图书馆小组',[zhou]).id;
  const at='2099-01-10T00:00:00.000Z',later='2099-01-10T02:00:00.000Z';
  let sequence=0;
  const nonce=()=>'attendance-'+(++sequence);
  function identity(account,chat){return {expectedAccount:account,membershipRevision:store.access(account,chat).membershipRevision,clientId:nonce()};}
  function create(owner,chat,title,time=at){
    const timeZone=owner===lin?'Australia/Sydney':'Asia/Shanghai';
    const {message}=store.transaction(()=>events.createEvent(store,owner,chat,{...identity(owner,chat),title,
      startsAt:time,timeZone,location:owner===lin?'东桥桥头':'北区图书馆'}));
    return {message:message.id,chat,owner,timeZone};
  }
  const a=create(lin,west,'东桥取物'),b=create(chen,north,'图书馆还书');
  function url(card){return root+'/conversations/'+card.chat+'/messages/'+card.message;}
  async function review(card,account=zhou,overrides={}){
    const params=new URLSearchParams({account,membershipRevision:store.access(account,card.chat).membershipRevision,...overrides});
    return request(url(card)+'/attendance-review?'+params,{headers:{Cookie:cookies.get(account)}});
  }
  async function request(path,options){
    const r=await fetch(path,options);
    return {status:r.status,...await r.json()};
  }
  function join(card,args={}){
    return request(url(card)+'/attendance',{method:'POST',headers:{Cookie:cookies.get(zhou),'Content-Type':'application/json'},
      body:JSON.stringify({...identity(zhou,card.chat),attending:true,...args})});
  }
  function edit(card,startsAt,location){
    const revision=store.eventSummaries(card.owner,card.chat,[card.message])[card.message].editRevision;
    store.transaction(()=>events.editEvent(store,card.owner,card.chat,card.message,{...identity(card.owner,card.chat),
      expectedRevision:revision,startsAt,location,timeZone:card.timeZone}));
  }
  const count=(table)=>store.one('SELECT COUNT(*) AS n FROM '+table).n;
  const before=count('messages');
  const [first,second]=await Promise.all([review(a),review(b)]);
  assert.deepEqual(first.conflicts,[]);assert.deepEqual(second.conflicts,[]);
  assert.equal(count('group_event_attendance_receipts'),0);
  const result=await Promise.all([join(a,{attendanceReview:first.review}),join(b,{attendanceReview:second.review})]);
  assert.deepEqual(result.map(x=>x.status).sort(),[200,409]);
  const [old,next]=result[0].status===200?[a,b]:[b,a];
  const failure=result.find(x=>x.status===409);
  assert.equal(failure.error.code,'event_attendance_conflict');
  assert.equal(count('group_event_attendance_receipts'),1);
  const prompt=await review(next);
  assert.equal(prompt.target.id,next.message);assert.equal(prompt.target.startsAt,at);
  assert.deepEqual(prompt.conflicts.map(v=>v.id),[old.message]);
  assert.equal(prompt.conflicts[0].startsAt,prompt.target.startsAt);
  assert.notEqual(prompt.conflicts[0].timeZone,prompt.target.timeZone);
  assert.deepEqual((await review(next,next.owner)).conflicts,[]);
  assert.equal((await review(next,next.owner,{account:zhou})).status,409);
  assert.equal((await join(next)).error.code,'event_attendance_conflict');
  assert.equal(count('group_event_attendees'),1);
  edit(old,at,'河边新集合点');
  assert.equal((await join(next,{attendanceReview:prompt.review})).status,409);
  const changed=await review(next);
  assert.equal(changed.conflicts[0].location,'河边新集合点');
  const confirm={clientId:nonce(),attendanceReview:changed.review};
  const both=await Promise.all([join(next,confirm),join(next,confirm)]);
  assert.deepEqual(both.map(r=>r.status),[200,200]);
  assert.equal(count('group_event_attendees'),2);assert.equal(count('group_event_attendance_receipts'),2);
  assert.equal(count('messages'),before);
  assert.equal((await join(next,{attending:false})).status,200);
  const stale=await review(next);
  edit(next,later,'图书馆还书处');
  assert.equal((await join(next,{attendanceReview:stale.review})).status,409);
  assert.deepEqual((await review(next)).conflicts,[]);
  assert.equal((await join(next)).status,200);
  assert.equal(count('group_event_attendees'),2);

  // An older appointment can sit behind a full page of earlier registrations.
  for(let i=0;i<21;i++){
    const earlier=create(lin,west,'分段取物 '+i,new Date(Date.parse(at)-(i+1)*60000).toISOString());
    assert.equal((await join(earlier)).status,200);
  }
  const probe=create(chen,north,'同刻候选'),page=events.myUpcomingEvents(store,zhou,new URLSearchParams({account:zhou}));
  assert.equal(page.events.length,20);assert.ok(!page.events.some(r=>r.id===old.message));
  assert.deepEqual((await review(probe)).conflicts.map(r=>r.id),[old.message]);
  assert.equal((await join(old,{attending:false})).status,200);
  assert.deepEqual((await review(probe)).conflicts,[]);
  assert.equal((await join(old)).status,200);
  store.run('UPDATE messages SET removed=1 WHERE id=?',old.message);
  assert.deepEqual((await review(probe)).conflicts,[]);
  store.run('UPDATE messages SET removed=0 WHERE id=?',old.message);
  const revision=store.eventSummaries(old.owner,old.chat,[old.message])[old.message].editRevision;
  store.transaction(()=>events.cancelEvent(store,old.owner,old.chat,old.message,{...identity(old.owner,old.chat),expectedRevision:revision}));
  assert.deepEqual((await review(probe)).conflicts,[]);
  const hidden=create(lin,west,'重入前的旧约');
  assert.equal((await join(hidden)).status,200);
  const oldRevision=store.access(zhou,west).membershipRevision;
  store.remove(lin,west,zhou,false);assert.deepEqual((await review(probe)).conflicts,[]);
  store.addMembers(lin,west,[zhou]);assert.deepEqual((await review(probe)).conflicts,[]);
  assert.equal((await review(hidden,zhou,{membershipRevision:oldRevision})).status,409);
  assert.equal((await review(hidden)).status,404);
});
