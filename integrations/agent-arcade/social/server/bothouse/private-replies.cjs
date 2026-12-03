'use strict';

const {randomBytes,createHash}=require('node:crypto');
const {spawn}=require('node:child_process');
const {createInterface}=require('node:readline');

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
      // On terminal abort the child is already stopping. Drain its buffered lines
      // so conflicting frames it already delivered can still be audited.
      if(frame.receipt && !await onFrame(frame) && !signal.aborted)break;
    }
  }finally{
    lines.close();
    child.kill();
    await closed;
  }
}

// A pending receipt belongs to a saved ordinary message. Nothing here submits a work order
// or replays an upstream send. A lost connection can only complete with a real frame.
function privateReplyReceiver(store,{request,current,resolveMember,nativeNumber,mediaAttachment}){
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
  }
  function finish(turn){
    const id=turn.messageId;
    const update=state=>closeReceipt(id,state);
    if(active.size>=12){update('offline');return;}
    const controller=new AbortController();
    const timer=setTimeout(()=>controller.abort(),Math.max(0,turn.expires-Date.now()));
    timer.unref();
    const seen=new Set();
    let binding,negotiated=false,sealed;
    function protocolError(){
      store.run('INSERT OR IGNORE INTO bothouse_private_protocol_errors(message) VALUES(?)',id);
      if(!sealed){
        store.run("UPDATE bothouse_private_replies SET state='interrupted',observation='unconfirmed' WHERE message=?",id);
        sealed={event:'invalid'};
      }
    }
    function negotiatedFrame(row){
      if(sealed){
        if(row.event!=='end'||sealed.outcome!==row.outcome||sealed.parts!==row.parts)protocolError();
        return;
      }
      if(row.event==='queued'){
        store.run("UPDATE bothouse_private_replies SET observation='queued' WHERE message=? AND observation IS NULL",id);
        return;
      }
      const {n}=store.one('SELECT COUNT(*) AS n FROM bothouse_private_parts WHERE message=?',id);
      if(row.event==='part'){
        const {part,text}=row;
        if(!Number.isSafeInteger(part)||part<1||part>32||part>n+1||typeof text!=='string'||!text.trim()||Array.from(text).length>4000)return protocolError();
        const digest=createHash('sha256').update(text).digest('hex');
        if(part<=n){
          if(store.one('SELECT digest FROM bothouse_private_parts WHERE message=? AND part=?',id,part).digest!==digest)protocolError();
          return;
        }
        store.send(turn.number,turn.chat,{clientId:'bh-part-'+id+'-'+part,text});
        store.run('INSERT INTO bothouse_private_parts(message,part,digest) VALUES(?,?,?)',id,part,digest);
        return;
      }
      const {outcome,parts}=row;
      if(row.event!=='end'||parts!==n||!['answered','no_text','merged','failed','cancelled'].includes(outcome)||
        (outcome==='answered'&&!n)||(['merged','no_text'].includes(outcome)&&n))return protocolError();
      store.run("UPDATE bothouse_private_replies SET state='replied',observation=? WHERE message=?",outcome,id);
      sealed={event:'end',parts,outcome};
    }
    function valid(){return !controller.signal.aborted&&Date.now()<turn.expires&&current(turn);}
    async function frame(row){
      // A sealed turn can audit frames already in the pipe while its child exits.
      if(sealed){
        if(Date.now()<turn.expires&&current(turn)&&row.receipt==='reply'&&row.msg_id===String(id)&&
          row.reply_ctx===turn.receiptRef&&row.session_key===binding)negotiatedFrame(row);
        return false;
      }
      if(!valid())return false;
      if(row.msg_id!==String(id)||row.reply_ctx!==turn.receiptRef||!/^arcade:[0-9a-f]{48}$/.test(row.session_key))return true;
      if(row.receipt==='bound'){
        if(binding)return binding===row.session_key&&negotiated===(row.negotiated===true);
        negotiated=row.negotiated===true;
        if(!binding)store.run('UPDATE bothouse_private_replies SET session_key=? WHERE message=? AND reply_ctx=?',
          row.session_key,id,turn.receiptRef);
        binding=row.session_key;
        return true;
      }
      if(row.receipt!=='reply'||!binding||row.session_key!==binding)return true;
      if(negotiated){
        if(!(await resolveMember(turn.account,turn.number))?.configured||!valid())return false;
        const listening=store.transaction(()=>{if(!valid())return false;negotiatedFrame(row);return !sealed;});
        if(sealed)controller.abort();
        return listening;
      }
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
        if(!valid()||!(await resolveMember(turn.account,turn.number))?.configured||!valid())return;
        await request({...turn,action:'chat',tracked:true,number:nativeNumber(turn.number)},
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
  return {start,stage,finish,close};
}
module.exports={privateReplyReceiver,readPrivateFrames};
