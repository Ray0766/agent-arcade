'use strict';

const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {SocialStore}=require('./store.cjs');

test('a received video carries only the current forwarder’s confirmed note',t=>{
  const store=new SocialStore(':memory:');
  t.after(()=>store.db.close());
  const lin='lin_xiao',zhou='zhou_ning',chen='chen_yu';
  for(const person of [lin,zhou,chen])store.register(person,person,'human','fixture');
  const friend=(a,b)=>store.decide(b,store.request(a,b).id,true).conversation.id;
  const source=friend(lin,zhou),target=friend(zhou,chen),nextTarget=friend(chen,lin);
  const revision=(who,chat)=>store.access(who,chat).membershipRevision;
  const bytes=Buffer.from('synthetic video storage payload'),name='东桥到北门.mp4';
  const digest=createHash('sha256').update(bytes).digest('hex');
  const original=store.transaction(()=>store.sendVideo(lin,source,{name,bytes,digest,width:160,height:90,
    mime:'video/mp4',durationMs:3000,clientId:'first-video'},revision(lin,source)));
  const selection={kind:'video',expectedAccount:zhou,target,ids:[original.id],sourceRevision:revision(zhou,source)};
  const history=(who,chat)=>store.history(who,chat,new URLSearchParams());
  const preview=(who,chat,body)=>store.messageForwardPreview(who,chat,body);
  const confirm=(who,chat,body,review,nonce)=>store.transaction(()=>store.forwardMessages(who,chat,{
    ...body,review,clientId:nonce.repeat(32)}));
  const empty=preview(zhou,source,selection);
  assert.deepEqual(preview(zhou,source,{...selection,note:'  '}),empty);
  assert.equal(empty.note,undefined);
  const note='请看最后一秒的入口，到了给我回一句。';
  const body={...selection,note:' '+note+' '};
  const reviewed=preview(zhou,source,body);
  assert.equal(reviewed.note,note);
  assert.notEqual(reviewed.review,empty.review);
  assert.throws(()=>preview(zhou,source,{...selection,note:'🚶'.repeat(201)}),{code:'forward_note'});
  assert.equal(Array.from(preview(zhou,source,{...selection,note:'🚶'.repeat(200)}).note).length,200);
  assert.throws(()=>confirm(zhou,source,body,empty.review,'1'),{code:'forward_changed'});
  assert.deepEqual(history(chen,target),[]);
  assert.deepEqual(confirm(zhou,source,body,reviewed.review,'1'),{count:1});
  assert.deepEqual(confirm(zhou,source,body,reviewed.review,'1'),{count:1});
  assert.throws(()=>confirm(zhou,source,selection,reviewed.review,'1'),{code:'forward_request'});
  const [copy]=history(chen,target);
  assert.equal(history(chen,target).length,1);
  assert.equal(copy.sender.number,zhou);
  assert.equal(copy.attachment.forwardNote,note);
  assert.equal(copy.attachment.name,name);
  assert.equal(copy.attachment.mime,'video/mp4');
  assert.deepEqual(Buffer.from(store.messageVideo(chen,target,copy.id).bytes),bytes);
  assert.throws(()=>store.messageVideo(chen,source,original.id),{code:'unknown_chat'});
  const [sourceMessage]=history(zhou,source);
  assert.equal(sourceMessage.sender.number,lin);
  assert.equal(sourceMessage.attachment.forwardNote,undefined);
  const again={kind:'video',expectedAccount:chen,target:nextTarget,ids:[copy.id],sourceRevision:revision(chen,target)};
  const fresh=preview(chen,target,again);
  assert(!JSON.stringify(fresh).includes(note));
  confirm(chen,target,again,fresh.review,'2');
  const [plain]=history(lin,nextTarget);
  assert.equal(plain.sender.number,chen);
  assert.equal(plain.attachment.forwardNote,undefined);
});
