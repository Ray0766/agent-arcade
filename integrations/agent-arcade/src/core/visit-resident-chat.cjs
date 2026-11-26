'use strict';

const residentPattern=/^bh_[a-f0-9]{21}$/u;
const chatPattern=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u;

// The game can name one public resident. Only this host owns both sessions.
function installVisitResidentChat({wc,page,current,friend,planet,origin,socialOrigin,world,friends,onOpen}){
  const frame=wc.mainFrame;
  let departed=false,busy=false;
  wc.on('did-start-navigation',(_event,_url,_inPlace,main)=>{if(main)departed=true;});
  const valid=()=>!departed&&current()&&!wc.isDestroyed()&&wc.mainFrame===frame&&frame.url===page;
  const {account,number}=friend;
  const destination=friend.invitation===undefined?'friend-planet?number='+encodeURIComponent(number):
    'conversations/'+encodeURIComponent(friend.chat)+'/planet-invite/'+encodeURIComponent(friend.invitation);
  async function read(session,url,body){
    const headers=session===friends?{'X-Social-Account':account}:{};
    if(body)Object.assign(headers,{Origin:socialOrigin,'Content-Type':'application/json'});
    const res=await session.fetch(url,{credentials:'include',cache:'no-store',redirect:'error',
      signal:AbortSignal.timeout(7000),headers,...(body&&{method:'POST',body:JSON.stringify(body)})});
    if(!res.ok)throw Error('unavailable');
    return res.json();
  }
  const service=(route,body)=>read(friends,socialOrigin+'/api/v1/'+route,body);
  async function allowed(id){
    const [dest,visit]=await Promise.all([service(destination),read(world,origin+'/api/planets/'+planet+'/residents')]);
    return valid()&&dest.account===account&&dest.number===number&&dest.worldOrigin===origin&&dest.planetId===planet&&
      visit.friendVisitAllowed===true&&!visit.visitClosed&&!visit.visitReopen&&
      Array.isArray(visit.residents)&&visit.residents.filter(row=>row.id===id).length===1;
  }
  wc.ipc.handle('arcade:openVisitResidentChat',async(event,id)=>{
    if(busy||!valid()||event.sender!==wc||event.senderFrame!==frame||typeof id!=='string'||!residentPattern.test(id))return {ok:false};
    busy=true;
    try{
      if(!await allowed(id))return {ok:false};
      const {conversation}=await service('ai-contacts/start',{expectedAccount:account,number:id});
      if(!valid()||conversation?.type!=='direct'||!chatPattern.test(conversation.id))return {ok:false};
      // Both gates may change while the original conversation is being resolved.
      const [visit,directory]=await Promise.all([allowed(id),service('ai-contacts')]);
      if(!visit||!valid()||directory.directoryStatus!=='ready')return {ok:false};
      const matches=directory.contacts.filter(r=>r.source==='bothouse'&&r.configured&&(r.number===id||r.legacyNumber===id));
      if(matches.length!==1)return {ok:false};
      const role=matches[0],members=conversation.members;
      if(!Array.isArray(members)||members.length!==2||!members.some(m=>m.kind==='human'&&m.number===account)||
          !members.some(m=>m.kind==='ai'&&(m.number===role.number||m.number===role.legacyNumber)))return {ok:false};
      departed=true;
      onOpen({account,id:conversation.id});
      return {ok:true};
    }catch{return {ok:false};}
    finally{busy=false;}
  });
}
module.exports={installVisitResidentChat};
