'use strict';
const {randomUUID,createHash}=require('node:crypto');
const {fail}=require('./store.cjs');

function fileBatchScope(store,account,id,revision){
  const chat=store.humanAttachmentAccess(account,id,'file');
  if(chat.type!=='direct'||(account!==chat.first_user&&account!==chat.second_user))
    fail(403,'file_batch_direct','成组文件仅供真人好友私聊使用');
  if(revision!==chat.membershipRevision)fail(409,'file_session','会话权限已变化，请重新核对收件人');
  const peer=store.access(account===chat.first_user?chat.second_user:chat.first_user,id);
  return {peerRevision:peer.membershipRevision,floor:Math.max(chat.since,peer.since)};
}

// Called within the upload transaction, after validation of every part.
function sendFileBatch(store,account,id,revision,expectedPeer,nonce,files){
  const scope=fileBatchScope(store,account,id,revision);
  if(scope.peerRevision!==expectedPeer)fail(409,'file_session','好友关系已变化，请重新核对收件人');
  const intent=createHash('sha256').update(JSON.stringify([id,revision,scope.peerRevision,
    files.map(file=>[file.name,file.digest])])).digest('hex');
  const previous=store.one('SELECT id,intent,total FROM chat_file_batches WHERE sender=? AND nonce=?',account,nonce);
  let batchId=previous?.id;
  if(previous){
    if(previous.intent!==intent)fail(409,'message_conflict','本次重试与已交付的文件不同');
  }else{
    batchId=randomUUID();
    store.run('INSERT INTO chat_file_batches(id,chat,sender,nonce,intent,sender_revision,peer_revision,total) VALUES(?,?,?,?,?,?,?,?)',
      batchId,id,account,nonce,intent,revision,scope.peerRevision,files.length);
    for(const [index,file] of files.entries()){
      const sent=store.sendFile(account,id,{...file,clientId:randomUUID()},revision);
      store.run('INSERT INTO chat_file_batch_items(message,batch,position) VALUES(?,?,?)',sent.id,batchId,index+1);
    }
  }
  const rows=store.all(`SELECT m.* FROM chat_file_batch_items i JOIN messages m ON m.id=i.message
    WHERE i.batch=? AND m.chat=? AND m.id>? ORDER BY i.position`,batchId,id,scope.floor);
  if(rows.length!==files.length)fail(409,'file_session','这批文件已不在双方可见的记录中');
  return {messages:rows.map(row=>store.message(row))};
}

module.exports={fileBatchScope,sendFileBatch};
