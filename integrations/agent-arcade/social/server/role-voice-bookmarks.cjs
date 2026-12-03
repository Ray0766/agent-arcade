'use strict';

const {fail}=require('./store.cjs');

function source(store,account,chat,id){
  return store.one('SELECT role,scope,received FROM received_private_role_voices WHERE account=? AND chat=? AND message=?',account,chat,id);
}

async function sourceGrant(store,directory,account,chat,id){
  const before=source(store,account,chat,id);
  if(!before){
    const protectedVoice=store.one(`SELECT 1 FROM messages m JOIN chats c ON c.id=m.chat AND c.type='direct'
      JOIN users u ON u.number=m.sender AND u.kind='ai' JOIN message_voices v ON v.message=m.id
      WHERE m.chat=? AND m.id=? AND m.sender GLOB 'bh_*'`,chat,id);
    if(protectedVoice)fail(404,'unknown_voice','这条语音已无法播放');
    return null;
  }
  const role=await directory?.resolveMember(account,before.role);
  const after=source(store,account,chat,id);
  if(!role?.configured||after?.role!==before.role||after.scope!==before.scope)
    fail(404,'unknown_voice','这条语音已无法播放');
  return after;
}

async function visibleBookmarks(store,directory,account){
  const entries=()=>store.all(`SELECT b.id,v.role,s.scope FROM role_voice_bookmark_scopes s
    JOIN message_bookmarks b ON b.id=s.bookmark JOIN received_private_role_voices v ON v.message=b.message
    AND v.account=b.account AND v.scope=s.scope AND v.received=1 WHERE b.account=?`,account);
  const initial=entries();
  if(!initial.length||!directory)return [];
  const allowed=new Set();
  const {contacts}=await directory.list(account,undefined,{readOnly:true});
  for(const contact of contacts)if(contact.configured){
    allowed.add(contact.number);
    if(contact.legacyNumber)allowed.add(contact.legacyNumber);
  }
  const previous=new Map(initial.map(row=>[row.id,row.scope]));
  return entries().filter(row=>allowed.has(row.role)&&previous.get(row.id)===row.scope).map(row=>row.id);
}

module.exports={sourceGrant,visibleBookmarks};
