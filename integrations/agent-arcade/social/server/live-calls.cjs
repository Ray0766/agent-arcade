'use strict';
const {randomUUID}=require('node:crypto');
const {fail}=require('./store.cjs');
const {updateShare,projectShare}=require('./call-camera-share.cjs');
const cameraStates=new Set(['on','off','unavailable']);

function createLiveCalls(store){
  const byAccount=new Map();
  const remove=call=>{
    byAccount.delete(call.caller);
    byAccount.delete(call.callee);
  };
  function finish(call){
    store.recordPrivateCall(call);
    remove(call);
  }
  const expired=call=>Date.now()>Math.min(call.callerUntil,call.calleeUntil);
  function active(account){
    const call=byAccount.get(account);
    if(!call)return;
    if(expired(call)){
      finish(call);
      return;
    }
    let chat;
    try{chat=store.access(account,call.chat);}
    catch(error){if(error.code!=='unknown_chat')throw error;}
    if(!chat||chat.friendRemoved||chat.membershipRevision!==call.revisions[account]){
      remove(call);
      return;
    }
    return call;
  }
  const sweep=setInterval(()=>{
    for(const [account,call] of byAccount){
      if(account!==call.caller||!expired(call))continue;
      try{finish(call);}
      catch{console.error('Could not save expired private call record');}
    }
  },30000);
  sweep.unref();
  function handle(account,session,device,body,known){
    if(!/^[a-f0-9-]{36}$/u.test(device))fail(400,'call_device','通话窗口无效');
    const owner=session+'/'+device;
    let call=active(account);
    const starting=body?.action==='dial'||body?.action==='redial';
    if(starting){
      const chat=store.writableChat(account,body.chat);
      const peer=chat.first_user===account?chat.second_user:chat.first_user;
      if(chat.type!=='direct'||store.user(peer).kind!=='human')
        fail(403,'call_unavailable','只能呼叫真人好友');
      const kind=body.action==='redial'?store.privateCallRedial(account,chat,body.id):body.kind;
      if(!['audio','video'].includes(kind))fail(403,'call_unavailable','通话类型无效');
      if(call||active(peer))fail(409,'call_busy','已有通话，请稍后重试');
      call={id:randomUUID(),chat:chat.id,kind,invitedKind:kind,caller:account,callee:peer,callerOwner:owner,
        audioAnswerCapable:kind==='video'&&body.audioAnswerCapable===true,
        sharerCapable:body.cameraShareCapable===true,shareRevision:0,
        cameras:new Map(),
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
    if(body&&!starting){
      switch(body.action){
        case 'accept': {
          if(outgoing)fail(403,'call_direction','仅接听方可操作');
          const kind=body.acceptKind===undefined?call.kind:body.acceptKind;
          if(kind!==call.kind&&(call.calleeOwner||!call.audioAnswerCapable||kind!=='audio'))
            fail(409,'call_answer_kind','接听方式已变化，请重新查看来电');
          call.kind=kind;
          if(!call.calleeOwner)call.viewerCapable=body.cameraShareCapable===true;
          call.calleeOwner=owner;
          break;
        }
        case 'end':
          finish(call);
          return {call:null};
        case 'signal': {
          const field=outgoing?'offer':'answer';
          if(!call.calleeOwner||(!outgoing&&!call.offer)||typeof body.sdp!=='string'||
              !body.sdp.startsWith('v=0')||body.sdp.length>60000||(call[field]&&call[field]!==body.sdp))
            fail(409,'call_signal','通话协商状态已改变');
          if(call.invitedKind==='video'&&call.kind==='audio'){
            const media=body.sdp.split(/\r\n|[\r\n]/u).filter(line=>line.startsWith('m='));
            if(!media.length||media.some(line=>!line.startsWith('m=audio ')))
              fail(409,'call_signal','本次已选择用语音接听');
          }
          if(call.kind==='audio'&&/^m=video\s/mu.test(body.sdp))
            fail(409,'call_signal','请在语音接通后邀请对方看画面');
          call[field]=body.sdp;
          break;
        }
        case 'share-invite': case 'share-accept': case 'share-stop': case 'share-signal':
          updateShare(call,account,body);
          break;
        case 'camera': {
          if(call.kind!=='video'||!call.calleeOwner||!cameraStates.has(body.state)||
             !Number.isSafeInteger(body.version)||body.version<1)
            fail(409,'call_camera','摄像头状态无效');
          const previous=call.cameras.get(account);
          if(!previous||body.version>previous.version)
            call.cameras.set(account,{state:body.state,version:body.version});
          break;
        }
        default: fail(400,'call_action','通话操作无效');
      }
    }
    if(call.calleeOwner)call[outgoing?'callerUntil':'calleeUntil']=Date.now()+45000;
    const peer=outgoing?call.callee:call.caller;
    const {displayName,avatarRevision}=store.profile(peer);
    const remote=outgoing?call.answer:call.offer;
    return {call:{id:call.id,chat:call.chat,kind:call.kind,invitedKind:call.invitedKind,outgoing,accepted:!!call.calleeOwner,
      ...(!outgoing&&!call.calleeOwner&&call.audioAnswerCapable&&{canAnswerAudio:true}),
      ...projectShare(call,account),
      peer,displayName,avatarRevision,remoteCamera:call.cameras.get(peer)?.state,
      ...(remote&&known!==call.id&&{remote})}};
  }
  function disconnect(session){
    if(!session)return;
    for(const call of byAccount.values()){
      if([call.callerOwner,call.calleeOwner].some(owner=>owner?.startsWith(session+'/')))finish(call);
    }
  }
  return {handle,disconnect,close:()=>clearInterval(sweep)};
}
module.exports={createLiveCalls};
