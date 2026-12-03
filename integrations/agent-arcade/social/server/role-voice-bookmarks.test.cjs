'use strict';

const {test}=require('node:test');
const assert=require('node:assert/strict');
const {SocialStore}=require('./store.cjs');
const {sourceGrant,visibleBookmarks}=require('./role-voice-bookmarks.cjs');

test('a private role voice bookmark follows the original receipt, membership and current role grant',async t=>{
  const store=new SocialStore(':memory:');
  t.after(()=>store.db.close());
  const reader='reader',role='bh_'+'a'.repeat(21);
  store.register(reader,reader,'human','fixture');
  store.register(role,role,'ai',null);
  const chat=store.openDirect(reader,role).id;
  const question=store.send(reader,chat,{text:'温室路线',clientId:'route-question'}).id;
  store.run(`INSERT INTO bothouse_private_replies(message,state,expires,owner_pid,reply_ctx)
    VALUES(?,'replied',?,0,'local')`,question,Date.now());
  store.run('INSERT INTO bothouse_links(account,scope,revision) VALUES(?,?,?)',reader,'{}','first');
  const bytes=Buffer.alloc(8044);
  const id=store.writeVoice(role,store.access(role,chat),'bh-media-'+question+'-1',
    {durationMs:250,digest:'synthetic',bytes},'').id;
  let allowed=true;
  const contact={number:role,configured:true};
  const directory={resolveMember:async()=>allowed?contact:null,list:async()=>({contacts:allowed?[contact]:[]})};
  const list=async()=>store.messageBookmarkPage(reader,null,null,null,'voice',null,await visibleBookmarks(store,directory,reader)).bookmarks;
  const grant=await sourceGrant(store,directory,reader,chat,id);
  assert.equal(grant.received,1);
  store.saveMessageBookmark(reader,chat,id,grant);
  const [row]=await list();assert.equal(row.id,id);
  assert.equal(row.roleVoice,true);assert(!row.canForward);
  store.writeMessageBookmarkNote(reader,row.bookmarkId,'蓝窗',await visibleBookmarks(store,directory,reader));
  assert.equal((await list())[0].note,'蓝窗');
  allowed=false;
  await assert.rejects(sourceGrant(store,directory,reader,chat,id),{status:404});
  assert.deepEqual(await list(),[]);
  assert.throws(()=>store.writeMessageBookmarkNote(reader,row.bookmarkId,'旧标签'),{status:404});
  allowed=true;
  store.run("UPDATE bothouse_links SET revision='new' WHERE account=?",reader);
  assert.deepEqual(await list(),[]);
  store.saveMessageBookmark(reader,chat,id,await sourceGrant(store,directory,reader,chat,id));
  assert.equal((await list())[0].note,undefined);
  store.run('UPDATE messages SET removed=1 WHERE id=?',id);
  assert.deepEqual(await list(),[]);
  await assert.rejects(sourceGrant(store,directory,reader,chat,id),{status:404});
});
