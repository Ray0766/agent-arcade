'use strict';
const {randomUUID}=require('node:crypto');
const {fail}=require('./store.cjs');
const cameraStates=new Set(['on','off','unavailable']);

function createLiveCalls(store){
  const byAccount=new Map();
  const remove=call=>{
    byAccount.delete(call.caller);
    byAccount.delete(call.callee);
  };
  function active(account){
    const call=byAccount.get(account);
    if(!call)return;
    const chat=store.access(account,call.chat);
    if(Date.now()>Math.min(call.callerUntil,call.calleeUntil)||chat.friendRemoved||
       chat.membershipRevision!==call.revisions[account]){
      remove(call);
      return;
    }
    return call;
  }
  const sweep=setInterval(()=>{
    for(const call of byAccount.values())
      if(Date.now()>Math.min(call.callerUntil,call.calleeUntil))remove(call);
  },30000);
  sweep.unref();
  function handle(account,session,device,body,known){
    if(!/^[a-f0-9-]{36}$/u.test(device))fail(400,'call_device','通话窗口无效');
    const owner=session+'/'+device;
    let call=active(account);
    if(body?.action==='dial'){
      const chat=store.writableChat(account,body.chat);
      const peer=chat.first_user===account?chat.second_user:chat.first_user;
      if(chat.type!=='direct'||store.user(peer).kind!=='human'||!['audio','video'].includes(body.kind))
        fail(403,'call_unavailable','只能呼叫真人好友');
      if(call||active(peer))fail(409,'call_busy','已有通话，请稍后重试');
      call={id:randomUUID(),chat:chat.id,kind:body.kind,caller:account,callee:peer,callerOwner:owner,
        cameras:new Map(), microphones:new Map(),
        revisions:{[account]:chat.membershipRevision,[peer]:store.access(peer,chat.id).membershipRevision},
        callerUntil:Date.now()+45000,calleeUntil:Date.now()+45000};
      byAccount.set(account,call);
      byAccount.set(peer,call);
    }else if(body&&(!call||body.id!==call.id))fail(409,'call_ended','通话已结束');
    if(!call)return {call:null};
    const outgoing=account===call.caller;
    const bound=outgoing?call.callerOwner:call.calleeOwner;
    if(bound&&bound!==owner){
      if(body)fail(409,'call_device','其他窗口正在通话');
      return {call:null};
    }
    if(body&&body.action!=='dial'){
      switch(body.action){
        case 'accept':
          if(outgoing)fail(403,'call_direction','仅接听方可操作');
          call.calleeOwner=owner;
          break;
        case 'end':
          remove(call);
          return {call:null};
        case 'signal': {
          const field=outgoing?'offer':'answer';
          if(!call.calleeOwner||(!outgoing&&!call.offer)||typeof body.sdp!=='string'||
              !body.sdp.startsWith('v=0')||body.sdp.length>60000||(call[field]&&call[field]!==body.sdp))
            fail(409,'call_signal','通话协商状态已改变');
          call[field]=body.sdp;
          break;
        }
        case 'camera': {
          if(call.kind!=='video'||!call.calleeOwner||!cameraStates.has(body.state)||
             !Number.isSafeInteger(body.version)||body.version<1)
            fail(409,'call_camera','摄像头状态无效');
          const previous=call.cameras.get(account);
          if(!previous||body.version>previous.version)
            call.cameras.set(account,{state:body.state,version:body.version});
          break;
        }
        case 'microphone': {
          if(!bound||!call.calleeOwner||typeof body.muted!=='boolean'||
             !Number.isSafeInteger(body.version)||body.version<1)
            fail(409,'call_microphone','麦克风状态无效');
          const previous=call.microphones.get(account);
          if(!previous||body.version>previous.version)
            call.microphones.set(account,{muted:body.muted,version:body.version});
          break;
        }
        default: fail(400,'call_action','通话操作无效');
      }
    }
    if(call.calleeOwner)call[outgoing?'callerUntil':'calleeUntil']=Date.now()+45000;
    const peer=outgoing?call.callee:call.caller;
    const {displayName,avatarRevision}=store.profile(peer);
    const remote=outgoing?call.answer:call.offer;
    const remoteMicrophone=bound&&call.microphones.get(peer);
    return {call:{id:call.id,chat:call.chat,kind:call.kind,outgoing,accepted:!!call.calleeOwner,
      peer,displayName,avatarRevision,remoteCamera:call.cameras.get(peer)?.state,
      ...(remoteMicrophone&&{remoteMicrophone}),
      ...(remote&&known!==call.id&&{remote})}};
  }
  function disconnect(session){
    if(!session)return;
    for(const call of byAccount.values()){
      if([call.callerOwner,call.calleeOwner].some(owner=>owner?.startsWith(session+'/')))remove(call);
    }
  }
  return {handle,disconnect,close:()=>clearInterval(sweep)};
}
module.exports={createLiveCalls};
