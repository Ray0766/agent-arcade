'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {once}=require('node:events');
const {createServer}=require('./http.cjs');
const {SocialStore}=require('./store.cjs');

test('conversation voice history combines sender and date with current read access',t=>{
  const store=new SocialStore(':memory:');
  t.after(()=>store.db.close());
  for(const account of ['owner','reader'])store.register(account,account,'human','fixture');
  store.decide('reader',store.request('owner','reader').id,true);
  const group=store.createGroup('owner','河边集合',['reader']).id;
  const voice={bytes:Buffer.alloc(128044),digest:'fixture',durationMs:4000};
  const send=(account,clientId,created)=>{
    const message=store.sendVoice(account,group,clientId,voice);
    store.run('UPDATE messages SET created=? WHERE id=?',created,message.id);
    return message.id;
  };
  const date='2026-11-25T12:00:00.000Z';
  const visible=send('owner','voice-visible',date);
  store.markVoiceListened('reader',group,visible,{expectedAccount:'reader',revision:store.access('reader',group).membershipRevision});
  const role='voice_role';
  store.register(role,'散步助手','ai',null);
  store.run('INSERT INTO members VALUES(?,?,?)',group,role,0);
  const aiVoice=store.sendAiVoice(role,group,'role-voice',voice,'东桥集合');
  store.run('UPDATE messages SET created=? WHERE id=?',date,aiVoice.id);
  send('reader','voice-other',date);
  send('owner','voice-older','2026-11-24T12:00:00.000Z');
  const removed=send('owner','voice-removed',date);
  store.run('UPDATE messages SET removed=1 WHERE id=?',removed);
  store.send('owner',group,{clientId:'text-fixture',text:'语音'});
  const search=(extra={})=>store.historySearch('reader',group,new URLSearchParams({
    account:'reader',type:'voice',sender:'owner',from:'2026-11-25T00:00:00.000Z',until:'2026-11-26T00:00:00.000Z',...extra
  })).results;
  assert.deepEqual(search().map(({id,text,category,durationMs})=>({id,text,category,durationMs})),
    [{id:visible,text:'',category:'voice',durationMs:4000}]);
  assert.deepEqual(search({q:'语音'}),[]);
  assert.deepEqual(search({listenStatus:'listened'}).map(({id,listened})=>[id,listened]),[[visible,true]]);
  const [roleResult]=search({sender:role});
  assert.equal(roleResult.id,aiVoice.id);
  assert.equal(roleResult.category,'voice');
  assert(!('listened' in roleResult));
  assert.deepEqual(search({sender:role,listenStatus:'unlistened'}),[]);
  assert.throws(()=>search({account:'owner'}),{code:'history_session'});
  store.remove('owner',group,'reader',false);
  assert.throws(()=>search(),{code:'unknown_chat'});
  store.addMembers('owner',group,['reader']);
  assert.deepEqual(search(),[]);
  assert.deepEqual(search({listenStatus:'listened'}),[]);
  assert.throws(()=>store.historySearch('reader',group,new URLSearchParams({account:'reader',around:visible})),{code:'unknown_message'});
  assert.throws(()=>store.messageVoice('reader',group,visible),{code:'unknown_voice'});
});

test('voice history filters the signed-in listener before paging without reading audio',async t=>{
  const store=new SocialStore(':memory:');
  const server=createServer(store).listen(0,'127.0.0.1');
  t.after(async()=>{await new Promise(resolve=>server.close(resolve));store.db.close();});
  await once(server,'listening');
  const origin='http://127.0.0.1:'+server.address().port+'/api/v1';
  const lin='lin_xiao',zhou='zhou_ning',cookies=new Map();
  for(const [number,displayName] of [[lin,'林晓'],[zhou,'周宁']]){
    const response=await fetch(origin+'/register',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({number,displayName,password:'synthetic-voice-history'})});
    assert.equal(response.status,200);
    cookies.set(number,response.headers.get('set-cookie').split(';')[0]);
  }
  const direct=store.decide(zhou,store.request(lin,zhou).id,true).conversation.id;
  const defaultDate='2026-11-25T12:00:00.000Z';
  const voice={bytes:Buffer.alloc(128044),digest:'fixture',durationMs:4000};
  function send(account,nonce,date=defaultDate){
    const {id}=store.sendVoice(account,direct,nonce,voice);
    store.run('UPDATE messages SET created=? WHERE id=?',date,id);
    return id;
  }
  let audioReads=0;
  const messageVoice=store.messageVoice.bind(store);
  store.messageVoice=(...args)=>{audioReads++;return messageVoice(...args);};
  const route=origin+'/conversations/'+direct;
  async function request(account,path,{body,status=200}={}){
    const response=await fetch(route+path,{method:body?'POST':'GET',headers:{Cookie:cookies.get(account),
      'Content-Type':'application/json','X-Social-Account':account},body:body&&JSON.stringify(body)});
    const data=await response.json();
    assert.equal(response.status,status,JSON.stringify(data));
    return data;
  }
  const dateFilter={from:'2026-11-25T00:00:00.000Z',until:'2026-11-26T00:00:00.000Z'};
  const search=(account,filter={},status=200)=>request(account,'/history-search?'+new URLSearchParams({
    account,type:'voice',sender:lin,...dateFilter,...filter
  }),{status});
  const mark=(account,id)=>request(account,'/messages/'+id+'/listened',{body:{
    expectedAccount:account,revision:store.access(account,direct).membershipRevision
  }});
  const first=send(lin,'voice-heard');
  const unfinished=Array.from({length:22},(_,index)=>send(lin,'voice-unheard-'+index)).reverse();
  const wrongSender=send(zhou,'voice-wrong-sender');
  const wrongDate=send(lin,'voice-wrong-date','2026-11-24T12:00:00.000Z');
  const removed=send(lin,'voice-removed');
  await mark(zhou,first);
  await mark(zhou,removed);
  store.run('UPDATE messages SET removed=1 WHERE id=?',removed);
  const changes=store.one('SELECT total_changes() AS n').n;
  const heard=await search(zhou,{listenStatus:'listened'});
  assert.deepEqual(heard.results.map(({id,listened,durationMs})=>[id,listened,durationMs]),[[first,true,4000]]);
  assert.deepEqual((await search(lin,{listenStatus:'listened'})).results,[]);
  const firstPage=await search(zhou,{listenStatus:'unlistened'});
  assert.deepEqual(firstPage.results.map(result=>result.id),unfinished.slice(0,20));
  assert(firstPage.results.every(result=>result.listened===false));
  const lastPage=await search(zhou,{listenStatus:'unlistened',before:String(firstPage.next)});
  assert.deepEqual(lastPage.results.map(result=>result.id),unfinished.slice(20));
  assert.equal(lastPage.next,null);
  assert(!firstPage.results.some(result=>[wrongSender,wrongDate,removed].includes(result.id)));
  await search(zhou,{account:lin},409);
  await search(zhou,{type:'photo',listenStatus:'unlistened'},400);
  await search(zhou,{listenStatus:'yes'},400);
  const around=await request(zhou,'/history-search?account='+zhou+'&around='+first);
  assert.equal(around.anchor,first);
  assert(around.messages.find(message=>message.id===first).listened);
  assert.equal(store.one('SELECT total_changes() AS n').n,changes);
  assert.equal(audioReads,0);
  await mark(zhou,unfinished[0]);
  assert.deepEqual((await search(zhou,{listenStatus:'listened'})).results.map(result=>result.id),[unfinished[0],first]);
});
