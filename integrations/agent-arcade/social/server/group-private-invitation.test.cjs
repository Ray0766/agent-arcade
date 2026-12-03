'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {once}=require('node:events');
const {SocialStore}=require('./store.cjs');
const {createServer}=require('./http.cjs');

test('a friend accepts an original private invitation at the current group history floor',async t=>{
  const store=new SocialStore(':memory:'),server=createServer(store).listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(async()=>{server.closeAllConnections();await new Promise(done=>server.close(done));store.db.close();});
  const base='http://127.0.0.1:'+server.address().port+'/api/v1',cookies=new Map();
  const a='inviter_lin',b='reader_zhou',c='owner_chen';
  async function request(who,route,body){
    const res=await fetch(base+route,{method:body?'POST':'GET',headers:{Cookie:cookies.get(who)||'','Content-Type':'application/json'},
      ...(body&&{body:JSON.stringify(body)})});
    if(res.headers.has('set-cookie'))cookies.set(who,res.headers.get('set-cookie').split(';')[0]);
    return {status:res.status,data:await res.json()};
  }
  async function api(who,route,body,status=200){
    const res=await request(who,route,body);
    assert.equal(res.status,status,route+' '+JSON.stringify(res.data));return res.data;
  }
  for(const [number,displayName] of [[a,'林晓'],[b,'周宁'],[c,'陈屿']])
    await api(number,'/register',{number,displayName,password:'synthetic test only'});
  async function connect(from,to){
    const invite=await api(from,'/friend-requests',{number:to});
    return (await api(to,'/friend-requests/'+invite.request.id+'/accept',{})).conversation.id;
  }
  const ac=await connect(c,a),ab=await connect(a,b),cb=await connect(c,b);
  const title='周末换书小组';
  const {conversation:group}=await api(c,'/groups',{title,memberNumbers:[a]});
  assert.equal(group.canInviteFriends,true);
  const root='/groups/'+group.id,route=root+'/member-invitations',groupChat='/conversations/'+group.id;
  const revision=(who,chat)=>store.access(who,chat).membershipRevision;
  const joined=()=>store.one('SELECT * FROM members WHERE chat=? AND account=?',group.id,b);
  let n=0;
  async function draft(from=a){
    const membershipRevision=revision(from,group.id);
    const preview=await api(from,route+'?'+new URLSearchParams({account:from,membershipRevision,number:b}));
    assert.deepEqual(preview.target,{number:b,displayName:'周宁'});
    assert.equal(preview.directId,from===a?ab:cb);
    return {number:b,expectedAccount:from,membershipRevision,directId:preview.directId,
      directRevision:preview.directRevision,expectedTitle:preview.group.title,clientId:'invite_nonce_'+(++n)};
  }
  const path=(chat,mid)=>'/conversations/'+chat+'/messages/'+mid+'/group-invitation';
  const read=(who,chat,mid,status=200)=>api(who,path(chat,mid)+'?'+new URLSearchParams({account:who,membershipRevision:revision(who,chat)}),undefined,status);
  const body=(who,chat,action)=>({expectedAccount:who,membershipRevision:revision(who,chat),action});
  const decide=(who,chat,mid,action,status=200)=>api(who,path(chat,mid),body(who,chat,action),status);
  const offer=async(from=a)=>(await api(from,route,await draft(from))).message.id;
  const prepared=await draft();
  assert.equal(joined(),undefined);
  assert.equal(store.one('SELECT count(*) AS n FROM group_private_invitations').n,0);
  await api(a,route,{...prepared,directId:ac},409);
  await api(a,route,{...prepared,expectedTitle:'不是这个群'},409);
  const sent=await Promise.all([api(a,route,prepared),api(a,route,prepared)]);
  assert.deepEqual(sent[0],sent[1]);
  const mid=sent[0].message.id;
  assert.equal(sent[0].message.groupInvitation,true);
  assert.ok(!JSON.stringify(sent[0].message).includes(title));
  assert.equal((await read(b,ab,mid)).canAccept,true);
  assert.equal((await read(a,ab,mid)).canCancel,true);
  await api(b,groupChat,undefined,404);
  await read(c,ac,mid,404);
  await decide(a,ab,mid,'accept',403);
  await decide(b,ab,mid,'cancel',403);
  await api(a,route,await draft(),409);
  const race=await Promise.all([request(b,path(ab,mid),body(b,ab,'decline')),request(a,path(ab,mid),body(a,ab,'cancel'))]);
  assert.deepEqual(race.map(r=>r.status).sort(),[200,409]);
  const result=race.find(r=>r.status===200).data.state;
  assert.equal((await read(b,ab,mid)).state,result);
  await decide(result==='declined'?b:a,ab,mid,result==='declined'?'decline':'cancel');
  await decide(b,ab,mid,'accept',409);
  assert.equal(joined(),undefined);
  const otherAction=result==='declined'?'cancel':'decline',otherActor=otherAction==='cancel'?a:b;
  const otherOffer=await offer();
  await decide(otherActor,ab,otherOffer,otherAction);
  await decide(b,ab,otherOffer,'accept',409);
  assert.equal(joined(),undefined);
  const stale=await offer();
  await api(a,root+'/leave',{});
  await api(c,root+'/members',{memberNumbers:[a]});
  assert.deepEqual((await read(b,ab,stale)).group,null);
  await decide(b,ab,stale,'accept',409);
  const friendship=await offer();
  await api(a,'/conversations/'+ab+'/remove-friend',{expectedAccount:a,revision:revision(a,ab),number:b});
  await read(b,ab,friendship,403);
  assert.equal(await connect(a,b),ab);
  assert.equal((await read(b,ab,friendship)).state,'expired');
  await decide(b,ab,friendship,'accept',409);
  const old=await offer();
  await api(c,root+'/members',{memberNumbers:[b]});
  await api(b,root+'/leave',{});
  await decide(b,ab,old,'accept',409);
  const active=await offer(),competing=await offer(c);
  const secret=await api(c,groupChat+'/messages',{text:'入群前商量周六借书。',clientId:'book_before_join'});
  // Fail the membership write after the decision starts; it must remain pending.
  store.db.exec("CREATE TEMP TRIGGER deny_join BEFORE INSERT ON members BEGIN SELECT RAISE(ABORT,'fixture'); END");
  await decide(b,ab,active,'accept',500);
  store.db.exec('DROP TRIGGER deny_join');
  assert.equal((await read(b,ab,active)).canAccept,true);
  assert.equal(joined(),undefined);
  const accepts=await Promise.all([decide(b,ab,active,'accept'),decide(b,ab,active,'accept')]);
  assert.deepEqual(accepts[0],accepts[1]);
  assert.deepEqual([accepts[0].state,accepts[0].group.id,accepts[0].canEnter],['accepted',group.id,true]);
  assert.equal(joined().since,secret.message.id);
  assert.deepEqual((await api(b,groupChat+'/messages')).messages,[]);
  assert.equal((await read(b,cb,competing)).state,'expired');
  assert.equal((await read(a,ab,active)).state,'accepted');
  const text='我带了两本书。';
  const answer=await api(b,groupChat+'/messages',{text,clientId:'book_after_join'});
  assert.equal((await api(a,groupChat+'/messages')).messages.at(-1).id,answer.message.id);
  await api(b,root+'/leave',{});
  await decide(b,ab,active,'accept',409);
  assert.equal(joined(),undefined);
  await api(c,root+'/members',{memberNumbers:[b]});
  assert.equal((await read(b,ab,active)).canEnter,false);
  assert.equal(store.one("SELECT count(*) AS n FROM group_private_invitations WHERE state='accepted'").n,1);
});
