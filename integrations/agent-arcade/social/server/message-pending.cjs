'use strict';

const {fail}=require('./store.cjs');

const pageSize=20;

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
  return {pending:Boolean(store.one('SELECT 1 FROM message_pending WHERE account=? AND message=?',account,message))};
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

function pendingPageCursor(store,account,params){
  requirePendingAccount(store,account,params.get('account'));
  const before=params.get('before');
  if(before!==null&&(!/^[1-9]\d*$/u.test(before)||!Number.isSafeInteger(Number(before))))
    fail(400,'pending_cursor','待处理分页参数无效');
  return before===null?null:Number(before);
}

function pendingMessagePage(store,account,params){
  const before=pendingPageCursor(store,account,params);
  const rows=store.all(`SELECT p.id AS pendingId,m.*
    FROM message_pending p JOIN messages m ON m.id=p.message
    JOIN members viewer ON viewer.chat=m.chat AND viewer.account=p.account AND m.id>viewer.since
    WHERE p.account=? AND m.removed=0 AND p.id<coalesce(?,9223372036854775807)
    ORDER BY p.id DESC LIMIT ?`,account,before,pageSize+1);
  const chats=new Map();
  const messages=rows.slice(0,pageSize).map(row=>{
    if(!chats.has(row.chat))chats.set(row.chat,{
      title:store.conversation(account,row.chat).title,
      revision:store.access(account,row.chat).membershipRevision,
    });
    const {id,conversationId,createdAt,sender,text}=store.message(row);
    const {title,revision}=chats.get(row.chat);
    return {pendingId:row.pendingId,id,conversationId,createdAt,sender:sender.displayName,
      text:Array.from(text).slice(0,220).join(''),title,revision};
  });
  return {messages,nextBefore:rows.length>pageSize?String(messages.at(-1).pendingId):null};
}

function pendingPreparationPage(store,account,params){
  const before=pendingPageCursor(store,account,params);
  const version=params.get('v')??'1';
  if(!['1','2'].includes(version))fail(400,'pending_cursor','待准备分页版本无效');
  const byItem=version==='2';
  const rows=store.pendingPreparations(account,before,pageSize+1,byItem);
  const preparations=rows.slice(0,pageSize);
  return {preparations,nextBefore:rows.length>pageSize?String(byItem?preparations.at(-1).claimId:preparations.at(-1).id):null};
}

module.exports={pendingMessageStatus,setPendingMessage,pendingMessagePage,pendingPreparationPage};
