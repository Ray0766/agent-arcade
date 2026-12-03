'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {once}=require('node:events');
const {SocialStore,AI_NUMBER}=require('./store.cjs');
const {createDeepSeekProvider}=require('./ai-deepseek.cjs');
const {createServer}=require('./http.cjs');

test('a handoff changes only the owner of the original group after the designated current member accepts',async t=>{
  const store=new SocialStore(':memory:');
  const provider=createDeepSeekProvider('synthetic',{fetchImpl:()=>assert.fail('unexpected model request')});
  const server=createServer(store,{aiProvider:provider,groupAiProviders:[provider]}).listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(async()=>{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));store.db.close();});
  const base='http://127.0.0.1:'+server.address().port+'/api/v1';
  const a='book_host',b='book_next',c='book_reader',cookies=new Map();
  async function api(who,route,body,status=200){
    const res=await fetch(base+route,{method:body?'POST':'GET',headers:{Cookie:cookies.get(who)||'','Content-Type':'application/json'},
      ...(body&&{body:JSON.stringify(body)})});
    if(res.headers.has('set-cookie'))cookies.set(who,res.headers.get('set-cookie').split(';')[0]);
    const json=await res.json();
    assert.equal(res.status,status,route+' '+JSON.stringify(json));
    return json;
  }
  for(const [number,displayName] of [[a,'林晓'],[b,'周宁'],[c,'陈屿']]){
    await api(number,'/register',{number,displayName,password:'isolated test only'});
    if(number!==a){
      const {request}=await api(a,'/friend-requests',{number});
      await api(number,'/friend-requests/'+request.id+'/accept',{});
    }
  }
  const {conversation:{id}}=await api(a,'/groups',{title:'周末读书会',memberNumbers:[b,c]});
  const group='/groups/'+id,chat='/conversations/'+id+'/messages',endpoint=group+'/owner-transfer';
  const membership=who=>store.group(who,id).membershipRevision;
  const read=(who,status=200)=>api(who,endpoint+'?'+new URLSearchParams({account:who,membershipRevision:membership(who)}),undefined,status);
  const act=(who,data,status=200)=>api(who,endpoint,{expectedAccount:who,membershipRevision:membership(who),...data},status);
  let nonce=0;
  async function draft(to){
    const {revision,candidates}=await read(a);
    return {action:'offer',clientId:'handoff_'+(++nonce),target:to,targetRevision:candidates.find(row=>row.number===to).membershipRevision,revision};
  }
  const m=(await api(a,chat,{text:'本周读《城南旧事》。',clientId:'book_message_01'})).message.id;
  const announce=(who,text,revision,status=200)=>api(who,group+'/announcement',{expectedAccount:who,action:'save',text,revision},status);
  const first=await announce(a,'东门见',null);
  await api(a,group+'/ai',{number:AI_NUMBER,expectedAccount:a,enabled:true});
  await api(c,group+'/ai-consent',{number:AI_NUMBER,provider:'deepseek',expectedAccount:c,enabled:true});
  const consent=()=>store.all('SELECT * FROM ai_group_role_consents WHERE chat=?',id);
  const originalConsent=consent();
  assert.equal(originalConsent[0].human,c);
  assert.deepEqual((await read(a)).candidates.map(row=>row.number).sort(),[b,c].sort());
  const before=await read(c);
  assert.deepEqual(before,{owner:a,revision:'0',candidates:[],offer:null});
  assert.equal(store.one('SELECT count(*) AS n FROM group_owner_transfers').n,0);
  const pin=(who,message,expectedRevision,status=200)=>api(who,group+'/pinned-message',
    {expectedAccount:who,membershipRevision:membership(who),expectedRevision,message},status);
  const pinned=await pin(a,m,null);
  await pin(b,null,pinned.revision,403);
  await act(a,{...await draft(b),target:AI_NUMBER},409);
  const firstDraft=await draft(b);
  const pair=await Promise.all([act(a,firstDraft),act(a,firstDraft)]);
  const initial=pair[0].offer.id;
  assert.equal(pair[1].offer.id,initial);
  assert.deepEqual(await read(c),before);
  assert.equal((await read(b)).offer.from.number,a);
  const decide=(who,action,offerId,status=200)=>act(who,{action,offerId},status);
  await decide(c,'accept',initial,403);
  await decide(a,'accept',initial,403);
  await act(a,await draft(c),409);
  await decide(b,'decline',initial);
  await decide(b,'decline',initial);
  await decide(b,'accept',initial,409);
  const cancelled=(await act(a,await draft(b))).offer.id;
  await decide(a,'cancel',cancelled);
  await decide(b,'accept',cancelled,409);
  const staleDraft=await draft(b);
  const stale=(await act(a,staleDraft)).offer.id;
  await api(a,group+'/remove',{number:b});
  await api(b,endpoint+'?account='+b+'&membershipRevision='+staleDraft.targetRevision,undefined,404);
  await api(a,group+'/members',{memberNumbers:[b]});
  assert.notEqual(membership(b),staleDraft.targetRevision);
  assert.equal((await read(b)).offer,null);
  await act(b,{action:'accept',offerId:stale,membershipRevision:staleDraft.targetRevision},409);
  await decide(b,'accept',stale,409);
  await act(a,{...staleDraft,clientId:'stale_new_nonce'},409);
  const current=(await act(a,await draft(b))).offer.id;
  await act(b,{action:'accept',offerId:current,expectedAccount:c},409);
  const memberships=()=>store.all('SELECT * FROM members WHERE chat=? ORDER BY account',id);
  const originalMembers=memberships();
  const accepted=await Promise.all([decide(b,'accept',current),decide(b,'accept',current)]);
  assert.deepEqual(accepted.map(result=>result.owner),[b,b]);
  assert.equal(store.one("SELECT count(*) AS n FROM group_owner_transfers WHERE state='accepted'").n,1);
  assert.deepEqual(memberships(),originalMembers);
  assert.deepEqual(consent(),originalConsent);
  assert.deepEqual(store.all('SELECT id FROM messages WHERE chat=?',id).map(row=>row.id),[m]);
  assert.deepEqual((await api(b,chat)).messages,[]);
  assert.equal(store.conversation(c,id).ownerNumber,b);
  assert.equal(store.conversation(c,id).pinnedMessage.id,m);
  await pin(a,null,pinned.revision,403);
  await pin(b,null,pinned.revision);
  await announce(a,'旧窗口',first.announcement.revision,403);
  await announce(b,'改在北门见',first.announcement.revision);
  await api(a,group+'/remove',{number:c},403);
  await api(b,group+'/leave',{},403);
  await api(a,group+'/leave',{});
  assert.equal((await api(c,group+'/announcement')).announcement.text,'改在北门见');
  assert.equal((await api(c,chat)).messages[0].text,'本周读《城南旧事》。');
  await api(b,group+'/remove',{number:c});
  assert.equal(store.conversation(b,id).ownerNumber,b);
});
