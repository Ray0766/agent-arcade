'use strict';

const {test}=require('node:test');
const assert=require('node:assert/strict');
const {once}=require('node:events');
const {randomUUID}=require('node:crypto');
const {SocialStore}=require('./store.cjs');
const {createServer}=require('./http.cjs');

test('an explicitly selected private call topic survives a missed call and authorized redial',async t=>{
  const store=new SocialStore(':memory:');
  const server=createServer(store).listen(0,'127.0.0.1');
  t.after(async()=>{
    server.closeAllConnections();
    await new Promise(resolve=>server.close(resolve));
    store.db.close();
  });
  await once(server,'listening');
  async function actor(number){
    const device=randomUUID();
    let cookie='';
    async function request(path,body,status=200){
      const response=await fetch('http://127.0.0.1:'+server.address().port+'/api/v1'+path,{
        method:body?'POST':'GET',headers:{Cookie:cookie,'Content-Type':'application/json','X-Social-Account':number},
        body:body&&JSON.stringify(body),
      });
      if(response.headers.has('Set-Cookie'))cookie=response.headers.getSetCookie()[0].split(';')[0];
      const result=await response.json();
      assert.equal(response.status,status,JSON.stringify(result));
      return result;
    }
    await request('/register',{number,displayName:number,password:'synthetic topic password'});
    return {request,call:(body,status)=>request('/calls/'+device,body,status)};
  }
  const lin=await actor('topic_lin'),zhou=await actor('topic_zhou');
  const chat=store.decide('topic_zhou',store.request('topic_lin','topic_zhou').id,true).conversation.id;
  const path='/conversations/'+chat+'/messages';
  const send=async(text,extra={})=>(await zhou.request(path,{text,clientId:randomUUID(),...extra})).message;
  const north=await send('下午要在北门等车吗？');
  const book=await send('周日读哪本书？');
  const source={messageId:north.id,text:north.text};
  const dial={action:'dial',kind:'audio',chat,sourceMessageId:north.id};
  const group=store.createGroup('topic_lin','另一个群',['topic_zhou']).id;
  const other=store.send('topic_lin',group,{text:'非本聊',clientId:randomUUID()});
  await lin.call({...dial,sourceMessageId:other.id},404);
  assert.equal((await zhou.call()).call,null);
  const {call}=await lin.call(dial);
  assert.deepEqual((await zhou.call()).call.source,source);
  await zhou.call({action:'end',id:call.id});
  const history=async()=>(await zhou.request(path)).messages;
  const missed=(await history()).at(-1);
  assert.equal((await history()).length,3);
  assert.equal(missed.callRecord.status,'missed');
  assert.deepEqual(missed.callRecord.source,source);
  const redial=(await zhou.call({action:'redial',chat,id:call.id})).call;
  assert.deepEqual(redial.source,source);
  await lin.call({action:'accept',id:redial.id});
  await zhou.call({action:'end',id:redial.id});
  assert.deepEqual((await history()).at(-1).callRecord.source,source);
  assert.equal((await history()).at(-1).callRecord.status,'accepted');
  const plain=(await lin.call({action:'dial',kind:'video',chat})).call;
  assert.equal(Object.hasOwn(plain,'source'),false);
  await zhou.call({action:'end',id:plain.id});
  assert.equal(Object.hasOwn((await history()).at(-1).callRecord,'source'),false);
  await send('我四点在北门等你。',{replyTo:north.id});
  assert.equal(store.one('SELECT original FROM message_replies ORDER BY message DESC LIMIT 1').original,north.id);
  const recalled=(await lin.call(dial)).call;
  store.run('UPDATE messages SET removed=1 WHERE id=?',north.id);
  assert.equal((await zhou.call()).call.source,null);
  await zhou.call({action:'end',id:recalled.id});
  const rows=await history();
  assert.equal(rows.length,7);
  assert.equal(rows[1].id,book.id);
  for(const i of [2,3,6])assert.equal(rows[i].callRecord.source,null);
  await lin.call(dial,404);
  const afterRemoval=(await zhou.call({action:'redial',chat,id:call.id})).call;
  assert.equal(Object.hasOwn(afterRemoval,'source'),false);
  await zhou.call({action:'end',id:afterRemoval.id});
});

