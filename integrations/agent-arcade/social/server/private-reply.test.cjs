'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {once}=require('node:events');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {SocialStore}=require('./store.cjs');
const {createServer}=require('./http.cjs');
const {bothouseDirectory}=require('./bothouse/directory.cjs');

test('saved private messages acknowledge separately, correlate frames and retain their original authorized chat',async t=>{
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),'aa-private-dispatch-'));
  const file=path.join(temp,'friends.sqlite');
  const store=new SocialStore(file);
  const role=n=>({id:n,number:'bh_'+n.repeat(21),displayName:'书友',configured:true,kind:'ai',source:'bothouse'});
  const roles=[role('a'),role('b')];
  const turns=new Map();
  const denied=new Set();
  let offline=false,disconnectBeforeBinding=false;
  const attempts=[];
  const deliveredText=new Map();
  const directory=bothouseDirectory(store,async(data,opts={})=>{
    if(data.action==='list')return {contacts:offline?[]:roles.filter(r=>!denied.has(data.account+r.number)),directoryStatus:offline?'offline':'ready'};
    if(!data.tracked)return {};
    attempts.push(data.messageId);
    deliveredText.set(data.messageId,data.text);
    if(disconnectBeforeBinding)return {};
    const end=Promise.withResolvers();
    const route={msg_id:String(data.messageId),reply_ctx:data.receiptRef,session_key:'arcade:'+data.number[3].repeat(48)};
    const emit=frame=>opts.onFrame({...route,receipt:'reply',...frame});
    await emit({receipt:'bound'});
    turns.set(data.messageId,{emit,route,done:end.resolve});
    if(!opts.signal.aborted)opts.signal.addEventListener('abort',end.resolve,{once:true});
    return end.promise;
  });
  const server=createServer(store,{bothouse:directory});
  server.listen(0,'127.0.0.1');await once(server,'listening');
  t.after(async()=>{const closed=once(server,'close');server.close();server.closeAllConnections();await closed;store.db.close();fs.rmSync(temp,{recursive:true,force:true});});
  async function account(number){
    let cookie='';
    async function request(path,body,status=200){
      const res=await fetch('http://127.0.0.1:'+server.address().port+'/api/v1'+path,{method:body?'POST':'GET',
        headers:{Cookie:cookie,'Content-Type':'application/json','X-Social-Account':number},body:body&&JSON.stringify(body)});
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
  offline=true;
  const missing=await send(a,chat,'ordinary_003');
  assert.equal((await a(query(chat,'ordinary_003'))).message.privateReply.state,'offline');
  assert(!turns.has(missing.message.id));
  store.run("UPDATE bothouse_private_replies SET state='waiting',reply_ctx='old-process' WHERE message=?",missing.message.id);
  directory.privateReplies.start();
  assert.equal((await a(query(chat,'ordinary_003'))).message.privateReply.state,'interrupted');
  assert.equal((await send(a,chat,'ordinary_003')).message.id,missing.message.id);
  assert(!turns.has(missing.message.id));
  const retry=(req,path,message,status=200,number='receipt_a')=>req(path+'/messages/'+message.id+'/resubmit-private-reply',
    {clientId:message.clientId,expectedAccount:number},status);
  assert.equal((await a(query(chat,'ordinary_003'))).message.privateReply.canResubmit,true);
  assert.equal(attempts.filter(id=>id===missing.message.id).length,0);
  await retry(a,chat,missing.message,409);
  offline=false;
  await retry(b,chat,missing.message,404,'receipt_b');
  await retry(a,other,missing.message,404);
  const replay=await Promise.all([retry(a,chat,missing.message),retry(a,chat,missing.message)]);
  for(const result of replay)assert.equal(result.message.id,missing.message.id);
  assert.equal(attempts.filter(id=>id===missing.message.id).length,1);
  const recovered=turns.get(missing.message.id);
  await recovered.emit({text:'补送的原问题收到一次。'});recovered.done();
  await retry(a,chat,missing.message);
  assert.equal(attempts.filter(id=>id===missing.message.id).length,1);
  assert.equal((await a(chat+'/messages')).messages.filter(m=>m.clientId===missing.message.clientId).length,1);
  disconnectBeforeBinding=true;
  const uncertain=(await send(a,chat,'ordinary_lost')).message;
  assert.equal((await a(query(chat,'ordinary_lost'))).message.privateReply.delivery,'unconfirmed');
  await retry(a,chat,uncertain,409);
  assert.equal(attempts.filter(id=>id===uncertain.id).length,1);
  disconnectBeforeBinding=false;
  // The two questions are identical on screen. Only the selected visible text travels.
  const chatId=chat.slice('/conversations/'.length);
  const titles=['海边书目：《潮汐笔记》','海边书目：《潮汐手记》'];
  const books=titles.map((text,i)=>store.send(roles[0].number,chatId,{text,clientId:'book_list_'+i}));
  const question='把我引用的那本书名写出来';
  const quoted=(book,clientId)=>a(chat+'/messages',{clientId,text:question,replyTo:book.id,privateReplyReceipt:true});
  for(const [i,book] of books.entries()){
    const {message}=await quoted(book,'quote_book_'+i);
    assert.equal(message.text,question);
    assert.equal(deliveredText.get(message.id),question+'\n\n引用的原消息：'+JSON.stringify(titles[i]));
    const saved=(await a(chat+'/messages')).messages.find(m=>m.id===message.id);
    assert.equal(saved.quote.id,book.id);
    turns.get(message.id).done();
  }
  await a(other+'/messages',{clientId:'wrong_book_1',text:question,replyTo:books[0].id},409);
  offline=true;
  const waiting=(await quoted(books[0],'quote_offline')).message;
  assert.equal(deliveredText.has(waiting.id),false);
  store.run('UPDATE messages SET removed=1 WHERE id=?',books[0].id);
  offline=false;
  denied.add('receipt_a'+roles[0].number);
  await retry(a,chat,waiting,409);
  assert.equal(deliveredText.has(waiting.id),false);
  denied.delete('receipt_a'+roles[0].number);
  await retry(b,chat,waiting,404,'receipt_b');
  await Promise.all([retry(a,chat,waiting),retry(a,chat,waiting)]);
  assert.equal(attempts.filter(id=>id===waiting.id).length,1);
  assert.equal(deliveredText.get(waiting.id),question);
  turns.get(waiting.id).done();
  const reopened=new SocialStore(file);
  try{
    assert.equal(reopened.one('SELECT phase FROM bothouse_private_dispatch WHERE message=?',missing.message.id).phase,'manual');
    assert.equal(reopened.message(reopened.one('SELECT * FROM messages WHERE id=?',uncertain.id)).privateReply.delivery,'unconfirmed');
  }finally{reopened.db.close();}
  store.run('DELETE FROM bothouse_private_dispatch WHERE message=?',uncertain.id);
  assert.deepEqual((await a(query(chat,'ordinary_lost'))).message.privateReply,{state:'offline'});
  await retry(a,chat,uncertain,409);
  assert.equal(store.one('SELECT count(*) AS n FROM bothouse_work_orders').n,0);
});
