'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {once}=require('node:events');
const {SocialStore}=require('./store.cjs');
const {createServer}=require('./http.cjs');

test('single group photos reply to the selected visible message and replay the same intent',async t=>{
  const store=new SocialStore(':memory:');
  const server=createServer(store).listen(0,'127.0.0.1');
  t.after(async()=>{await new Promise(resolve=>server.close(resolve));store.db.close();});
  await once(server,'listening');
  const url='http://127.0.0.1:'+server.address().port+'/api/v1';
  const account='zhou_ning',owner='lin_xiao',peer='chen_yu';
  const login=await fetch(url+'/register',{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({number:account,displayName:'周宁',password:'group-photo-fixture'})});
  assert.equal(login.status,200);
  const cookie=login.headers.get('set-cookie').split(';')[0];
  store.register(owner,'林晓','human','fixture');
  store.register(peer,'陈屿','human','fixture');
  const direct=store.decide(account,store.request(owner,account).id,true).conversation;
  store.decide(peer,store.request(owner,peer).id,true);
  const group=store.createGroup(owner,'周日河边小队',[account,peer]).id;
  const east=store.send(owner,group,{clientId:'east-gate',text:'你从东门来吗？'});
  const north=store.send(peer,group,{clientId:'north-gate',text:'拍张北门入口给我。'});
  const foreign=store.send(owner,direct.id,{clientId:'direct-note',text:'私聊的集合地点'});
  const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jMZkAAAAASUVORK5CYII=','base64');
  const revision=store.access(account,group).membershipRevision;
  async function upload(target,options={}){
    const {chat=group,nonce='photo-north',caption='北门入口',member=revision,as=account}=options;
    const headers={Cookie:cookie,'Content-Type':'image/png','X-Social-Account':as,'X-Social-Client-Id':nonce};
    if(member!==null)headers['X-Social-Member-Revision']=member;
    if(target!==null)headers['X-Social-Reply-To']=String(target);
    if(caption)headers['X-Social-Image-Caption']=encodeURIComponent(caption);
    const route=options.route??(caption?'captioned-images':'images');
    const res=await fetch(url+'/conversations/'+chat+'/'+route,{method:'POST',headers,body:png});
    return {status:res.status,...await res.json()};
  }
  function counts(){
    return ['messages','message_images','message_image_captions','message_replies'].map(
      table=>store.one('SELECT count(*) AS n FROM '+table).n);
  }
  async function denied(target,options,status,code){
    const before=counts(),response=await upload(target,options);
    assert.equal(response.status,status);
    assert.equal(response.error.code,code);
    assert.deepEqual(counts(),before);
  }
  for(const invalid of ['0','01','1e1','9007199254740992'])await denied(invalid,{},400,'reply_target');
  await denied(foreign.id,{},409,'reply_unavailable');
  await denied(north.id,{member:null},409,'file_session');
  await denied(north.id,{as:peer},409,'image_session');
  const directScope={chat:direct.id,member:store.access(account,direct.id).membershipRevision,caption:''};
  const directPhoto=await upload(foreign.id,directScope);
  assert.equal(directPhoto.status,200);
  assert.equal(directPhoto.message.quote.id,foreign.id);
  assert.deepEqual(await upload(foreign.id,directScope),directPhoto);
  await denied(north.id,directScope,409,'reply_unavailable');
  await denied(north.id,{route:'image-batches'},400,'reply_target');

  store.db.exec("CREATE TEMP TRIGGER reply_write_failure BEFORE INSERT ON message_replies BEGIN SELECT RAISE(ABORT,'fixture'); END");
  const before=counts();
  assert.equal((await upload(north.id)).status,500);
  assert.deepEqual(counts(),before);
  store.db.exec('DROP TRIGGER reply_write_failure');
  const [sent,retry]=await Promise.all([upload(north.id),upload(north.id)]);
  assert.equal(sent.status,200);
  assert.deepEqual(retry,sent);
  assert.deepEqual(counts(),before.map(n=>n+1));
  const photo=sent.message;
  assert.equal(photo.quote.id,north.id);
  assert.equal(photo.quote.text,north.text);
  assert.equal(photo.attachment.caption,'北门入口');
  assert.deepEqual(Buffer.from(store.messageImage(peer,group,photo.id).bytes),png);
  const quote=()=>store.withReplyPreviews(peer,group,store.history(peer,group,new URLSearchParams()))
    .find(m=>m.id===photo.id).quote;
  assert.equal(quote().id,north.id);
  await denied(east.id,{},409,'message_conflict');
  await denied(null,{},409,'message_conflict');
  await denied(north.id,{caption:'另一张图的说明'},409,'message_conflict');
  const plain=await upload(null,{caption:'',nonce:'plain-photo'});
  assert.equal(plain.status,200);
  assert.equal(plain.message.quote,undefined);
  await denied(east.id,{caption:'',nonce:'plain-photo'},409,'message_conflict');
  assert.equal((await upload(east.id,{caption:'',nonce:'east-photo'})).message.quote.id,east.id);
  store.run('UPDATE messages SET removed=1 WHERE id=?',north.id);
  assert.deepEqual(quote(),{unavailable:true});
  await denied(north.id,{},409,'reply_unavailable');
  await denied(north.id,{nonce:'another-photo'},409,'reply_unavailable');
  store.remove(owner,group,account,false);
  await denied(east.id,{},404,'unknown_chat');
  store.addMembers(owner,group,[account]);
  await denied(east.id,{},409,'file_session');
  await denied(east.id,{member:store.access(account,group).membershipRevision},409,'reply_unavailable');
});
