'use strict';

const {fail,groupEventPrefix}=require('./store.cjs');
const {createHash}=require('node:crypto');

function requireEventMember(store,account,chatId,expectedAccount,revision){
  if(expectedAccount!==account)fail(409,'event_session','账号已切换，请重新打开群聊');
  const chat=store.group(account,chatId);
  if(revision!==chat.membershipRevision)fail(409,'event_session','成员身份已变化，请重新打开群聊');
  if(store.user(account).kind!=='human')fail(403,'event_human_only','请用真人群成员账号操作');
  return chat;
}

function checkWriter(store,account,chatId,body){
  const chat=requireEventMember(store,account,chatId,body.expectedAccount,body.membershipRevision);
  if(typeof body.clientId!=='string'||!/^[A-Za-z0-9_-]{8,100}$/u.test(body.clientId))fail(400,'client_id','重试编号无效');
  return chat;
}

function singleLine(input,limit){
  if(typeof input!=='string'||!input.isWellFormed()||!input.trim()||Array.from(input.trim()).length>limit||
     /[\u0000-\u001f\u007f\u2028\u2029]/u.test(input))fail(400,'event_invalid','请核对活动名称和集合地点');
  return input.trim();
}

function eventInstant(value){
  return typeof value==='string'&&/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/u.test(value)&&
    Number.isFinite(Date.parse(value))&&new Date(value).toISOString()===value;
}

function requireOpen(event){
  if(event.cancelledAt)fail(409,'event_cancelled','活动已取消');
}

function meetingDetails(body){
  const location=singleLine(body.location,160);
  const {startsAt,timeZone}=body;
  if(!eventInstant(startsAt))
    fail(400,'event_invalid','请核对集合日期和时间');
  if(typeof timeZone!=='string'||timeZone.length>100||!/^[a-zA-Z][a-zA-Z0-9_+/-]*$/u.test(timeZone))
    fail(400,'event_invalid','请选择集合地时区');
  try{new Intl.DateTimeFormat('zh-CN',{timeZone});}catch{fail(400,'event_invalid','请选择集合地时区');}
  return {startsAt,timeZone,location};
}

function createEvent(store,account,chatId,body){
  const capacity=body.capacity;
  if(capacity!==undefined&&(!Number.isSafeInteger(capacity)||capacity<1))
    fail(400,'event_capacity','报名上限须为正整数');
  checkWriter(store,account,chatId,body);
  const title=singleLine(body.title,80),{startsAt,timeZone,location}=meetingDetails(body);
  const message=store.send(account,chatId,{clientId:body.clientId,membershipRevision:body.membershipRevision,
    text:groupEventPrefix+title},row=>{
    store.run('INSERT INTO group_message_events(message,chat,starts_at,time_zone,location) VALUES(?,?,?,?,?)',
      row.id,chatId,startsAt,timeZone,location);
    if(capacity!==undefined)store.run('INSERT INTO group_event_limits(message,capacity) VALUES(?,?)',row.id,capacity);
  });
  const event=store.eventSummaries(account,chatId,[message.id])[message.id];
  if(event&&event.capacity!==(capacity??null))fail(409,'message_conflict','此编号已用于另一种报名上限');
  if(!event||!store.one('SELECT 1 FROM group_message_events WHERE message=? AND starts_at=? AND time_zone=? AND location=?',
      message.id,startsAt,timeZone,location))
    fail(409,'message_conflict','此编号已用于另一条消息或群活动');
  return {message:{...message,event}};
}

const visibleRegistrations=`SELECT m.id,e.chat AS chatId,c.title AS groupName,m.body,
      coalesce(edit.starts_at,e.starts_at) AS startsAt,coalesce(edit.time_zone,e.time_zone) AS timeZone,
      coalesce(edit.location,e.location) AS location,cancellation.cancelled_at AS cancelledAt,
      cancellation.message IS NOT NULL AS cancelled
    FROM group_event_attendees a
    JOIN members viewer ON viewer.chat=a.chat AND viewer.account=a.account
    JOIN group_message_events e ON e.message=a.message AND e.chat=a.chat
    JOIN messages m ON m.id=e.message AND m.chat=e.chat
    JOIN chats c ON c.id=e.chat AND c.type='group'
    LEFT JOIN group_event_edits edit ON edit.message=e.message
    LEFT JOIN group_event_cancellations cancellation ON cancellation.message=e.message
    WHERE a.account=? AND m.id>viewer.since AND m.removed=0`;

