// The server exchanges the two complete ICE descriptions. Media travels between peers.
const VIDEO_STALL_MS=4500;

export function mountLiveCalls({api,account,goChat,chat,routeChat,peerAvatar,captureOrigin,originTitle,openOrigin}){
  const get=id=>document.getElementById(id);
  const panel=get('live-call'), remote=get('call-remote'), local=get('call-local');
  const micButton=get('call-mic'), cameraButton=get('call-camera'), feedback=get('call-media-error');
  const stage=get('call-video-stage'), peerCard=get('call-peer-card');
  const incomingAvatar=get('call-incoming-avatar');
  const peerCamera=get('call-peer-camera'), videoStatus=get('call-video-status');
  const compact=get('call-compact'), dock=get('call-compact-dock');
  const collapseButton=get('call-collapse'), restoreButton=get('call-restore');
  const compactEnd=get('call-compact-end'), compactStatus=get('call-compact-status');
  const panelReturn=get('call-return'), compactReturn=get('call-compact-return');
  const device=crypto.randomUUID?.();
  let active,dismissed,returnOrigin,returning,revision=0,polling=false,dialing=false;
  const route='/calls/'+device;
  function controls(message,{incoming=false,terminal=false}={}){
    panel.hidden=false;
    get('call-status').textContent=message;
    if(incoming)incomingAvatar.hidden=false;
    else clearIncomingAvatar();
    get('call-accept').hidden=!incoming;
    get('call-end').textContent=terminal?'关闭':incoming?'拒绝':'挂断';
  }
  function clearIncomingAvatar(){
    incomingAvatar.hidden=true;
    incomingAvatar.replaceChildren();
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
    micButton.hidden=!connected;
    cameraButton.hidden=!connected||!c.videoSender;
    if(!connected)return;
    toggleLabel(micButton,c.mic.enabled?'开启':'静音',!c.mic.enabled,!c.mic.enabled);
    if(cameraButton.hidden)return;
    const on=c.camera?.readyState==='live';
    cameraButton.setAttribute('aria-disabled',String(Boolean(c.cameraChanging)));
    toggleLabel(cameraButton,c.cameraChanging?'切换中':on?'开启':'关闭',on,!on);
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
  function updateCompactStatus(message){
    if(compactStatus.textContent!==message)compactStatus.textContent=message;
  }
  function placeCompact(){
    const inChat=!compact.hidden&&Boolean(routeChat());
    const parent=inChat?dock:document.body;
    if(compact.parentElement!==parent){
      const focus=compact.contains(document.activeElement)?document.activeElement:null;
      dock.hidden=!inChat;
      parent.append(compact);
      focus?.focus({preventScroll:true});
    }else dock.hidden=!inChat;
  }
  function refreshReturn(){
    const title=returnOrigin&&originTitle(returnOrigin);
    if(!title) returnOrigin=undefined;
    const visible=Boolean(title)&&routeChat()!==returnOrigin?.id;
    const label=visible?'回到'+title:'';
    for(const [control,show] of [[panelReturn,!active&&compact.hidden],[compactReturn,!compact.hidden]]){
      control.hidden=!visible||!show;
      if(control.textContent!==label)control.textContent=label;
      control.disabled=Boolean(returning&&returning===returnOrigin);
    }
  }
  function routeChanged(){
    placeCompact();
    refreshReturn();
  }
  async function returnToOrigin(){
    const source=returnOrigin;
    if(!source||returning===source)return;
    returning=source;
    refreshReturn();
    try{
      const returned=await openOrigin(source,()=>returnOrigin===source);
      if(returnOrigin!==source)return;
      if(returned===false)returnOrigin=undefined;
      if(returned&&!active)reset();
    }finally{
      if(returning===source)returning=undefined;
      refreshReturn();
    }
  }
  function setCollapsed(c,collapsed){
    c.collapsed=collapsed;
    panel.dataset.collapsed=String(collapsed);
    panel.inert=collapsed;
    compact.hidden=!collapsed;
    if(collapsed){
      get('call-compact-avatar').replaceChildren(peerAvatar(c));
      get('call-compact-name').textContent=c.displayName;
      get('call-compact-name').title=c.displayName;
      compactEnd.textContent='挂断';
      restoreButton.hidden=false;
      if(c.kind==='video')refreshRemoteVideo(c);
      else updateCompactStatus(c.pc.connectionState==='connected'?'语音通话中':'正在重连…');
    }
    routeChanged();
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
    if(!message||returnOrigin?.callId!==old?.id)returnOrigin=undefined;
    const compactHadFocus=compact.contains(document.activeElement);
    if(old)dismissed=old.id;
    active=null;
    if(old)invalidateRemoteFrame(old);
    clearTimeout(old?.deadline);
    old?.pc?.close();
    old?.stream?.getTracks().forEach(track=>track.stop());
    old?.openingCamera?.stop();
    feedback.textContent='';
    clearIncomingAvatar();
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
      if(message)controls(message,{terminal:true});
      else if(compactHadFocus)get('call-menu').querySelector('summary').focus({preventScroll:true});
    }
    routeChanged();
  }
  function send(body,who=account()){
    return api(route,body,{expectedAccount:who});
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
          c.mic=track;
          track.addEventListener('ended',()=>{if(active===c)end('麦克风已断开，请重新连接后重拨。');},{once:true});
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
          c.connected=true;
          controls(c.displayName+' · '+(c.kind==='video'?'视频':'语音')+'通话');
          stage.hidden=c.kind!=='video';
          mediaControls(c);
        }else if(c.connected){
          invalidateRemoteFrame(c);
        }
        refreshRemoteVideo(c);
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
      const incoming=!data.outgoing&&!data.accepted;
      if(incoming)incomingAvatar.replaceChildren(peerAvatar(data));
      controls(data.outgoing?'正在呼叫 '+data.displayName+' · '+type:data.displayName+' 邀请你'+type+'通话',{incoming});
      get('call-play').hidden=true;
    }
    const c=active;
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
        }
      }
    }catch{
      if(rev===revision&&active&&Date.now()-(active.lastSeen??0)>45000)end('与通话服务的连接已中断。');
    }finally{polling=false;}
  }
  async function dial(kind,missedCall){
    if(active||dialing)return;
    if(!device||!navigator.mediaDevices?.getUserMedia||!window.RTCPeerConnection){
      controls('请使用本机入口或 HTTPS，并允许访问通话设备。',{terminal:true});return;
    }
    get('call-menu').open=false;
    const rev=++revision,who=account();
    dialing=true;
    try{
      const request=missedCall?{action:'redial',id:missedCall,chat:chat()}:{action:'dial',kind,chat:chat()};
      const {call}=await send(request,who);
      if(rev===revision)apply(call);
    }catch(error){if(rev===revision)reset(error.message==='call_busy'?'已有通话，请稍后重拨。':'无法呼叫，请确认好友关系和网络。');}
    finally{if(revision===rev)dialing=false;}
  }
  for(const kind of ['audio','video'])get('call-'+kind).onclick=()=>void dial(kind);
  get('call-accept').onclick=async()=>{
    const c=active;
    if(!c||c.accepting)return;
    c.accepting=true;
    const source=captureOrigin(c);
    controls('正在接听…');
    ++revision;
    try{
      await goChat(c.chat,false,c.account);
      if(active!==c)return;
      const {call}=await send({action:'accept',id:c.id},c.account);
      if(active===c){
        if(call?.accepted&&call.id===c.id&&routeChat()===c.chat)returnOrigin=source;
        apply(call);
      }
    }catch{if(active===c)end('来电已结束。');}
  };
  const hangUp=()=>end(active&&returnOrigin?.callId===active.id?'通话已结束。':undefined);
  get('call-end').onclick=compactEnd.onclick=hangUp;
  panelReturn.onclick=compactReturn.onclick=()=>void returnToOrigin();
  collapseButton.onclick=()=>{if(active?.connected)setCollapsed(active,true);};
  restoreButton.onclick=async()=>{
    const c=active;
    if(!c?.collapsed||c.restoring)return;
    c.restoring=true;
    try{
      if(routeChat()!==c.chat)await goChat(c.chat,false,c.account);
      if(active===c&&routeChat()===c.chat)setCollapsed(c,false);
    }finally{c.restoring=false;}
  };
  micButton.onclick=()=>{
    if(!active?.connected)return;
    active.mic.enabled=!active.mic.enabled;
    mediaControls(active);
  };
  cameraButton.onclick=()=>void toggleCamera(active);
  get('call-play').onclick=()=>remote.play().then(()=>get('call-play').hidden=true).catch(()=>{});
  remote.addEventListener('loadeddata',()=>{if(active)watchRemoteFrame(active);});
  window.addEventListener('hashchange',routeChanged);
  window.addEventListener('pagehide',()=>end());
  setInterval(()=>{if(active)void poll();},900);
  return {poll,reset,routeChanged,redial:id=>dial(undefined,id)};
}
