'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {SocialStore}=require('./store.cjs');

test('direct and group replies to the viewer share one cursor and current history permissions',t=>{
  const store=new SocialStore(':memory:');
  t.after(()=>store.db.close());
  const lin='lin_xiao',zhou='zhou_ning',chen='chen_yu';
  for(const account of [lin,zhou,chen])store.register(account,account,'human','fixture');
  const direct=peer=>store.decide(peer,store.request(lin,peer).id,true).conversation.id;
  const first=direct(zhou),second=direct(chen),group=store.createGroup(lin,'周末换书组',[zhou,chen]).id;
  let nonce=0;
  const send=(sender,chat,text,replyTo)=>store.send(sender,chat,{clientId:'fixture-'+(++nonce),text,replyTo}).id;
  const inbox=(account,extra={})=>store.receivedMentions(account,new URLSearchParams({account,mode:'replies',...extra}));
  const q1=send(lin,first,'几点到？'),a1=send(zhou,first,'四点十分。',q1);
  const q2=send(lin,second,'带几本书？'),a2=send(chen,second,'我带六本。',q2);
  const q3=send(lin,group,'谁清点？'),a3=send(zhou,group,'我清点。',q3);
  send(chen,second,'聊聊封面。');send(lin,first,'收到。',a1);
  assert.deepEqual(inbox(lin).results.map(r=>[r.id,r.chatType,r.chatId]),[
    [a3,'group',group],[a2,'direct',second],[a1,'direct',first]]);
  assert.deepEqual(inbox(chen).results,[]);
  assert.throws(()=>inbox(chen,{account:lin}),{code:'mention_session'});
  assert.deepEqual(inbox(lin,{mode:'mentions'}).results,[]);
  assert.throws(()=>send(chen,second,'串聊',q1),{code:'reply_unavailable'});
  const expected=[a1,a2,a3];
  for(let i=0;i<21;i++)expected.push(i%2?send(chen,second,'书到了',q2):send(zhou,first,'在北门',q1));
  const page=inbox(lin),tail=inbox(lin,{before:String(page.next)});
  assert.deepEqual([...page.results,...tail.results].map(r=>r.id),expected.reverse());
  assert.equal(tail.next,null);
  store.removeFriend(lin,first,{expectedAccount:lin,number:zhou,revision:store.access(lin,first).membershipRevision});
  assert.equal(inbox(lin,{messageId:String(a1)}).results[0].id,a1);
  store.run('UPDATE messages SET removed=1 WHERE id=?',q2);
  assert.deepEqual(inbox(lin,{messageId:String(a2)}).results,[]);
  store.run('UPDATE members SET since=? WHERE chat=? AND account=?',q1,first,lin);
  assert.deepEqual(inbox(lin,{messageId:String(a1)}).results,[]);
  store.run('UPDATE messages SET removed=1 WHERE id=?',a3);
  assert.deepEqual(inbox(lin,{messageId:String(a3)}).results,[]);
});
