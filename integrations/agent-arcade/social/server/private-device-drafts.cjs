'use strict';

const {createHash,randomUUID}=require('node:crypto');
const {fail}=require('./store.cjs');

function access(store,account,id,expectedAccount,revision){
  if(expectedAccount!==account)fail(409,'device_draft_session','账号已切换，请重新打开草稿');
  const chat=store.writableChat(account,id);
  if(chat.type!=='direct'||[chat.first_user,chat.second_user].some(n=>store.user(n).kind!=='human'))
    fail(403,'device_draft_chat','仅支持真人好友私聊');
  if(chat.membershipRevision!==revision)fail(409,'device_draft_session','好友关系已变化，请重新打开草稿');
  return chat;
}

function view(store,account,chat){
  const row=store.one(`SELECT revision,body,original,consumed FROM private_device_drafts
    WHERE account=? AND chat=? AND scope=?`,account,chat.id,chat.membershipRevision);
  let draft=null;
  if(row?.body!=null){
    let quote=null;
    if(row.original!==null){
      const source=store.one('SELECT * FROM messages WHERE id=? AND chat=? AND id>? AND removed=0',row.original,chat.id,chat.since);
      if(source){
        const message=store.message(source);
        quote={id:source.id,name:message.sender.displayName,text:Array.from(message.text).slice(0,120).join('')};
      }else quote={unavailable:true};
    }
    draft={text:row.body,quote};
  }
  return {revision:row?.revision??null,draft,consumedRevision:row?.consumed??null};
}

function read(store,account,id,params){
  return view(store,account,access(store,account,id,params.get('account'),params.get('membershipRevision')));
}

function write(store,account,id,body,sending=false){
  const chat=access(store,account,id,body.expectedAccount,body.membershipRevision);
  const action=sending?'send':body.action,expected=sending?body.deviceDraftRevision:body.expectedRevision;
  const fields=['expectedAccount','membershipRevision','clientId',...(sending?['deviceDraftRevision','text','replyTo']:
    ['action','expectedRevision',...(action==='save'?['text','replyTo']:[])])];
  if(Object.keys(body).some(key=>!fields.includes(key))||!['save','clear','send'].includes(action)||
      typeof body.clientId!=='string'||!/^[A-Za-z0-9_-]{8,100}$/u.test(body.clientId)||
      !(expected===null&&!sending||typeof expected==='string'&&/^[a-f0-9-]{36}$/u.test(expected)))
    fail(400,'device_draft_request','请重新核对草稿操作');
  const original=body.replyTo??null;
  if(action!=='clear'&&(typeof body.text!=='string'||!body.text.trim()||body.text.length>4000||!body.text.isWellFormed()||
      original!==null&&(!Number.isSafeInteger(original)||original<=0)))fail(400,'device_draft_request','请核对正文与引用');
  const scope=[account,id,chat.membershipRevision];
  const digest=createHash('sha256').update(JSON.stringify([action,expected,body.text??null,original])).digest('hex');
  const prior=store.one(`SELECT digest,revision,message FROM private_device_draft_receipts
    WHERE account=? AND chat=? AND scope=? AND nonce=?`,...scope,body.clientId);
  if(prior){
    if(prior.digest!==digest)fail(409,'message_conflict','此编号已用于另一项操作');
    if(sending){
      const row=store.one('SELECT * FROM messages WHERE chat=? AND sender=? AND id=? AND id>? AND removed=0',id,account,prior.message,chat.since);
      if(!row)fail(409,'device_draft_sent','已发送的消息不再可查看');
      return {message:store.message(row)};
    }
    return {...view(store,account,chat),appliedRevision:prior.revision};
  }
  const current=store.one('SELECT revision,body,original,consumed FROM private_device_drafts WHERE account=? AND chat=? AND scope=?',...scope);
  if((current?.revision??null)!==expected||sending&&current?.body==null)
    fail(409,'device_draft_changed','这份草稿已变化，请重新核对');
  if(sending&&original!==current.original)fail(409,'device_draft_changed','请先保存更换引用后的草稿');
  if(original!==null)store.requireReplyTarget(chat,original);
  let message;
  if(sending){
    if(store.one('SELECT 1 FROM messages WHERE sender=? AND chat=? AND nonce=?',account,id,body.clientId))
      fail(409,'message_conflict','此编号已用于另一条消息');
    message=store.send(account,id,{clientId:body.clientId,text:body.text,membershipRevision:chat.membershipRevision,
      ...(original!==null&&{replyTo:original})});
  }
  const revision=randomUUID();
  store.run(`INSERT INTO private_device_drafts(account,chat,scope,revision,body,original,consumed) VALUES(?,?,?,?,?,?,?)
    ON CONFLICT(account,chat) DO UPDATE SET scope=excluded.scope,revision=excluded.revision,
      body=excluded.body,original=excluded.original,consumed=excluded.consumed`,...scope,revision,
    action==='save'?body.text:null,action==='save'?original:null,sending?expected:current?.consumed??null);
  store.run('INSERT INTO private_device_draft_receipts(account,chat,scope,nonce,digest,revision,message) VALUES(?,?,?,?,?,?,?)',
    ...scope,body.clientId,digest,revision,message?.id??null);
  return sending?{message}:{...view(store,account,chat),appliedRevision:revision};
}

module.exports={read,write};
