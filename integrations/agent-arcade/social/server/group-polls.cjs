'use strict';

const {fail,groupPollPrefix}=require('./store.cjs');

function checkWriter(store,account,chatId,{expectedAccount,membershipRevision,clientId}){
  if(expectedAccount!==account)fail(409,'poll_session','账号已切换，请重新打开群聊');
  const chat=store.group(account,chatId);
  if(chat.membershipRevision!==membershipRevision)fail(409,'poll_session','群成员身份已变化，请重新打开群聊');
  if(store.user(account).kind!=='human')fail(403,'poll_human_only','只有真人群成员可以参与投票');
  if(typeof clientId!=='string'||!/^[a-zA-Z0-9_-]{8,100}$/u.test(clientId))fail(400,'client_id','重试编号无效');
  return chat;
}

function pollText(value,limit){
  if(typeof value!=='string'||!value.trim()||Array.from(value.trim()).length>limit||/[\u0000-\u001f\u007f\u2028\u2029]/u.test(value))
    fail(400,'poll_invalid','请核对投票题目和选项的长度，并使用单行文字');
  return value.trim();
}

function createPoll(store,account,chatId,body){
  checkWriter(store,account,chatId,body);
  const question=pollText(body.question,120);
  if(!Array.isArray(body.options)||body.options.length<2||body.options.length>10)
    fail(400,'poll_invalid','请填写 2 至 10 个选项');
  const options=body.options.map(text=>pollText(text,60));
  if(new Set(options).size!==options.length)fail(400,'poll_invalid','请区分重复的选项');
  const message=store.send(account,chatId,{clientId:body.clientId,membershipRevision:body.membershipRevision,
    text:groupPollPrefix+question},row=>{
    store.run('INSERT INTO group_message_polls(message) VALUES(?)',row.id);
    options.forEach((text,index)=>store.run('INSERT INTO group_poll_options(message,option_id,text) VALUES(?,?,?)',
      row.id,index+1,text));
  });
  const poll=store.pollSummaries(account,chatId,[message.id])[message.id];
  if(!poll||poll.options.length!==options.length||poll.options.some((option,i)=>option.text!==options[i]))
    fail(409,'message_conflict','此编号已用于另一条消息或投票');
  return {message:{...message,poll}};
}

function vote(store,account,chatId,message,body){
  checkWriter(store,account,chatId,body);
  const {clientId,optionId}=body;
  const poll=store.pollSummaries(account,chatId,[message])[message];
  if(!poll)fail(404,'unknown_poll','这项投票已不可查看');
  if(!poll.options.some(option=>option.id===optionId))fail(400,'poll_option','请选择这个投票中的一个选项');
  const previous=store.one('SELECT message,option_id FROM group_poll_vote_receipts WHERE account=? AND nonce=?',account,clientId);
  if(previous){
    if(previous.message!==message||previous.option_id!==optionId)fail(409,'message_conflict','此编号已用于另一次选择');
    return {poll};
  }
  if(poll.closed)fail(409,'poll_closed','投票已结束，可查看最终票数');
  store.run('INSERT INTO group_poll_vote_receipts(account,nonce,message,option_id) VALUES(?,?,?,?)',account,clientId,message,optionId);
  if(poll.myOptionId===optionId)return {poll};
  store.run(`INSERT INTO group_poll_votes(message,account,option_id) VALUES(?,?,?)
    ON CONFLICT(message,account) DO UPDATE SET option_id=excluded.option_id`,message,account,optionId);
  store.run('UPDATE group_message_polls SET version=version+1 WHERE message=?',message);
  return {poll:store.pollSummaries(account,chatId,[message])[message]};
}

function closePoll(store,account,chatId,message,body){
  const chat=checkWriter(store,account,chatId,body);
  const source=store.one(`SELECT m.sender FROM messages m JOIN group_message_polls p ON p.message=m.id
    WHERE m.chat=? AND m.id=? AND m.id>? AND m.removed=0`,chatId,message,chat.since);
  if(!source)fail(404,'unknown_poll','这项投票已不可查看');
  if(source.sender!==account)fail(403,'poll_creator_only','只有这项投票的发起者可以结束投票');
  const inserted=store.run('INSERT INTO group_poll_closures(message) VALUES(?) ON CONFLICT(message) DO NOTHING',message);
  if(inserted.changes)store.run('UPDATE group_message_polls SET version=version+1 WHERE message=?',message);
  return {poll:store.pollSummaries(account,chatId,[message])[message]};
}

module.exports={createPoll,vote,closePoll};