function currentAttendanceReview(store,account,chat,message,event){
  const {title,startsAt,location}=event;
  const target={id:message,chatId:chat.id,groupName:chat.title,title,startsAt,timeZone:event.timeZone??null,location};
  const rows=store.all(`SELECT id,chatId,groupName,body,startsAt,timeZone,location FROM (${visibleRegistrations})
    WHERE cancelled=0 AND startsAt=? AND id<>? ORDER BY id`,account,startsAt,message);
  const conflicts=rows.map(({body,...row})=>({...row,title:body.slice(groupEventPrefix.length)}));
  const review=createHash('sha256').update(JSON.stringify([account,chat.membershipRevision,target,event.editRevision,conflicts])).digest('hex');
  return {target,conflicts,review};
}

function attendanceReview(store,account,chatId,message,params){
  const chat=requireEventMember(store,account,chatId,params.get('account'),params.get('membershipRevision'));
  const event=store.eventSummaries(account,chatId,[message])[message];
  if(!event)fail(404,'unknown_event','这项群活动已不可查看');
  requireOpen(event);
  return currentAttendanceReview(store,account,chat,message,event);
}

function setSeatWatch(store,account,chatId,message,body){
  checkWriter(store,account,chatId,body);
  if(typeof body.watching!=='boolean')fail(400,'event_invalid','请选择关注或取消空位提醒');
  const read=()=>store.eventSummaries(account,chatId,[message])[message];
  const event=read();
  if(!event)fail(404,'unknown_event','这项群活动已不可查看');
  const watching=Number(body.watching);
  const old=store.one('SELECT message,watching FROM group_event_seat_watch_receipts WHERE account=? AND nonce=?',account,body.clientId);
  if(old){
    if(old.message!==message||old.watching!==watching)fail(409,'message_conflict','此编号已用于其他操作');
    return {event};
  }
  if(watching){
    if(event.cancelledAt||Date.parse(event.startsAt)<=Date.now()||event.myAttending||!event.capacity||
        (!event.mySeatWatch&&event.total<event.capacity))
      fail(409,'event_seat_changed','活动名额已变化，请重新查看');
    store.run('INSERT INTO group_event_seat_watches(message,chat,account) VALUES(?,?,?) ON CONFLICT DO NOTHING',message,chatId,account);
  }else store.run('DELETE FROM group_event_seat_watches WHERE account=? AND message=?',account,message);
  store.run('INSERT INTO group_event_seat_watch_receipts(account,nonce,message,chat,watching) VALUES(?,?,?,?,?)',
    account,body.clientId,message,chatId,watching);
  return {event:read()};
}

function seatReminders(store,account,params){
  if(params.get('account')!==account)fail(409,'event_session','账号已切换，请重新打开提醒');
  const before=params.get('before');
  if(before!==null&&(!/^[1-9][0-9]*$/u.test(before)||!Number.isSafeInteger(Number(before))))fail(400,'cursor','提醒位置无效');
  const rows=store.all(`SELECT w.chat AS chatId,w.message AS messageId,c.title AS groupName,m.body,
    coalesce(e.starts_at,g.starts_at) AS startsAt,l.capacity,l.capacity-count(a.account) AS available
    FROM group_event_seat_watches w JOIN group_message_events g ON g.message=w.message AND g.chat=w.chat
    JOIN messages m ON m.id=w.message AND m.chat=w.chat AND m.removed=0
    JOIN members viewer ON viewer.chat=w.chat AND viewer.account=w.account AND m.id>viewer.since
    JOIN chats c ON c.id=w.chat AND c.type='group' JOIN group_event_limits l ON l.message=w.message
    LEFT JOIN group_event_edits e ON e.message=w.message
    LEFT JOIN group_event_attendees a ON a.message=w.message
    WHERE w.account=? AND coalesce(e.starts_at,g.starts_at)>? AND (? IS NULL OR w.message<?)
      AND NOT EXISTS (SELECT 1 FROM group_event_cancellations x WHERE x.message=w.message)
      AND NOT EXISTS (SELECT 1 FROM group_event_attendees mine WHERE mine.message=w.message AND mine.account=w.account)
    GROUP BY w.message HAVING count(a.account)<l.capacity ORDER BY w.message DESC LIMIT 21`,
    account,new Date(Date.now()).toISOString(),before,before===null?null:Number(before));
  const items=rows.slice(0,20).map(({body,...row})=>({...row,title:body.slice(groupEventPrefix.length)}));
  return {items,nextBefore:rows.length>20?items.at(-1).messageId:null};
}

