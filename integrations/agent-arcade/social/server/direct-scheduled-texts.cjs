'use strict';

const {randomUUID}=require('node:crypto');
const {fail,string}=require('./store.cjs');
const {timeZone,exactTime,DAY_MS}=require('./appointment-time.cjs');

function view(row){
  return {id:row.id,chatId:row.chat,recipient:row.recipient,text:row.body,wall:row.wall,timeZone:row.zone,
    dueAt:new Date(row.due).toISOString(),state:row.state,messageId:row.message};
}

function recipient(store,account,chatId,peer,revision){
  const chat=store.writableChat(account,chatId);
  if(chat.type!=='direct'||(chat.first_user===account?chat.second_user:chat.first_user)!==peer||
      store.user(account).kind!=='human'||store.user(peer).kind!=='human')
    fail(403,'scheduled_recipient','只能给原真人好友定时发送');
  if(chat.membershipRevision!==revision)fail(409,'scheduled_session','好友关系已经变化，请重新核对收件人');
}

function list(store,account,chat,params){
  if(params.get('account')!==account)fail(409,'scheduled_session','账号已切换，请重新打开');
  return {plans:store.all('SELECT * FROM direct_scheduled_texts WHERE author=? AND chat=? ORDER BY due DESC,id DESC',account,chat).map(view)};
}

function edit(store,account,chat,b){
  if(b.expectedAccount!==account)fail(409,'scheduled_session','账号已切换，请重新打开');
  if(b.action==='cancel'){
    if(typeof b.id!=='string'||Object.keys(b).some(k=>!['id','action','expectedAccount'].includes(k)))fail(400,'scheduled_request','请重新核对计划');
    const args=[account,chat,b.id];
    store.run("UPDATE direct_scheduled_texts SET state='cancelled' WHERE author=? AND chat=? AND id=? AND state='pending'",...args);
    const row=store.one('SELECT * FROM direct_scheduled_texts WHERE author=? AND chat=? AND id=?',...args);
    if(!row)fail(404,'unknown_schedule','没有找到这条计划');
    return {plan:view(row)};
  }
  if(b.action!=='schedule'||Object.keys(b).some(k=>!['action','expectedAccount','clientId','recipient','membershipRevision','text','wall','timeZone'].includes(k))||
      typeof b.clientId!=='string'||!/^[a-zA-Z0-9_-]{8,100}$/u.test(b.clientId)||typeof b.wall!=='string')
    fail(400,'scheduled_request','请核对定时发送内容');
  const text=string(b.text,4000,'消息'),zone=timeZone(b.timeZone),due=exactTime(b.wall,zone);
  if(!Number.isFinite(due))fail(400,'scheduled_time','请核对本地日期、时间和时区');
  const old=store.one('SELECT * FROM direct_scheduled_texts WHERE author=? AND nonce=?',account,b.clientId);
  if(old){
    if(old.chat!==chat||old.recipient!==b.recipient||old.scope!==b.membershipRevision||old.body!==text||old.due!==due||old.zone!==zone)
      fail(409,'message_conflict','此编号已用于另一条计划');
    return {plan:view(old)};
  }
  recipient(store,account,chat,b.recipient,b.membershipRevision);
  const now=Date.now();
  if(due<=now||due>now+366*DAY_MS)fail(400,'scheduled_time','请选择未来一年内的发送时间');
  const id=randomUUID();
  store.run(`INSERT INTO direct_scheduled_texts(id,chat,author,recipient,scope,nonce,send_nonce,body,wall,zone,due,state)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,'pending')`,id,chat,account,b.recipient,b.membershipRevision,b.clientId,randomUUID(),text,b.wall,zone,due);
  return {plan:view(store.one('SELECT * FROM direct_scheduled_texts WHERE id=?',id))};
}

function startWorker(store){
  function tick(){
    try{
      const due=store.all("SELECT id FROM direct_scheduled_texts WHERE state='pending' AND due<=? ORDER BY due,id LIMIT 32",Date.now());
      for(const {id} of due)store.transaction(()=>{
        const row=store.one("SELECT * FROM direct_scheduled_texts WHERE id=? AND state='pending' AND due<=?",id,Date.now());
        if(!row)return;
        let state='sent',message=null;
        try{recipient(store,row.author,row.chat,row.recipient,row.scope);}
        catch(error){if(!['unknown_chat','friend_removed','scheduled_session','scheduled_recipient'].includes(error.code))throw error;state='unavailable';}
        if(state==='sent'&&Date.now()-row.due>5*60_000)state='missed';
        if(state==='sent')message=store.send(row.author,row.chat,{text:row.body,clientId:row.send_nonce,membershipRevision:row.scope}).id;
        store.run('UPDATE direct_scheduled_texts SET state=?,message=? WHERE id=?',state,message,id);
      });
    }catch(error){console.error('Scheduled private text delivery failed',error.code||error.name);}
  }
  tick();
  const timer=setInterval(tick,1000);
  timer.unref();
  return ()=>clearInterval(timer);
}

module.exports={list,edit,startWorker};
