'use strict';

const {test}=require('node:test');
const assert=require('node:assert/strict');
const {SocialStore}=require('./store.cjs');

test('the unread start uses the current membership and the individual receipt before paging',t=>{
  const store=new SocialStore(':memory:');
  t.after(()=>store.db.close());
  for(const account of ['owner','reader','other'])store.register(account,account,'human','fixture');
  for(const account of ['reader','other'])store.decide(account,store.request('owner',account).id,true);
  const group=store.createGroup('owner','河边散步',['reader','other']).id;
  let nonce=0;
  const send=(account,text)=>store.send(account,group,{text,clientId:'unread-test-'+(++nonce)}).id;
  const start=account=>store.firstUnreadMessage(account,group);
  const old=send('owner','昨天的集合通知');
  store.markConversationRead('reader',group,{expectedAccount:'reader',through:old});
  send('reader','我记下了');
  const withdrawn=send('owner','发错了');
  store.recallMessage('owner',group,withdrawn,{expectedAccount:'owner',revision:store.access('owner',group).membershipRevision});
  const first=send('owner','今天在东桥碰面');
  for(let i=0;i<55;i++)send('owner','第'+(i+1)+'个打点');
  assert(start('reader')<store.history('reader',group,new URLSearchParams())[0].id);
  assert.equal(start('reader'),first);
  assert.equal(start('other'),old);
  const revision=store.access('reader',group).membershipRevision;
  store.remove('owner',group,'reader',false);
  assert.throws(()=>start('reader'),{code:'unknown_chat'});
  store.addMembers('owner',group,['reader']);
  assert.equal(start('reader'),undefined);
  const fresh=send('other','欢迎回来');
  assert.throws(()=>store.markConversationRead('reader',group,{expectedAccount:'reader',through:fresh,membershipRevision:revision}),
    {code:'read_session'});
  assert.equal(start('reader'),fresh);
});
