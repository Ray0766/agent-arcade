'use strict';

const {randomUUID}=require('node:crypto');
const {fail,string}=require('./store.cjs');

function groupAnnouncement(store,account,id,method,body){
  const group=store.group(account,id);
  const read=()=>store.one(`SELECT a.body AS text,a.updated AS updatedAt,a.revision,u.name AS author
    FROM group_announcements a JOIN users u ON u.number=a.author WHERE a.chat=?`,id)??null;
  const canManage=group.owner===account;
  const view=announcement=>{
    const state={announcement,canManage};
    if(!announcement)return state;
    if(canManage){
      const {pending}=store.one(`SELECT count(*) AS pending FROM members m
        JOIN users u ON u.number=m.account AND u.kind='human'
        LEFT JOIN group_announcement_acknowledgments a
          ON a.chat=m.chat AND a.account=m.account AND a.revision=?
        WHERE m.chat=? AND m.account<>? AND a.account IS NULL`,announcement.revision,id,account);
      return {...state,pending};
    }
    return {...state,membershipRevision:group.membershipRevision,acknowledged:Boolean(store.one(
      'SELECT 1 FROM group_announcement_acknowledgments WHERE chat=? AND account=? AND revision=?',
      id,account,announcement.revision))};
  };
  const current=read();
  if(method==='GET')return view(current);
  const acknowledging=body.action==='acknowledge';
  if(!acknowledging&&!canManage)fail(403,'group_owner','只有群主可以管理群公告');
  if(body.expectedAccount!==account)fail(409,'account_changed','账号已切换，请重新打开群公告');
  if(body.revision!==(current?.revision??null)||acknowledging&&!current)
    fail(409,'group_announcement_changed','公告已更新，请重新查看');
  if(acknowledging){
    if(canManage||store.user(account).kind!=='human')
      fail(403,'group_announcement_member','只有群成员需要确认公告');
    if(body.membershipRevision!==group.membershipRevision)
      fail(409,'group_announcement_membership','群成员身份已变更，请重新打开公告');
    store.run(`INSERT OR IGNORE INTO group_announcement_acknowledgments (chat,account,revision)
      VALUES(?,?,?)`,id,account,current.revision);
    return view(current);
  }
  if(body.action==='withdraw'){
    store.run('DELETE FROM group_announcements WHERE chat=?',id);
  }else{
    if(body.action!=='save')fail(400,'group_announcement_action','请选择公告操作');
    const text=string(body.text,1000,'群公告');
    store.run('DELETE FROM group_announcement_acknowledgments WHERE chat=?',id);
    store.run(`INSERT INTO group_announcements(chat,author,body,updated,revision) VALUES(?,?,?,?,?)
      ON CONFLICT(chat) DO UPDATE SET author=excluded.author,body=excluded.body,
      updated=excluded.updated,revision=excluded.revision`,id,account,text,new Date().toISOString(),randomUUID());
  }
  return {...view(read()),conversation:store.conversation(account,id)};
}

module.exports={groupAnnouncement};
