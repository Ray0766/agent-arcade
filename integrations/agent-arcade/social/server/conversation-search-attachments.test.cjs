'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {SocialStore}=require('./store.cjs');

test('file name search respects the message cursor, current membership and history floor',t=>{
  const store=new SocialStore(':memory:');
  t.after(()=>store.db.close());
  for(const name of ['owner','guest'])store.register(name,name,'human','fixture');
  store.decide('guest',store.request('owner','guest').id,true);
  const group=store.createGroup('owner','散步小队',['guest']).id;
  const revision=store.access('owner',group).membershipRevision;
  const params=(q,extra={})=>new URLSearchParams({account:'guest',q,...extra});
  const search=(q,extra)=>store.searchConversationMessages('guest',params(q,extra));
  const files=[];
  for(let i=0;i<21;i++)files.push(store.sendFile('owner',group,{
    clientId:'instructions-'+i,name:'散步集合说明.txt',bytes:Buffer.from(String(i)),digest:'file-'+i
  },revision).id);
  const first=search('集合说明');
  assert.deepEqual(first.results.map(row=>row.id),files.slice(1).reverse());
  assert.equal(first.results[0].attachmentKind,'file');
  assert.deepEqual(search('集合说明',{before:first.next}).results.map(row=>row.id),[files[0]]);
  assert.deepEqual(search('没有这句话').results,[]);
  store.run('UPDATE messages SET removed=1 WHERE id=?',files.at(-1));
  assert(!search('集合说明').results.some(row=>row.id===files.at(-1)));
  assert.throws(()=>store.messageFile('guest',group,files.at(-1)),{code:'unknown_file'});
  store.remove('owner',group,'guest',false);
  assert.deepEqual(search('集合说明').results,[]);
  assert.throws(()=>store.messageFile('guest',group,files[0]),{code:'unknown_chat'});
  store.addMembers('owner',group,['guest']);
  assert.deepEqual(search('集合说明').results,[]);
  assert.throws(()=>store.messageFile('guest',group,files[0]),{code:'unknown_file'});
  assert.throws(()=>store.historySearch('guest',group,new URLSearchParams({account:'guest',around:files[0]})),{code:'unknown_message'});
});

test('history attachment types combine sender, date, visible history and pagination',t=>{
  const store=new SocialStore(':memory:');
  t.after(()=>store.db.close());
  for(const name of ['owner','guest'])store.register(name,name,'human','fixture');
  store.decide('guest',store.request('owner','guest').id,true);
  const group=store.createGroup('owner','周日河边小队',['guest']).id;
  const from='2026-11-29T00:00:00.000Z',until='2026-11-30T00:00:00.000Z';
  const history=(extra={})=>store.historySearch('guest',group,new URLSearchParams({account:'guest',...extra}));
  const date=(record,created=from)=>{
    store.run('UPDATE messages SET created=? WHERE id=?',created,record.id);
    return record.id;
  };
  const png={bytes:Buffer.from('fixture photo'),mime:'image/png',width:1,height:1,digest:'fixture'};
  const photo=date(store.sendImage('owner',group,'riverside-photo',png,'岚汐拿着工作册来迎我。'));
  const blank=date(store.sendImage('owner',group,'riverside-blank',png));
  const sticker=date(store.sendImage('owner',group,'riverside-sticker',png));
  store.run('INSERT INTO message_stickers(message,label) VALUES(?,?)',sticker,'工作册表情');
  const drawing=date(store.sendImage('owner',group,'riverside-drawing',png,'工作册插图'));
  store.run('INSERT INTO message_drawings(message,original,title) VALUES(?,?,?)',drawing,photo,'工作册插图');
  const text=date(store.send('owner',group,{text:'工作册只是普通文字',clientId:'riverside-text'}));
  const attachment=(account,nonce,created)=>date(store.sendFile(account,group,{
    clientId:nonce,name:'散步集合说明.txt',bytes:Buffer.from(nonce),digest:nonce
  },store.access(account,group).membershipRevision),created);
  const files=Array.from({length:21},(_,i)=>attachment('owner','riverside-file-'+i));
  attachment('guest','other-sender-file');
  attachment('owner','out-of-range-file',until);
  assert.deepEqual(history({type:'photo',sender:'owner',from,until}).results.map(({id,text,category})=>[id,text,category]),
    [[blank,'','photo'],[photo,'岚汐拿着工作册来迎我。','photo']]);
  assert.deepEqual(history({type:'photo',q:'工作册'}).results.map(row=>row.id),[photo]);
  assert.deepEqual(history({q:'工作册'}).results.map(row=>row.id),[text,sticker,photo]);
  const filters={type:'file',q:'集合说明',sender:'owner',from,until};
  const page=history(filters);
  assert.deepEqual(page.results.map(row=>row.id),files.slice(1).reverse());
  assert.deepEqual(history({...filters,before:page.next}).results.map(row=>row.id),[files[0]]);
  assert.equal(history({type:'file'}).results[0].category,'file');
  assert.deepEqual(Object.keys(page.results[0]).sort(),['category','createdAt','id','sender','senderNumber','text']);
  store.run('UPDATE messages SET removed=1 WHERE id IN (?,?)',photo,files.at(-1));
  assert.deepEqual(history({type:'photo',q:'工作册'}).results,[]);
  assert.equal(history(filters).results.length,20);
  assert.equal(history(filters).next,null);
  store.remove('owner',group,'guest',false);
  assert.throws(()=>history(filters),{code:'unknown_chat'});
  store.addMembers('owner',group,['guest']);
  assert.deepEqual(history({type:'photo'}).results,[]);
  assert.deepEqual(history({type:'file'}).results,[]);
  const newFile=attachment('owner','after-rejoin-file');
  assert.deepEqual(history(filters).results.map(row=>row.id),[newFile]);
  assert.throws(()=>history({around:files[0]}),{code:'unknown_message'});
});
