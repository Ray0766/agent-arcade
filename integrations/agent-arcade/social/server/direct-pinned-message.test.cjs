'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {once}=require('node:events');
const {SocialStore,AI_NUMBER}=require('./store.cjs');
const {createServer}=require('./http.cjs');

test('friends share one versioned text pin within their current relationship and common history',async t=>{
  const store=new SocialStore(':memory:');
  const server=createServer(store).listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(async()=>{server.closeAllConnections();await new Promise(done=>server.close(done));store.db.close();});
  const base='http://127.0.0.1:'+server.address().port+'/api/v1';
  const a='swap_lin',b='swap_zhou',cookies=new Map();
  async function request(who,route,body){
    const res=await fetch(base+route,{method:body?'POST':'GET',headers:{'Content-Type':'application/json',Cookie:cookies.get(who)||''},
      ...(body&&{body:JSON.stringify(body)})});
    if(res.headers.has('set-cookie'))cookies.set(who,res.headers.get('set-cookie').split(';')[0]);
    return {status:res.status,data:await res.json()};
  }
  async function api(who,route,body,status=200){
    const res=await request(who,route,body);
    assert.equal(res.status,status,route+' '+JSON.stringify(res.data));
    return res.data;
  }
  for(const [number,displayName] of [[a,'林晓'],[b,'周宁']])
    await api(number,'/register',{number,displayName,password:'synthetic only'});
  async function connect(){
    const {request}=await api(a,'/friend-requests',{number:b});
    return (await api(b,'/friend-requests/'+request.id+'/accept',{})).conversation.id;
  }
  const id=await connect(),chat='/conversations/'+id,route=chat+'/pinned-message';
  const rev=who=>store.access(who,id).membershipRevision;
  const edit=(who,message,expectedRevision)=>({expectedAccount:who,membershipRevision:rev(who),message,expectedRevision});
  const read=async who=>(await api(who,chat)).conversation;
  const send=async(who,text,clientId,replyTo)=>(await api(who,chat+'/messages',{text,clientId,replyTo})).message.id;
  const east=await send(a,'换书取件点：东门服务台。','swap_east');
  const north=await send(b,'换书取件点：北门服务台。','swap_north');
  const reply=await send(a,'这周按这里走。','swap_reply',north);
  assert.equal((await read(a)).directPinRevision,null);
  assert.equal((await read(b)).directPinnedMessage,null);
  const group=(await api(a,'/groups',{title:'隔离换书群',memberNumbers:[b]})).conversation.id;
  const foreign=(await api(a,'/conversations/'+group+'/messages',{text:'另一个群的安排',clientId:'swap_group'})).message.id;
  await api(a,route,edit(a,foreign,null),404);
  for(const other of [group,store.openDirect(a,AI_NUMBER).id]){
    assert.ok(!Object.hasOwn((await api(a,'/conversations/'+other)).conversation,'directPinRevision'));
    await api(a,'/conversations/'+other+'/pinned-message',{...edit(a,east,null),membershipRevision:store.access(a,other).membershipRevision},403);
  }
  await api(a,route,edit(b,east,null),409);
  const uploaded=await fetch(base+chat+'/files',{method:'POST',headers:{Cookie:cookies.get(a),
    'Content-Type':'application/octet-stream','X-Social-Account':a,'X-Social-Member-Revision':rev(a),
    'X-Social-Client-Id':'swap_file','X-Social-File-Name':'booking.txt'},body:Buffer.from('普通文件')});
  assert.equal(uploaded.status,200);
  const file=(await uploaded.json()).message;
  assert.equal((await api(a,route,edit(a,file.id,null),400)).error.code,'direct_pin_text');
  const race=await Promise.all([request(a,route,edit(a,east,null)),request(b,route,edit(b,north,null))]);
  assert.deepEqual(race.map(r=>r.status).sort(),[200,409]);
  assert.equal(race.find(r=>r.status===409).data.error.code,'direct_pin_changed');
  const won=race.find(r=>r.status===200).data;
  assert.deepEqual((await read(a)).directPinnedMessage,(await read(b)).directPinnedMessage);
  const next=won.pinnedMessage.id===east?north:east;
  const setBy=won.pinnedMessage.setBy.number===a?b:a;
  const updated=await api(setBy,route,edit(setBy,next,won.revision));
  assert.equal(updated.pinnedMessage.id,next);
  assert.equal(updated.pinnedMessage.setBy.number,setBy);
  assert.equal(updated.pinnedMessage.setBy.displayName,setBy===a?'林晓':'周宁');
  assert.notEqual(updated.revision,won.revision);
  for(const who of [a,b]){
    const data=await api(who,chat+'/history-search?account='+who+'&around='+next);
    assert.equal(data.anchor,next);
    assert.equal(data.messages.find(m=>m.id===next).text,updated.pinnedMessage.preview);
  }
  const cleared=await api(a,route,edit(a,null,updated.revision));
  assert.equal(cleared.pinnedMessage,null);
  await api(b,route,edit(b,next,updated.revision),409);
  const active=await api(b,route,edit(b,east,cleared.revision));
  await api(a,chat+'/messages/'+east+'/recall',{expectedAccount:a,revision:rev(a)});
  const after=await read(b);
  assert.equal(after.directPinnedMessage,null);
  assert.notEqual(after.directPinRevision,active.revision);
  await api(a,route,edit(a,east,after.directPinRevision),404);
  const beforeRemove=await api(a,route,edit(a,reply,after.directPinRevision));
  const stale=edit(b,north,beforeRemove.revision);
  await api(a,chat+'/remove-friend',{number:b,expectedAccount:a,revision:rev(a)});
  assert.ok(!Object.hasOwn(await read(b),'directPinnedMessage'));
  await api(b,route,edit(b,north,beforeRemove.revision),403);
  assert.equal(await connect(),id);
  assert.notEqual(rev(b),stale.membershipRevision);
  assert.equal((await read(b)).directPinnedMessage,null);
  await api(b,route,stale,409);
  // A history floor belonging only to the peer must also exclude the old text.
  store.run('UPDATE members SET since=? WHERE chat=? AND account=?',reply,id,b);
  await api(a,route,edit(a,north,null),404);
  const fresh=await send(a,'下周换书仍在北门。','swap_fresh');
  await api(a,route,edit(a,fresh,null));
  assert.equal((await read(b)).directPinnedMessage.id,fresh);
  assert.equal(store.one('SELECT count(*) AS n FROM messages WHERE chat=?',id).n,5);
  store.run('UPDATE members SET since=? WHERE chat=? AND account=?',fresh,id,b);
  for(const who of [a,b])assert.equal((await read(who)).directPinnedMessage,null);
});
