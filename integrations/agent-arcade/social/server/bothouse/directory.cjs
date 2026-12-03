'use strict';
const {execFile} = require('node:child_process');
const {existsSync} = require('node:fs');
const path = require('node:path');
const {fail} = require('../store.cjs');
const pairing = require('./pairing.cjs');
const {bindAi} = require('../ai-adapter.cjs');
const {dimensions,modelPhoto} = require('../../../src/core/static-image.cjs');

const {privateReplyReceiver,readPrivateFrames}=require('./private-replies.cjs');

const portraitLimit = 2 * 1024 * 1024;

function instanceSettings(env) {
  // Only the App-owned connection descriptor is opened. Never discover a host's private config.
  const config = env.SOCIAL_BOTHOUSE_CONNECTION || '';
  const python = env.SOCIAL_BOTHOUSE_PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
  return {config,python};
}
function localInstance(env = process.env,settings=instanceSettings(env)) {
  const {config,python}=settings;
  let active = 0;
  async function request(data,{signal,onFrame} = {}) {
    if (active >= 24 || !path.isAbsolute(config) || !existsSync(config)) return {error:'unavailable'};
    const isTask=data.action==='task'||data.action==='text_task';
    active++;
    try {
      if(data.tracked){
        const args=['-I','-B','-X','utf8',path.join(__dirname,'instance.py'),config];
        return await readPrivateFrames(python,args,{...data,stream:true},{signal,onFrame});
      }
      return await new Promise(resolve => {
        const child = execFile(python, ['-I','-B','-X','utf8',path.join(__dirname,'instance.py'),config],
          {windowsHide:true, signal,
            timeout:isTask ? 300000 : data.action === 'chat' ? 70000 : 9000,
            maxBuffer:data.action === 'portrait' ? 3 * 1024 * 1024 : 256 * 1024}, (error,out) => {
            if (!error) try {return resolve(JSON.parse(out));} catch {}
            resolve({error:isTask ? 'receipt_unknown' : 'unavailable'});
          });
        child.stdin.on('error',()=>{});
        child.stdin.end(JSON.stringify(data));
      });
    } finally {active--;}
  }
  return request;
}

