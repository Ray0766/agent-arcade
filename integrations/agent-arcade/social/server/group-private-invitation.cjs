'use strict';
const {createHash,randomUUID}=require('node:crypto');
const {fail,number}=require('./store.cjs');

function changed(){
  fail(409,'invitation_changed','邀请或成员身份已变化，请重新查看');
}
function session(){
  fail(409,'invitation_session','账号或会话身份已变化，请重新打开');
}

// Reuse the friend_chats relation used by addMembers; check both parties and
// the inviter's current group membership, without granting the recipient group access.
function currentScope(store,group,sender,recipient){
  return store.one(`SELECT g.title,d.id AS directId,receiver.name AS recipientName,
    COALESCE(gr.revision,g.id||'/'||gm.account) AS groupRevision,
    COALESCE(sr.revision,d.id||'/'||sm.account) AS senderRevision,
    COALESCE(rr.revision,d.id||'/'||rm.account) AS recipientRevision,
    CASE WHEN joined.account IS NOT NULL THEN COALESCE(jr.revision,g.id||'/'||joined.account) END AS joinedRevision
    FROM chats g JOIN members gm ON gm.chat=g.id AND gm.account=?
    JOIN users sender ON sender.number=gm.account AND sender.kind='human'
    JOIN users receiver ON receiver.number=? AND receiver.kind='human' AND receiver.number<>sender.number
    JOIN friend_chats d ON d.first_user=min(sender.number,receiver.number) AND d.second_user=max(sender.number,receiver.number)
    JOIN members sm ON sm.chat=d.id AND sm.account=sender.number
    JOIN members rm ON rm.chat=d.id AND rm.account=receiver.number
    LEFT JOIN members joined ON joined.chat=g.id AND joined.account=receiver.number
    LEFT JOIN conversation_membership_revisions gr ON gr.chat=g.id AND gr.account=gm.account
    LEFT JOIN conversation_membership_revisions sr ON sr.chat=d.id AND sr.account=sm.account
    LEFT JOIN conversation_membership_revisions rr ON rr.chat=d.id AND rr.account=rm.account
    LEFT JOIN conversation_membership_revisions jr ON jr.chat=g.id AND jr.account=joined.account
    WHERE g.id=? AND g.type='group'`,sender,recipient,group);
}
function groupInvitation(store,account,group,method,body,params){
  const read=method==='GET',source=store.group(account,group);
  if((read?params.get('account'):body.expectedAccount)!==account||
    (read?params.get('membershipRevision'):body.membershipRevision)!==source.membershipRevision)session();
  const target=number(read?params.get('number'):body.number);
  const scope=currentScope(store,group,account,target);
  if(!scope)fail(403,'invite_friend','只能邀请自己当前的真人好友');
  const preview={group:{id:group,title:scope.title},target:{number:target,displayName:scope.recipientName},
    directId:scope.directId,directRevision:scope.senderRevision};
  if(!read){
    if(scope.directId!==body.directId||scope.senderRevision!==body.directRevision)session();
    if(typeof body.clientId!=='string'||!/^[a-zA-Z0-9_-]{8,100}$/.test(body.clientId))
      fail(400,'client_id','邀请请求号无效');
    if(typeof body.expectedTitle!=='string')changed();
    const intent=createHash('sha256').update(JSON.stringify([group,scope.groupRevision,target,scope.directId,
      scope.senderRevision,scope.recipientRevision,body.expectedTitle])).digest('hex');
    const prior=store.one('SELECT intent,message FROM group_private_invitations WHERE sender=? AND nonce=?',account,body.clientId);
    if(prior){
      if(prior.intent!==intent)fail(409,'message_conflict','请求号已用于另一份邀请');
      const row=store.one('SELECT * FROM messages WHERE id=? AND chat=? AND id>? AND removed=0',
        prior.message,scope.directId,store.access(account,scope.directId).since);
      if(!row)changed();
      return {conversationId:scope.directId,message:store.message(row)};
    }
    if(body.expectedTitle!==scope.title)changed();
    if(store.one(`SELECT 1 FROM group_private_invitations i JOIN messages m ON m.id=i.message AND m.removed=0
      WHERE i.group_id=? AND i.sender=? AND i.recipient=? AND i.state='pending' AND i.group_revision=?
        AND i.sender_revision=? AND i.recipient_revision=?`,group,account,target,scope.groupRevision,scope.senderRevision,scope.recipientRevision))
      fail(409,'invitation_pending','已向这位好友发送入群邀请');
    if(scope.joinedRevision)changed();
    if(store.one('SELECT count(*) AS n FROM members WHERE chat=?',group).n>=100)fail(409,'group_full','群成员已满');
    const sent=store.run("INSERT INTO messages(chat,sender,nonce,body,created) VALUES(?,?,?,'',?)",
      scope.directId,account,'group-invite-'+randomUUID(),new Date().toISOString());
    store.run(`INSERT INTO group_private_invitations
      (message,group_id,sender,recipient,nonce,intent,group_revision,sender_revision,recipient_revision,state)
      VALUES(?,?,?,?,?,?,?,?,?,'pending')`,sent.lastInsertRowid,group,account,target,body.clientId,intent,
      scope.groupRevision,scope.senderRevision,scope.recipientRevision);
    return {conversationId:scope.directId,message:store.message(store.one('SELECT * FROM messages WHERE id=?',sent.lastInsertRowid))};
  }
  if(scope.joinedRevision)changed();
  return preview;
}

