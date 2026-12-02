'use strict';

const {fail,number}=require('./store.cjs');
const {ordinaryDirectPhoto,requireDirectPhotoAlbum}=require('./photo-thumbnail.cjs');
const pageSize=24;

function directSharedPhotos(store,account,chatId,params){
  const chat=store.access(account,chatId);
  requireDirectPhotoAlbum(store,chat);
  return photoPage(store,chat,params,ordinaryDirectPhoto,[chat.first_user,chat.second_user]);
}

const monthReaders=new WeakSet();
function albumTimeZone(store,value){
  if(!value||value.length>100)fail(400,'album_time_zone','相册时区无效，请重新打开相册');
  try{
    value=new Intl.DateTimeFormat('en',{timeZone:value}).resolvedOptions().timeZone;
  }catch{
    fail(400,'album_time_zone','相册时区无效，请重新打开相册');
  }
  if(!monthReaders.has(store.db)){
    let formatter;
    let lastZone;
    store.db.function('album_local_month',{deterministic:true},(created,zone)=>{
      if(zone!==lastZone){
        formatter=new Intl.DateTimeFormat('en',{timeZone:zone,year:'numeric',month:'2-digit'});
        lastZone=zone;
      }
      const date=new Date(created);
      if(!Number.isFinite(date.getTime()))return null;
      const parts=formatter.formatToParts(date);
      const year=parts.find(part=>part.type==='year').value.padStart(4,'0');
      return year+'-'+parts.find(part=>part.type==='month').value;
    });
    monthReaders.add(store.db);
  }
  return value;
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
  const month=params.get('month');
  const months=params.has('months');
  if(month!==null&&!/^[0-9]{4}-(?:0[1-9]|1[0-2])$/u.test(month))fail(400,'album_month','相册月份无效，请重新打开相册');
  const timeZone=months||month!==null?albumTimeZone(store,params.get('timeZone')):null;
  if(months){
    const rows=store.all(`SELECT DISTINCT album_local_month(m.created,?) AS month
      FROM messages m JOIN message_images a ON a.message=m.id
      WHERE m.chat=? AND m.id>? AND m.removed=0 ORDER BY month DESC`,timeZone,chatId,chat.since);
    return {membershipRevision:chat.membershipRevision,months:rows.flatMap(row=>row.month?[row.month]:[])};
  }
  const sender=params.has('sender')?number(params.get('sender')):null;
  const query=(params.get('q')??'').trim();
  if(query.length>100)fail(400,'album_caption_query','照片配文关键词最多 100 字');
  const captionMatch=query?` AND EXISTS (SELECT 1 FROM message_image_captions c
    WHERE c.message=m.id AND instr(lower(c.caption),lower(?))>0)`:'';
  const filter=(sender?' AND m.sender=?':'')+(month?' AND album_local_month(m.created,?)=?':'')+captionMatch;
  return photoPage(store,chat,params,filter,[...(sender?[sender]:[]),...(month?[timeZone,month]:[]),...(query?[query]:[])]);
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
