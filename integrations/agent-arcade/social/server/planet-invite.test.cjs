'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {once}=require('node:events');
const http=require('node:http');
const {randomUUID}=require('node:crypto');
const {createServer}=require('./http.cjs');
const {SocialStore}=require('./store.cjs');

test('a visit invitation is a reference to the original shared home, never a grant',async t=>{
  const world=http.createServer((_,res)=>res.end('{"ok":true}')).listen(0,'127.0.0.1');
  await once(world,'listening');
  const worldOrigin='http://127.0.0.1:'+world.address().port;
  const previous=process.env.LITTLE_WORLDS_ORIGIN;
  process.env.LITTLE_WORLDS_ORIGIN=worldOrigin;
  t.after(()=>{if(previous===undefined)delete process.env.LITTLE_WORLDS_ORIGIN;else process.env.LITTLE_WORLDS_ORIGIN=previous;});
  const store=new SocialStore(':memory:'),server=createServer(store).listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(()=>{server.closeAllConnections();server.close();world.closeAllConnections();world.close();store.db.close();});
  const origin='http://127.0.0.1:'+server.address().port;
  async function actor(number){
    const res=await fetch(origin+'/api/v1/register',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({number,displayName:number,password:'fixture-visit-test'})});
    assert.equal(res.status,200);
    const cookie=res.headers.getSetCookie()[0].split(';')[0];
    return (route,data)=>fetch(origin+'/api/v1/'+route,{method:data?'POST':'GET',headers:{Cookie:cookie,'X-Social-Account':number,'Content-Type':'application/json'},body:data&&JSON.stringify(data)});
  }
  const owner=await actor('qing_he'),guest=await actor('xiao_man');
  store.decide('qing_he',store.request('xiao_man','qing_he').id,true);
  const chat=store.openDirect('qing_he','xiao_man').id,route='conversations/'+chat+'/planet-invite';
  const bind=(account,planet)=>store.run("INSERT INTO friend_world_homes(account,issuer,world,visits,planet) VALUES(?,?,?,'allowed',?)",account,origin,worldOrigin,planet);
  bind('xiao_man','p-'+randomUUID());
  assert.equal((await owner(route)).status,403);
  const planet='p-'+randomUUID();bind('qing_he',planet);
  const data={expectedAccount:'qing_he',revision:store.access('qing_he',chat).membershipRevision,clientId:randomUUID(),world:worldOrigin,planet};
  const {message}=await (await owner(route,data)).json();
  assert.equal(message.planetInvite,true);
  assert.equal((await (await owner(route,data)).json()).message.id,message.id);
  const open=route+'/'+message.id;
  assert.equal((await guest(open)).status,200);
  assert.equal((await owner(open)).status,404);
  const home=open+'/home';
  assert.deepEqual(await (await owner(home)).json(),{account:'qing_he',number:'xiao_man'});
  assert.equal((await guest(home)).status,404);
  store.run("UPDATE friend_world_homes SET planet=? WHERE account='qing_he'",'p-'+randomUUID());
  assert.equal((await guest(open)).status,403);
  store.run("UPDATE friend_world_homes SET planet=?,visits='closed' WHERE account='qing_he'",planet);
  assert.equal((await guest(open)).status,403);
  assert.equal((await owner(home)).status,200);
  assert.equal(store.one('SELECT count(*) n FROM messages WHERE chat=?',chat).n,1);
  store.removeFriend('qing_he',chat,{expectedAccount:'qing_he',number:'xiao_man',
    revision:store.access('qing_he',chat).membershipRevision});
  assert.equal((await owner(home)).status,403);
  assert.equal((await guest(open)).status,403);
});
