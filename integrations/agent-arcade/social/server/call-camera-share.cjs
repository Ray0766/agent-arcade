'use strict';
const {randomUUID}=require('node:crypto');
const {fail}=require('./store.cjs');

function ready(call){
  return call.kind==='audio' && call.sharerCapable && call.viewerCapable && call.offer && call.answer;
}
function changed(){fail(409,'call_share_changed','画面邀请已变化，请重新查看');}

function validSignal(sdp,direction){
  if(typeof sdp!=='string'||sdp.length>60000)return false;
  const lines=sdp.split(/\r\n|[\r\n]/u);
  if(lines[0]!=='v=0')return false;
  const media=[];
  for(const line of lines){
    if(line.startsWith('m=')){
      const [kind,port]=line.slice(2).split(' ');
      if(!['audio','video'].includes(kind)||media.some(m=>m.kind===kind))return false;
      if(kind==='video'&&!/^[1-9]\d*$/u.test(port))return false;
      media.push({kind,directions:[]});
    }else if(/^a=(?:inactive|sendonly|recvonly|sendrecv)$/u.test(line)&&media.length){
      media.at(-1).directions.push(line.slice(2));
    }
  }
  const video=media.find(m=>m.kind==='video');
  return video?.directions.length===1 && video.directions[0]===direction;
}

function updateShare(call,account,body){
  if(!ready(call))changed();
  const share=call.share;
  if(body.action==='share-invite'){
    if(share?.sharer===account && share.startRevision===body.revision)return;
    if(share||body.revision!==call.shareRevision)changed();
    call.share={id:randomUUID(),sharer:account,startRevision:call.shareRevision,state:'invited'};
    call.shareRevision++;
    return;
  }
  if(!share && body.action==='share-stop' && call.lastShareId && body.shareId===call.lastShareId)return;
  if(!share||body.shareId!==share.id)changed();
  const presenting=account===share.sharer;
  if(body.action==='share-stop'){
    call.lastShareId=share.id;
    call.share=null;
    call.shareRevision++;
  }else if(body.action==='share-accept'){
    if(presenting)changed();
    if(share.state==='invited'){share.state='accepted';call.shareRevision++;}
  }else{
    const field=presenting?'offer':'answer';
    if(share.state!=='accepted'||(!presenting&&!share.offer)||
        !validSignal(body.sdp,presenting?'sendonly':'recvonly')||
        (share[field]&&share[field]!==body.sdp))changed();
    share[field]=body.sdp;
  }
}

function projectShare(call,account){
  if(!ready(call))return {};
  const share=call.share;
  const remote=share && (share.sharer===account?share.answer:share.offer);
  return {canShareCamera:true,cameraShareRevision:call.shareRevision,cameraShare:share?
    {id:share.id,sharer:share.sharer,state:share.state,...(remote&&{remote})}:null};
}
module.exports={updateShare,projectShare};
