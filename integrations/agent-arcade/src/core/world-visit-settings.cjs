'use strict';

const accountNumber=/^[a-z0-9_]{4,24}$/u;
const modes=new Set(['closed','all','selected']);

function validAudience(state,account){
  return state?.account===account&&modes.has(state.mode)&&typeof state.revision==='string'&&
    Array.isArray(state.friends)&&state.friends.every(friend=>friend&&typeof friend.number==='string'&&
      accountNumber.test(friend.number)&&typeof friend.displayName==='string')&&
    Array.isArray(state.selectedNumbers)&&state.selectedNumbers.every(number=>typeof number==='string'&&accountNumber.test(number));
}

function worldVisitSettings({session,socialOrigin,worldOrigin,account,current,post}){
  const endpoint=socialOrigin+'/api/v1/planet-visits';
  return async(action,change)=>{
    if(!current())return {state:'closed'};
    const inviting=action==='visits-invite';
    const reading=action==='visits-status'||inviting;
    const number=change?.number;
    if(inviting&&(typeof number!=='string'||!accountNumber.test(number)))return {state:'invalid'};
    const mode=change?.mode,revision=change?.revision,selectedNumbers=change?.selectedNumbers;
    if(!reading&&(!modes.has(mode)||typeof revision!=='string'||!Array.isArray(selectedNumbers)||
      selectedNumbers.some(number=>typeof number!=='string'||!accountNumber.test(number))||
      new Set(selectedNumbers).size!==selectedNumbers.length||mode!=='selected'&&selectedNumbers.length))
      return {state:'invalid'};
    try{
      const response=reading?await session.fetch(endpoint+'?audience=1',{
        headers:{'X-Social-Account':account},credentials:'include',redirect:'error',cache:'no-store',
        signal:AbortSignal.timeout(7000),
      }):await post(session,endpoint,{expectedAccount:account,worldOrigin,mode,revision,selectedNumbers});
      if(!current())return {state:'closed'};
      const data=await response.json();
      if(!current())return {state:'closed'};
      if(!response.ok){
        if(response.status===401||data.error?.code==='planet_session'&&reading)return {state:'login'};
        if(data.error?.code==='planet_home')return {state:'home'};
        if(response.status===409)return {state:'changed'};
        if(response.status===403)return {state:'invalid'};
        return {state:'unavailable'};
      }
      if(!validAudience(data,account))return {state:'unavailable'};
      const {friends}=data;
      if(inviting){
        const allowed=friends.some(friend=>friend.number===number)&&
          (data.mode==='all'||data.mode==='selected'&&data.selectedNumbers.includes(number));
        return allowed?{state:'ready',invite:{account,number,worldOrigin}}:{state:'changed'};
      }
      return {state:'ready',account,mode:data.mode,revision:data.revision,
        friends:friends.map(({number,displayName})=>({number,displayName})),selectedNumbers:data.selectedNumbers};
    }catch{return {state:current()?'unavailable':'closed'};}
  };
}

module.exports={worldVisitSettings};
