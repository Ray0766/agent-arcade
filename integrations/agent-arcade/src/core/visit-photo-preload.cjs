'use strict';

const {contextBridge,ipcRenderer}=require('electron');
const target=process.argv.find(arg=>arg.startsWith('--arcade-photo-page='))?.slice('--arcade-photo-page='.length);
if(process.isMainFrame&&location.href===target){
  if(process.argv.includes('--arcade-photo-return')){
    contextBridge.exposeInMainWorld('arcadeVisitResident',{
      async openChat(residentId){
        if(typeof residentId!=='string'||!/^bh_[a-f0-9]{21}$/u.test(residentId))return {ok:false};
        try{return await ipcRenderer.invoke('arcade:openVisitResidentChat',residentId);}
        catch{return {ok:false};}
      },
    });
  }
  let click,sequence=0;
  // Capture the actual button dispatch before PhotoMode starts its async render.
  // eventPhase resets to NONE when dispatch has finished (also for keyboard clicks).
  window.addEventListener('click',event=>{
    click=undefined;
    const button=event.target?.closest?.('#photo-mode:not([hidden]) button#photo-save:enabled');
    if(event.isTrusted && event.button===0 && button?.getClientRects().length &&
        document.visibilityState==='visible' && location.href===target){
      ++sequence;
      const root=button.closest('#photo-mode');
      if(process.argv.includes('--arcade-greenhouse-shutter') &&
          ['温室门前合影','Greenhouse doorway photo'].includes(root?.getAttribute('aria-label'))){
        // This click requests a private native exposure. The page supplies no pixels.
        event.preventDefault();
        event.stopImmediatePropagation();
        const status=root.querySelector('#photo-status');
        if(status)status.textContent='正在准备本次温室合影…';
        void ipcRenderer.invoke('arcade:captureGreenhousePhoto').then(result=>{
          if(status)status.textContent=result?.ok?'温室合影已保存':result?.reason==='cancelled'?'已取消保存':
            result?.reason==='expired'?'此次合影许可已结束':'桌面应用未能保存照片';
        },()=>{if(status)status.textContent='桌面应用未能保存照片';});
        return;
      }
      click=event;
    }
  },true);
  window.addEventListener('pagehide',()=>{click=undefined;++sequence;});
  const bridge={
    prepareSave(){
      if(!click?.eventPhase || location.href!==target)return;
      click=undefined;
      const granted=sequence,deadline=performance.now()+60000;
      let used=false;
      return async bytes=>{
        if(used || granted!==sequence || performance.now()>deadline || location.href!==target ||
           document.visibilityState!=='visible')return {ok:false,reason:'expired'};
        used=true;
        if(!(bytes instanceof ArrayBuffer)||!bytes.byteLength)return {ok:false,reason:'invalid_image'};
        if(bytes.byteLength>8*1024*1024)return {ok:false,reason:'too_large'};
        try{return await ipcRenderer.invoke('arcade:saveWorldPhoto',bytes);}
        catch{return {ok:false,reason:'unavailable'};}
      };
    },
  };
  if(process.argv.includes('--arcade-photo-return')){
    bridge.bringBack=async bytes=>{
      if(!(bytes instanceof ArrayBuffer)||!bytes.byteLength)return {ok:false,reason:'invalid_image'};
      if(bytes.byteLength>4194304)return {ok:false,reason:'too_large'};
      try{return await ipcRenderer.invoke('arcade:bringBackVisitPhoto',bytes);}
      catch{return {ok:false,reason:'unavailable'};}
    };
  }
  contextBridge.exposeInMainWorld('arcadeVisitPhoto',bridge);
}