function invitationCard(store,account,direct,message,method,body,params){
  const read=method==='GET',chat=store.access(account,direct);
  if((read?params.get('account'):body.expectedAccount)!==account||
     (read?params.get('membershipRevision'):body.membershipRevision)!==chat.membershipRevision)session();
  if(chat.friendRemoved)fail(403,'invite_friend','好友关系已变化');
  const row=store.one(`SELECT i.* FROM group_private_invitations i JOIN messages m ON m.id=i.message
    WHERE i.message=? AND m.chat=? AND m.id>? AND m.removed=0 AND ? IN (i.sender,i.recipient)`,
    message,direct,chat.since,account);
  if(!row)fail(404,'unknown_invitation','无法查看这份邀请');
  const scope=currentScope(store,row.group_id,row.sender,row.recipient);
  const valid=scope&&scope.directId===direct&&scope.groupRevision===row.group_revision&&
    scope.senderRevision===row.sender_revision&&scope.recipientRevision===row.recipient_revision;
  const recipient=account===row.recipient;
  function view(){
    const state=valid&&!(row.state==='accepted'&&scope.joinedRevision!==row.joined_revision)&&
      !(row.state==='pending'&&scope.joinedRevision)?row.state:'expired';
    return {state,group:state==='expired'?null:{id:row.group_id,title:scope.title},
      canAccept:state==='pending'&&recipient,canDecline:state==='pending'&&recipient,
      canCancel:state==='pending'&&!recipient,canEnter:state==='accepted'};
  }
  const current=view();
  if(read)return current;
  const action=body.action;
  if(!['accept','decline','cancel'].includes(action))fail(400,'invite_action','请选择有效的操作');
  if((action==='cancel')===recipient)fail(403,'invite_actor','只有指定的好友能处理这项操作');
  const state={accept:'accepted',decline:'declined',cancel:'cancelled'}[action];
  if(current.state===state)return current;
  if(current.state!=='pending')changed();
  // Mark this invitation first. The join trigger expires any other pending
  // invitations; dispatch rolls back both this decision and the join on error.
  store.run('UPDATE group_private_invitations SET state=? WHERE message=?',state,message);
  row.state=state;
  if(action==='accept'){
    store.addMembers(row.sender,row.group_id,[row.recipient]);
    row.joined_revision=store.group(row.recipient,row.group_id).membershipRevision;
    scope.joinedRevision=row.joined_revision;
    store.run('UPDATE group_private_invitations SET joined_revision=? WHERE message=?',row.joined_revision,message);
  }
  return view();
}
module.exports={groupInvitation,invitationCard};