function setAttendance(store,account,chatId,message,body){
  const chat=checkWriter(store,account,chatId,body);
  if(typeof body.attending!=='boolean')fail(400,'event_invalid','请选择参加或取消报名');
  const event=store.eventSummaries(account,chatId,[message])[message];
  if(!event)fail(404,'unknown_event','这项群活动已不可查看');
  const requested=Number(body.attending);
  const receipt=store.one('SELECT message,attending FROM group_event_attendance_receipts WHERE account=? AND nonce=?',account,body.clientId);
  if(receipt){
    if(receipt.message!==message||receipt.attending!==requested)fail(409,'message_conflict','此编号已用于另一次报名操作');
    return {event};
  }
  requireOpen(event);
  if(body.attending&&!event.myAttending){
    if(event.capacity!==null&&event.total>=event.capacity)fail(409,'event_full','名额已满，请刷新活动');
    const {conflicts,review}=currentAttendanceReview(store,account,chat,message,event);
    if((conflicts.length||body.attendanceReview!==undefined)&&body.attendanceReview!==review)
      fail(409,'event_attendance_conflict','请核对同一时刻的活动，再决定是否参加');
  }
  store.run('INSERT INTO group_event_attendance_receipts(account,nonce,message,attending) VALUES(?,?,?,?)',
    account,body.clientId,message,requested);
  if(event.myAttending===body.attending)return {event};
  if(body.attending)store.run('INSERT INTO group_event_attendees(message,chat,account) VALUES(?,?,?)',message,chatId,account);
  else store.run('DELETE FROM group_event_attendees WHERE message=? AND account=?',message,account);
  if(body.attending)store.run('DELETE FROM group_event_seat_watches WHERE account=? AND message=?',account,message);
  return {event:store.eventSummaries(account,chatId,[message])[message]};
}

function editEvent(store,account,chatId,message,body){
  checkWriter(store,account,chatId,body);
  const event=store.eventSummaries(account,chatId,[message])[message];
  if(!event)fail(404,'unknown_event','这项群活动已不可查看');
  if(!event.canEdit)fail(403,'event_creator_only','只有活动发起者可以更正集合信息');
  const {expectedRevision,clientId}=body,{startsAt,timeZone,location}=meetingDetails(body);
  if(!Number.isSafeInteger(expectedRevision)||expectedRevision<0)fail(400,'event_invalid','请重新读取活动');
  const digest=createHash('sha256').update(JSON.stringify([expectedRevision,startsAt,timeZone,location])).digest('hex');
  const receipt=store.one('SELECT message,digest FROM group_event_edit_receipts WHERE account=? AND nonce=?',account,clientId);
  if(receipt){
    if(receipt.message!==message||receipt.digest!==digest)fail(409,'message_conflict','此编号已用于另一次更正');
    return {event};
  }
  requireOpen(event);
  if(event.editRevision!==expectedRevision)fail(409,'event_edit_conflict','集合信息已变化，请重新核对');
  store.run('INSERT INTO group_event_edit_receipts(account,nonce,message,digest) VALUES(?,?,?,?)',account,clientId,message,digest);
  const timeChanged=startsAt!==event.startsAt||timeZone!==event.timeZone,locationChanged=location!==event.location;
  if(!timeChanged&&!locationChanged)return {event};
  store.run(`INSERT INTO group_event_edits(message,revision,starts_at,time_zone,location,time_changed,location_changed)
    VALUES(?,?,?,?,?,?,?) ON CONFLICT(message) DO UPDATE SET revision=excluded.revision,starts_at=excluded.starts_at,
    time_zone=excluded.time_zone,location=excluded.location,time_changed=excluded.time_changed,location_changed=excluded.location_changed`,
    message,expectedRevision+1,startsAt,timeZone,location,Number(timeChanged),Number(locationChanged));
  notifyRegistrants(store,account,chatId,message,expectedRevision+1,'changed');
  store.run('UPDATE group_message_events SET version=version+1 WHERE message=?',message);
  return {event:store.eventSummaries(account,chatId,[message])[message]};
}

