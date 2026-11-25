'use strict';

const {fail}=require('./store.cjs');
const pageSize=20;
const validId=id=>Number.isSafeInteger(id)&&id>0;

function ownerSource(store,account,chat,message){
  if(chat.owner!==account)fail(403,'group_owner','只有群主可以管理群精华');
  if(!validId(message))fail(400,'highlight_message','请选择一条群消息');
  if(!store.one('SELECT 1 FROM messages WHERE chat=? AND id=? AND id>? AND removed=0',chat.id,message,chat.since))
    fail(404,'unknown_message','这条消息已移除或不可查看');
}

function groupHighlights(store,account,chatId,params,body){
  if((body?body.expectedAccount:params.get('account'))!==account)
    fail(409,'highlight_session','账号已切换，请重新打开群聊');
  const chat=store.group(account,chatId);
  const scope={membershipRevision:chat.membershipRevision,historyFloor:chat.since};
  if(body){
    if(body.membershipRevision!==chat.membershipRevision)fail(409,'highlight_session','群成员身份已变化，请重新打开群聊');
    ownerSource(store,account,chat,body.message);
    if(typeof body.active!=='boolean')fail(400,'highlight_message','请选择加入或取消精华');
    if(body.active){
      store.run('INSERT INTO group_highlights(chat,message) VALUES(?,?) ON CONFLICT(message) DO NOTHING',chatId,body.message);
    }else{
      store.run('DELETE FROM group_highlights WHERE chat=? AND message=?',chatId,body.message);
    }
    return {...scope,active:body.active};
  }
  if(params.has('message')){
    const message=Number(params.get('message'));
    ownerSource(store,account,chat,message);
    return {...scope,active:!!store.one('SELECT 1 FROM group_highlights WHERE chat=? AND message=?',chatId,message)};
  }
  const cursor=params.get('before');
  const before=cursor===null?Number.MAX_SAFE_INTEGER:Number(cursor);
  if(cursor!==null&&(!/^[1-9]\d*$/u.test(cursor)||!validId(before)))fail(400,'cursor','精华位置无效');
  const rows=store.all(`SELECT m.*,h.id AS highlightId FROM group_highlights h
    JOIN messages m ON m.id=h.message AND m.chat=h.chat
    JOIN members viewer ON viewer.chat=h.chat AND viewer.account=?
    WHERE h.chat=? AND h.id<? AND m.id>viewer.since AND m.removed=0
    ORDER BY h.id DESC LIMIT ?`,account,chatId,before,pageSize+1);
  const items=rows.slice(0,pageSize).map(row=>{
    const {id,sender,text,createdAt,attachment}=store.message(row);
    const excerpt=Array.from(text);
    return {id,sender:sender.displayName,text:excerpt.length>180?excerpt.slice(0,180).join('')+'…':text,
      createdAt,image:attachment?.type==='image'};
  });
  return {...scope,items,nextBefore:rows.length>pageSize?rows[pageSize-1].highlightId:null};
}

module.exports={groupHighlights};
