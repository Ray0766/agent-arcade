'use strict';

const {fail}=require('./store.cjs');

const ttl=3600;
function createDirectTyping(store){
  const writers=new Map();
  const sweep=setInterval(()=>{
    const now=Date.now();
    for(const [account,entry] of writers)if(entry.until<=now)writers.delete(account);
  },ttl).unref();

  function scope(account,id){
    const chat=store.access(account,id);
    const peer=chat.first_user===account?chat.second_user:chat.first_user;
    if(chat.type!=='direct'||chat.friendRemoved||!peer||
      store.user(account).kind!=='human'||store.user(peer).kind!=='human')
      fail(403,'typing_unavailable','仅当前真人好友私聊可显示输入状态');
    return {peer,revision:chat.membershipRevision,peerRevision:store.access(peer,id).membershipRevision};
  }
  function handle(account,id,session,body){
    const {peer,revision,peerRevision}=scope(account,id);
    if(body===undefined){
      const entry=writers.get(peer);
      if(!entry||entry.chat!==id)return {typingForMs:0};
      const now=Date.now(),remaining=entry.until-now;
      if(remaining<=0||entry.revision!==peerRevision||entry.peerRevision!==revision||
        !store.one('SELECT 1 FROM sessions WHERE account=? AND digest=? AND expires>?',peer,entry.session,now)){
        writers.delete(peer);
        return {typingForMs:0};
      }
      return {typingForMs:remaining};
    }
    if(!body||typeof body.active!=='boolean'||typeof body.writer!=='string'||!/^[a-f0-9]{32}$/u.test(body.writer)||
      Object.keys(body).some(key=>!['active','writer','membershipRevision'].includes(key)))
      fail(400,'typing_invalid','输入状态格式无效');
    if(body.membershipRevision!==revision)fail(409,'typing_session','本人或好友身份已变化');
    if(body.active)writers.set(account,{chat:id,writer:body.writer,session,revision,peerRevision,until:Date.now()+ttl});
    else{
      const old=writers.get(account);
      if(old?.chat===id&&old.session===session&&old.writer===body.writer)writers.delete(account);
    }
    return {ok:true};
  }
  return {handle,clear(account,id){if(writers.get(account)?.chat===id)writers.delete(account);},close(){clearInterval(sweep);writers.clear();}};
}
module.exports={createDirectTyping};