function notifyRegistrants(store,account,chatId,message,revision,kind){
  store.run(`INSERT OR REPLACE INTO group_event_change_reminders(account,message,revision,kind)
    SELECT a.account,a.message,?,? FROM group_event_attendees a
    JOIN members viewer ON viewer.chat=a.chat AND viewer.account=a.account
    WHERE a.message=? AND a.chat=? AND a.account<>? AND a.message>viewer.since`,
    revision,kind,message,chatId,account);
}

function changeReminders(store,account,params){
  if(params.get('account')!==account)fail(409,'event_session','账号已切换，请重新打开提醒');
  const chatId=params.get('chatId'),messageId=params.get('messageId'),before=params.get('before');
  const target=chatId!==null||messageId!==null;
  const version=params.get('v')??'1',kind=params.get('kind');
  if(!['1','2'].includes(version)||kind!==null&&(!target||version!=='2')||
     target&&version==='2'&&!['changed','cancelled'].includes(kind))
    fail(400,'event_invalid','活动提醒类型无效');
  const positive=value=>/^[1-9][0-9]*$/u.test(value)&&Number.isSafeInteger(Number(value));
  if(target&&(!chatId||!positive(messageId)||before!==null)||before!==null&&!positive(before))
    fail(400,'cursor','活动提醒位置无效');
  let filter='',values=[];
  if(target){
    filter='AND a.chat=? AND m.id=?';
    values=[chatId,Number(messageId)];
    if(kind!==null){
      filter+=' AND r.kind=?';
      values.push(kind);
    }
  }else if(before!==null){
    filter='AND r.id<?';
    values=[Number(before)];
  }
  const rows=store.all(`SELECT r.id,a.chat AS chatId,m.id AS messageId,c.title AS groupName,m.body,
      r.revision,r.kind,x.cancelled_at AS cancelledAt,coalesce(e.starts_at,g.starts_at) AS startsAt,
      coalesce(e.time_zone,g.time_zone) AS timeZone,coalesce(e.location,g.location) AS location,
      e.time_changed AS timeChanged,e.location_changed AS locationChanged
    FROM group_event_change_reminders r
    JOIN group_event_attendees a ON a.account=r.account AND a.message=r.message
    JOIN members viewer ON viewer.account=a.account AND viewer.chat=a.chat
    JOIN chats c ON c.id=a.chat AND c.type='group'
    JOIN messages m ON m.id=a.message AND m.chat=a.chat AND m.removed=0 AND m.id>viewer.since
    JOIN group_message_events g ON g.message=m.id AND g.chat=a.chat
    LEFT JOIN group_event_edits e ON e.message=m.id
    LEFT JOIN group_event_cancellations x ON x.message=m.id
    WHERE r.account=? AND ((r.kind='changed' AND x.message IS NULL AND e.revision=r.revision)
      OR (?='2' AND r.kind='cancelled' AND x.message IS NOT NULL))
    ${filter} ORDER BY r.id DESC LIMIT 21`,account,version,...values);
  const items=rows.slice(0,20).map(({body,kind,cancelledAt,timeChanged,locationChanged,...row})=>({
    ...row,title:body.slice(groupEventPrefix.length),...(version==='2'&&{kind,cancelledAt}),
    timeChanged:kind==='changed'&&Boolean(timeChanged),locationChanged:kind==='changed'&&Boolean(locationChanged)
  }));
  if(target){
    if(!items.length)fail(404,'unknown_event','当前无法查看这条活动提醒');
    return {item:items[0]};
  }
  return {items,next:rows.length>20?items.at(-1).id:null};
}

function setArrival(store,account,chatId,message,body){
  checkWriter(store,account,chatId,body);
  const event=store.eventSummaries(account,chatId,[message])[message];
  if(!event)fail(404,'unknown_event','这项群活动已不可查看');
  const {arrived,registration,clientId}=body;
  if(typeof arrived!=='boolean'||Object.keys(body).some(key=>
    !['expectedAccount','membershipRevision','clientId','registration','arrived'].includes(key)))
    fail(400,'event_invalid','请核对本人的到场状态');
  if(!event.myAttending||registration!==event.myRegistration)
    fail(409,'event_registration_changed','报名已变化，请重新查看活动');
  const requested=Number(arrived);
  const old=store.one('SELECT * FROM group_event_arrival_receipts WHERE account=? AND nonce=?',account,clientId);
  if(old){
    if(old.message!==message||old.registration!==registration||old.arrived!==requested)
      fail(409,'message_conflict','此编号已用于另一次到场操作');
    return {event};
  }
  requireOpen(event);
  store.run('INSERT INTO group_event_arrival_receipts(account,nonce,message,registration,arrived) VALUES(?,?,?,?,?)',
    account,clientId,message,registration,requested);
  if(arrived===event.myArrived)return {event};
  store.run('UPDATE group_event_checkins SET arrived=? WHERE message=? AND account=?',requested,message,account);
  store.run('UPDATE group_message_events SET version=version+1 WHERE message=?',message);
  return {event:store.eventSummaries(account,chatId,[message])[message]};
}

