'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {SocialStore}=require('./store.cjs');
const {createEvent,cancelEvent}=require('./group-events.cjs');
const {groupSharedPhotos}=require('./direct-shared-photos.cjs');
const {sendEventPhoto}=require('./group-event-photos.cjs');

test('only explicitly attached group photos follow the event, current membership and original message',t=>{
  const store=new SocialStore(':memory:');
  t.after(()=>store.db.close());
  for(const account of ['owner','guest'])store.register(account,account,'human','unused-test-hash');
  store.decide('guest',store.request('owner','guest').id,true);
  const chat=store.createGroup('owner','东桥散步',['guest']).id;
  const revision=account=>store.access(account,chat).membershipRevision;
  const event=clientId=>store.transaction(()=>createEvent(store,'owner',chat,{
    expectedAccount:'owner',membershipRevision:revision('owner'),clientId,
    title:'东桥集合',location:'东桥',startsAt:'2026-11-29T01:00:00.000Z',timeZone:'Australia/Sydney'
  })).message.id;
  const first=event('walk-event-1'),second=event('walk-event-2');
  const attachment={bytes:Buffer.from('test image'),mime:'image/png',width:1,height:1,digest:'fixture'};
  const caption='在桥边拍的合照';
  const upload=(id,clientId,text=caption,rev=revision('guest'))=>store.transaction(()=>sendEventPhoto(
    store,'guest',chat,String(id),rev,{...attachment,clientId},text));
  const listing=(id,reader='guest')=>groupSharedPhotos(store,reader,chat,new URLSearchParams(id?{event:id}:{}));
  const ordinary=store.sendImage('guest',chat,'ordinary-photo',attachment);
  const photo=upload(first,'attached-photo');
  assert.equal(upload(first,'attached-photo').id,photo.id);
  assert.throws(()=>upload(second,'attached-photo'),{status:409});
  assert.throws(()=>upload(first,'ordinary-photo'),{status:409});
  assert.throws(()=>upload(first,'attached-photo','改配文'),{status:409});
  assert.deepEqual(listing(first,'owner').items.map(row=>row.id),[photo.id]);
  assert.deepEqual(listing(second).items,[]);
  assert.deepEqual(listing().items.map(row=>row.id),[photo.id,ordinary.id]);
  store.transaction(()=>cancelEvent(store,'owner',chat,first,{expectedAccount:'owner',
    membershipRevision:revision('owner'),clientId:'cancel-walk',expectedRevision:0}));
  assert(listing(first).event.cancelledAt);
  assert.throws(()=>upload(first,'late-photo'),{status:409});
  const old=revision('guest');
  store.remove('owner',chat,'guest',false);
  assert.throws(()=>listing(first),{status:404});
  store.addMembers('owner',chat,['guest']);
  assert.throws(()=>listing(first),{status:404});
  assert.throws(()=>upload(second,'stale-photo',caption,old),{status:409});
  store.run('UPDATE messages SET removed=1 WHERE id=?',photo.id);
  assert.deepEqual(listing(first,'owner').items,[]);
  store.run('UPDATE messages SET removed=1 WHERE id=?',first);
  assert.throws(()=>listing(first,'owner'),{status:404});
});