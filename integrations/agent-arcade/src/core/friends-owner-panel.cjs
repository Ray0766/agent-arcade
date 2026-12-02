'use strict';

const fs=require('node:fs');
const path=require('node:path');
const {spawn}=require('node:child_process');

// Paths belong to the operator's launch environment. No renderer supplies a path or command.
function ownerPanelFiles(origin,env=process.env){
  const localFile=file=>typeof file==='string'&&/^[a-z]:[\\/]/i.test(file)&&fs.statSync(file,{throwIfNoEntry:false})?.isFile();
  if(!localFile(env.SOCIAL_DB)||!localFile(env.SOCIAL_BOTHOUSE_CONNECTION))return;
  const serviceOrigin=env.SOCIAL_PUBLIC_ORIGIN||'http://'+(env.SOCIAL_HOST||'127.0.0.1')+':'+(env.SOCIAL_PORT||'8787');
  if(serviceOrigin.replace(/\/$/,'')!==origin)return;
  const root=env.SOCIAL_OPERATOR_ROOT||path.resolve(__dirname,'../..');
  if(!/^[a-z]:[\\/]/i.test(root))return;
  const script=path.join(root,'social/server/bothouse/owner-share.py');
  if(localFile(script)&&localFile(path.join(path.dirname(script),'pair.cjs')))return {script};
}

function hostRolePanel(origin,onError){
  let running;
  return action=>{
    const files=ownerPanelFiles(origin);
    if(action==='available')return !!files;
    if(action!=='open'||!files||running)return false;
    running=spawn(process.env.SOCIAL_BOTHOUSE_PYTHON||'python',['-I','-B','-X','utf8',files.script],
      {windowsHide:true,stdio:'ignore'});
    running.once('error',()=>onError());
    running.once('close',code=>{running=undefined;if(code>0)onError();});
    return true;
  };
}
module.exports={hostRolePanel,ownerPanelFiles};
