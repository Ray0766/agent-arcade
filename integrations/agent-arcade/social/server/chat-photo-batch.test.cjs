'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {once}=require('node:events');
const {createServer}=require('./http.cjs');
const {SocialStore}=require('./store.cjs');
const writePng=require('./vendor/pngjs/packer-sync.js');

test('chat photo upload validates every item and the reviewed recipients before committing one ordered batch',async t=>{
  const store=new SocialStore(':memory:');
  const server=createServer(store).listen(0,'127.0.0.1');
  t.after(async()=>{await new Promise(resolve=>server.close(resolve));store.db.close();});
  await once(server,'listening');
  const base='http://127.0.0.1:'+server.address().port+'/api/v1';
  async function register(number,displayName){
    const response=await fetch(base+'/register',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({number,displayName,password:'fixture-photo-batch'})});
    assert.equal(response.status,200);
    return response.headers.get('set-cookie').split(';')[0];
  }
  const account='lin_xiao',peer='zhou_ning',third='chen_yu';
  const sender=await register(account,'林晓'),reader=await register(peer,'周宁');
  store.register(third,'陈屿','human','fixture');
  const direct=store.decide(peer,store.request(account,peer).id,true).conversation;
  store.decide(third,store.request(account,third).id,true);
  const group=store.createGroup(account,'周日河边小队',[peer,third]);
  const png=writePng({width:1,height:1,data:Buffer.from([120,90,70,255])},{});
  const photos=[png,png],captions=['第一站，街角咖啡馆。','沿河散步时拍的合影。'];
  const clientId='a'.repeat(32);
  async function send({id=group.id,revision=group.photoBatchRevision,batchId=clientId,
    files=photos,texts=captions,cookie=sender,status=200}={}){
    const form=new FormData();
    form.set('clientId',batchId);form.set('revision',revision);form.set('captions',JSON.stringify(texts));
    for(const bytes of files)form.append('photos',new Blob([bytes],{type:'image/png'}),'photo.png');
    const response=await fetch(base+'/conversations/'+id+'/image-batches',{method:'POST',body:form,
      headers:{Cookie:cookie,'X-Social-Account':account}});
    const result=await response.json();
    assert.equal(response.status,status,JSON.stringify(result));
    return result;
  }
  const history=()=>store.history(peer,group.id,new URLSearchParams());
  assert.equal((await send({files:[png,Buffer.from('invalid')],status:422})).error.code,'image_invalid');
  assert.equal((await send({texts:[captions[0],'字'.repeat(501)],status:400})).error.code,'image_caption');
  assert.equal((await send({cookie:reader,status:409})).error.code,'image_session');
  assert.equal((await send({id:direct.id,status:409})).error.code,'file_session');
  store.remove(account,group.id,third,false);
  store.addMembers(account,group.id,[third]);
  assert.equal((await send({status:409})).error.code,'file_session');
  const revision=store.conversation(account,group.id).photoBatchRevision;
  store.db.exec("CREATE TEMP TRIGGER fail_photo BEFORE INSERT ON message_image_captions "+
    "WHEN NEW.caption='沿河散步时拍的合影。' BEGIN SELECT RAISE(ABORT,'fixture write failure'); END");
  await send({revision,status:500});
  assert.equal(history().length,0);
  assert.equal(store.one('SELECT COUNT(*) AS n FROM chat_photo_batches').n,0);
  store.db.exec('DROP TRIGGER fail_photo');
  const [sent,retried]=await Promise.all([send({revision}),send({revision})]);
  assert.deepEqual(sent.messages.map(row=>row.id),retried.messages.map(row=>row.id));
  assert.deepEqual(history().map(row=>row.attachment.caption),captions);
  for(const row of sent.messages){
    const response=await fetch(base+'/conversations/'+group.id+'/messages/'+row.id+'/image',{headers:{Cookie:reader}});
    assert.equal(response.status,200);
    assert.deepEqual(Buffer.from(await response.arrayBuffer()),png);
  }
  assert.equal((await send({revision,texts:captions.toReversed(),status:409})).error.code,'message_conflict');
  store.remove(account,group.id,third,false);
  assert.deepEqual((await send({revision})).messages.map(row=>row.id),sent.messages.map(row=>row.id));
  assert.equal(history().length,2);
  const [first,second]=sent.messages.map(row=>row.id);
  const readerRevision=store.access(peer,group.id).membershipRevision;
  async function readBatch(id,revision=readerRevision,{chat=group.id,expectedAccount=peer,status=200}={}){
    const response=await fetch(base+'/conversations/'+chat+'/messages/'+id+'/photo-batch?'+
      new URLSearchParams({revision}),{headers:{Cookie:reader,'X-Social-Account':expectedAccount}});
    const result=await response.json();
    assert.equal(response.status,status,JSON.stringify(result));
    return result;
  }
  const single=store.sendImage(account,group.id,'reader-standalone',{
    mime:'image/png',width:1,height:1,bytes:png,digest:'standalone'
  },'单发，另一次发送。');
  const thumbnail=id=>fetch(base+'/conversations/'+group.id+'/messages/'+id+'/photo-thumbnail?'+
    new URLSearchParams({account:peer,revision:readerRevision}),{headers:{Cookie:reader}});
  assert.equal((await thumbnail(first)).status,200);
  assert.equal((await thumbnail(second)).status,200);
  const batch=await readBatch(first);
  assert.equal(batch.membershipRevision,readerRevision);
  assert.deepEqual(batch.items.map(row=>[row.id,row.attachment.caption]),[[first,captions[0]],[second,captions[1]]]);
  assert.deepEqual(Object.keys(batch.items[0]).sort(),['attachment','conversationId','createdAt','id','sender']);
  assert.deepEqual(batch.items[0].sender,{kind:'human'});
  assert.deepEqual(Object.keys(batch.items[0].attachment).sort(),['caption','height','type','width']);
  assert.deepEqual((await readBatch(single.id)).items.map(row=>row.id),[single.id]);
  await readBatch(first,readerRevision,{expectedAccount:account,status:409});
  await readBatch(first,'stale-revision',{status:409});
  await readBatch(first,store.access(peer,direct.id).membershipRevision,{chat:direct.id,status:404});

  // Exercise a stored order distinct from message-number order.
  store.run('UPDATE chat_photo_batches SET message_ids=? WHERE account=? AND nonce=?',
    JSON.stringify([second,first]),account,clientId);
  assert.deepEqual((await readBatch(first)).items.map(row=>row.id),[second,first]);
  store.run('UPDATE members SET since=? WHERE account=? AND chat=?',first,peer,group.id);
  await readBatch(first,readerRevision,{status:404});
  assert.deepEqual((await readBatch(second)).items.map(row=>row.id),[second]);
  store.run('UPDATE members SET since=0 WHERE account=? AND chat=?',peer,group.id);
  store.run('UPDATE messages SET removed=1 WHERE id=?',second);
  assert.deepEqual((await readBatch(first)).items.map(row=>row.id),[first]);
  await readBatch(second,readerRevision,{status:404});
  assert.equal((await thumbnail(second)).status,404);
  const leave=await fetch(base+'/groups/'+group.id+'/leave',{method:'POST',
    headers:{Cookie:reader,'Content-Type':'application/json'},body:'{}'});
  assert.equal(leave.status,200,await leave.text());
  await readBatch(first,readerRevision,{status:404});
  assert.equal((await thumbnail(first)).status,404);
  const trio=await send({id:direct.id,revision:store.conversation(account,direct.id).photoBatchRevision,batchId:'b'.repeat(32),
    files:[png,png,png],texts:['','','第三张']});
  assert.equal(trio.messages.length,3);
  store.run('INSERT INTO members VALUES(?,?,0)',group.id,'arcade_whale');
  assert.equal(store.conversation(account,group.id).photoBatchRevision,undefined);
  assert.equal((await send({revision,status:403})).error.code,'image_human_only');
});
