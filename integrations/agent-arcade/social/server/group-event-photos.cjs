'use strict';

const {fail,groupEventPrefix}=require('./store.cjs');

function visibleGroupEvent(store,chat,eventId){
  if(typeof eventId!=='string'||!/^[1-9]\d*$/u.test(eventId)||!Number.isSafeInteger(Number(eventId)))
    fail(400,'event_invalid','活动编号无效，请重新打开原卡');
  const event=store.one(`SELECT m.body,c.cancelled_at AS cancelledAt FROM group_message_events e
    JOIN messages m ON m.id=e.message AND m.chat=e.chat
    LEFT JOIN group_event_cancellations c ON c.message=e.message
    WHERE e.chat=? AND m.id=? AND m.id>? AND m.removed=0`,chat.id,eventId,chat.since);
  if(!event)fail(404,'unknown_event','这项群活动已不可查看');
  return {title:event.body.slice(groupEventPrefix.length),cancelledAt:event.cancelledAt};
}

function requireEventPhotoUpload(store,account,chatId,eventId,revision){
  const chat=store.group(account,chatId);
  if(!revision||chat.membershipRevision!==revision)
    fail(409,'file_session','会话权限已变更，请重新选择图片');
  store.humanAttachmentAccess(account,chatId,'image');
  if(visibleGroupEvent(store,chat,eventId).cancelledAt)fail(409,'event_cancelled','活动已取消');
  return chat;
}

function sendEventPhoto(store,account,chatId,eventId,revision,image,caption){
  const chat=requireEventPhotoUpload(store,account,chatId,eventId,revision);
  const prior=store.one(`SELECT m.id,m.removed,p.event FROM messages m
    LEFT JOIN group_event_photos p ON p.message=m.id
    WHERE m.chat=? AND m.sender=? AND m.nonce=?`,chatId,account,image.clientId);
  if(prior&&(prior.removed||prior.id<=chat.since||prior.event!==Number(eventId)))
    fail(409,'message_conflict','此编号已用于另一条消息或活动');
  const message=store.sendImage(account,chatId,image.clientId,image,caption);
  if(!prior)store.run('INSERT INTO group_event_photos(message,event,chat) VALUES(?,?,?)',message.id,eventId,chatId);
  return message;
}

const ownOrdinaryPhoto=`FROM messages m JOIN message_images i ON i.message=m.id
  LEFT JOIN group_event_photos p ON p.message=m.id
  WHERE m.chat=? AND m.id>? AND m.sender=? AND m.removed=0 AND m.body=''
    AND NOT EXISTS (SELECT 1 FROM message_stickers s WHERE s.message=m.id)
    AND NOT EXISTS (SELECT 1 FROM message_drawings d WHERE d.message=m.id)`;

function existingEventPhotos(store,account,chatId,eventId,params){
  if(params.get('account')!==account)fail(409,'file_session','账号已切换，请重新选择照片');
  const chat=requireEventPhotoUpload(store,account,chatId,eventId,params.get('membershipRevision'));
  const before=params.get('before');
  if(before!==null&&(!/^[1-9]\d*$/u.test(before)||!Number.isSafeInteger(Number(before))))fail(400,'cursor','照片位置无效');
  const rows=store.all(`SELECT m.* ${ownOrdinaryPhoto} AND p.message IS NULL AND m.id<? ORDER BY m.id DESC LIMIT 25`,
    chatId,chat.since,account,before===null?Number.MAX_SAFE_INTEGER:Number(before));
  return {items:rows.slice(0,24).map(row=>store.message(row)),nextBefore:rows.length>24?rows[23].id:null};
}

function linkEventPhoto(store,account,chatId,eventId,body){
  if(body.expectedAccount!==account)fail(409,'file_session','账号已切换，请重新选择照片');
  const chat=requireEventPhotoUpload(store,account,chatId,eventId,body.membershipRevision);
  if(!Number.isSafeInteger(body.messageId)||body.messageId<1)fail(400,'image_id','照片编号无效');
  const photo=store.one(`SELECT m.id,p.event ${ownOrdinaryPhoto} AND m.id=?`,chatId,chat.since,account,body.messageId);
  if(!photo)fail(404,'unknown_image','这张原群照片已不可归入活动');
  if(photo.event!==null&&photo.event!==Number(eventId))fail(409,'event_photo_assigned','这张原图已归入其他活动');
  if(photo.event===null)store.run('INSERT INTO group_event_photos(message,event,chat) VALUES(?,?,?)',photo.id,Number(eventId),chatId);
  return {eventId:Number(eventId),messageId:photo.id};
}

module.exports={visibleGroupEvent,requireEventPhotoUpload,sendEventPhoto,existingEventPhotos,linkEventPhoto};
