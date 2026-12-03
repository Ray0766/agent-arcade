'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {once}=require('node:events');
const {SocialStore}=require('./store.cjs');
const {createServer}=require('./http.cjs');

test('recalling an owned direct-chat file invalidates only that message and its original download',async t=>{
  const store=new SocialStore(':memory:');
  const http=createServer(store).listen(0,'127.0.0.1');
  await once(http,'listening');
  t.after(async()=>{http.closeAllConnections();await new Promise(done=>http.close(done));store.db.close();});
  const base='http://127.0.0.1:'+http.address().port+'/api/v1';
  const a='handoff_lin',b='handoff_zhou',cookies=new Map();
  async function request(who,path,body,headers={}){
    const binary=Buffer.isBuffer(body);
    const response=await fetch(base+path,{method:body?'POST':'GET',
      headers:{Cookie:cookies.get(who)||'','Content-Type':binary?'application/octet-stream':'application/json',...headers},
      ...(body&&{body:binary?body:JSON.stringify(body)})});
    if(response.headers.has('set-cookie'))cookies.set(who,response.headers.get('set-cookie').split(';')[0]);
    return response;
  }
  async function api(who,path,body,status=200){
    const response=await request(who,path,body);
    const json=await response.json();
    assert.equal(response.status,status,path+' '+JSON.stringify(json));
    return json;
  }
  for(const [number,displayName] of [[a,'林晓'],[b,'周宁']])
    await api(number,'/register',{number,displayName,password:'synthetic test only'});
  const {request:invite}=await api(a,'/friend-requests',{number:b});
  const {conversation:{id}}=await api(b,'/friend-requests/'+invite.id+'/accept',{});
  const chat='/conversations/'+id,messages=chat+'/messages';
  const revision=store.access(a,id).membershipRevision;
  const name='交接清单.txt',oldText='旧表：东门',newText='新表：北门';
  async function upload(chatId,text,nonce){
    const response=await request(a,'/conversations/'+chatId+'/files',Buffer.from(text),{
      'X-Social-Account':a,'X-Social-File-Name':encodeURIComponent(name),'X-Social-Client-Id':nonce,
      'X-Social-Member-Revision':store.access(a,chatId).membershipRevision});
    assert.equal(response.status,200);
    return (await response.json()).message.id;
  }
  const old=await upload(id,oldText,'old_list_test');
  const {message:reply}=await api(a,messages,{text:'旧表发错了，请用下一份。',replyTo:old,clientId:'list_reply_test'});
  const replacement=await upload(id,newText,'new_list_test');
  const identical=await upload(id,oldText,'independent_test');
  const url=mid=>messages+'/'+mid+'/file/download?account='+b;
  const recall=messages+'/'+old+'/recall';
  const saved=await request(b,url(old));
  assert.equal(saved.status,200);
  assert.equal(saved.headers.get('cache-control'),'no-store');
  const savedBytes=Buffer.from(await saved.arrayBuffer());
  assert.equal(savedBytes.toString(),oldText);
  await api(b,recall,{expectedAccount:b,revision:store.access(b,id).membershipRevision},404);
  await api(a,recall,{expectedAccount:b,revision},409);
  await api(a,recall,{expectedAccount:a,revision:'stale'},409);
  const group=(await api(a,'/groups',{title:'文件范围核对',memberNumbers:[b]})).conversation.id;
  const groupMessage=await upload(group,oldText,'group_list_test');
  await api(a,'/conversations/'+group+'/messages/'+groupMessage+'/recall',
    {expectedAccount:a,revision:store.group(a,group).membershipRevision},403);
  assert.equal((await request(b,url(old))).status,200);
  const cursor=(await api(b,messages+'?removedAfter=latest')).moderation.cursor;
  const results=await Promise.all([1,2].map(()=>api(a,recall,{expectedAccount:a,revision})));
  assert.deepEqual(results[0],results[1]);
  const tombstone=results[0].recalledMessage;
  assert.equal(tombstone.id,old);
  assert.equal(tombstone.removed,true);
  assert.equal(tombstone.recalledKind,'file');
  assert.equal(tombstone.recalled,true);
  assert.ok(!tombstone.attachment&&!tombstone.text.includes(name));
  assert.equal(store.one('SELECT count(*) AS n FROM message_files WHERE message=?',old).n,0);
  assert.equal(store.one('SELECT count(*) AS n FROM recalled_message_files').n,1);
  const history=await api(b,messages+'?removedAfter='+cursor);
  assert.deepEqual(history.moderation.recalledIds,[old]);
  assert.deepEqual(history.messages.find(m=>m.id===reply.id).quote,{unavailable:true});
  assert.deepEqual(history.messages.find(m=>m.id===old),tombstone);
  for(const headers of [{},{Range:'bytes=0-3'}]){
    const response=await request(b,url(old),undefined,headers);
    assert.equal(response.status,404);
    assert.equal((await response.json()).error.code,'unknown_file');
  }
  for(const [mid,expected] of [[replacement,newText],[identical,oldText]]){
    const response=await request(b,url(mid));
    assert.equal(response.status,200);
    assert.equal(await response.text(),expected);
  }
  assert.equal(savedBytes.toString(),oldText);
  await api(a,messages+'/'+old+'/recall-text',{expectedAccount:a,revision},404);
});
