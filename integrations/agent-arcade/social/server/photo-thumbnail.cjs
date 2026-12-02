'use strict';

const path=require('node:path');
const {Worker}=require('node:worker_threads');
const {fail}=require('./store.cjs');

function authorizedPhoto(store,account,chat,id,revision){
  const membership=store.access(account,chat);
  if(membership.friendRemoved||membership.membershipRevision!==revision)fail(404,'unknown_image','照片不可查看');
  const image=store.one(`SELECT i.digest FROM messages m JOIN message_images i ON i.message=m.id
    WHERE m.chat=? AND m.id=? AND m.id>? AND m.removed=0 AND m.body=''
    AND NOT EXISTS (SELECT 1 FROM messages newer WHERE newer.chat=m.chat AND newer.id>m.id)
    AND NOT EXISTS (SELECT 1 FROM message_stickers s WHERE s.message=m.id)
    AND NOT EXISTS (SELECT 1 FROM message_drawings d WHERE d.message=m.id)`,chat,id,membership.since);
  if(!image)fail(404,'unknown_image','照片不可查看');
  return {chat,id,digest:image.digest};
}

function authorizedAlbumPhoto(store,account,chat,id,revision){
  const membership=store.access(account,chat);
  if(membership.friendRemoved||membership.membershipRevision!==revision)
    fail(404,'unknown_image','照片不可查看');
  const direct=membership.type==='direct';
  const participants=[membership.first_user,membership.second_user];
  if(direct&&participants.some(number=>store.user(number).kind!=='human'))
    fail(404,'unknown_image','照片不可查看');
  const ordinaryPhoto=direct?` AND m.body='' AND m.sender IN (?,?)
    AND NOT EXISTS (SELECT 1 FROM message_stickers s WHERE s.message=m.id)
    AND NOT EXISTS (SELECT 1 FROM message_drawings d WHERE d.message=m.id)`:'';
  const image=store.one(`SELECT i.digest FROM messages m JOIN message_images i ON i.message=m.id
    WHERE m.chat=? AND m.id=? AND m.id>? AND m.removed=0${ordinaryPhoto}`,
    chat,id,membership.since,...(direct?participants:[]));
  if(!image)fail(404,'unknown_image','照片不可查看');
  return {chat,id,digest:image.digest};
}
function resize(image,edge){
  return new Promise((resolve,reject)=>{
    const worker=new Worker(path.join(__dirname,'photo-thumbnail-worker.cjs'),{
      workerData:{mime:image.mime,bytes:image.bytes,edge},resourceLimits:{maxOldGenerationSizeMb:256}
    });
    const timer=setTimeout(()=>void worker.terminate(),12000);
    worker.once('message',bytes=>resolve(Buffer.from(bytes)));
    worker.once('error',reject);
    worker.once('exit',()=>{clearTimeout(timer);reject(new Error('thumbnail unavailable'));});
  });
}

function createPhotoThumbnails(store){
  const cached=new Map(),pending=new Map();
  let queue=Promise.resolve();
  async function read(account,edge,check){
    const {digest}=check();
    const key=edge+':'+digest;
    if(cached.has(key))return cached.get(key);
    if(!pending.has(key)){
      if(pending.size>=32)fail(503,'thumbnail_busy','预览图暂时不可用');
      const job=queue.then(async()=>{
        const {chat,id}=check();
        const image=store.messageImage(account,chat,id);
        const result=await resize(image,edge);
        if(cached.size>=128)cached.delete(cached.keys().next().value);
        cached.set(key,result);
        return result;
      });
      pending.set(key,job);
      queue=job.catch(()=>{}).finally(()=>pending.delete(key));
    }
    let result;
    try{result=await pending.get(key);}
    catch(error){if(error.status)throw error;fail(422,'thumbnail_unavailable','预览图暂时不可用');}
    check();
    return result;
  }
  const album=(account,chat,id,revision)=>read(account,192,()=>authorizedAlbumPhoto(store,account,chat,id,revision));
  album.latest=(account,chat,id,revision)=>read(account,80,()=>authorizedPhoto(store,account,chat,id,revision));
  return album;
}

module.exports={createPhotoThumbnails};
