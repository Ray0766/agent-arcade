// Group-call controls and the bridge from the media controller to Friends signaling.
export function mountGroupVoicePanel({api,account,scope,openChat,personAvatar,privateCallBusy}) {
  const panel=document.querySelector('#group-voice');
  const dock=panel.parentElement;
  const title=panel.querySelector('strong');
  const status=panel.querySelector('[role="status"]');
  const roster=panel.querySelector('ul');
  const join=panel.querySelector('[data-voice-join]');
  const camera=panel.querySelector('[data-voice-camera]');
  const cameraNotice=panel.querySelector('#group-voice-camera-notice');
  const shareWindow=panel.querySelector('[data-share-window]');
  const windowNotice=panel.querySelector('#group-voice-window-notice');
  const stage=panel.querySelector('#group-video-stage');
  const tiles=new Map();
  const microphone=panel.querySelector('[data-voice-microphone]');
  const micStatus=panel.querySelector('#group-voice-mic-status');
  const mute=panel.querySelector('[data-voice-mute]');
  const leave=panel.querySelector('[data-voice-leave]');
  const resume=panel.querySelector('[data-voice-resume]');
  const back=panel.querySelector('[data-voice-back]');
  let controller,controllerFlight,active,discovery,discoveredFor,inFlight,joining=false,message='';
  let state={phase:'idle',members:[]};
  const key=current=>current&&JSON.stringify([account(),current.id,current.revision]);

  function showCameras(people,visible){
    stage.hidden=!visible;
    const retained=new Set(visible?people.map(person=>person.entryId):[]);
    for(const [id,tile] of tiles){
      if(retained.has(id))continue;
      tile.stream=null;
      tile.video.srcObject=null;
      tile.element.remove();
      tiles.delete(id);
    }
    if(!visible)return;
    for(const person of people){
      const {entryId,displayName,videoStream,cameraEnabled,cameraState,videoSource}=person;
      let tile=tiles.get(entryId);
      if(!tile){
        const element=document.createElement('figure');
        element.className='group-video-tile';
        element.dataset.groupVoiceEntry=entryId;
        element.dataset.groupVoiceAccount=person.number;
        const screen=document.createElement('div');
        screen.className='group-video-screen';
        const fallback=personAvatar(person);
        const video=document.createElement('video');
        video.autoplay=true;
        video.muted=true;
        video.playsInline=true;
        video.hidden=true;
        video.setAttribute('aria-hidden','true');
        const caption=document.createElement('figcaption');
        const name=document.createElement('strong'),detail=document.createElement('span');
        detail.className='group-video-caption-detail';
        caption.append(name,detail);
        screen.append(fallback,video);
        element.append(screen,caption);
        tile={element,video,fallback,name,detail,stream:null,cameraState:'off'};
        const updatePicture=()=>{
          const ready=Boolean(tile.stream&&video.readyState>=HTMLMediaElement.HAVE_CURRENT_DATA&&video.videoWidth);
          video.hidden=!ready;
          fallback.hidden=ready;
          detail.textContent=tile.videoSource==='window'?(ready?'正在共享窗口':'正在共享窗口，等待画面'):
            ready?'摄像头已开':tile.cameraState==='on'?'等待画面':
            tile.cameraState==='unavailable'?'摄像头不可用':'仅语音';
        };
        video.addEventListener('loadeddata',updatePicture);
        video.addEventListener('playing',updatePicture);
        video.addEventListener('emptied',updatePicture);
        tile.updatePicture=updatePicture;
        tiles.set(entryId,tile);
        stage.append(element);
      }
      const stream=cameraEnabled?videoStream??null:null;
      tile.cameraState=cameraEnabled?'on':cameraState;
      if(tile.stream!==stream||tile.videoSource!==videoSource){
        tile.videoSource=videoSource;
        tile.video.srcObject=null;
        tile.stream=stream;
        tile.video.srcObject=stream;
        if(stream)void tile.video.play().catch(()=>{});
      }
      tile.name.textContent=displayName+(person.number===account()?'（我）':'');
      tile.updatePicture();
    }
  }

  function paint(){
    const current=scope();
    const call=active&&state.phase!=='idle';
    const context=call?active:current;
    const detached=call&&current?.id!==active.id;
    if(detached&&panel.parentElement===dock)document.body.append(panel);
    if(!detached&&panel.parentElement!==dock)dock.append(panel);
    panel.classList.toggle('group-voice-detached',Boolean(detached));
    const participants=call?state.members:(key(current)===discoveredFor?discovery?.participants:null)??[];
    panel.hidden=!context||(!call&&!context.canStart&&!participants.length);
    if(panel.hidden){showCameras([],false);return;}
    const confirmed=call&&state.phase==='active';
    const people=participants.flatMap(member=>{
      const person=context.members.find(item=>item.number===member.number);
      return person?[{...person,entryId:member.id,cameraEnabled:member.cameraEnabled,cameraState:member.cameraState,videoSource:member.videoSource,videoStream:member.videoStream}]:[];
    });
    title.textContent=detached?context.title+' · 群语音':'群语音';
    status.textContent=message||state.notice||(joining&&!confirmed?'正在加入…':
      people.length?people.length+' 人在通话':'');
    roster.hidden=!people.length;
    const identities=people.map(person=>[person.number,person.entryId,person.displayName,person.avatarRevision]);
    const rosterKey=JSON.stringify(identities);
    if(roster.dataset.people!==rosterKey){
      roster.dataset.people=rosterKey;
      roster.replaceChildren(...people.map(person=>{
        const item=document.createElement('li');
        item.dataset.groupVoiceAccount=person.number;
        item.dataset.groupVoiceEntry=person.entryId;
        const name=document.createElement('span');
        name.textContent=person.displayName+(person.number===account()?'（我）':'');
        item.append(personAvatar(person),name);
        return item;
      }));
    }
    const hasCamera=Boolean(confirmed&&people.some(person=>person.cameraEnabled));
    showCameras(people,hasCamera&&!detached);
    camera.hidden=!confirmed||(!state.videoCapable&&!state.cameraEnabled)||(detached&&!state.cameraEnabled);
    camera.disabled=Boolean(state.cameraPending||state.windowPending||state.windowSharing);
    shareWindow.hidden=!confirmed||(!state.windowSharing&&(detached||!state.windowCapable||!state.videoCapable));
    shareWindow.disabled=Boolean(state.windowPending||state.cameraPending);
    shareWindow.textContent=state.windowPending==='stop'?'正在停止共享…':state.windowSharing?'停止共享窗口':state.windowPending?'正在选择窗口…':'共享窗口';
    windowNotice.textContent=state.windowNotice??'';
    windowNotice.hidden=!confirmed||!state.windowNotice;
    camera.textContent=state.cameraEnabled?'关闭摄像头':'打开摄像头';
    camera.setAttribute('aria-pressed',String(Boolean(state.cameraEnabled)));
    cameraNotice.textContent=state.cameraNotice??'';
    cameraNotice.hidden=!state.cameraNotice;
    join.hidden=Boolean(call);
    join.disabled=joining||key(current)!==discoveredFor;
    join.textContent=people.length?'加入语音':'发起语音';
    const micLive=state.microphoneLive,inputs=state.microphones??[];
    const inputId=micLive?state.microphoneId:'';
    const optionsKey=JSON.stringify([confirmed,micLive,inputId,inputs]);
    microphone.parentElement.hidden=!confirmed||detached;
    if(microphone.dataset.options!==optionsKey){
      microphone.dataset.options=optionsKey;
      const options=inputs.map(input=>new Option(input.label,input.deviceId));
      if(confirmed&&!inputs.length)options.push(new Option('系统默认麦克风','default'));
      if(!options.some(option=>option.value===inputId)){
        const prompt=new Option(micLive?'当前麦克风':'选择麦克风','');
        prompt.disabled=true;
        options.unshift(prompt);
      }
      microphone.replaceChildren(...options);
    }
    const selected=inputs.some(input=>input.deviceId===inputId)||!inputs.length&&inputId==='default'?inputId:'';
    if(microphone.value!==selected)microphone.value=selected;
    microphone.disabled=!confirmed||!!state.microphonePending;
    micStatus.textContent=state.microphoneNotice??'';
    micStatus.hidden=!confirmed||detached||!state.microphoneNotice;
    mute.hidden=!confirmed;
    mute.textContent=state.muted?'取消静音':'静音';
    mute.setAttribute('aria-pressed',String(Boolean(state.muted)));
    leave.hidden=!call;
    leave.textContent=confirmed?'离开':'取消加入';
    resume.hidden=!confirmed||!state.audioBlocked;
    back.hidden=!detached;
  }
  async function discover(){
    const current=scope(),identity=key(current);
    if(!identity||active?.id===current.id||inFlight?.identity===identity)return;
    const request={identity};
    inFlight=request;
    try{
      const client=await getController();
      if(inFlight!==request||key(scope())!==identity)return;
      const room=await client.discover(current.id,current.revision);
      if(inFlight!==request||key(scope())!==identity)return;
      discovery=room;
      discoveredFor=identity;
      message='';
    }catch{
      if(inFlight!==request||key(scope())!==identity)return;
      discovery=undefined;
      discoveredFor=undefined;
      message='群语音暂时不可用，稍后会重试。';
    }finally{
      if(inFlight===request)inFlight=undefined;
      paint();
    }
  }
  async function getController(){
    if(controller)return controller;
    controllerFlight??=import('./group-voice.js').then(async({mountGroupVoice})=>{
      const startWindowShare=window.arcadeCallWindowAvailable
        ?(await import('./window-share.js').catch(()=>null))?.startWindowShare:undefined;
      controller=mountGroupVoice({api,account,startWindowShare,onChange:next=>{
        state=next;
        if(state.phase==='idle'&&!joining){
          active=undefined;
          discoveredFor=undefined;
        }
        paint();
      }});
      return controller;
    }).finally(()=>{controllerFlight=undefined;});
    return controllerFlight;
  }
  join.addEventListener('click',async()=>{
    const current=scope(),viewer=account();
    if(joining||active||!current||!viewer||key(current)!==discoveredFor)return;
    if(privateCallBusy()){message='请先结束好友通话，再加入群语音。';paint();return;}
    const pending={...current,viewer,identity:key(current)};
    joining=true;message='';paint();
    try{
      const client=await getController();
      if(viewer!==account()||pending.identity!==key(scope())||privateCallBusy())return;
      active=pending;
      if(!await client.join(current.id,current.revision)&&active===pending)active=undefined;
    }catch{
      if(viewer===account())message='暂时无法加入群语音，请重试。';
      if(active===pending)active=undefined;
    }finally{
      joining=false;paint();
    }
  });
  leave.addEventListener('click',async()=>{
    await controller?.leave();
    active=undefined;
    discoveredFor=undefined;
    paint();
    void discover();
  });
  shareWindow.addEventListener('click',()=>void controller?.toggleWindowShare());
  camera.addEventListener('click',()=>{
    if(state.phase==='active'&&!state.cameraPending)void controller?.setCameraEnabled(!state.cameraEnabled);
  });
  microphone.addEventListener('change',()=>void controller?.chooseMicrophone(microphone.value));
  mute.addEventListener('click',()=>controller?.setMuted(!state.muted));
  resume.addEventListener('click',()=>controller?.resumeAudio());
  back.addEventListener('click',()=>{if(active)void openChat(active.id);});
  function refresh(){
    if(active&&state.phase==='idle'&&!joining)active=undefined;
    paint();
    if(!document.hidden)void discover();
  }
  function reset(){
    controller?.reset();
    active=discovery=discoveredFor=inFlight=undefined;
    message='';
    paint();
  }
  setInterval(()=>{if(!document.hidden)void discover();},1500);
  return {refresh,reset,isBusy:()=>joining||state.phase!=='idle'};
}
