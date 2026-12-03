'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {once}=require('node:events');
const {SocialStore,AI_NUMBER}=require('./store.cjs');
const {createServer}=require('./http.cjs');

test('deliver files together, keep each original address, and expose only currently readable items',async t=>{
  const store=new SocialStore(':memory:'),server=createServer(store).listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(async()=>{server.closeAllConnections();await new Promise(done=>server.close(done));store.db.close();});
  const base='http://127.0.0.1:'+server.address().port+'/api/v1',cookies=new Map();
  const a='supply_lin',b='supply_zhou';
  async function request(who,route,body,headers={}){
    const json=body&&!(body instanceof FormData);
    const response=await fetch(base+route,{method:body?'POST':'GET',
      headers:{Cookie:cookies.get(who)||'',...(json&&{'Content-Type':'application/json'}),...headers},
      ...(body&&{body:json?JSON.stringify(body):body})});
    if(response.headers.has('set-cookie'))cookies.set(who,response.headers.get('set-cookie').split(';')[0]);
    return response;
  }
  async function api(who,route,body,status=200,headers){
    const response=await request(who,route,body,headers),result=await response.json();
    assert.equal(response.status,status,route+' '+JSON.stringify(result));return result;
  }
  for(const [number,displayName] of [[a,'林晓'],[b,'周宁']])
    await api(number,'/register',{number,displayName,password:'synthetic only'});
  async function connect(){
    const {request}=await api(a,'/friend-requests',{number:b});
    return (await api(b,'/friend-requests/'+request.id+'/accept',{})).conversation.id;
  }
  const id=await connect(),chat='/conversations/'+id,route=chat+'/file-batches';
  const rows=[['物资清单.txt','清单：水壶两只。'],['领取说明.txt','说明：到北门领取。']];
  const headers={'X-Social-Account':a,'X-Social-Member-Revision':store.access(a,id).membershipRevision,'X-Social-Client-Id':'supply_batch_001'};
  const form=entries=>{const data=new FormData();for(const [name,text] of entries)data.append('files',new Blob([text]),name);return data;};
  const count=()=>store.one('SELECT count(*) AS n FROM messages WHERE chat=?',id).n;
  assert.equal(count(),0);
  await api(a,route,form(rows.slice(0,1)),400,headers);
  await api(a,route,form([rows[0],['NUL.txt','bad']]),400,headers);
  await api(a,route,form(Array(9).fill(rows[0])),400,headers);
  await api(a,route,form(rows),409,{...headers,'X-Social-Account':b});
  await api(a,route,form(rows),409,{...headers,'X-Social-Member-Revision':'stale'});
  const group=(await api(a,'/groups',{title:'隔离物资组',memberNumbers:[b]})).conversation.id;
  for(const other of [group,store.openDirect(a,AI_NUMBER).id])
    await api(a,'/conversations/'+other+'/file-batches',form(rows),403,{...headers,'X-Social-Member-Revision':store.access(a,other).membershipRevision});
  // Force the second insert to fail after the first message has been staged.
  store.db.exec("CREATE TEMP TRIGGER fail_tail BEFORE INSERT ON chat_file_batch_items WHEN NEW.position=2 BEGIN SELECT RAISE(ABORT,'fixture'); END");
  await api(a,route,form(rows),500,headers);
  store.db.exec('DROP TRIGGER fail_tail');
  assert.equal(count(),0);
  assert.equal(store.one('SELECT count(*) AS n FROM chat_file_batches').n,0);
  const [first,retry]=await Promise.all([api(a,route,form(rows),200,headers),api(a,route,form(rows),200,headers)]);
  assert.deepEqual(first,retry);
  const items=first.messages.map(row=>row.attachment),ids=first.messages.map(row=>row.id);
  assert.deepEqual(items.map(item=>item.name),rows.map(([name])=>name));
  const batch=items[0].fileBatch.id;
  assert.deepEqual(items.map(item=>item.fileBatch),[1,2].map(index=>({id:batch,index,total:2,available:2})));
  assert.equal(count(),2);
  await api(a,route,form(rows.toReversed()),409,headers);
  const history=async()=>(await api(b,chat+'/messages')).messages;
  assert.deepEqual((await history()).map(row=>row.attachment),items);
  const download=mid=>request(b,chat+'/messages/'+mid+'/file/download?account='+b);
  for(const [index,mid] of ids.entries())assert.equal(await (await download(mid)).text(),rows[index][1]);
  const shared=async()=>(await api(b,chat+'/shared-media/direct-files',undefined,200,{'X-Social-Account':b})).items;
  assert.deepEqual((await shared()).map(row=>row.id),ids.toReversed());
  const reply=(await api(b,chat+'/messages',{text:'北门几点开放？',clientId:'supply_question',replyTo:ids[1]})).message;
  assert.equal((await history()).find(row=>row.id===reply.id).quote.id,ids[1]);
  assert.equal((await api(a,chat+'/history-search?account='+a+'&around='+ids[1])).anchor,ids[1]);
  await api(a,chat+'/messages/'+ids[0]+'/recall',{expectedAccount:a,revision:headers['X-Social-Member-Revision']});
  const afterRetry=await api(a,route,form(rows),200,headers);
  assert.equal(afterRetry.messages[0].attachment,undefined);
  assert.deepEqual(afterRetry.messages[1].attachment.fileBatch,{id:batch,index:2,total:2,available:1});
  assert.equal((await download(ids[0])).status,404);
  assert.equal(await (await download(ids[1])).text(),rows[1][1]);
  assert.deepEqual((await shared()).map(row=>row.id),[ids[1]]);
  await api(a,chat+'/remove-friend',{number:b,expectedAccount:a,revision:headers['X-Social-Member-Revision']});
  const revoked=await history();
  assert.ok(!JSON.stringify(revoked).includes(rows[1][0]));
  assert.equal(revoked.find(row=>row.id===ids[1]).attachment,undefined);
  assert.equal((await download(ids[1])).status,404);
  await api(a,route,form(rows),403,headers);
  assert.equal(await connect(),id);
  await api(a,route,form(rows),409,headers);
  assert.equal((await download(ids[1])).status,404);
  assert.deepEqual(await shared(),[]);
  assert.equal(count(),3);
});
