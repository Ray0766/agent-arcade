'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {once}=require('node:events');
const http=require('node:http');
const {randomUUID}=require('node:crypto');
const {SocialStore}=require('./store.cjs');
const {createServer}=require('./http.cjs');

test('owner, two current friends and a reopened invitation share the live visit policy',async t=>{
  const planet='p-'+randomUUID();
  let issuer,hold;
  const world=http.createServer(async(req,res)=>{
    if(req.url==='/healthz')return res.end('{"ok":true}');
    assert.equal(req.url,'/api/friends-home');
    let raw='';for await(const part of req)raw+=part;
    const {ticket,expectedAccount}=JSON.parse(raw);
    const redeem=await fetch(issuer+'/api/v1/world-session-ticket/redeem',{
      method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({ticket,worldOrigin})});
    assert.equal((await redeem.json()).account,expectedAccount);
    if(hold){hold.started.resolve();await hold.release.promise;}
    res.end(JSON.stringify({ok:true,account:expectedAccount,planetId:planet,planetName:'青禾的花影小星球'}));
  }).listen(0,'127.0.0.1');
  await once(world,'listening');
  const worldOrigin='http://127.0.0.1:'+world.address().port;
  const previous=process.env.LITTLE_WORLDS_ORIGIN;
  process.env.LITTLE_WORLDS_ORIGIN=worldOrigin;
  const store=new SocialStore(':memory:'),server=createServer(store).listen(0,'127.0.0.1');
  await once(server,'listening');
  issuer='http://127.0.0.1:'+server.address().port;
  t.after(()=>{
    hold?.release.resolve();server.closeAllConnections();server.close();world.closeAllConnections();world.close();store.db.close();
    if(previous===undefined)delete process.env.LITTLE_WORLDS_ORIGIN;else process.env.LITTLE_WORLDS_ORIGIN=previous;
  });
  async function call(path,body,headers={}){
    const res=await fetch(issuer+'/api/v1/'+path,{method:body?'POST':'GET',
      headers:{'Content-Type':'application/json',...headers},body:body&&JSON.stringify(body)});
    return {status:res.status,data:await res.json(),cookie:res.headers.getSetCookie()[0]?.split(';')[0]};
  }
  async function actor(number,displayName){
    const {cookie,status}=await call('register',{number,displayName,password:'sample-local-test'});
    assert.equal(status,200);
    return (path,body,overrides)=>call(path,body,{Cookie:cookie,'X-Social-Account':number,...overrides});
  }
  const owner='qing_he',a='guest_a',b='guest_b';
  const room=await actor(owner,'青禾'),guestA=await actor(a,'小满'),guestB=await actor(b,'小满');
  const befriend=number=>store.decide(owner,store.request(number,owner).id,true);
  befriend(a);befriend(b);
  const route='planet-visits?audience=1';
  const read=async()=>(await room(route)).data;
  const save=(mode,selectedNumbers,revision)=>room('planet-visits',{expectedAccount:owner,worldOrigin,mode,selectedNumbers,revision});
  const before=store.one('SELECT total_changes() n').n;
  const empty=await read();
  assert.equal(empty.mode,'closed');
  assert.deepEqual(empty.friends,[{number:a,displayName:'小满'},{number:b,displayName:'小满'}]);
  assert.equal((await guestA(route,undefined,{'X-Social-Account':owner})).status,409);
  assert.equal(store.one('SELECT total_changes() n').n,before);
  assert.equal((await save('selected',['stranger'],empty.revision)).status,403);
  assert.equal((await save('selected',['arcade_ju'],empty.revision)).status,403);
  const both=await save('selected',[a,b],empty.revision);
  assert.deepEqual(both.data.selectedNumbers,[a,b]);
  assert.equal(store.one('SELECT visits FROM friend_world_homes').visits,'closed');
  const chat=store.direct(owner,a).id,invite='conversations/'+chat+'/planet-invite';
  const sent=await room(invite,{expectedAccount:owner,revision:store.access(owner,chat).membershipRevision,
    clientId:randomUUID(),world:worldOrigin,planet});
  assert.equal(sent.status,200);
  const card=invite+'/'+sent.data.message.id;
  const check=async(person,number)=>{
    const grant=await person('world-session-ticket',{expectedAccount:number,worldOrigin});
    const redeemed=await call('world-session-ticket/redeem',{ticket:grant.data.ticket,worldOrigin,visitorCheck:true});
    return async()=>(await call('world-visit-status',{worldOrigin,planetId:planet},
      {Authorization:'Bearer '+redeemed.data.visitAccess})).data;
  };
  const statusA=await check(guestA,a),statusB=await check(guestB,b);
  const summary='friend-planet?number='+owner+'&available=1&summary=1';
  assert.deepEqual(await statusA(),{allowed:true,displayName:'青禾'});
  assert.equal((await guestA(card)).status,200);
  assert.equal((await guestA(summary)).data.planetName,'青禾的花影小星球');
  const one=await save('selected',[b],both.data.revision);
  assert.equal(one.status,200);
  assert.deepEqual(await statusA(),{allowed:false});
  assert.deepEqual(await statusB(),{allowed:true,displayName:'青禾'});
  assert.equal((await guestA(summary)).data.planetId,null);
  assert.equal((await guestB(summary)).data.planetId,planet);
  assert.equal((await guestA(card)).status,403);
  assert.equal((await save('all',[],both.data.revision)).status,409);
  const remove=number=>{
    const id=store.direct(owner,number).id;
    store.removeFriend(owner,id,{expectedAccount:owner,number,revision:store.access(owner,id).membershipRevision});
  };
  remove(b);
  assert.deepEqual(await statusB(),{allowed:false});
  befriend(b);
  assert.deepEqual((await read()).selectedNumbers,[]);
  assert.deepEqual(await statusB(),{allowed:false});
  assert.equal((await save('selected',[b],one.data.revision)).status,409);

  // The delayed approval competes first with a reset friendship, then with closing the home.
  const delay=()=>hold={started:Promise.withResolvers(),release:Promise.withResolvers()};
  for(const change of ['friendship','close']){
    const state=await read(),wait=delay();
    const pending=save('selected',[a],state.revision);
    await wait.started.promise;
    try{
      if(change==='friendship'){remove(a);befriend(a);}
      else assert.equal((await save('closed',[],state.revision)).status,200);
    }finally{wait.release.resolve();hold=null;}
    assert.equal((await pending).status,409);
    assert.deepEqual(await statusA(),{allowed:false});
  }
  // Legacy explicit toggles and resident-only records keep their original behavior.
  assert.equal((await room('planet-visits',{expectedAccount:owner,worldOrigin,sharing:true})).status,200);
  assert.equal((await read()).mode,'all');
  remove(a);assert.deepEqual(await statusA(),{allowed:false});
  befriend(a);assert.deepEqual(await statusA(),{allowed:true,displayName:'青禾'});
  store.run("UPDATE friend_world_homes SET visits='residents',resident_source='fixture' WHERE account=?",owner);
  assert.equal((await read()).mode,'all');
  assert.deepEqual(await statusA(),{allowed:true,displayName:'青禾'});
  const disconnect=()=>room('planet-residents',{expectedAccount:owner,action:'disconnect',
    sourceId:source,worldOrigin});
  const source=randomUUID();
  store.run('UPDATE friend_world_homes SET resident_source=? WHERE account=?',source,owner);
  assert.equal((await disconnect()).status,200);
  assert.equal((await read()).mode,'closed');
  store.run("UPDATE friend_world_homes SET visits='residents',resident_source=? WHERE account=?",source,owner);
  assert.equal((await save('selected',[b],(await read()).revision)).status,200);
  assert.equal((await disconnect()).status,200);
  assert.deepEqual((await read()).selectedNumbers,[b]);
  assert.deepEqual(await statusB(),{allowed:true,displayName:'青禾'});
  assert.deepEqual(await statusA(),{allowed:false});
  assert.equal((await save('selected',[],(await read()).revision)).data.mode,'selected');
  assert.deepEqual(await statusB(),{allowed:false});
  assert.equal((await room('planet-visits',{expectedAccount:owner,worldOrigin,sharing:false})).status,200);
  assert.equal((await read()).mode,'closed');
  assert.deepEqual(await statusB(),{allowed:false});
  assert.equal(store.one('SELECT count(*) n FROM messages').n,1);
});
