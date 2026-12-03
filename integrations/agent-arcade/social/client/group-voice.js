// Small-room media mesh. Only the authorized signaling transport sees descriptions.
const POLL_MS=900;
const ICE_TIMEOUT=8000;
const SIGNAL_TIMEOUT=20000;

export function mountGroupVoice({api,account,startWindowShare,onChange=()=>{}}){
  const device=globalThis.crypto?.randomUUID?.();
  let session,notice='';
  function getState(){
    const s=session?.account===account()?session:null;
    return {
      phase:s?(s.stream?'active':'joining'):'idle',
      notice,chatId:s?.chatId,roomId:s?.roomId,memberId:s?.memberId,muted:!!s?.muted,
      microphones:s?.microphones??[],microphoneLive:s?.stream?.getAudioTracks()[0]?.readyState==='live',
      microphoneId:s?.stream?.getAudioTracks()[0]?.getSettings?.().deviceId||s?.requestedMic||'',
      microphonePending:!!s?.micPending,microphoneNotice:s?.micNotice??'',
      videoCapable:!!s?.members.some(m=>m.id===s.memberId&&m.video),
      cameraEnabled:!!s?.camera,cameraPending:!!s?.cameraPending,cameraNotice:s?.cameraNotice??'',
      windowCapable:!!startWindowShare&&!!window.arcadeCallWindowAvailable,
      windowSharing:!!s?.windowShare,windowPending:s?.windowPending,windowNotice:s?.windowNotice??'',
      audioBlocked:!!s&&[...s.peers.values()].some(peer=>peer.audioBlocked),
      members:s?.members.map(({id,number,camera,videoSource})=>{
        const local=id===s.memberId,peer=s.peers.get(id);
        const cameraState=local?(s.windowShare||s.camera?'on':s.cameraState??'off'):camera??'off';
        const source=local?(s.windowShare?'window':undefined):videoSource;
        const stream=local?s.windowShare?.stream??s.camera:peer?.videoStream, track=stream?.getVideoTracks()[0];
        const videoStream=cameraState==='on'&&track?.readyState==='live'&&!track.muted?stream:null;
        return {id,number,connection:local?'local':peer?.pc.connectionState??'new',
          cameraEnabled:cameraState==='on',cameraState,videoSource:source,videoStream};
      })??[],
    };
  }
  const notify=()=>onChange(getState());
  const path=chatId=>'/conversations/'+encodeURIComponent(chatId)+'/group-voice/'+device;
  function request(s,action,fields={}){
    const scope={revision:s.revision,...(s.roomId&&s.memberId&&{roomId:s.roomId,self:s.memberId})};
    const options={expectedAccount:s.account};
    if(action==='poll')return api(path(s.chatId)+'?'+new URLSearchParams(scope),undefined,options);
    return api(path(s.chatId),{...scope,action,...fields},options);
  }
  async function discover(chatId,revision){
    const who=account();
    if(!device||!chatId||!revision||!who)return null;
    const {room}=await request({chatId,revision,account:who},'poll');
    return account()===who?room:null;
  }
  const isCurrent=s=>session===s&&account()===s.account;
  const isPeer=(s,peer)=>isCurrent(s)&&!peer.closed&&s.peers.get(peer.id)===peer;

  function closePeer(peer){
    peer.closed=true;
    peer.audioBlocked=false;
    peer.finishIce?.();
    peer.pc.close();
    if(peer.audio){
      peer.audio.srcObject=null;
      peer.audio.remove();
    }
  }
  function dispose(s,message='',sendLeave=false){
    if(session!==s)return;
    session=undefined;
    notice=message;
    clearTimeout(s.timer);
    if(s.devicesChanged)navigator.mediaDevices.removeEventListener?.('devicechange',s.devicesChanged);
    s.routingMic?.stop();
    releaseWindow(s);
    stopCamera(s);
    for(const peer of s.peers.values())closePeer(peer);
    s.peers.clear();
    s.stream?.getTracks().forEach(track=>track.stop());
    const departed=sendLeave&&s.roomId?request(s,'leave').catch(()=>{}):undefined;
    notify();
    return departed;
  }
  function finishPeer(s,peer){
    if(!isPeer(s,peer))return;
    closePeer(peer);
    notify();
  }
  function play(s,peer){
    if(!isPeer(s,peer))return;
    const attempt=peer.audio?.play();
    if(!attempt)return;
    void attempt.then(()=>{
      if(!isPeer(s,peer)||!peer.audioBlocked)return;
      peer.audioBlocked=false;
      notify();
    },()=>{
      if(!isPeer(s,peer)||peer.audioBlocked)return;
      peer.audioBlocked=true;
      notify();
    });
  }
  async function sendDescription(s,peer){
    const description=peer.outgoing;
    if(!description||peer.sending||!isPeer(s,peer))return;
    peer.sending=true;
    try{
      await request(s,'signal',{to:peer.id,...description});
      if(peer.outgoing===description)peer.outgoing=undefined;
    }catch{
      // The next successful roster update retries this same description.
    }finally{
      peer.sending=false;
    }
  }
  async function prepareDescription(s,peer,type){
    const {pc}=peer;
    const description=await (type==='offer'?pc.createOffer():pc.createAnswer());
    if(!isPeer(s,peer))return;
    await pc.setLocalDescription(description);
    if(!isPeer(s,peer))return;
    if(pc.iceGatheringState!=='complete'){
      await new Promise(resolve=>{
        const finish=()=>{
          clearTimeout(timer);
          pc.removeEventListener('icegatheringstatechange',changed);
          peer.finishIce=undefined;
          resolve();
        };
        const changed=()=>{if(pc.iceGatheringState==='complete')finish();};
        const timer=setTimeout(finish,ICE_TIMEOUT);
        peer.finishIce=finish;
        pc.addEventListener('icegatheringstatechange',changed);
      });
    }
    if(isPeer(s,peer)&&pc.localDescription){
      peer.outgoing={type,sdp:pc.localDescription.sdp};
      void sendDescription(s,peer);
    }
  }
  function addPeer(s,member){
    const pc=new RTCPeerConnection({iceServers:s.iceServers});
    const peer={id:member.id,pc,initiator:s.account<member.number};
    s.peers.set(member.id,peer);
    peer.audioSender=pc.addTrack(s.routingMic??s.stream.getAudioTracks()[0],s.stream);
    peer.videoCapable=!!member.video&&s.members.some(m=>m.id===s.memberId&&m.video);
    if(peer.initiator&&peer.videoCapable){
      peer.videoSender=pc.addTransceiver(cameraTrack(s)??'video',{direction:'sendrecv'}).sender;
    }
    pc.ontrack=event=>{
      if(!isPeer(s,peer))return;
      if(event.track.kind==='video'){
        if(!peer.videoCapable)return;
        peer.videoStream=new MediaStream([event.track]);
        const refresh=()=>{if(isPeer(s,peer))notify();};
        for(const type of ['mute','unmute','ended'])event.track.addEventListener(type,refresh);
        refresh();
        return;
      }
      if(event.track.kind!=='audio')return;
      if(!peer.audio){
        peer.audio=document.createElement('audio');
        peer.audio.autoplay=true;
        peer.audio.hidden=true;
        document.body.append(peer.audio);
      }
      peer.audio.srcObject=new MediaStream([event.track]);
      play(s,peer);
    };
    pc.onconnectionstatechange=()=>{if(isPeer(s,peer))notify();};
    if(peer.initiator)void prepareDescription(s,peer,'offer').catch(()=>finishPeer(s,peer));
  }
  async function receiveDescription(s,peer,{type,sdp}){
    if(!isPeer(s,peer)||peer.receiving||peer.pc.remoteDescription||typeof sdp!=='string'||
       type!==(peer.initiator?'answer':'offer'))return;
    peer.receiving=true;
    try{
      await peer.pc.setRemoteDescription({type,sdp});
      if(isPeer(s,peer)&&type==='offer'){
        const video=peer.videoCapable&&peer.pc.getTransceivers().find(t=>t.receiver.track.kind==='video');
        if(video){
          video.direction='sendrecv';
          peer.videoSender=video.sender;
          const track=cameraTrack(s);
          if(track){
            try{await video.sender.replaceTrack(track);}
            catch{
              if(isPeer(s,peer)&&cameraTrack(s)===track){
                if(s.windowShare)void endWindowShare(s,s.windowShare,'无法共享给新加入的成员。');
                else cameraUnavailable(s);
              }
            }
          }
        }
        if(isPeer(s,peer))await prepareDescription(s,peer,'answer');
      }
    }catch{
      finishPeer(s,peer);
    }finally{
      peer.receiving=false;
    }
  }
  function updateRoster(s,room){
    if(room?.id!==s.roomId||room.chat!==s.chatId||room.self!==s.memberId||!room.participants?.some(member=>member.id===s.memberId)){
      dispose(s,'你已离开群语音。');
      return;
    }
    s.room=room;
    s.members=room.participants;
    const peerIds=new Set(s.members.filter(member=>member.id!==s.memberId).map(member=>member.id));
    for(const [id,peer] of s.peers){
      if(peerIds.has(id))continue;
      s.peers.delete(id);
      closePeer(peer);
    }
    if(s.stream){
      for(const member of s.members){
        if(!peerIds.has(member.id)||s.peers.has(member.id))continue;
        addPeer(s,member);
      }
      for(const signal of room.signals??[]){
        const peer=s.peers.get(signal.from);
        if(peer)void receiveDescription(s,peer,signal);
      }
      for(const peer of s.peers.values())void sendDescription(s,peer);
    }
    notify();
  }
  async function poll(s){
    if(session!==s)return;
    if(!isCurrent(s)){dispose(s,'',true);return;}
    try{
      const {room}=await request(s,'poll');
      if(!isCurrent(s))return;
      s.lastSeen=Date.now();
      updateRoster(s,room);
      if(isCurrent(s))void flushCamera(s);
    }catch(error){
      if(!isCurrent(s))return;
      if([401,403,404,409].includes(error.status))dispose(s,'群语音已结束或当前已无权加入。');
      else if(Date.now()-s.lastSeen>SIGNAL_TIMEOUT)dispose(s,'群语音连接已中断。',true);
    }finally{
      if(isCurrent(s))s.timer=setTimeout(()=>void poll(s),POLL_MS);
      else if(session===s)dispose(s,'',true);
    }
  }

  async function join(chatId,revision){
    const who=account();
    if(session||!who||!chatId||!revision)return false;
    if(!globalThis.RTCPeerConnection||!navigator.mediaDevices?.getUserMedia||!device){
      notice='当前环境无法使用群语音，请打开本机入口或 HTTPS。';
      notify();
      return false;
    }
    const s={account:who,chatId,revision,peers:new Map(),members:[],muted:false};
    session=s;
    notice='';
    notify();
    try{
      const joinId=crypto.randomUUID();
      let result;
      try{result=await request(s,'join',{joinId,video:true});}
      catch(error){
        if(!isCurrent(s)||error.status>=400&&error.status<500)throw error;
        result=await request(s,'join',{joinId,video:true});
      }
      const {room}=result;
      s.roomId=room?.id;
      s.memberId=room?.self;
      if(!isCurrent(s)){
        if(session===s)dispose(s,'',true);
        else if(s.roomId&&s.memberId)void request(s,'leave').catch(()=>{});
        return false;
      }
      if(!s.roomId||!s.memberId||room.chat!==s.chatId||!room.participants?.some(member=>member.id===s.memberId)){
        dispose(s,'无法加入群语音。',true);
        return false;
      }
      s.room=room;
      s.members=room.participants;
      s.lastSeen=Date.now();
      notify();
      void poll(s);
      const {iceServers}=await request(s,'ice');
      if(!isCurrent(s))return false;
      s.iceServers=iceServers??[];
      const stream=await navigator.mediaDevices.getUserMedia({audio:true,video:false});
      if(!isCurrent(s)){
        stream.getTracks().forEach(track=>track.stop());
        if(session===s)dispose(s,'',true);
        return false;
      }
      s.stream=stream;
      const track=stream.getAudioTracks()[0];
      if(!track||track.readyState!=='live')throw Error('unavailable_microphone');
      track.enabled=!s.muted;
      watchMicrophone(s,track);
      s.micRead=0;
      s.devicesChanged=()=>void refreshMicrophones(s);
      navigator.mediaDevices.addEventListener?.('devicechange',s.devicesChanged);
      void refreshMicrophones(s);
      updateRoster(s,s.room);
      return isCurrent(s);
    }catch(error){
      if(isCurrent(s)){
        dispose(s,error.name==='NotAllowedError'?'请允许使用麦克风后重新加入。':'无法加入群语音，请检查会话权限和麦克风。',true);
      }
      return false;
    }
  }
  async function leave(){
    if(!session)return;
    await dispose(session,'',true);
  }
  function reset(){
    if(session)void dispose(session,'',true);
    else if(notice){notice='';notify();}
  }
  function setMuted(muted){
    const s=session;
    if(!s?.stream||!isCurrent(s)||typeof muted!=='boolean'||s.muted===muted)return false;
    s.muted=muted;
    for(const track of s.stream.getAudioTracks())track.enabled=!muted;
    notify();
    return true;
  }
  async function refreshMicrophones(s){
    const read=++s.micRead;
    let inputs=[];
    try{
      const devices=await navigator.mediaDevices.enumerateDevices();
      inputs=devices.filter(d=>d.kind==='audioinput'&&d.deviceId)
        .map(({deviceId,label},i)=>({deviceId,label:label||'麦克风 '+(i+1)}));
    }catch{}
    if(!isCurrent(s)||s.micRead!==read)return;
    s.microphones=inputs;
    notify();
  }
  function watchMicrophone(s,track){
    track.addEventListener('ended',()=>{
      if(!isCurrent(s)||s.stream.getAudioTracks()[0]!==track)return;
      s.micNotice='麦克风已断开，仍可收听。请选择输入设备。';
      notify();
      void refreshMicrophones(s);
    },{once:true});
  }
  async function routeMicrophone(s,track){
    // A peer joining during the replacements must use the same candidate.
    s.routingMic=track;
    const peers=[...s.peers.values()].filter(peer=>!peer.closed&&peer.audioSender.track!==track);
    const results=await Promise.allSettled(peers.map(async peer=>peer.audioSender.replaceTrack(track)));
    return results.every((r,i)=>r.status==='fulfilled'||!isPeer(s,peers[i]));
  }
  async function chooseMicrophone(deviceId){
    const s=session;
    if(!s?.stream||!isCurrent(s)||s.micPending)return false;
    const fallback=deviceId==='default'&&!s.microphones?.length;
    if(!fallback&&!s.microphones?.some(input=>input.deviceId===deviceId))return false;
    const previous=s.stream.getAudioTracks()[0];
    if(previous.readyState==='live'&&(previous.getSettings?.().deviceId||s.requestedMic)===deviceId)return true;
    s.micPending=true;
    s.micNotice='正在切换麦克风…';
    notify();
    let next;
    try{
      const stream=await navigator.mediaDevices.getUserMedia({audio:fallback?true:{deviceId:{exact:deviceId}},video:false});
      [next]=stream.getAudioTracks();
      for(const track of stream.getTracks())if(track!==next)track.stop();
      if(!isCurrent(s))return false;
      if(next?.readyState!=='live')throw Error('microphone unavailable');
      // Keep the replacement silent until every surviving sender has switched.
      next.enabled=false;
      if(!await routeMicrophone(s,next)||next.readyState!=='live')throw Error('microphone interrupted');
      if(!isCurrent(s))return false;
      s.stream.addTrack(next);
      s.stream.removeTrack(previous);
      previous.stop();
      s.requestedMic=deviceId;
      next.enabled=!s.muted;
      watchMicrophone(s,next);
      s.micNotice=s.muted?'已切换麦克风，仍为静音。':'已切换麦克风。';
      return true;
    }catch{
      if(!isCurrent(s))return false;
      if(next&&s.routingMic===next){
        next.stop();
        if(!await routeMicrophone(s,previous)){
          // An incomplete rollback must never leave a partially audible room.
          previous.stop();
        }
      }
      s.micNotice=previous.readyState==='live'?'无法切换，仍在使用原麦克风。':'麦克风不可用，仍可收听。请选择输入设备。';
      return false;
    }finally{
      if(next&&(!isCurrent(s)||s.stream.getAudioTracks()[0]!==next))next.stop();
      s.routingMic=null;
      s.micPending=false;
      if(isCurrent(s)){notify();void refreshMicrophones(s);}
    }
  }
  function cameraTrack(s){
    return s.windowShare?.track??(s.nextCamera??s.camera)?.getVideoTracks()[0];
  }
  function stopCamera(s){
    for(const stream of [s.nextCamera,s.camera])stream?.getTracks().forEach(track=>track.stop());
    s.nextCamera=s.camera=null;
  }
  function detachCamera(s){
    stopCamera(s);
    for(const peer of s.peers.values())if(!peer.closed&&peer.videoSender)
      void peer.videoSender.replaceTrack(null).catch(()=>{});
  }
  async function flushCamera(s){
    const update=s.cameraUpdate;
    if(!update||s.cameraSending||!isCurrent(s))return;
    s.cameraSending=true;
    try{
      await request(s,'camera',update);
      if(s.cameraUpdate===update)s.cameraUpdate=null;
    }catch{
      // Retry the same version on the next authorized poll.
    }finally{
      s.cameraSending=false;
      if(s.cameraUpdate&&s.cameraUpdate!==update)void flushCamera(s);
    }
  }
  function publishCamera(s,state,source){
    s.cameraState=state;
    s.cameraVersion=(s.cameraVersion??0)+1;
    s.cameraUpdate={state,version:s.cameraVersion,...(source&&{source})};
    void flushCamera(s);
  }
  function cameraUnavailable(s){
    if(s.windowShare){
      stopCamera(s);
      s.cameraNotice='原摄像头已断开，窗口分享继续。';
      notify();
      return;
    }
    detachCamera(s);
    s.cameraNotice='摄像头不可用，仍可继续语音通话。';
    publishCamera(s,'unavailable');
    notify();
  }
  async function setCameraEnabled(enabled){
    const s=session;
    if(typeof enabled!=='boolean'||!s?.stream||!isCurrent(s)||s.cameraPending||s.windowPending||s.windowShare||
       !s.members.some(m=>m.id===s.memberId&&m.video)||enabled===!!s.camera)return false;
    s.cameraNotice='';
    if(!enabled){
      detachCamera(s);
      publishCamera(s,'off');
      notify();
      return true;
    }
    s.cameraPending=true;
    notify();
    try{
      const stream=await navigator.mediaDevices.getUserMedia({video:true,audio:false});
      if(!isCurrent(s)){stream.getTracks().forEach(track=>track.stop());return false;}
      s.nextCamera=stream;
      const track=stream.getVideoTracks()[0];
      if(track?.readyState!=='live')throw Error('camera unavailable');
      await replaceVideoTracks(s,track);
      if(!isCurrent(s)||s.nextCamera!==stream||track.readyState!=='live'){
        throw Error('camera interrupted');
      }
      s.camera=stream;
      s.nextCamera=null;
      track.addEventListener('ended',()=>{if(isCurrent(s)&&s.camera===stream)cameraUnavailable(s);},{once:true});
      publishCamera(s,'on');
      return true;
    }catch(error){
      if(isCurrent(s)){
        cameraUnavailable(s);
        if(error.name==='NotAllowedError')s.cameraNotice='未获摄像头许可，可继续语音通话。';
      }else stopCamera(s);
      return false;
    }finally{
      s.cameraPending=false;
      if(isCurrent(s))notify();
    }
  }
  async function replaceVideoTracks(s,track){
    await Promise.all([...s.peers.values()].map(async peer=>{
      if(!peer.videoSender||peer.closed)return;
      try{await peer.videoSender.replaceTrack(track);}
      catch(error){if(isPeer(s,peer))throw error;}
    }));
  }
  function releaseWindow(s){
    const share=s.windowShare;
    s.windowShare=null;
    share?.unsubscribe?.();
    share?.stop();
    s.windowAbort?.abort();
    s.windowAbort=null;
  }
  async function endWindowShare(s,share,message=''){
    if(!isCurrent(s)||s.windowShare!==share)return false;
    s.windowPending='stop';
    releaseWindow(s);
    const camera=cameraTrack(s);
    s.windowNotice=message;
    publishCamera(s,camera?.readyState==='live'?'on':'off');
    notify();
    try{
      await replaceVideoTracks(s,camera?.readyState==='live'?camera:null);
    }catch{
      if(isCurrent(s))cameraUnavailable(s);
    }finally{
      s.windowPending=false;
      if(isCurrent(s))notify();
    }
    return true;
  }
  async function toggleWindowShare(){
    const s=session;
    if(!s?.stream||!isCurrent(s)||s.cameraPending||s.windowPending)return false;
    if(s.windowShare)return endWindowShare(s,s.windowShare);
    if(!startWindowShare||!window.arcadeCallWindowAvailable||
       !s.members.some(member=>member.id===s.memberId&&member.video))return false;
    const abort=new AbortController();
    s.windowAbort=abort;
    s.windowPending='start';
    s.windowNotice='';
    notify();
    let share;
    try{
      const result=await startWindowShare({account:s.account,device,roomId:s.roomId,self:s.memberId,revision:s.revision},
        {signal:abort.signal});
      if(!result)return false;
      if(!isCurrent(s)||abort.signal.aborted){result.stop();return false;}
      if(result.track.kind!=='video'||result.track.readyState!=='live'){
        result.stop();
        throw Error('window_track_unavailable');
      }
      share=s.windowShare={track:result.track,stop:result.stop,stream:new MediaStream([result.track])};
      const ended=()=>void endWindowShare(s,share,'窗口分享已结束。');
      share.unsubscribe=result.onEnded(ended);
      result.track.addEventListener('ended',ended,{once:true});
      if(s.windowShare!==share)return false;
      await replaceVideoTracks(s,result.track);
      if(!isCurrent(s)||s.windowShare!==share)return false;
      publishCamera(s,'on','window');
      return true;
    }catch{
      if(s.windowShare===share&&share)await endWindowShare(s,share,'暂时无法共享窗口。');
      else if(isCurrent(s))s.windowNotice='暂时无法共享窗口。';
      return false;
    }finally{
      if(s.windowAbort===abort||!share){
        s.windowPending=false;
        if(!s.windowShare&&s.windowAbort===abort)s.windowAbort=null;
      }
      if(isCurrent(s))notify();
    }
  }
  function resumeAudio(){
    if(session)for(const peer of session.peers.values())play(session,peer);
  }
  window.addEventListener('pagehide',reset);
  return {discover,join,leave,setMuted,chooseMicrophone,setCameraEnabled,toggleWindowShare,getState,resumeAudio,reset};
}
