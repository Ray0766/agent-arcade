// The server exchanges the two complete ICE descriptions. Media travels between peers.
const VIDEO_STALL_MS=4500;

export function mountLiveCalls({api,account,goChat,chat,peerAvatar}){
  const get=id=>document.getElementById(id);
  const panel=get('live-call'), remote=get('call-remote'), local=get('call-local');
  const micButton=get('call-mic'), cameraButton=get('call-camera'), feedback=get('call-media-error');
  const micField=get('call-mic-field'),micSelect=get('call-mic-device'),micStatus=get('call-mic-status');
  const stage=get('call-video-stage'), peerCard=get('call-peer-card');
  const peerCamera=get('call-peer-camera'), videoStatus=get('call-video-status');
  const peerMuted=get('call-peer-muted'), compactPeerMuted=get('call-compact-peer-muted');
  const compact=get('call-compact'), dock=get('call-compact-dock');
  const collapseButton=get('call-collapse'), restoreButton=get('call-restore');
  const compactEnd=get('call-compact-end'), compactStatus=get('call-compact-status');
  const compactMic=get('call-compact-mic');
  const device=crypto.randomUUID?.();
  let active, dismissed, compactChat, revision=0, polling=false, dialing=false;
  const route='/calls/'+device;
  function controls(message,{incoming=false,terminal=false}={}){
    panel.hidden=false;
    get('call-status').textContent=message;
    get('call-accept').hidden=!incoming;
    get('call-end').textContent=terminal?'关闭':incoming?'拒绝':'挂断';
  }
  function toggleLabel(button,state,pressed,off){
    button.lastElementChild.textContent=state;
    button.setAttribute('aria-pressed',String(pressed));
    button.dataset.off=off;
  }
  function mediaControls(c){
    const connected=Boolean(c?.connected);
    panel.dataset.connected=connected;
    collapseButton.hidden=!connected;
    micButton.hidden=micField.hidden=!connected;
    cameraButton.hidden=!connected||!c.videoSender;
    if(!connected)return;
    const micLive=c.mic?.readyState==='live';
    micButton.disabled=!micLive;
    toggleLabel(micButton,micLive?(c.micMuted?'静音':'开启'):'已断开',c.micMuted,c.micMuted||!micLive);
    micSelect.disabled=Boolean(c.micChanging)||!c.micDevices?.length;
    if(cameraButton.hidden)return;
    const on=c.camera?.readyState==='live';
    cameraButton.setAttribute('aria-disabled',String(Boolean(c.cameraChanging)));
    toggleLabel(cameraButton,c.cameraChanging?'切换中':on?'开启':'关闭',on,!on);
  }
  function paintMicDevices(c){
    const inputs=c.micDevices??[];
    const current=c.mic?.readyState==='live'?c.mic.getSettings().deviceId||c.requestedMic:'';
    const hasCurrent=inputs.some(input=>input.deviceId===current);
    const options=inputs.map(({deviceId,label},index)=>
      new Option(label||(deviceId==='default'?'系统默认麦克风':'麦克风 '+(index+1)),deviceId));
    if(!hasCurrent){
      const label=c.mic?.readyState==='live'?c.mic.label||'当前麦克风':
        inputs.length?'选择麦克风':'没有可用麦克风';
      const placeholder=new Option(label,'');
      placeholder.disabled=true;
      options.unshift(placeholder);
    }
    micSelect.replaceChildren(...options);
    micSelect.value=hasCurrent?current:'';
    mediaControls(c);
  }
  async function refreshMicDevices(c){
    if(!c?.connected)return;
    const request=c.micDeviceRead=(c.micDeviceRead??0)+1;
    let devices;
    try{devices=await navigator.mediaDevices.enumerateDevices();}
    catch{devices=[];}
    if(active!==c||c.micDeviceRead!==request)return;
    const inputs=devices.filter(item=>item.kind==='audioinput'&&item.deviceId);
    if(JSON.stringify(inputs.map(({deviceId,label})=>[deviceId,label]))===
       JSON.stringify(c.micDevices?.map(({deviceId,label})=>[deviceId,label])))return;
    c.micDevices=inputs;
    paintMicDevices(c);
  }
  function useMic(c,track){
    c.mic=track;
    track.addEventListener('ended',()=>{
      if(active!==c||c.mic!==track)return;
      c.stream.removeTrack(track);
      micStatus.textContent='当前麦克风已断开，请选择其他麦克风。';
      paintMicDevices(c);
      void refreshMicDevices(c);
    },{once:true});
  }
  async function switchMic(c,deviceId){
    if(!c?.connected||!c.audioSender||c.micChanging||!c.micDevices?.some(item=>item.deviceId===deviceId))return;
    const previous=c.mic;
    if(previous?.readyState==='live'&&(previous.getSettings().deviceId||c.requestedMic)===deviceId)return;
    c.micChanging=true;
    micStatus.textContent='正在切换麦克风…';
    mediaControls(c);
    let next;
    try{
      const stream=await navigator.mediaDevices.getUserMedia({audio:{deviceId:{exact:deviceId}},video:false});
      [next]=stream.getAudioTracks();
      stream.getTracks().filter(track=>track!==next).forEach(track=>track.stop());
      if(active!==c)return;
      if(!next||next.readyState!=='live')throw Error('device_ended');
      c.openingMic=next;
      next.enabled=!c.micMuted;
      await c.audioSender.replaceTrack(next);
      if(active!==c)return;
      if(next.readyState!=='live'){
        if(previous?.readyState==='live')await c.audioSender.replaceTrack(previous);
        throw Error('device_ended');
      }
      c.stream.addTrack(next);
      c.requestedMic=deviceId;
      useMic(c,next);
      if(previous){
        c.stream.removeTrack(previous);
        previous.stop();
      }
      micStatus.textContent='已切换麦克风。';
    }catch{
      if(active!==c)return;
      const retained=previous?.readyState==='live'&&c.audioSender.track===previous;
      if(!retained&&previous){
        c.stream.removeTrack(previous);
        previous.stop();
        c.mic=undefined;
      }
      micStatus.textContent=retained?'无法切换麦克风，仍在使用原设备。':'无法切换麦克风，请选择可用的输入设备。';
    }finally{
      if(next&&(active!==c||c.mic!==next))next.stop();
      c.openingMic=undefined;
      c.micChanging=false;
      if(active===c){
        paintMicDevices(c);
        void refreshMicDevices(c);
      }
    }
  }
  function refreshRemoteVideo(c){
    if(active!==c||c.kind!=='video'||!c.connected)return;
    const track=c.remoteVideo;
    let notice='';
    if(c.pc.connectionState!=='connected')notice='正在重连…';
    else if(c.remoteCamera==='off')notice='摄像头已关闭';
    else if(c.remoteCamera==='unavailable'||track?.readyState==='ended')notice='摄像头不可用';
    else if(!track||track.muted||!c.frameReady)notice=c.hadPicture?'等待画面…':'正在接收画面…';
    peerCard.hidden=!notice;
    stage.dataset.picture=String(!notice);
    remote.setAttribute('aria-hidden',String(Boolean(notice)));
    peerCamera.textContent=notice;
    const announcement=notice?c.displayName+'，'+notice:c.displayName+'，画面已接通';
    if(videoStatus.textContent!==announcement)videoStatus.textContent=announcement;
    updateCompactStatus(notice||'视频通话中');
  }
  function syncCompactMic(){
    const muted=micButton.getAttribute('aria-pressed')==='true';
    compactMic.hidden=micButton.hidden;
    compactMic.disabled=micButton.disabled||micButton.getAttribute('aria-disabled')==='true';
    compactMic.setAttribute('aria-pressed',String(muted));
    compactMic.textContent=muted?'取消静音':'静音';
  }
  // Keep one action and presentation source, including after a device switch.
  new MutationObserver(syncCompactMic).observe(micButton,{attributes:true,
    attributeFilter:['hidden','disabled','aria-pressed','aria-disabled']});
  compactMic.onclick=()=>{
    if(!compactMic.hidden&&!compactMic.disabled)micButton.click();
  };
  syncCompactMic();
  function updateCompactStatus(message){
    if(compactStatus.textContent!==message)compactStatus.textContent=message;
  }
  function renderPeerMicrophone(c){
    const message=c?.pc?.connectionState==='connected'&&c.remoteMicrophone?.muted
      ?c.displayName+'已静音':'';
    for(const [status,visible] of [[peerMuted,!c?.collapsed],[compactPeerMuted,c?.collapsed]]){
      if(!status)continue;
      const text=visible?message:'';
      if(status.textContent!==text)status.textContent=text;
      status.hidden=!text;
    }
  }
  function placeCompact(){
    const inChat=!compact.hidden&&location.hash==='#chat/'+compactChat;
    const parent=inChat?dock:document.body;
    if(compact.parentElement!==parent){
      const focus=compact.contains(document.activeElement)?document.activeElement:null;
      dock.hidden=!inChat;
      parent.append(compact);
      focus?.focus({preventScroll:true});
    }else dock.hidden=!inChat;
  }
  function setCollapsed(c,collapsed){
    c.collapsed=collapsed;
    panel.dataset.collapsed=String(collapsed);
    panel.inert=collapsed;
    compact.hidden=!collapsed;
    if(collapsed){
      compactChat=c.chat;
      get('call-compact-avatar').replaceChildren(peerAvatar(c));
      get('call-compact-name').textContent=c.displayName;
      get('call-compact-name').title=c.displayName;
      compactEnd.textContent='挂断';
      restoreButton.hidden=false;
      if(c.kind==='video')refreshRemoteVideo(c);
      else updateCompactStatus(c.pc.connectionState==='connected'?'语音通话中':'正在重连…');
    }
    placeCompact();
    renderPeerMicrophone(c);
    if(collapsed)restoreButton.focus({preventScroll:true});
    else{
      if(c.kind==='video'){
        invalidateRemoteFrame(c);
        refreshRemoteVideo(c);
        watchRemoteFrame(c);
      }
      collapseButton.focus({preventScroll:true});
    }
  }
  function watchRemoteFrame(c){
    if(active!==c||c.frameRequest!==undefined||!c.remoteVideo||
       c.remoteVideo.muted||c.remoteCamera==='off'||c.remoteCamera==='unavailable'||
       c.pc.connectionState!=='connected')return;
    const received=()=>{
      c.frameRequest=undefined;
      if(active!==c)return;
      c.lastFrameAt=performance.now();
      if(!c.frameReady){
        c.frameReady=true;
        c.hadPicture=true;
        refreshRemoteVideo(c);
      }
      if(remote.requestVideoFrameCallback)watchRemoteFrame(c);
    };
    if(remote.requestVideoFrameCallback)c.frameRequest=remote.requestVideoFrameCallback(received);
    else if(remote.readyState>=HTMLMediaElement.HAVE_CURRENT_DATA)received();
  }
  function invalidateRemoteFrame(c){
    c.frameReady=false;
    if(c.frameRequest!==undefined)remote.cancelVideoFrameCallback(c.frameRequest);
    c.frameRequest=undefined;
  }
  function updateRemoteCamera(c,state){
    if(c.remoteCamera!==state){
      c.remoteCamera=state;
      invalidateRemoteFrame(c);
    }
    // A peer may stop delivering frames before the receiver emits mute.
    if(!c.collapsed&&c.frameReady&&remote.requestVideoFrameCallback&&document.visibilityState==='visible'&&
       performance.now()-c.lastFrameAt>VIDEO_STALL_MS)c.frameReady=false;
    refreshRemoteVideo(c);
    watchRemoteFrame(c);
  }
  function reset(message){
    revision++;
    dialing=false;
    const old=active;
    const compactHadFocus=compact.contains(document.activeElement);
    if(old)dismissed=old.id;
    active=null;
    renderPeerMicrophone();
    if(old)invalidateRemoteFrame(old);
    clearTimeout(old?.deadline);
    old?.pc?.close();
    old?.stream?.getTracks().forEach(track=>track.stop());
    old?.openingCamera?.stop();
    old?.openingMic?.stop();
    micSelect.replaceChildren();
    micStatus.textContent='';
    feedback.textContent='';
    videoStatus.textContent='';
    stage.hidden=true;
    stage.dataset.picture='false';
    remote.setAttribute('aria-hidden','true');
    mediaControls();
    for(const el of [remote,local]){
      el.srcObject=null;
      if(el===local)el.hidden=true;
    }
    get('call-play').hidden=true;
    panel.dataset.collapsed='false';
    panel.inert=false;
    panel.hidden=true;
    if(old?.collapsed&&message){
      restoreButton.hidden=true;
      compactEnd.textContent='关闭';
      updateCompactStatus(message);
      if(compactHadFocus)compactEnd.focus({preventScroll:true});
    }else{
      compact.hidden=true;
      placeCompact();
      if(message)controls(message,{terminal:true});
      else if(compactHadFocus)get('call-menu').querySelector('summary').focus({preventScroll:true});
    }
  }
  function send(body,who=account()){
    return api(route,body,{expectedAccount:who});
  }
  async function flushMicrophoneMute(c){
    const update=c.microphoneUpdate;
    if(active!==c||!update||c.microphoneSending)return;
    c.microphoneSending=true;
    try{
      await send({action:'microphone',id:c.id,...update},c.account);
      if(c.microphoneUpdate===update)c.microphoneUpdate=null;
    }catch{
      // Retry the latest state after the next successful call poll.
    }finally{
      c.microphoneSending=false;
      if(c.microphoneUpdate&&c.microphoneUpdate!==update)void flushMicrophoneMute(c);
    }
  }
  function publishMicrophoneMute(c,muted){
    if(active!==c||!c.connected)return;
    c.microphoneVersion=(c.microphoneVersion??0)+1;
    c.microphoneUpdate={muted,version:c.microphoneVersion};
    void flushMicrophoneMute(c);
  }
  async function flushCamera(c){
    const update=c.cameraUpdate;
    if(active!==c||!update||c.cameraSending)return;
    c.cameraSending=true;
    try{
      await send({action:'camera',id:c.id,...update},c.account);
      if(c.cameraUpdate===update)c.cameraUpdate=null;
    }catch{
      // Keep the latest intent and retry after the next successful call poll.
    }finally{
      c.cameraSending=false;
      if(c.cameraUpdate&&c.cameraUpdate!==update)void flushCamera(c);
    }
  }
  function publishCamera(c,state){
    c.cameraVersion=(c.cameraVersion??0)+1;
    c.cameraUpdate={state,version:c.cameraVersion};
    void flushCamera(c);
  }
  function end(message){
    const c=active;
    reset(message);
    if(c)void send({action:'end',id:c.id},c.account).catch(()=>{});
  }
  function mediaError(error){
    if(error.name==='NotAllowedError')return '设备权限未获准，请允许麦克风或摄像头后重拨。';
    if(error.name==='NotFoundError')return '找不到通话设备，请连接后重拨。';
    return '未能建立媒体连接，请检查设备和网络后重拨。';
  }
  async function authorizeCamera(c){
    if(window.arcadeCallCamera&&
       !await window.arcadeCallCamera.prepare({account:c.account,device,id:c.id})){
      throw new DOMException('camera','NotAllowedError');
    }
  }
  function showCamera(c,track){
    c.camera=track;
    local.srcObject=track?new MediaStream([track]):null;
    local.hidden=!track;
    track?.addEventListener('ended',()=>{
      if(active!==c||c.camera!==track)return;
      c.stream.removeTrack(track);
      showCamera(c,null);
      publishCamera(c,'unavailable');
      feedback.textContent='摄像头已断开，连接设备后可重新开启。';
      mediaControls(c);
    },{once:true});
  }
  async function toggleCamera(c){
    if(!c?.connected||!c.videoSender||c.cameraChanging)return;
    c.cameraChanging=true;
    feedback.textContent='';
    mediaControls(c);
    const previous=c.camera;
    try{
      if(previous){
        previous.stop();
        c.stream.removeTrack(previous);
        showCamera(c,null);
        publishCamera(c,'off');
        mediaControls(c);
        await c.videoSender.replaceTrack(null);
      }else{
        await authorizeCamera(c);
        if(active!==c)return;
        const video=c.cameraId?{deviceId:{exact:c.cameraId}}:true;
        const stream=await navigator.mediaDevices.getUserMedia({video});
        const [track]=stream.getVideoTracks();
        if(active!==c){stream.getTracks().forEach(item=>item.stop());return;}
        c.openingCamera=track;
        if(!track||track.readyState!=='live')throw Error('device_ended');
        await c.videoSender.replaceTrack(track);
        if(active!==c)return;
        if(track.readyState!=='live')throw Error('device_ended');
        c.stream.addTrack(track);
        showCamera(c,track);
        publishCamera(c,'on');
        c.openingCamera=null;
      }
    }catch(error){
      if(active===c){
        feedback.textContent=previous?'摄像头已关闭，可重新开启。':
          error.name==='NotAllowedError'?'请回到本次私聊，检查摄像头权限。':
            '摄像头无法开启，请检查设备。';
      }
    }finally{
      c.openingCamera?.stop();
      c.openingCamera=null;
      c.cameraChanging=false;
      if(active===c)mediaControls(c);
    }
  }
  async function negotiate(c,offer){
    try{
      if(c.kind==='video')await authorizeCamera(c);
      if(active!==c)return;
      const stream=await navigator.mediaDevices.getUserMedia({audio:true,video:c.kind==='video'});
      if(active!==c){stream.getTracks().forEach(track=>track.stop());return;}
      c.stream=stream;
      const pc=c.pc=new RTCPeerConnection({iceServers:[]});
      for(const track of stream.getTracks()){
        if(track.readyState==='ended')throw Error('device_ended');
        const sender=pc.addTrack(track,stream);
        if(track.kind==='video'){
          c.videoSender=sender;
          c.cameraId=track.getSettings().deviceId;
          showCamera(c,track);
          publishCamera(c,'on');
        }else{
          c.audioSender=sender;
          c.micMuted=!track.enabled;
          useMic(c,track);
        }
      }
      pc.ontrack=event=>{
        if(active!==c)return;
        if(event.track.kind==='video'){
          c.remoteVideo=event.track;
          for(const type of ['mute','unmute','ended'])event.track.addEventListener(type,()=>{
            if(active!==c)return;
            if(type!=='unmute')invalidateRemoteFrame(c);
            refreshRemoteVideo(c);
            watchRemoteFrame(c);
          });
          watchRemoteFrame(c);
        }
        if(remote.srcObject!==event.streams[0]){
          remote.srcObject=event.streams[0];
          remote.play().catch(()=>{if(active===c)get('call-play').hidden=false;});
        }
      };
      pc.onconnectionstatechange=()=>{
        if(active!==c)return;
        if(pc.connectionState==='connected'){
          clearTimeout(c.deadline);
          const firstConnection=!c.connected;
          c.connected=true;
          controls(c.displayName+' · '+(c.kind==='video'?'视频':'语音')+'通话');
          stage.hidden=c.kind!=='video';
          mediaControls(c);
          if(firstConnection)void refreshMicDevices(c);
        }else if(c.connected){
          invalidateRemoteFrame(c);
        }
        refreshRemoteVideo(c);
        renderPeerMicrophone(c);
        if(c.collapsed&&c.kind==='audio')
          updateCompactStatus(pc.connectionState==='connected'?'语音通话中':'正在重连…');
        watchRemoteFrame(c);
        if(pc.connectionState==='failed')end('媒体连接中断，通话已结束。');
      };
      if(!c.outgoing)await pc.setRemoteDescription({type:'offer',sdp:offer});
      await pc.setLocalDescription(c.outgoing?await pc.createOffer():await pc.createAnswer());
      if(pc.iceGatheringState!=='complete'){
        await new Promise(resolve=>{
          const finish=()=>{clearTimeout(timer);pc.removeEventListener('icegatheringstatechange',changed);resolve();};
          const changed=()=>{if(pc.iceGatheringState==='complete')finish();};
          const timer=setTimeout(finish,4000);
          pc.addEventListener('icegatheringstatechange',changed);
        });
      }
      if(active===c)await send({action:'signal',id:c.id,sdp:pc.localDescription.sdp},c.account);
    }catch(error){if(active===c)end(mediaError(error));}
  }
  function apply(data){
    if(!data){if(active)reset('通话已结束。');return;}
    if(data.id===dismissed)return;
    if(active?.id!==data.id){
      reset();
      active={...data,account:account(),lastSeen:Date.now()};
      if(data.kind==='video'){
        get('call-peer-avatar').replaceChildren(peerAvatar(data));
        get('call-peer-name').textContent=data.displayName;
      }
      const type=data.kind==='video'?'视频':'语音';
      controls(data.outgoing?'正在呼叫 '+data.displayName+' · '+type:data.displayName+' 邀请你'+type+'通话',{incoming:!data.outgoing});
      get('call-play').hidden=true;
    }
    const c=active;
    if(data.remoteMicrophone?.version>(c.remoteMicrophone?.version??0))
      c.remoteMicrophone=data.remoteMicrophone;
    renderPeerMicrophone(c);
    updateRemoteCamera(c,data.remoteCamera);
    if(!data.accepted)return;
    if(!c.deadline&&!c.started){
      controls('正在与 '+c.displayName+' 建立连接…');
      c.deadline=setTimeout(()=>{if(active===c)end('连接超时，请重拨。');},30000);
    }
    if(!c.started&&(c.outgoing||data.remote)){
      c.started=true;
      void negotiate(c,data.remote);
    }else if(c.outgoing&&data.remote&&c.pc&&!c.applying&&!c.pc.remoteDescription){
      c.applying=true;
      c.pc.setRemoteDescription({type:'answer',sdp:data.remote}).catch(()=>{if(active===c)end('通话协商失败，请重拨。');});
    }
  }
  async function poll(){
    if(!device||!account()||polling||dialing)return;
    const rev=revision,who=account();
    polling=true;
    try{
      const known=active?.pc?.remoteDescription?('?known='+active.id):'';
      const {call}=await api(route+known,undefined,{expectedAccount:who});
      if(rev===revision&&who===account()){
        apply(call);
        if(active){
          active.lastSeen=Date.now();
          void flushCamera(active);
          void flushMicrophoneMute(active);
        }
      }
    }catch{
      if(rev===revision&&active&&Date.now()-(active.lastSeen??0)>45000)end('与通话服务的连接已中断。');
    }finally{polling=false;}
  }
  async function dial(kind){
    if(active||dialing)return;
    if(!device||!navigator.mediaDevices?.getUserMedia||!window.RTCPeerConnection){
      controls('请使用本机入口或 HTTPS，并允许访问通话设备。',{terminal:true});return;
    }
    get('call-menu').open=false;
    const rev=++revision,who=account();
    dialing=true;
    try{
      const {call}=await send({action:'dial',kind,chat:chat()},who);
      if(rev===revision)apply(call);
    }catch(error){if(rev===revision)reset(error.message==='call_busy'?'已有通话，请稍后重拨。':'无法呼叫，请确认好友关系和网络。');}
    finally{if(revision===rev)dialing=false;}
  }
  for(const kind of ['audio','video'])get('call-'+kind).onclick=()=>void dial(kind);
  get('call-accept').onclick=async()=>{
    const c=active;
    if(!c||c.accepting)return;
    c.accepting=true;
    controls('正在接听…');
    ++revision;
    try{
      await goChat(c.chat,false,c.account);
      if(active!==c)return;
      const {call}=await send({action:'accept',id:c.id},c.account);
      if(active===c)apply(call);
    }catch{if(active===c)end('来电已结束。');}
  };
  get('call-end').onclick=()=>end();
  collapseButton.onclick=()=>{if(active?.connected)setCollapsed(active,true);};
  restoreButton.onclick=()=>{if(active?.collapsed)setCollapsed(active,false);};
  compactEnd.onclick=()=>end();
  function getMicIntent(){
    const c=active;
    if(c?.connected)return {id:c.id,account:c.account,muted:c.micMuted,available:c.mic?.readyState==='live'};
  }
  function setMicMuted(muted){
    const c=active;
    if(!c?.connected||c.mic?.readyState!=='live'||typeof muted!=='boolean'||c.micMuted===muted)return false;
    c.micMuted=muted;
    for(const track of [c.mic,c.openingMic])if(track)track.enabled=!muted;
    mediaControls(c);
    if(typeof publishMicrophoneMute==='function')publishMicrophoneMute(c,muted);
    return true;
  }
  micButton.onclick=()=>{
    const intent=getMicIntent();
    if(intent)setMicMuted(!intent.muted);
  };
  micSelect.onchange=()=>void switchMic(active,micSelect.value);
  navigator.mediaDevices?.addEventListener('devicechange',()=>void refreshMicDevices(active));
  cameraButton.onclick=()=>void toggleCamera(active);
  get('call-play').onclick=()=>remote.play().then(()=>get('call-play').hidden=true).catch(()=>{});
  remote.addEventListener('loadeddata',()=>{if(active)watchRemoteFrame(active);});
  window.addEventListener('hashchange',placeCompact);
  window.addEventListener('pagehide',()=>end());
  setInterval(()=>{if(active)void poll();},900);
  return {poll,reset,getMicIntent,setMicMuted};
}
