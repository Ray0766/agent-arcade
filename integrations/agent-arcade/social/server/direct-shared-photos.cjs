'use strict';

const {fail,number}=require('./store.cjs');
const {ordinaryDirectPhoto,requireDirectPhotoAlbum}=require('./photo-thumbnail.cjs');
const pageSize=24;

function directSharedPhotos(store,account,chatId,params){
  const chat=store.access(account,chatId);
  requireDirectPhotoAlbum(store,chat);
  return photoPage(store,chat,params,ordinaryDirectPhoto,[chat.first_user,chat.second_user]);
}

function groupSharedPhotos(store,account,chatId,params){
  const chat=store.group(account,chatId);
  if(params.has('senders')){
    const senders=store.all(`SELECT u.number,u.name AS displayName FROM users u JOIN (
      SELECT DISTINCT m.sender FROM messages m JOIN message_images a ON a.message=m.id
      WHERE m.chat=? AND m.id>? AND m.removed=0
    ) readable ON readable.sender=u.number ORDER BY u.name,u.number`,chatId,chat.since);
    return {membershipRevision:chat.membershipRevision,senders};
  }
  const sender=params.has('sender')?number(params.get('sender')):null;
  return photoPage(store,chat,params,sender?' AND m.sender=?':'',sender?[sender]:[]);
}

function photoPage(store,chat,params,filter='',bindings=[]){
  const cursor=params.get('before');
  const before=cursor===null?Number.MAX_SAFE_INTEGER:Number(cursor);
  if(cursor!==null&&(!/^[1-9]\d*$/u.test(cursor)||!Number.isSafeInteger(before)))
    fail(400,'cursor','附件位置无效，请重新打开列表');
  const rows=store.all(`SELECT m.* FROM messages m JOIN message_images a ON a.message=m.id
    WHERE m.chat=? AND m.id>? AND m.id<? AND m.removed=0${filter}
    ORDER BY m.id DESC LIMIT ?`,
    chat.id,chat.since,before,...bindings,pageSize+1);
  const page=rows.slice(0,pageSize);
  return {items:page.map(row=>store.message(row)),nextBefore:rows.length>pageSize?page.at(-1).id:null,
    membershipRevision:chat.membershipRevision};
}

module.exports={directSharedPhotos,groupSharedPhotos};
