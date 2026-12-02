'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createServer}=require('node:http');
const {once}=require('node:events');
const {SocialStore}=require('./store.cjs');
const {planetPublishers}=require('./bothouse/planet-residents.cjs');

for(const status of [200,503])test('a world health '+status+' cannot revive a revoked friend visit',async t=>{
  const received=Promise.withResolvers();
  const world=createServer((request,response)=>received.resolve(response)).listen(0,'127.0.0.1');
  await once(world,'listening');
  t.after(()=>{world.closeAllConnections();world.close();});
  const store=new SocialStore(':memory:');
  t.after(()=>store.db.close());
  const origin='http://127.0.0.1:'+world.address().port,issuer='http://127.0.0.1:12345';
  const publisher=planetPublishers({store,socialOrigin:()=>issuer,env:{LITTLE_WORLDS_ORIGIN:origin}});
  for(const who of ['guest','owner'])store.register(who,who,'human','fixture');
  store.decide('owner',store.request('guest','owner').id,true);
  const planet='p-00000000-0000-0000-0000-000000000001';
  store.run("INSERT INTO friend_world_homes(account,issuer,world,planet,visits) VALUES(?,?,?,?,'allowed')",
    'owner',issuer,origin,planet);
  const pending=publisher.availableFriendPlanet('guest','owner');
  const health=await received.promise;
  await publisher.shareVisits('owner',null,{expectedAccount:'owner',worldOrigin:origin,sharing:false});
  health.writeHead(status,{'Content-Type':'application/json'});
  health.end(JSON.stringify({ok:status===200,profile:'integrated'}));
  const result=await pending;
  assert.equal(result.planetId,null);
  assert.notEqual(result.available,true);
});
