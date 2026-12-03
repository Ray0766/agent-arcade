'use strict';

const {createHash}=require('node:crypto');
const {fail,plainBookmarkText,preparationLabel}=require('./store.cjs');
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

function requiredList(value){
  if(value===undefined)return [];
  if(!Array.isArray(value)||value.length>20)fail(400,'preparation_invalid','必带物品最多20件');
  return value.map(item=>line(item,'必带物品'));
}

function changeRequired(store,account,chat,id,body){
  const {clientId,expectedVersion,requiredId,action}=body;
  if(!Number.isSafeInteger(requiredId)||requiredId<1||!Number.isSafeInteger(expectedVersion)||expectedVersion<0||
     !['claim','ready','unready','release'].includes(action)||Object.keys(body).some(key=>
       !['expectedAccount','membershipRevision','clientId','expectedVersion','requiredId','action'].includes(key)))
    fail(400,'preparation_invalid','请重新选择必带物品');
  const preparation=card(store,account,chat,id);
  const digest=createHash('sha256').update(JSON.stringify(['required',id,requiredId,expectedVersion,action])).digest('hex');
  const receipt=store.one('SELECT digest FROM group_preparation_receipts WHERE account=? AND nonce=?',account,clientId);
  if(receipt){
    if(receipt.digest!==digest)fail(409,'message_conflict','此编号已用于另一次操作');
    return {preparation};
  }
  const slot=preparation.requiredItems.find(row=>row.requiredId===requiredId);
  if(!slot||preparation.version!==expectedVersion)fail(409,'preparation_changed','接龙已变化，请重新核对');
  if(action==='claim'){
    if(slot.claimId!==null)fail(409,'preparation_changed','这件物品已有人认领');
    const claim=store.run('INSERT INTO group_preparation_items(message,chat,account,item,ready) VALUES(?,?,?,?,0)',id,chat,account,slot.item);
    store.run('UPDATE preparation_required_items SET claim=? WHERE message=? AND slot=?',claim.lastInsertRowid,id,requiredId);
  }else{
    if(slot.number!==account)fail(409,'preparation_changed','这件物品不属于你的当前认领');
    if(action==='release')store.run('DELETE FROM group_preparation_items WHERE position=?',slot.claimId);
    else store.run('UPDATE group_preparation_items SET ready=? WHERE position=?',Number(action==='ready'),slot.claimId);
  }
  if(action!=='release'&&(action==='claim'||slot.ready!==(action==='ready')))
    store.run('UPDATE group_preparations SET version=version+1 WHERE message=?',id);
  store.run('INSERT INTO group_preparation_receipts(account,nonce,message,digest) VALUES(?,?,?,?)',account,clientId,id,digest);
  return {preparation:card(store,account,chat,id)};
}

function createPreparation(store,account,chat,body){
  const {since}=checkWriter(store,account,chat,body);
  const required=requiredList(body.requiredItems);
  const {sourceMessageId,clientId,membershipRevision}=body,title=line(body.title,'接龙标题');
  const row=Number.isSafeInteger(sourceMessageId)&&store.one(
    'SELECT * FROM messages WHERE chat=? AND id=? AND id>? AND removed=0',chat,sourceMessageId,since);
  if(!row)fail(404,'preparation_source','这条来源消息已不可查看');
  const [source]=store.withGroupCards(account,chat,[store.message(row)]);
  if(!plainBookmarkText(source,row.body))fail(400,'preparation_source','请选择本群的一条普通文字');
  const message=store.send(account,chat,{clientId,membershipRevision,text:preparationLabel,replyTo:sourceMessageId},sent=>{
    store.run('INSERT INTO group_preparations(message,chat,title) VALUES(?,?,?)',sent.id,chat,title);
    required.forEach((item,index)=>store.run('INSERT INTO preparation_required_items(message,slot,item) VALUES(?,?,?)',sent.id,index+1,item));
  });
  const preparation=store.preparationSummaries(account,chat,[message.id])[message.id];
  if(!preparation||preparation.title!==title||JSON.stringify(preparation.requiredItems.map(row=>row.item))!==JSON.stringify(required))fail(409,'message_conflict','此编号已用于另一条消息或接龙');
  const [visible]=store.withReplyPreviews(account,chat,[{...message,preparationCard:true,preparation}]);
  return {message:visible};
}

function readPreparation(store,account,chat,id,params){
  if(params.get('account')!==account)fail(409,'preparation_session','账号已切换，请重新打开群聊');
  store.group(account,chat);
  return {preparation:card(store,account,chat,id)};
}

// The HTTP dispatcher commits the receipt and resulting claim in one transaction.
function setClaim(store,account,chat,id,body){
  checkWriter(store,account,chat,body);
  if(body.requiredId!==undefined)return changeRequired(store,account,chat,id,body);
  const {expectedVersion,ready,clientId,claimId}=body;
  if(typeof ready!=='boolean'||!Number.isSafeInteger(expectedVersion)||expectedVersion<0||
     (claimId!==undefined&&claimId!==null&&(!Number.isSafeInteger(claimId)||claimId<1))||
     (body.item===null&&(ready||claimId===null))||Object.keys(body).some(key=>
       !['expectedAccount','membershipRevision','clientId','expectedVersion','claimId','item','ready'].includes(key)))
    fail(400,'preparation_invalid','请核对自己的认领物品和准备状态');
  const item=body.item===null?null:line(body.item,'物品');
  const preparation=card(store,account,chat,id);
  const intent=[id,expectedVersion,item,ready];
  if(claimId!==undefined)intent.push(claimId);
  const digest=createHash('sha256').update(JSON.stringify(intent)).digest('hex');
  const receipt=store.one('SELECT digest FROM group_preparation_receipts WHERE account=? AND nonce=?',account,clientId);
  if(receipt){
    if(receipt.digest!==digest)fail(409,'message_conflict','此编号已用于另一次认领操作');
    return {preparation};
  }
  if(preparation.version!==expectedVersion)fail(409,'preparation_changed','接龙已变化，请重新核对');
  const own=preparation.entries.filter(entry=>entry.number===account);
  if(claimId===undefined&&own.length>1)fail(409,'preparation_choose_item','请逐件选择需要修改的物品');
  const current=claimId===undefined?own[0]:own.find(entry=>entry.claimId===claimId);
  if(current&&item!==null&&item!==current.item&&preparation.requiredItems.some(row=>row.claimId===current.claimId))
    fail(409,'preparation_changed','必带物品由发起人列出，请释放后另行认领');
  if(claimId!=null&&!current)fail(404,'unknown_claim','这件物品已不属于你的当前认领');
  store.run('INSERT INTO group_preparation_receipts(account,nonce,message,digest) VALUES(?,?,?,?)',
    account,clientId,id,digest);
  if(item===null){
    // Deletion, including membership removal, advances the version via the trigger.
    if(current)store.run('DELETE FROM group_preparation_items WHERE position=?',current.claimId);
  }else if(!current||current.item!==item||current.ready!==ready){
    if(current)store.run('UPDATE group_preparation_items SET item=?,ready=? WHERE position=?',item,Number(ready),current.claimId);
    else store.run('INSERT INTO group_preparation_items(message,chat,account,item,ready) VALUES(?,?,?,?,?)',id,chat,account,item,Number(ready));
    store.run('UPDATE group_preparations SET version=version+1 WHERE message=?',id);
  }
  return {preparation:card(store,account,chat,id)};
}

module.exports={createPreparation,readPreparation,setClaim};