function cancelEvent(store,account,chatId,message,body){
  checkWriter(store,account,chatId,body);
  const event=store.eventSummaries(account,chatId,[message])[message];
  if(!event)fail(404,'unknown_event','这项群活动已不可查看');
  if(!event.canEdit)fail(403,'event_creator_only','只有活动发起者可以取消活动');
  if(!Number.isSafeInteger(body.expectedRevision)||body.expectedRevision<0)
    fail(400,'event_invalid','请重新核对活动信息');
  const receipt=store.one('SELECT message FROM group_event_cancellations WHERE account=? AND nonce=?',account,body.clientId);
  if(receipt&&receipt.message!==message)fail(409,'message_conflict','此编号已用于另一项活动');
  if(event.cancelledAt)return {event};
  if(event.editRevision!==body.expectedRevision)fail(409,'event_edit_conflict','集合信息已变化，请重新核对');
  store.run('INSERT INTO group_event_cancellations(message,account,nonce,cancelled_at) VALUES(?,?,?,?)',
    message,account,body.clientId,new Date().toISOString());
  notifyRegistrants(store,account,chatId,message,event.editRevision,'cancelled');
  store.run('UPDATE group_message_events SET version=version+1 WHERE message=?',message);
  return {event:store.eventSummaries(account,chatId,[message])[message]};
}

const eventDayReaders=new WeakSet();
function registerEventDayReader(db){
  if(eventDayReaders.has(db))return;
  let lastZone,formatter;
  db.function('same_group_event_day',{deterministic:true},(startsAt,now,timeZone)=>{
    if(!timeZone)return 0;
    try{
      if(timeZone!==lastZone){
        formatter=new Intl.DateTimeFormat('en',{timeZone,year:'numeric',month:'numeric',day:'numeric'});
        lastZone=timeZone;
      }
      return Number(formatter.format(new Date(startsAt))===formatter.format(new Date(now)));
    }catch{
      // Do not expose a started event if a legacy timestamp or zone cannot be resolved.
      return 0;
    }
  });
  eventDayReaders.add(db);
}

function myUpcomingEvents(store,account,params){
  if(params.get('account')!==account)fail(409,'event_session','账号已切换，请重新打开我的活动');
  const at=params.get('afterStartsAt'),cursor=params.get('afterId'),cancelled=params.get('afterCancelled')??'0';
  const afterId=Number(cursor),limit=20;
  if(!/^[01]$/.test(cancelled)||(at!==null||cursor!==null)&&
    (!eventInstant(at)||!/^\d+$/u.test(cursor)||!Number.isSafeInteger(afterId)||afterId<1))
    fail(400,'cursor','活动位置无效');
  registerEventDayReader(store.db);
  const now=new Date().toISOString();
  const rows=store.all(`WITH upcoming AS (
    ${visibleRegistrations}
  )
  SELECT *,cancelled=0 AND startsAt<=? AS startedToday FROM upcoming
  WHERE (cancelled=1 OR startsAt>? OR same_group_event_day(startsAt,?,timeZone))
    AND (? IS NULL OR (cancelled,startsAt,id)>(?,?,?))
  ORDER BY cancelled,startsAt,id LIMIT ?`,account,now,now,now,at,Number(cancelled),at,afterId,limit+1);
  const events=rows.slice(0,limit).map(({body,cancelled,startedToday,timeZone,...event})=>({
    ...event,title:body.slice(groupEventPrefix.length),...(timeZone&&{timeZone}),...(startedToday&&{startedToday:true})
  }));
  const last=events.at(-1);
  return {events,next:rows.length>limit?{afterStartsAt:last.startsAt,afterId:last.id,afterCancelled:Number(Boolean(last.cancelledAt))}:null};
}

module.exports={seatReminders,setSeatWatch,attendanceReview,changeReminders,createEvent,setAttendance,editEvent,setArrival,cancelEvent,myUpcomingEvents};
