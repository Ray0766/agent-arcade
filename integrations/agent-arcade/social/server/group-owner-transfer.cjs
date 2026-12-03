'use strict';
const {fail}=require('./store.cjs');

function changed(){
  fail(409,'transfer_changed','交接或群成员已变化，请重新打开成员页核对');
}

function groupOwnerTransfer(store,account,id,method,body,params){
  const group=store.group(account,id);
  const read=method==='GET';
  if((read?params.get('account'):body.expectedAccount)!==account ||
     (read?params.get('membershipRevision'):body.membershipRevision)!==group.membershipRevision)
    fail(409,'transfer_session','账号或群成员身份已变化，请重新打开成员页');
  const members=store.all(`SELECT u.number,u.name AS displayName,
    COALESCE(r.revision,m.chat||'/'||m.account) AS membershipRevision
    FROM members m JOIN users u ON u.number=m.account
    LEFT JOIN conversation_membership_revisions r ON r.chat=m.chat AND r.account=m.account
    WHERE m.chat=? AND u.kind='human' ORDER BY u.name,u.number`,id);
  const byNumber=new Map(members.map(person=>[person.number,person]));
  if(!byNumber.has(account))fail(403,'transfer_actor','仅真人群成员可办理交接');
  let owner=group.owner;
  const latest=()=>store.one('SELECT * FROM group_owner_transfers WHERE chat=? ORDER BY id DESC LIMIT 1',id);
  const revision=row=>row?row.id+':'+row.state:'0';
  const valid=row=>row?.state==='pending' && owner===row.proposer &&
    byNumber.get(row.proposer)?.membershipRevision===row.proposer_revision &&
    byNumber.get(row.recipient)?.membershipRevision===row.recipient_revision;
  const person=number=>({number,displayName:byNumber.get(number).displayName});
  function view(){
    const row=latest();
    const offer=valid(row)&&(account===row.proposer||account===row.recipient)
      ?{id:row.id,from:person(row.proposer),to:person(row.recipient)}:null;
    return {owner,revision:account===owner?revision(row):'0',
      candidates:account===owner?members.filter(m=>m.number!==owner):[],offer};
  }
  if(read)return view();
  // HTTP dispatch wraps the entire write, including both membership checks, in BEGIN IMMEDIATE.
  if(body.action==='offer'){
    if(typeof body.clientId!=='string'||!/^[A-Za-z0-9_-]{8,100}$/.test(body.clientId))
      fail(400,'client_id','请重新发起交接');
    const prior=store.one('SELECT * FROM group_owner_transfers WHERE proposer=? AND nonce=?',account,body.clientId);
    if(prior){
      if(prior.chat!==id||prior.recipient!==body.target||prior.recipient_revision!==body.targetRevision||
         prior.proposer_revision!==group.membershipRevision||prior.initial_revision!==body.revision)
        fail(409,'message_conflict','请求号已用于另一份交接');
      return view();
    }
    if(owner!==account)fail(403,'group_owner','只有现群主可以发起交接');
    const row=latest(),target=byNumber.get(body.target);
    if(!target||target.number===account||target.membershipRevision!==body.targetRevision||
       revision(row)!==body.revision||valid(row))changed();
    store.run(`INSERT INTO group_owner_transfers
      (chat,proposer,recipient,proposer_revision,recipient_revision,initial_revision,nonce,state)
      VALUES(?,?,?,?,?,?,?,'pending')`,id,account,target.number,group.membershipRevision,
      target.membershipRevision,body.revision,body.clientId);
    return view();
  }

  const states=new Map([['accept','accepted'],['decline','declined'],['cancel','cancelled']]);
  const state=states.get(body.action);
  if(!state||!Number.isSafeInteger(body.offerId)||body.offerId<1)
    fail(400,'transfer_action','请选择有效的交接操作');
  const row=store.one('SELECT * FROM group_owner_transfers WHERE id=? AND chat=?',body.offerId,id);
  const actor=body.action==='cancel'?'proposer':'recipient';
  if(!row||row[actor]!==account)fail(403,'transfer_actor','此操作只供指定的交接双方办理');
  if(row[actor+'_revision']!==group.membershipRevision)changed();
  if(row.state===state)return view();
  if(!valid(row)||latest()?.id!==row.id)changed();
  if(body.action==='accept'){
    store.run('UPDATE chats SET owner=? WHERE id=? AND owner=?',account,id,owner);
    owner=account;
  }
  store.run('UPDATE group_owner_transfers SET state=? WHERE id=?',state,row.id);
  return view();
}

module.exports={groupOwnerTransfer};
