'use strict';

const {createHash,randomUUID}=require('node:crypto');
const {fail,string,plainBookmarkText,preparationLabel}=require('./store.cjs');
const {checkWriter}=require('./group-events.cjs');

function line(value,label){
  if(typeof value!=='string'||!value.isWellFormed()||/[\x00-\x1f\x7f\u2028\u2029]/u.test(value))
    fail(400,'preparation_invalid',label+'须为单行文字');
  const text=value.trim();
  if(!text||Array.from(text).length>80)fail(400,'preparation_invalid',label+'限 1 至 80 字');
  return text;
}

function card(store,account,chat,id){
  const result=store.preparationSummaries(account,chat,[id])[id];
  if(!result)fail(404,'unknown_preparation','这张接龙或来源消息已不可查看');
  return result;
}

function createPreparation(store,account,chat,body){
  const {since}=checkWriter(store,account,chat,body);
  const title=line(body.title,'接龙标题');
  if(body.sourceAnnouncementRevision!==undefined||body.sourceText!==undefined)
    return createFromAnnouncement(store,account,chat,body,title);
  const {sourceMessageId}=body;
  const row=Number.isSafeInteger(sourceMessageId)&&store.one(
    'SELECT * FROM messages WHERE chat=? AND id=? AND id>? AND removed=0',chat,sourceMessageId,since);
  if(!row)fail(404,'preparation_source','这条来源消息已不可查看');
  const [source]=store.withGroupCards(account,chat,[store.message(row)]);
  if(!plainBookmarkText(source,row.body))fail(400,'preparation_source','请选择本群的一条普通文字');
  return {message:publishPreparation(store,account,chat,body,sourceMessageId,title)};
}

function publishPreparation(store,account,chat,{clientId,membershipRevision},sourceMessageId,title){
  const message=store.send(account,chat,{clientId,membershipRevision,text:preparationLabel,replyTo:sourceMessageId},sent=>{
    store.run('INSERT INTO group_preparations(message,chat,title) VALUES(?,?,?)',sent.id,chat,title);
  });
  const preparation=store.preparationSummaries(account,chat,[message.id])[message.id];
  if(!preparation||preparation.title!==title)fail(409,'message_conflict','此编号已用于另一条消息或接龙');
  return preparationWithQuote(store,account,chat,message,preparation);
}

function preparationWithQuote(store,account,chat,message,preparation){
  const [visible]=store.withReplyPreviews(account,chat,[{...message,preparationCard:true,preparation}]);
  return visible;
}

// The POST dispatcher holds a write transaction for both messages and the receipt.
function createFromAnnouncement(store,account,chat,body,title){
  const {clientId,membershipRevision,sourceAnnouncementRevision}=body;
  if(body.sourceMessageId!==undefined||typeof sourceAnnouncementRevision!=='string'||
     !sourceAnnouncementRevision||sourceAnnouncementRevision.length>100)
    fail(400,'preparation_invalid','请重新核对群公告来源');
  const text=string(body.sourceText,4000,'群说明');
  if(!text.isWellFormed()||/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/u.test(text))
    fail(400,'preparation_invalid','群说明含有无效字符');
  const digest=createHash('sha256').update(JSON.stringify([membershipRevision,sourceAnnouncementRevision,text,title])).digest('hex');
  const existing=store.one(`SELECT m.*,r.digest FROM messages m
    LEFT JOIN group_preparation_announcement_receipts r ON r.message=m.id
    WHERE m.chat=? AND m.sender=? AND m.nonce=?`,chat,account,clientId);
  if(existing){
    if(existing.digest!==digest)fail(409,'message_conflict','此编号已用于另一条消息或接龙');
    const preparation=card(store,account,chat,existing.id);
    const source=store.one('SELECT * FROM messages WHERE id=?',preparation.sourceMessageId);
    return {sourceMessage:store.message(source),
      message:preparationWithQuote(store,account,chat,store.message(existing),preparation)};
  }
  if(!store.one('SELECT 1 FROM group_announcements WHERE chat=? AND revision=?',chat,sourceAnnouncementRevision))
    fail(409,'preparation_announcement_changed','群公告已变化，请重新核对后发布');
  const sourceMessage=store.send(account,chat,{clientId:'preparation-source-'+randomUUID(),membershipRevision,text});
  const message=publishPreparation(store,account,chat,body,sourceMessage.id,title);
  store.run('INSERT INTO group_preparation_announcement_receipts(message,digest) VALUES(?,?)',message.id,digest);
  return {sourceMessage,message};
}

function readPreparation(store,account,chat,id,params){
  if(params.get('account')!==account)fail(409,'preparation_session','账号已切换，请重新打开群聊');
  store.group(account,chat);
  return {preparation:card(store,account,chat,id)};
}

// The HTTP dispatcher commits the receipt and resulting claim in one transaction.
function setClaim(store,account,chat,id,body){
  checkWriter(store,account,chat,body);
  const {expectedVersion,ready,clientId}=body;
  if(typeof ready!=='boolean'||!Number.isSafeInteger(expectedVersion)||expectedVersion<0||
     (body.item===null&&ready)||Object.keys(body).some(key=>
       !['expectedAccount','membershipRevision','clientId','expectedVersion','item','ready'].includes(key)))
    fail(400,'preparation_invalid','请核对自己的认领物品和准备状态');
  const item=body.item===null?null:line(body.item,'物品');
  const preparation=card(store,account,chat,id);
  const digest=createHash('sha256').update(JSON.stringify([id,expectedVersion,item,ready])).digest('hex');
  const receipt=store.one('SELECT digest FROM group_preparation_receipts WHERE account=? AND nonce=?',account,clientId);
  if(receipt){
    if(receipt.digest!==digest)fail(409,'message_conflict','此编号已用于另一次认领操作');
    return {preparation};
  }
  if(preparation.version!==expectedVersion)fail(409,'preparation_changed','接龙已变化，请重新核对');
  store.run('INSERT INTO group_preparation_receipts(account,nonce,message,digest) VALUES(?,?,?,?)',
    account,clientId,id,digest);
  if(item===null){
    // Deletion, including membership removal, advances the version via the same trigger.
    store.run('DELETE FROM group_preparation_claims WHERE message=? AND account=?',id,account);
  }else{
    const change=store.run(`INSERT INTO group_preparation_claims(message,chat,account,item,ready) VALUES(?,?,?,?,?)
      ON CONFLICT(message,account) DO UPDATE SET item=excluded.item,ready=excluded.ready
      WHERE item<>excluded.item OR ready<>excluded.ready`,id,chat,account,item,Number(ready));
    if(change.changes)store.run('UPDATE group_preparations SET version=version+1 WHERE message=?',id);
  }
  return {preparation:card(store,account,chat,id)};
}

module.exports={createPreparation,readPreparation,setClaim};
