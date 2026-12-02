'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {once}=require('node:events');
const {createServer}=require('./http.cjs');
const {SocialStore}=require('./store.cjs');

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
  const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jMZkAAAAASUVORK5CYII=','base64');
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
  const trio=await send({id:direct.id,revision:store.conversation(account,direct.id).photoBatchRevision,batchId:'b'.repeat(32),
    files:[png,png,png],texts:['','','第三张']});
  assert.equal(trio.messages.length,3);
  store.run('INSERT INTO members VALUES(?,?,0)',group.id,'arcade_whale');
  assert.equal(store.conversation(account,group.id).photoBatchRevision,undefined);
  assert.equal((await send({revision,status:403})).error.code,'image_human_only');
});
