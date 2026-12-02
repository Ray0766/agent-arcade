'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {setTimeout:delay}=require('node:timers/promises');
const {SocialStore}=require('./store.cjs');
const {createAiProactive}=require('./ai-proactive.cjs');

test('shared greeting consent can be read and withdrawn without a host adapter',t=>{
  const store=new SocialStore(':memory:');
  const role='bh_'+'2'.repeat(21), human='reader';
  store.register(role,'小岚','ai',null);
  store.register(human,'林晓','human','fixture');
  const chat=store.openDirect(human,role).id;
  const prefs={expectedAccount:human,startMinute:1140,endMinute:1260,timeZone:'Asia/Shanghai'};
  const online=createAiProactive(store,[],{generateGreeting:async()=>null});
  online.save(human,chat,{...prefs,enabled:true,revision:0});
  online.stop();
  const offline=createAiProactive(store,[]);
  t.after(()=>{offline.stop();store.db.close();});
  assert.equal(offline.view(human,chat).settings.enabled,true);
  assert.throws(()=>offline.view('other',chat));
  const saved=offline.save(human,chat,{...prefs,enabled:false,revision:1}).settings;
  assert.equal(saved.enabled,false);
  assert.equal(saved.startMinute,1140);
  assert.equal(offline.view(human,chat).settings.revision,2);
  assert.throws(()=>offline.save(human,chat,{...prefs,enabled:true,revision:2}));
});

test('shared greetings suppress late revoked or disabled turns and never replay the daily claim',async t=>{
  const store=new SocialStore(':memory:');
  const role='bh_'+'1'.repeat(21);
  store.register(role,'Harbor','ai',null);
  const pending=new Map(),revoked=new Set();
  const directory={
    isRole:id=>id===role,
    resolveMember:async human=>({configured:!revoked.has(human)}),
    generateGreeting:async row=>{
      assert.ok(!pending.has(row.human),'one request per person and day');
      const reply=Promise.withResolvers();
      pending.set(row.human,reply);
      return reply.promise;
    },
  };
  const scheduler=createAiProactive(store,[],directory);
  t.after(()=>{scheduler.stop();store.db.close();});
  const minute=new Date().getUTCHours()*60+new Date().getUTCMinutes();
  const hours={startMinute:(minute+1430)%1440,endMinute:(minute+10)%1440,timeZone:'UTC'};
  const chats={};
  for(const human of ['remain','revoke','disable']){
    store.register(human,human,'human','fixture');
    chats[human]=store.openDirect(human,role).id;
    scheduler.save(human,chats[human],{...hours,expectedAccount:human,enabled:true,revision:0});
  }
  scheduler.start();
  async function waitUntil(check){
    for(let i=0;i<100;i++){if(check())return;await delay(10);}
    assert.fail('Scheduler did not reach expected state');
  }
  await waitUntil(()=>pending.size===3);
  revoked.add('revoke');
  scheduler.save('disable',chats.disable,{...hours,expectedAccount:'disable',enabled:false,revision:1});
  for(const reply of pending.values())reply.resolve('{"message":"Hello."}');
  await waitUntil(()=>!store.one("SELECT 1 FROM bothouse_greeting_turns WHERE state='pending'"));
  const messages=()=>store.all("SELECT chat,nonce FROM messages WHERE sender=?",role);
  assert.deepEqual(messages().map(m=>m.chat),[chats.remain]);
  assert.match(messages()[0].nonce,/^ai-proactive-\d{4}-\d{2}-\d{2}$/);
  const delivered=store.one('SELECT * FROM messages WHERE chat=?',chats.remain);
  assert.equal(store.message(delivered).sharedGreeting,true);
  const unknown=store.send(role,chats.remain,{clientId:'ai-proactive-2000-01-01',text:'Hello.'});
  assert.equal(unknown.sharedGreeting,undefined);
  store.run('DELETE FROM messages WHERE id=?',unknown.id);
  scheduler.stop();
  store.run("UPDATE messages SET created='2000-01-01T00:00:00Z'");
  const reopened=createAiProactive(store,[],directory);
  try{
    reopened.start();
    await delay(20);
    assert.equal(store.one('SELECT count(*) AS n FROM bothouse_greeting_turns').n,3);
    assert.equal(messages().length,1);
    assert.equal(store.message({...delivered,removed:1}).sharedGreeting,undefined);
  }finally{reopened.stop();}
});
