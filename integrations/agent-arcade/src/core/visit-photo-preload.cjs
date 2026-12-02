'use strict';

const {contextBridge,ipcRenderer}=require('electron');
const target=process.argv.find(arg=>arg.startsWith('--arcade-photo-page='))?.slice('--arcade-photo-page='.length);
if(process.isMainFrame&&location.href===target){
  contextBridge.exposeInMainWorld('arcadeVisitResident',{
    async openChat(residentId){
      if(typeof residentId!=='string'||!/^bh_[a-f0-9]{21}$/u.test(residentId))return {ok:false};
      try{return await ipcRenderer.invoke('arcade:openVisitResidentChat',residentId);}
      catch{return {ok:false};}
    },
  });
  contextBridge.exposeInMainWorld('arcadeVisitPhoto',{
    async bringBack(bytes){
      if(!(bytes instanceof ArrayBuffer)||!bytes.byteLength)return {ok:false,reason:'invalid_image'};
      if(bytes.byteLength>4194304)return {ok:false,reason:'too_large'};
      try{return await ipcRenderer.invoke('arcade:bringBackVisitPhoto',bytes);}
      catch{return {ok:false,reason:'unavailable'};}
    },
  });
}
