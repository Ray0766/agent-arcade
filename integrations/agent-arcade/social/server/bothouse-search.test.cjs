'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {once}=require('node:events');
const {SocialStore}=require('./store.cjs');
const {createServer}=require('./http.cjs');
const {bothouseDirectory}=require('./bothouse/directory.cjs');
const {createConversationWeb}=require('./conversation-web-search.cjs');

test('shared private and mentioned group search use the original room and live grants',async t=>{
  const store=new SocialStore(':memory:');
  t.after(()=>store.db.close());
  const human='reader',role={number:'bh_'+'1'.repeat(21),configured:true,displayName:'Harbor'};
  store.register(human,'Reader','human','fixture');
  let shared=true, requests=0;
  const directory=bothouseDirectory(store,async input=>{
    assert.equal(input.action,'list');
    return {contacts:shared?[role]:[]};
  });
  const {conversation}=await directory.start(human,{expectedAccount:human,number:role.number});
  const direct=conversation.id;
  let duringFetch;
  const web=createConversationWeb(store,async url=>{
    requests++;
    assert.equal(new URL(url).searchParams.get('q'),'大熊猫的栖息地');
    duringFetch?.();
    return Response.json({results:[{title:'Pandas',url:'https://nationalzoo.si.edu/animals/giant-panda'}]});
  });
  let nonce=0;
  function ask(chat,mention){
    const message=store.send(human,chat,{text:'帮我搜一下大熊猫的栖息地',clientId:'search-test-'+(++nonce),mentionAccount:mention});
    const turn=directory.stage(human,message);
    return turn?directory.finish(turn,web):null;
  }
  assert.match((await ask(direct)).reply.text,/还没开启/u);
  assert.equal(requests,0);
  web.save(human,direct,{expectedAccount:human,revision:0,enabled:true});
  const {reply}=await ask(direct);
  assert.equal(reply.webResults[0].title,'Pandas');
  assert.equal(reply.quote.kind,'searchQuestion');
  assert.equal(reply.quote.text,'帮我搜一下大熊猫的栖息地');
  assert.equal(reply.quote.query,'大熊猫的栖息地');
  assert.equal(reply.clientId,'ai-reply-bh-'+reply.quote.id);
  assert.equal(store.message(store.one('SELECT * FROM messages WHERE id=?',reply.id)).webResults[0].url,reply.webResults[0].url);
  store.register('friend','Friend','human','fixture');
  store.openDirect(human,'friend');
  const group=store.createGroup(human,'Group',['friend']).id;
  await directory.group(human,group,{enabled:true,expectedAccount:human,number:role.number});
  assert.equal(ask(group),null);
  const groupReply=(await ask(group,role.number)).reply;
  assert.equal(groupReply.conversationId,group);
  const viewGroup=()=>store.withReplyPreviews('friend',group,[groupReply])[0];
  assert.equal(viewGroup().quote.query,'大熊猫的栖息地');
  store.run('UPDATE members SET since=? WHERE chat=? AND account=?',groupReply.quote.id,group,'friend');
  assert.deepEqual(viewGroup().quote,{kind:'searchQuestion',unavailable:true});
  assert.equal(viewGroup().webResults[0].url,groupReply.webResults[0].url);
  store.run('DELETE FROM message_web_queries WHERE message=?',groupReply.id);
  const legacy=store.withReplyPreviews(human,group,[groupReply])[0];
  assert.equal(legacy.quote.query,undefined);
  assert.equal(legacy.quote.id,groupReply.quote.id);
  assert.equal(requests,2);
  duringFetch=()=>{shared=false;};
  assert.equal((await ask(group,role.number)).bothouseStatus,'cancelled');
  shared=true;
  duringFetch=()=>{web.save(human,group,{enabled:false,expectedAccount:human,revision:0});web.cancel(group);};
  assert.equal((await ask(group,role.number)).bothouseStatus,'cancelled');
  assert.equal(store.one('SELECT count(*) AS n FROM message_web_results').n,2);
  store.run('UPDATE messages SET removed=1 WHERE id=?',reply.quote.id);
  assert.deepEqual(store.withReplyPreviews(human,direct,[reply])[0].quote,{kind:'searchQuestion',unavailable:true});
});

test('replayed shared search messages keep one request and one sourced answer',async t=>{
  const store=new SocialStore(':memory:');
  const role={number:'bh_'+'2'.repeat(21),configured:true,displayName:'Harbor'};
  const bothouse=bothouseDirectory(store,async input=>{
    assert.equal(input.action,'list');
    return {contacts:[role]};
  });
  let requests=0;
  const server=createServer(store,{bothouse,webSearchFetch:async()=>{
    requests++;
    return Response.json({results:[{title:'Pandas',url:'https://nationalzoo.si.edu/animals/giant-panda'}]});
  }}).listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(async()=>{
    server.closeAllConnections();
    await new Promise(resolve=>server.close(resolve));
    store.db.close();
  });
  const account='search_reader';
  let cookie='';
  async function api(path,body){
    const response=await fetch('http://127.0.0.1:'+server.address().port+'/api/v1'+path,{
      method:body?'POST':'GET',headers:{cookie,'content-type':'application/json','x-social-account':account},
      body:body&&JSON.stringify(body),
    });
    cookie=response.headers.getSetCookie()[0]?.split(';')[0]??cookie;
    const result=await response.json();
    assert.equal(response.status,200,JSON.stringify(result));
    return result;
  }
  await api('/register',{number:account,displayName:'Reader',password:'fixture password'});
  const {conversation}=await api('/ai-contacts/start',{expectedAccount:account,number:role.number});
  const room='/conversations/'+conversation.id;
  assert.equal(conversation.webSearch.enabled,false);
  await api(room+'/web-search',{expectedAccount:account,enabled:true,revision:0});
  const prompt={text:'帮我搜一下大熊猫的栖息地',clientId:'shared-search-replay'};
  const [first,replay]=await Promise.all([api(room+'/messages',prompt),api(room+'/messages',prompt)]);
  assert.equal(first.message.id,replay.message.id);
  assert.equal(requests,1);
  const {messages}=await api(room+'/messages');
  assert.equal(messages.filter(message=>message.webResults?.length).length,1);
});
