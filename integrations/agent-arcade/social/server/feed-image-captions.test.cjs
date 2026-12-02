'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {rmSync}=require('node:fs');
const {tmpdir}=require('node:os');
const {join}=require('node:path');
const {SocialStore}=require('./store.cjs');

test('image captions keep their positions, retry identity and audience across a restart',t=>{
  const file=join(tmpdir(),'arcade-feed-image-'+randomUUID()+'.sqlite');
  let store=new SocialStore(file);
  t.after(()=>{
    if(store.db.isOpen)store.db.close();
    for(const suffix of ['','-wal','-shm'])rmSync(file+suffix,{force:true});
  });
  const author='lin_xiao',reader='zhou_ning';
  for(const number of [author,reader])store.register(number,number,'human','fixture');
  store.decide(reader,store.request(author,reader).id,true);
  const images=['码头','步道','东桥'].map(digest=>({digest,mime:'image/png',bytes:Buffer.from(digest)}));
  const original={expectedAccount:author,clientId:'fixture-old',text:'周日河边散步'};
  const publish=body=>store.transaction(()=>store.publishFriendPost(author,body,images));
  const legacy=publish(original);
  store.db.exec('DROP TABLE friend_post_image_captions');
  store.db.close();store=new SocialStore(file);
  assert.deepEqual(publish(original).images,legacy.images);
  const body={...original,clientId:'fixture-new',imageCaptions:[' 北门出发。 ','','从东桥回来。']};
  for(const wrong of [['缺两项'],['','字'.repeat(501),''],null]){
    assert.throws(()=>publish({...body,imageCaptions:wrong}),{code:'feed_image_caption'});
  }
  const post=publish(body),id=String(post.id);
  const projection=[{position:1,caption:'北门出发。'},{position:2},{position:3,caption:'从东桥回来。'}];
  assert.deepEqual(post.images,projection);
  store.db.close();store=new SocialStore(file);
  assert.deepEqual(store.readFriendPost(reader,id).images,projection);
  assert.deepEqual(store.editFriendPost(author,id,{expectedAccount:author,expectedText:body.text,text:'散步记事'}).images,projection);
  assert.deepEqual(publish(body).id,post.id);
  assert.throws(()=>publish({...body,imageCaptions:body.imageCaptions.toReversed()}),{code:'feed_conflict'});
  assert.equal(store.friendPostImage(reader,id,'2').caption,null);
  assert.equal(store.friendPostImage(reader,id,'3').caption,projection[2].caption);
  const change=(position,expectedCaption,caption)=>({position,expectedCaption,caption});
  const edit=(changes,account=author,target=id)=>store.transaction(()=>store.editFriendPost(account,target,{
    expectedAccount:account,expectedText:body.text,text:body.text,captionEdits:changes
  }));
  const second=change(2,'','我们在桥头会合。');
  assert.throws(()=>edit([second],reader),{code:'unknown_post'});
  for(const invalid of [change(4,'','越界'),change('2','','无效位置'),change(2,'','🌸'.repeat(251))]){
    assert.throws(()=>edit([invalid]),error=>error.status===400);
  }
  assert.equal(edit([second]).text,'散步记事');
  assert.equal(edit([second]).images[1].caption,second.caption);
  assert.throws(()=>edit([change(1,projection[0].caption,''),change(2,'','过期的修改')]),{code:'feed_edit_conflict'});
  assert.deepEqual(store.readFriendPost(reader,id).images,[projection[0],{position:2,caption:second.caption},projection[2]]);
  assert.equal(edit([change(2,second.caption,'')]).images[1].caption,undefined);
  const amended=change(3,projection[2].caption,'在东桥看花猫。');
  edit([amended]);
  store.db.close();store=new SocialStore(file);
  assert.equal(publish(body).images[2].caption,amended.caption);
  assert.throws(()=>publish({...body,imageCaptions:[projection[0].caption,'',amended.caption]}),{code:'feed_conflict'});
  edit([second],author,String(legacy.id));
  assert.equal(publish(original).id,legacy.id);
  assert.equal(store.friendPostImage(reader,String(legacy.id),'2').caption,second.caption);
  store.makeFriendPostPrivate(author,id,{expectedAccount:author});
  assert.throws(()=>store.readFriendPost(reader,id),{code:'unknown_post'});
  assert.throws(()=>store.friendPostImage(reader,id,'3'),{code:'unknown_post_image'});
  assert(store.friendAuthorAlbum(reader,author,null).photos.every(photo=>photo.id!==post.id));
  assert.equal(store.friendPostImage(author,id,'3').caption,amended.caption);
  store.deleteFriendPost(author,id,{expectedAccount:author});
  assert.equal(store.one('SELECT count(*) AS n FROM friend_post_image_captions WHERE post=?',id).n,0);
  assert.equal(store.one('SELECT count(*) AS n FROM friend_post_caption_origins WHERE post=?',id).n,0);
  assert.throws(()=>edit([second]),{code:'unknown_post'});
});
