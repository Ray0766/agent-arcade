'use strict';

const {fail}=require('./store.cjs');
const {ordinaryDirectPhoto,requireDirectPhotoAlbum}=require('./photo-thumbnail.cjs');
const {visibleGroupEvent}=require('./group-event-photos.cjs');
const pageSize=24;

function directSharedPhotos(store,account,chatId,params){
  const chat=store.access(account,chatId);
  requireDirectPhotoAlbum(store,chat);
  return photoPage(store,chat,params,ordinaryDirectPhoto,[chat.first_user,chat.second_user]);
}

function groupSharedPhotos(store,account,chatId,params){
  const chat=store.group(account,chatId);
  const id=params.get('event');
  if(id===null)return photoPage(store,chat,params);
  const event=visibleGroupEvent(store,chat,id);
  const filter=` AND EXISTS (SELECT 1 FROM group_event_photos p
      WHERE p.message=m.id AND p.chat=m.chat AND p.event=?)`;
  return {...photoPage(store,chat,params,filter,[id]),event};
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