function bothouseDirectory(store, request) {
  const targetNumber = /^bh_[a-f0-9]{21}$/;
  function nativeNumber(number) {
    return store.one('SELECT native FROM bothouse_native_numbers WHERE legacy=?',number)?.native || number;
  }
  async function list(account, number) {
    const data = await request({action:'list',account,link:pairing.active(store,account),...(number && {number:nativeNumber(number)})});
    if (!Array.isArray(data?.contacts)) return {contacts:[],directoryStatus:'offline'};
    const contacts=data.contacts.filter(role=>{
      if (role.legacyNumber) {
        if (nativeNumber(role.legacyNumber)===role.number) return true;
        store.run('INSERT OR IGNORE INTO bothouse_native_numbers(legacy,native) VALUES(?,?)',role.legacyNumber,role.number);
        return nativeNumber(role.legacyNumber)===role.number;
      }
      // Losing the DSH roster cannot reopen a second chat under its old project number.
      return nativeNumber(role.number)===role.number;
    });
    const directoryStatus = data.contacts.length && !contacts.length ? 'offline' : data.directoryStatus;
    const {directoryReason} = data;
    return {contacts, directoryStatus,
      ...(directoryStatus === 'empty' && ['no_roles','not_shared'].includes(directoryReason) ? {directoryReason} : {})};
  }
  // Reuse an existing chat or group seat only when this account's live
  // directory proves the earlier Bridge number belongs to the native member.
  function byNumber(contacts, number) {
    return contacts.find(member=>member.number===number || (member.legacyNumber && member.legacyNumber===number));
  }
  async function resolveMember(account, number) {
    if (typeof number!=='string' || !targetNumber.test(number.toLowerCase())) return null;
    number=number.toLowerCase();
    const revision=pairing.active(store,account)?.revision;
    const role=byNumber((await list(account,number)).contacts,number);
    return role && pairing.active(store,account)?.revision===revision ? {...role,number} : null;
  }
  function install(role) {
    const old = store.one('SELECT kind FROM users WHERE number=?',role.number);
    if (!old) store.register(role.number,role.displayName,'ai',null);
    else if (old.kind !== 'ai') fail(409,'role_conflict','这个角色的社交号已被占用');
    else store.run('UPDATE users SET name=? WHERE number=? AND name<>?',role.displayName,role.number,role.displayName);
  }
  async function start(account,body) {
    if (body.expectedAccount !== account) fail(409,'account_changed','请回到当前账号');
    const requested=typeof body.number==='string' && body.number.toLowerCase();
    if (!targetNumber.test(requested)) fail(409,'bothouse_unavailable','此账号暂时无法联系这位 Bothouse 角色');
    const role = byNumber((await list(account,requested)).contacts,requested);
    if (!role?.configured) fail(409,'bothouse_unavailable','此账号暂时无法联系这位 Bothouse 角色');
    return store.transaction(()=>{
      const number=role.legacyNumber && store.direct(account,role.legacyNumber) ? role.legacyNumber : role.number;
      install({...role,number});
      return {conversation:store.openDirect(account,number)};
    });
  }
  async function group(account,chat,body) {
    const canManage = store.group(account,chat).owner === account;
    const {contacts,directoryStatus} = await list(account);
    const assigned=role=>role.legacyNumber && store.one('SELECT 1 FROM members WHERE chat=? AND account=?',chat,role.legacyNumber)
      ? {...role,number:role.legacyNumber} : role;
    if (body) {
      if (!canManage || body.expectedAccount !== account || typeof body.enabled !== 'boolean')
        fail(403,'group_owner','请用当前群主账号管理群成员');
      const contact = byNumber(contacts,body.number);
      const role = contact && assigned(contact);
      store.transaction(()=>{
        if (!targetNumber.test(body.number)) fail(404,'unknown_role','找不到这个角色');
        if (!body.enabled) {store.remove(account,chat,role?.number || body.number,false);return;}
        if (!role?.configured) fail(409,'bothouse_unavailable','这位 Bothouse 角色暂不可用');
        install(role);
        if (store.one('SELECT 1 FROM members WHERE chat=? AND account=?',chat,role.number)) return;
        if (store.one('SELECT count(*) n FROM members WHERE chat=?',chat).n>=100) fail(409,'group_full','群成员上限为 100 人');
        const floor = store.one('SELECT coalesce(max(id),0) n FROM messages').n;
        store.run('INSERT INTO members VALUES(?,?,?)',chat,role.number,floor);
      });
    }
    const joined = store.all("SELECT u.number,u.name AS displayName FROM members m JOIN users u ON m.account=u.number WHERE m.chat=? AND u.kind='ai'",chat)
      .filter(row=>targetNumber.test(row.number)).map(row=>{
        const role=byNumber(contacts,row.number);
        return {...row,kind:'ai',source:'bothouse',configured:!!role?.configured,sharing:!!role?.configured};
      });
    return {groupAi:{joined,canManage,available:canManage?contacts.map(assigned):[],directoryStatus}};
  }
  async function portrait(account, chatId) {
    const peer = chat => chat.first_user === account ? chat.second_user : chat.first_user;
    const chat = store.access(account,chatId);
    if (chat.type !== 'direct') return null;
    const number = peer(chat);
    if (!targetNumber.test(number) || store.user(number).kind !== 'ai') return null;
    const link = pairing.active(store,account);
    const result = await request({action:'portrait',account,number:nativeNumber(number),link});
    if (pairing.active(store,account)?.revision !== link?.revision) return null;
    const current = store.access(account,chatId);
    if (current.type !== 'direct' || peer(current) !== number || current.membershipRevision !== chat.membershipRevision)
      return null;
    const {mime,portrait} = result || {};
    if (!['image/png','image/jpeg'].includes(mime) || typeof portrait !== 'string' ||
        portrait.length > Math.ceil(portraitLimit / 3) * 4) return null;
    try {
      const source = Buffer.from(portrait,'base64');
      if (source.length > portraitLimit || source.toString('base64') !== portrait) return null;
      const {width,height} = dimensions(source,mime === 'image/png' ? '.png' : '.jpg');
      if (width > 4096 || height > 4096) return null;
      return 'data:'+mime+';base64,'+modelPhoto(source,mime).toString('base64');
    } catch { return null; }
  }
  function stage(account,message) {
    const chat=store.access(account,message.conversationId);
    const direct=chat.type==='direct';
    const number=direct ? (chat.first_user===account ? chat.second_user : chat.first_user) : message.mention?.number;
    if (!targetNumber.test(number) || store.user(number).kind !== 'ai') return null;
    const role=store.access(number,chat.id);
    const link=pairing.active(store,account);
    return {account,number,direct,messageId:message.id,text:message.text,chat:chat.id,link,searchRevision:store.webSearchSetting(chat.id).revision,
      scope:[chat.id,chat.membershipRevision,role.membershipRevision,...(link ? [link.revision] : [])]};
  }
  function current(turn) {
    try {
      return pairing.active(store,turn.account)?.revision===turn.scope[3] &&
        store.access(turn.account,turn.chat).membershipRevision===turn.scope[1] &&
        store.access(turn.number,turn.chat).membershipRevision===turn.scope[2] &&
        store.one('SELECT removed FROM messages WHERE id=?',turn.messageId)?.removed===0;
    } catch (error) {if(error.status===404)return false;throw error;}
  }
  // Resolve the saved quote at dispatch, including a manual retry after an offline send.
  // The original question remains a separate, unchanged message in Friends.
  function textForRole(turn) {
    if(!turn.direct)return turn.text;
    const floor=Math.max(store.access(turn.account,turn.chat).since,store.access(turn.number,turn.chat).since);
    const row=store.one(`SELECT source.* FROM message_replies r
      JOIN messages question ON question.id=r.message
      JOIN messages source ON source.id=r.original AND source.chat=question.chat
      WHERE question.id=? AND question.chat=? AND question.sender=? AND question.removed=0
        AND question.id>? AND source.id>? AND source.removed=0 AND source.sender IN (?,?)`,
      turn.messageId,turn.chat,turn.account,floor,floor,turn.account,turn.number);
    if(!row||!row.body.trim())return turn.text;
    const source=store.message(row);
    if(source.attachment||source.task||source.imageQuestion||source.callRecord||source.selfCard||
      source.forwardRecord||source.groupInvitation||source.planetInvite||source.feedQuestion||source.webResults?.length)return turn.text;
    return turn.text+'\n\n引用的原消息：'+JSON.stringify(row.body);
  }
  async function finishSearch(turn,web,intent){
    const controller=new AbortController();
    const allowed=()=>current(turn)&&store.webSearchSetting(turn.chat).revision===turn.searchRevision;
    const authorize=async()=>{
      const valid=allowed()&&(await resolveMember(turn.account,turn.number))?.configured&&allowed();
      if(!valid)controller.abort();
      return valid;
    };
    if(!await authorize())return {bothouseStatus:'cancelled'};
    let checking=false;
    const watch=setInterval(async()=>{
      if(checking)return;
      checking=true;
      try{if(!await authorize())controller.abort();}catch{controller.abort();}
      finally{checking=false;}
    },750);
    const assertCurrent=()=>{if(!allowed())controller.abort();controller.signal.throwIfAborted();};
    try{
      const result=await web.reply(turn.chat,intent,{signal:controller.signal,assertCurrent,authorize});
      if(!await authorize())return {bothouseStatus:'cancelled'};
      const reply=web.send(bindAi(store,turn.number,turn.chat),'ai-reply-bh-'+turn.messageId,result,assertCurrent);
      return {reply,bothouseStatus:'replied'};
    }catch(error){
      if(controller.signal.aborted||!allowed())return {bothouseStatus:'cancelled'};
      throw error;
    }finally{clearInterval(watch);}
  }
  async function finish(turn,web) {
    if (!current(turn)) return {};
    if (/^\s*\//u.test(turn.text)) return {bothouseStatus:'chat_text_only'};
    if(web){
      const intent=turn.receiptIntent??web.inspect({conversationId:turn.chat,id:turn.messageId},turn.text,store.user(turn.number));
      if(intent)return finishSearch(turn,web,intent);
    }
    if(turn.direct&&store.one('SELECT 1 FROM message_replies WHERE message=?',turn.messageId)&&
        (!(await resolveMember(turn.account,turn.number))?.configured||!current(turn)))return {bothouseStatus:'cancelled'};
    const data=await request({...turn,text:textForRole(turn),number:nativeNumber(turn.number),action:'chat'});
    if (!data?.text) return {bothouseStatus:'unavailable'};
    // Re-read live visibility after the turn; a removed/replaced role cannot answer for its successor.
    const role=await resolveMember(turn.account,turn.number);
    if (!role?.configured || !current(turn)) return {bothouseStatus:'cancelled'};
    const reply=store.send(turn.number,turn.chat,{text:data.text,clientId:'bothouse-'+turn.messageId});
    return {reply,bothouseStatus:'replied'};
  }
  // The task board records progress and sends the result to the originating conversation.
  function textTaskCapability(turn) {
    return request(taskRequest(turn,'text_capability'));
  }
  function taskRequest(turn,action='text_task') {
    return {...turn,number:nativeNumber(turn.number),link:pairing.active(store,turn.account),action};
  }
  function runTextTask(turn,signal) {
    return request(taskRequest(turn),{signal});
  }
  const privateReplies=privateReplyReceiver(store,{request,current,resolveMember,textForRole,nativeNumber});
  return {privateReplies,list,resolveMember,start,group,portrait,stage,finish,runTextTask,textTaskCapability,isRole:number=>typeof number==='string' && targetNumber.test(number.toLowerCase())};
}
module.exports = {localInstance,bothouseDirectory,instanceSettings};
