'use strict';

const {fail}=require('./store.cjs');

function requirePendingAccount(store,account,expected){
  if(expected!==account)fail(409,'pending_session','账号已切换，请重新打开待处理');
  if(store.user(account).kind!=='human')fail(403,'pending_human_only','待处理仅供真人账号使用');
}

function requirePendingSource(store,account,{chat,message,revision}){
  if(typeof chat!=='string'||!Number.isSafeInteger(message)||message<1)
    fail(400,'bookmark_type','请选择一条聊天消息');
  store.requireBookmarkSource(account,chat,message);
  if(store.access(account,chat).membershipRevision!==revision)
    fail(409,'pending_session','会话权限已变化，请重新打开原会话');
}

function pendingMessageStatus(store,account,params){
  requirePendingAccount(store,account,params.get('account'));
  const message=Number(params.get('message'));
  requirePendingSource(store,account,{chat:params.get('chat'),message,revision:params.get('revision')});
  const row=store.one(`SELECT p.id AS pendingId,r.remind_at AS remindAt FROM message_pending p
    LEFT JOIN message_pending_reminders r ON r.pending=p.id WHERE account=? AND message=?`,account,message);
  return row?.remindAt?{pending:true,...row,due:row.remindAt<=new Date(Date.now()).toISOString()}:{pending:Boolean(row)};
}

function setPendingReminder(store,account,body){
  requirePendingAccount(store,account,body.expectedAccount);
  requirePendingSource(store,account,body);
  const {pendingId,remindAt}=body;
  if(!Number.isSafeInteger(pendingId)||!store.one('SELECT 1 FROM message_pending WHERE id=? AND account=? AND message=?',pendingId,account,body.message))
    fail(409,'pending_changed','这条待处理已变更，请刷新列表');
  if(remindAt===null)store.run('DELETE FROM message_pending_reminders WHERE pending=?',pendingId);
  else{
    if(typeof remindAt!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(remindAt)||
       !Number.isFinite(Date.parse(remindAt))||new Date(remindAt).toISOString()!==remindAt)
      fail(400,'pending_time','请选择有效的提醒时间');
    store.run(`INSERT INTO message_pending_reminders(pending,remind_at) VALUES(?,?)
      ON CONFLICT(pending) DO UPDATE SET remind_at=excluded.remind_at`,pendingId,remindAt);
  }
  return {pendingId,remindAt};
}

function setPendingMessage(store,account,body){
  requirePendingAccount(store,account,body.expectedAccount);
  requirePendingSource(store,account,body);
  if(typeof body.pending!=='boolean')fail(400,'pending_value','请选择稍后处理或完成');
  if(body.pending)store.run('INSERT INTO message_pending(account,message) VALUES(?,?) ON CONFLICT(account,message) DO NOTHING',
    account,body.message);
  else store.run('DELETE FROM message_pending WHERE account=? AND message=?',account,body.message);
  return {pending:body.pending};
}

function pendingMessagePage(store,account,params){
  requirePendingAccount(store,account,params.get('account'));
  const before=params.get('before');
  if(before!==null&&(!/^[1-9]\d*$/u.test(before)||!Number.isSafeInteger(Number(before))))
    fail(400,'pending_cursor','待处理分页参数无效');
  const limit=20;
  const due=params.get('due');
  if(due!==null&&due!=='1')fail(400,'pending_filter','提醒筛选参数无效');
  const rows=store.all(`SELECT p.id AS pendingId,r.remind_at AS remindAt,m.*
    FROM message_pending p JOIN messages m ON m.id=p.message
    LEFT JOIN message_pending_reminders r ON r.pending=p.id
    JOIN members viewer ON viewer.chat=m.chat AND viewer.account=p.account AND m.id>viewer.since
    WHERE p.account=? AND m.removed=0 AND (? IS NULL OR r.remind_at<=?) AND p.id<coalesce(?,9223372036854775807)
    ORDER BY p.id DESC LIMIT ?`,account,due,new Date(Date.now()).toISOString(),before===null?null:Number(before),limit+1);
  const chats=new Map();
  const messages=rows.slice(0,limit).map(row=>{
    if(!chats.has(row.chat))chats.set(row.chat,{
      title:store.conversation(account,row.chat).title,
      revision:store.access(account,row.chat).membershipRevision,
    });
    const {id,conversationId,createdAt,sender,text}=store.message(row);
    const {title,revision}=chats.get(row.chat);
    return {pendingId:row.pendingId,remindAt:row.remindAt,id,conversationId,createdAt,sender:sender.displayName,
      text:Array.from(text).slice(0,220).join(''),title,revision};
  });
  return {messages,nextBefore:rows.length>limit?String(messages.at(-1).pendingId):null};
}

module.exports={pendingMessageStatus,setPendingMessage,setPendingReminder,pendingMessagePage};
