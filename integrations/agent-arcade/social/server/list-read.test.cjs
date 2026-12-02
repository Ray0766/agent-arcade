'use strict';

const {test}=require('node:test');
const assert=require('node:assert/strict');
const {SocialStore}=require('./store.cjs');

test('a row read is bounded by the clicked message and the clicked manual marker',t=>{
  const store=new SocialStore(':memory:');
  t.after(()=>store.db.close());
  for(const account of ['owner','reader'])store.register(account,account,'human','fixture');
  store.decide('reader',store.request('owner','reader').id,true);
  const group=store.createGroup('owner','周日河边小队',['reader']).id;
  const scope={expectedAccount:'reader',membershipRevision:store.access('reader',group).membershipRevision};
  const manual=change=>store.setConversationManualUnread('reader',group,{...scope,...change}).manualUnread;
  const read=change=>store.transaction(()=>store.markListedConversationRead('reader',group,{...scope,...change}));
  const firstMarker=manual({mark:true});
  manual({marker:firstMarker});
  const newMarker=manual({mark:true});
  read({marker:firstMarker});
  assert.equal(store.manualUnreadMarker('reader',group),newMarker);
  const first=store.send('owner',group,{clientId:'list-read-1',text:'在路上了'}).id;
  const later=store.send('owner',group,{clientId:'list-read-2',text:'已经到东桥了'}).id;
  read({marker:newMarker,through:first});
  read({marker:newMarker,through:first});
  const row=store.conversation('reader',group);
  assert(!row.manualUnread);
  assert.equal(row.readThrough,first);
  assert.equal(row.unreadThrough,later);
  assert.equal(store.conversation('owner',group).readThrough,0);
  store.remove('owner',group,'reader',false);
  store.addMembers('owner',group,['reader']);
  assert.throws(()=>read({marker:firstMarker}),{code:'read_session'});
  assert.throws(()=>store.setConversationMute('reader',group,{...scope,muted:true}),{code:'notice_session'});
});
