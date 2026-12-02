'use strict';

const {randomUUID}=require('node:crypto');
const {fail,string}=require('./store.cjs');

function groupAnnouncement(store,account,id,method,body){
  const group=store.group(account,id);
  const read=()=>store.one(`SELECT a.body AS text,a.updated AS updatedAt,a.revision,u.name AS author
    FROM group_announcements a JOIN users u ON u.number=a.author WHERE a.chat=?`,id)??null;
  const canManage=group.owner===account;
  const current=read();
  if(method==='GET')return {announcement:current,canManage};
  if(!canManage)fail(403,'group_owner','只有群主可以管理群公告');
  if(body.expectedAccount!==account)fail(409,'account_changed','账号已切换，请重新打开群公告');
  if(body.revision!==(current?.revision??null))
    fail(409,'group_announcement_changed','公告已更新，请重新打开后再编辑');
  if(body.action==='withdraw'){
    store.run('DELETE FROM group_announcements WHERE chat=?',id);
  }else{
    if(body.action!=='save')fail(400,'group_announcement_action','请选择公告操作');
    if(body.sourcePollMessageId!==undefined){
      if(body.membershipRevision!==group.membershipRevision)
        fail(409,'group_announcement_membership','群成员身份已变更，请重新打开公告');
      const source=body.sourcePollMessageId;
      if(!Number.isSafeInteger(source)||source<1||!store.pollSummaries(account,id,[source])[source]?.closed)
        fail(404,'unknown_poll','这条投票尚未结束或已不可查看');
    }
    const text=string(body.text,1000,'群公告');
    store.run(`INSERT INTO group_announcements(chat,author,body,updated,revision) VALUES(?,?,?,?,?)
      ON CONFLICT(chat) DO UPDATE SET author=excluded.author,body=excluded.body,
      updated=excluded.updated,revision=excluded.revision`,id,account,text,new Date().toISOString(),randomUUID());
  }
  return {announcement:read(),canManage,conversation:store.conversation(account,id)};
}

module.exports={groupAnnouncement};
