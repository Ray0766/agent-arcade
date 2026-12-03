'use strict';

const {randomBytes,createHash}=require('node:crypto');
const {spawn}=require('node:child_process');
const {createInterface}=require('node:readline');

const {fail}=require('../store.cjs');

const lifetimeMs=5*60*1000;
const owned=new Set();
function alive(pid){
  try{process.kill(pid,0);return true;}catch(error){return error.code!=='ESRCH';}
}

async function readPrivateFrames(python,args,data,{signal,onFrame}){
  const child=spawn(python,args,{signal,windowsHide:true,stdio:['pipe','pipe','ignore']});
  const closed=new Promise(resolve=>{
    child.once('error',()=>{});
    child.once('close',resolve);
  });
  const lines=createInterface({input:child.stdout,crlfDelay:Infinity});
  child.stdin.on('error',()=>{});
  child.stdin.end(JSON.stringify(data));
  try{
    for await(const line of lines){
      const frame=JSON.parse(line);
      if(frame.receipt && !await onFrame(frame))break;
    }
  }finally{
    lines.close();
    child.kill();
    await closed;
  }
}

// A pending receipt belongs to a saved ordinary message. Nothing here submits a work order
// or replays an upstream send. A lost connection can only complete with a real frame.
function privateReplyReceiver(store,{request,current,resolveMember,textForRole,nativeNumber,mediaAttachment}){
  const active=new Map();
  // The old Bridge cannot distinguish a queue notice from a role answer.
  function closeReceipt(id,state){
    store.run(`UPDATE bothouse_private_replies SET state=?, observation=CASE
      WHEN expires<=? THEN CASE WHEN observation='received' THEN 'receivedExpired' ELSE 'expired' END
      WHEN observation='received' THEN 'receivedInterrupted' ELSE NULL END
      WHERE message=? AND state='waiting'`,state,Date.now(),id);
  }
  function start(){
    const rows=store.all("SELECT message,owner_pid,reply_ctx,expires FROM bothouse_private_replies WHERE state='waiting'");
    for(const row of rows){
      if(row.expires<=Date.now() || (row.owner_pid===process.pid?!owned.has(row.reply_ctx):!alive(row.owner_pid)))
        closeReceipt(row.message,'interrupted');
    }
  }
  function stage(turn){
    turn.receiptRef=randomBytes(16).toString('hex');
    turn.expires=Date.now()+lifetimeMs;
    store.run("INSERT INTO bothouse_private_replies(message,state,expires,owner_pid,reply_ctx) VALUES(?,'waiting',?,?,?)",
      turn.messageId,turn.expires,process.pid,turn.receiptRef);
    store.run("INSERT INTO bothouse_private_dispatch(message,role,scope,phase) VALUES(?,?,?,'unsent')",
      turn.messageId,turn.number,JSON.stringify(turn.scope));
  }
  async function resubmit(turn,sessionCurrent){
    const id=turn.messageId;
    function check(){
      if(!sessionCurrent()||!current(turn))fail(403,'role_access','请重新确认当前账号和角色');
      const row=store.one(`SELECT d.role,d.scope,d.phase,p.state FROM bothouse_private_dispatch d
        JOIN bothouse_private_replies p ON p.message=d.message WHERE d.message=?`,id);
      if(!row)fail(409,'unknown_dispatch','原消息没有可核实的发送记录');
      if(row.role!==turn.number||row.scope!==JSON.stringify(turn.scope))fail(403,'role_access','原会话授权已变化');
      if(row.phase!=='manual'&&(row.phase!=='unsent'||!['offline','interrupted'].includes(row.state)))
        fail(409,'dispatch_state','这条消息当前不能补送');
      return row;
    }
    check();
    if(!(await resolveMember(turn.account,turn.number))?.configured)
      fail(409,'role_unavailable','当前角色不可用，请稍后再试');
    const claimed=store.transaction(()=>{
      if(check().phase==='manual')return false;
      if(active.size>=12)fail(409,'role_busy','角色接收席位已满，请稍后再试');
      turn.receiptRef=randomBytes(16).toString('hex');
      turn.expires=Date.now()+lifetimeMs;
      store.run("UPDATE bothouse_private_dispatch SET phase='manual' WHERE message=? AND phase='unsent'",id);
      store.run(`UPDATE bothouse_private_replies SET state='waiting',observation=NULL,session_key=NULL,
        expires=?,owner_pid=?,reply_ctx=? WHERE message=?`,turn.expires,process.pid,turn.receiptRef,id);
      return true;
    });
    if(claimed)finish(turn,true);
  }
  function finish(turn,manual=false){
    const id=turn.messageId;
    const update=state=>closeReceipt(id,state);
    if(active.size>=12){update('offline');return;}
    const controller=new AbortController();
    const timer=setTimeout(()=>controller.abort(),lifetimeMs);
    timer.unref();
    const seen=new Set();
    let binding;
    function valid(){return !controller.signal.aborted&&Date.now()<turn.expires&&current(turn);}
    async function frame(row){
      if(!valid())return false;
      if(row.msg_id!==String(id)||row.reply_ctx!==turn.receiptRef||!/^arcade:[0-9a-f]{48}$/.test(row.session_key))return true;
      if(row.receipt==='bound'){
        if(binding && binding!==row.session_key)return false;
        if(!binding)store.run('UPDATE bothouse_private_replies SET session_key=? WHERE message=? AND reply_ctx=?',
          row.session_key,id,turn.receiptRef);
        binding=row.session_key;
        return true;
      }
      if(row.receipt!=='reply'||!binding||row.session_key!==binding)return true;
      const media=row.kind && mediaAttachment?.(row);
      if(!media && (row.kind || typeof row.text!=='string'||!row.text.trim()||Array.from(row.text).length>4000))return true;
      const key=createHash('sha256').update(media?row.kind+'\0'+media.digest:'text\0'+row.text).digest('hex');
      if(seen.has(key))return true;
      if(!(await resolveMember(turn.account,turn.number))?.configured||!valid())return false;
      return store.transaction(()=>{
        if(!valid())return false;
        const nonce='bh-reply-'+id+'-'+key.slice(0,32);
        if(!media)store.send(turn.number,turn.chat,{clientId:nonce,text:row.text});
        else {
          const chat=store.access(turn.number,turn.chat);
          if(row.kind==='image')store.writeImage(turn.number,chat,nonce,media,null);
          else store.writeVoice(turn.number,chat,nonce,media,'');
        }
        store.run("UPDATE bothouse_private_replies SET observation='received' WHERE message=? AND state='waiting'",id);
        seen.add(key);
        return true;
      });
    }
    const stop=()=>{controller.abort();owned.delete(turn.receiptRef);update('interrupted');};
    owned.add(turn.receiptRef);
    active.set(id,stop);
    async function observe(){
      try{
        if(!valid())return;
        if(!manual&&(!(await resolveMember(turn.account,turn.number))?.configured||!valid()))return;
        // Commit before invoking the transport. After a crash this is an uncertain
        // attempt, even if the adapter never returned a binding or wrote a frame.
        if(!manual&&!store.run("UPDATE bothouse_private_dispatch SET phase='dispatched' WHERE message=? AND phase='unsent'",id).changes)return;
        await request({...turn,text:textForRole(turn),action:'chat',tracked:true,number:nativeNumber(turn.number)},
          {onFrame:frame,signal:controller.signal});
      }catch{/* No upstream exception, token or message content is exposed. */}
      finally{
        clearTimeout(timer);
        owned.delete(turn.receiptRef);
        if(active.delete(id))update(binding||!valid()?'interrupted':'offline');
      }
    }
    void observe();
  }
  function close(){
    for(const stop of active.values())stop();
    active.clear();
  }
  return {start,stage,finish,resubmit,close};
}
module.exports={privateReplyReceiver,readPrivateFrames};
