'use strict';

const {fail,groupEventPrefix}=require('./store.cjs');

function checkWriter(store,account,chatId,body){
  if(body.expectedAccount!==account)fail(409,'event_session','账号已切换，请重新打开群聊');
  const chat=store.group(account,chatId);
  if(body.membershipRevision!==chat.membershipRevision)fail(409,'event_session','成员身份已变化，请重新打开群聊');
  if(store.user(account).kind!=='human')fail(403,'event_human_only','请用真人群成员账号操作');
  if(typeof body.clientId!=='string'||!/^[A-Za-z0-9_-]{8,100}$/u.test(body.clientId))fail(400,'client_id','重试编号无效');
  return chat;
}

function singleLine(input,limit){
  if(typeof input!=='string'||!input.isWellFormed()||!input.trim()||Array.from(input.trim()).length>limit||
     /[\u0000-\u001f\u007f\u2028\u2029]/u.test(input))fail(400,'event_invalid','请核对活动名称和集合地点');
  return input.trim();
}

function createEvent(store,account,chatId,body){
  checkWriter(store,account,chatId,body);
  const title=singleLine(body.title,80),location=singleLine(body.location,160);
  const {startsAt,timeZone}=body;
  if(typeof startsAt!=='string'||!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/u.test(startsAt)||
     !Number.isFinite(Date.parse(startsAt))||new Date(startsAt).toISOString()!==startsAt)
    fail(400,'event_invalid','请核对集合日期和时间');
  if(typeof timeZone!=='string'||timeZone.length>100||!/^[a-zA-Z][a-zA-Z0-9_+/-]*$/u.test(timeZone))
    fail(400,'event_invalid','请选择集合地时区');
  try{new Intl.DateTimeFormat('zh-CN',{timeZone});}catch{fail(400,'event_invalid','请选择集合地时区');}
  const message=store.send(account,chatId,{clientId:body.clientId,membershipRevision:body.membershipRevision,
    text:groupEventPrefix+title},row=>{
    store.run('INSERT INTO group_message_events(message,chat,starts_at,time_zone,location) VALUES(?,?,?,?,?)',
      row.id,chatId,startsAt,timeZone,location);
  });
  const event=store.eventSummaries(account,chatId,[message.id])[message.id];
  if(!event||event.startsAt!==startsAt||event.timeZone!==timeZone||event.location!==location)
    fail(409,'message_conflict','此编号已用于另一条消息或群活动');
  return {message:{...message,event}};
}

function setAttendance(store,account,chatId,message,body){
  checkWriter(store,account,chatId,body);
  if(typeof body.attending!=='boolean')fail(400,'event_invalid','请选择参加或取消报名');
  const event=store.eventSummaries(account,chatId,[message])[message];
  if(!event)fail(404,'unknown_event','这项群活动已不可查看');
  const requested=Number(body.attending);
  const receipt=store.one('SELECT message,attending FROM group_event_attendance_receipts WHERE account=? AND nonce=?',account,body.clientId);
  if(receipt){
    if(receipt.message!==message||receipt.attending!==requested)fail(409,'message_conflict','此编号已用于另一次报名操作');
    return {event};
  }
  store.run('INSERT INTO group_event_attendance_receipts(account,nonce,message,attending) VALUES(?,?,?,?)',
    account,body.clientId,message,requested);
  if(event.myAttending===body.attending)return {event};
  if(body.attending)store.run('INSERT INTO group_event_attendees(message,chat,account) VALUES(?,?,?)',message,chatId,account);
  else store.run('DELETE FROM group_event_attendees WHERE message=? AND account=?',message,account);
  return {event:store.eventSummaries(account,chatId,[message])[message]};
}

module.exports={checkWriter,createEvent,setAttendance};
