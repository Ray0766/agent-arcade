'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {once}=require('node:events');
const {SocialStore}=require('./store.cjs');
const {createServer}=require('./http.cjs');
const {bothouseDirectory}=require('./bothouse/directory.cjs');

test('saved private messages acknowledge separately, correlate frames and retain their original authorized chat',async t=>{
  const store=new SocialStore(':memory:');
  const role=n=>({id:n,number:'bh_'+n.repeat(21),displayName:'书友',configured:true,kind:'ai',source:'bothouse'});
  const roles=[role('a'),role('b')];
  const turns=new Map();
  const denied=new Set();
  let offline=false;
  const directory=bothouseDirectory(store,async(data,opts={})=>{
    if(data.action==='list')return {contacts:offline?[]:roles.filter(r=>!denied.has(data.account+r.number)),directoryStatus:offline?'offline':'ready'};
    if(!data.tracked)return {};
    const end=Promise.withResolvers();
    const route={msg_id:String(data.messageId),reply_ctx:data.receiptRef,session_key:'arcade:'+data.number[3].repeat(48)};
    const emit=frame=>opts.onFrame({...route,receipt:'reply',...frame});
    await emit({receipt:'bound',negotiated:data.text==='v1'});
    turns.set(data.messageId,{emit,route,done:end.resolve,signal:opts.signal});
    if(!opts.signal.aborted)opts.signal.addEventListener('abort',end.resolve,{once:true});
    return end.promise;
  });
  const server=createServer(store,{bothouse:directory});
  server.listen(0,'127.0.0.1');await once(server,'listening');
  t.after(async()=>{const closed=once(server,'close');server.close();server.closeAllConnections();await closed;store.db.close();});
  async function account(number){
    let cookie='';
    async function request(path,body,status=200){
      const res=await fetch('http://127.0.0.1:'+server.address().port+'/api/v1'+path,{method:body?'POST':'GET',
        headers:{Cookie:cookie,'Content-Type':'application/json'},body:body&&JSON.stringify(body)});
      if(res.headers.has('set-cookie'))cookie=res.headers.get('set-cookie').split(';')[0];
      const json=await res.json();assert.equal(res.status,status,JSON.stringify(json));return json;
    }
    await request('/register',{number,displayName:number,password:'local receipt fixture'});
    return request;
  }
  const a=await account('receipt_a'),b=await account('receipt_b');
  async function open(request,number,role){return '/conversations/'+(await request('/ai-contacts/start',{expectedAccount:number,number:role.number})).conversation.id;}
  const chat=await open(a,'receipt_a',roles[0]),other=await open(a,'receipt_a',roles[1]),third=await open(b,'receipt_b',roles[0]);
  const send=(req,path,nonce)=>req(path+'/messages',{text:'这本书讲些什么？',clientId:nonce,privateReplyReceipt:true});
  const query=(path,nonce,account='receipt_a')=>path+'/private-reply?account='+account+'&clientId='+nonce;
  const [x,y,z]=await Promise.all([send(a,chat,'ordinary_001'),send(a,other,'ordinary_002'),send(b,third,'ordinary_001')]);
  assert.equal(x.message.privateReply.state,'waiting');
  assert.equal((await send(a,chat,'ordinary_001')).message.id,x.message.id);
  assert.equal((await a(query(chat,'ordinary_001'))).message.id,x.message.id);
  await a(query(other,'ordinary_001'),undefined,404);
  await b(query(chat,'ordinary_001','receipt_b'),undefined,404);
  assert.equal(turns.size,3);
  const first=turns.get(x.message.id),otherTurn=turns.get(y.message.id),unshared=turns.get(z.message.id);
  await first.emit({...otherTurn.route,text:'串线的回答'});
  await first.emit({msg_id:'99999',text:'错号'});
  assert.equal((await a(query(chat,'ordinary_001'))).message.privateReply.state,'waiting');
  await first.emit({text:'原问题的回答'});await first.emit({text:'原问题的回答'});
  assert.deepEqual((await a(chat+'/messages')).messages.map(m=>m.text),['这本书讲些什么？','原问题的回答']);
  assert.equal((await a(query(chat,'ordinary_001'))).message.privateReply.state,'received');
  denied.add('receipt_b'+roles[0].number);
  assert.equal(await unshared.emit({text:'撤权后的回信'}),false);
  unshared.done();otherTurn.done();first.done();
  assert.equal((await b(query(third,'ordinary_001','receipt_b'))).message.privateReply.state,'interrupted');
  assert.equal((await a(query(other,'ordinary_002'))).message.privateReply.state,'interrupted');
  assert.equal((await a(other+'/messages')).messages.length,1);
  const same=await send(a,chat,'ordinary_004');
  const simultaneous=await send(a,chat,'ordinary_005');
  const earlier=turns.get(same.message.id),later=turns.get(simultaneous.message.id);
  assert.notEqual(earlier.route.reply_ctx,later.route.reply_ctx);
  await earlier.emit({...later.route,msg_id:String(same.message.id),text:'属于别的轮次'});
  assert.equal((await a(query(chat,'ordinary_004'))).message.privateReply.state,'waiting');
  await later.emit({text:'后一个先返回'});await earlier.emit({text:'前一个才返回'});
  store.run('UPDATE bothouse_private_replies SET expires=0 WHERE message=?',same.message.id);
  earlier.done();later.done();
  assert.equal((await a(query(chat,'ordinary_005'))).message.privateReply.state,'receivedInterrupted');
  assert.equal((await a(query(chat,'ordinary_004'))).message.privateReply.state,'receivedExpired');
  async function tracked(nonce){
    const {message}=await a(chat+'/messages',{text:'v1',clientId:nonce,privateReplyReceipt:true});
    const turn=turns.get(message.id);
    return {...turn,state:async()=>(await a(query(chat,nonce))).message.privateReply.state};
  }
  const active=await tracked('ordinary_v1');
  const part=(part,text)=>({event:'part',part,text});
  const end=(outcome,parts)=>({event:'end',outcome,parts});
  await active.emit({event:'queued'});await active.emit({event:'queued'});
  assert.equal(await active.state(),'queued');
  assert.equal(active.signal.aborted,false);
  await active.emit(part(1,'same'));await active.emit(part(1,'same'));await active.emit(part(2,'same'));
  assert.equal(active.signal.aborted,false);
  await active.emit(end('answered',2));await active.emit(end('answered',2));
  await active.emit(end('failed',2));await active.emit(part(3,'after sealing'));
  assert.equal(await active.state(),'answered');
  assert.equal(active.signal.aborted,true);
  assert.equal(store.one('SELECT COUNT(*) AS n FROM bothouse_private_protocol_errors').n,1);
  assert.equal((await a(chat+'/messages')).messages.filter(m=>m.text==='same').length,2);
  assert.equal((await a(chat+'/messages')).messages.some(m=>m.text==='after sealing'),false);
  active.done();
  // More completed turns than the concurrent observer limit, with peers that
  // stay connected until the receiver itself cancels the observation.
  for(let ix=0;ix<13;ix++){
    const turn=await tracked('full_turn_'+ix);
    const count=ix===0?32:1;
    await turn.emit({event:'queued'});
    await turn.emit({event:'queued'});
    for(let n=1;n<=count;n++)await turn.emit(part(n,'part '+n));
    assert.equal(await turn.emit(end('answered',count)),false);
    assert.equal(turn.signal.aborted,true);
    assert.equal(await turn.state(),'answered');
  }
  for(const outcome of ['merged','failed','cancelled','no_text']){
    const t=await tracked('outcome_'+outcome);
    await t.emit(end(outcome,0));assert.equal(await t.state(),outcome);t.done();
  }
  for(const [index,frames] of [[part(2,'gap')],[part(1,'a'),part(1,'b')],[end('answered',999999999)]].entries()){
    const t=await tracked('invalid_'+index);
    for(const frame of frames)await t.emit(frame);
    assert.equal(await t.state(),'unconfirmed');t.done();
  }
  offline=true;
  const missing=await send(a,chat,'ordinary_003');
  assert.equal((await a(query(chat,'ordinary_003'))).message.privateReply.state,'offline');
  assert(!turns.has(missing.message.id));
  store.run("UPDATE bothouse_private_replies SET state='waiting',reply_ctx='old-process' WHERE message=?",missing.message.id);
  directory.privateReplies.start();
  assert.equal((await a(query(chat,'ordinary_003'))).message.privateReply.state,'interrupted');
  assert.equal((await send(a,chat,'ordinary_003')).message.id,missing.message.id);
  assert(!turns.has(missing.message.id));
  assert.equal(store.one('SELECT count(*) AS n FROM bothouse_work_orders').n,0);
});
