'use strict';
const {randomUUID,createHash}=require('node:crypto');
const {fail}=require('../store.cjs');
const {assignmentLead}=require('./text-delivery.cjs');
const returnedMessageJoin=`JOIN messages result ON result.chat=w.chat AND result.sender=w.ai
  AND result.nonce='work_'||w.request||'_'||w.attempt||'_returned'
  AND result.removed=0 AND result.id>w.prompt`;

// Only addressed imperatives qualify. In groups the renderer sends the selected account
// separately from the text. Never infer a recipient by scanning a display name.
function isAssignment(text){
  if(assignmentLead.test(text.trim()))return true;
  return /^(?:(?:请(?:你)?|麻烦(?:你)?|帮我|请帮我)?(?:把|将)[^？?]{1,160}(?:整理(?:成|好)?|分(?:好)?类|分组|汇总|列成|归纳|排序)|(?:请(?:你)?|麻烦(?:你)?|帮我|请帮我)(?:翻译|总结|概括|改写|润色|提取|排序|整理|归类|汇总|分组|起草|拟一份|制作|编写|写一份|列出)\S)/u.test(text.trim()) &&
    !/[？?]\s*$/u.test(text);
}

function createWorkOrders(store,receiver){
  let timer,closed=false;
  const active=new Set();
  function roleScope(human,chat,ai,identity){
    const member=store.access(human,chat);
    const role=store.one('SELECT revision FROM conversation_membership_revisions WHERE chat=? AND account=?',chat,ai);
    if(!role||!identity)return;
    const link=store.one('SELECT revision FROM bothouse_links WHERE account=?',human);
    const binding=link?[identity,link.revision]:[identity];
    if(member.type==='direct'){
      const grant=store.directAiConsent(human,chat);
      if(grant&&(grant.ai!==ai||!grant.enabled))return;
      return JSON.stringify([member.membershipRevision,role.revision,grant?.revision??null,...binding]);
    }
    const grant=store.one('SELECT revision FROM ai_group_role_consents WHERE chat=? AND human=? AND ai=?',chat,human,ai);
    // Legacy group roles have an explicit per-member grant. Directory roles are
    // already scoped to the authenticated sender by resolveMember(human, ai).
    if(!grant&&store.one('SELECT 1 FROM ai_group_roles WHERE chat=? AND ai=?',chat,ai))return;
    return JSON.stringify([member.membershipRevision,role.revision,grant?.revision??null,...binding]);
  }
  const retryPattern=/^重试任务\s*[#＃]\s*([1-9]\d{0,14})[。！!]?$/u;
  async function sharedDirectAvailable(account,chat){
    const member=store.access(account,chat);
    if(member.type!=='direct'||member.friendRemoved||!receiver?.available)return {available:false};
    const number=member.first_user===account?member.second_user:member.first_user;
    if(!/^bh_[a-f0-9]{21}$/u.test(number)||store.user(number).kind!=='ai')return {available:false};
    try{
      const original=roleScope(account,chat,number,number);
      if(!original)return {available:false};
      const project=await receiver.identity(account,number);
      if(!project||!await receiver.available({account,number,project,chat,direct:true}))return {available:false};
      if(await receiver.identity(account,number)!==project||roleScope(account,chat,number,number)!==original)
        return {available:false};
      const stableNumber=store.one('SELECT native FROM bothouse_native_numbers WHERE legacy=?',number)?.native??number;
      return {available:true,number,stableNumber};
    }catch{return {available:false};}
  }
  async function prepare(account,chat,body){
    if(typeof body.text!=='string'||(!retryPattern.test(body.text.trim())&&!isAssignment(body.text)))return;
    const member=store.access(account,chat);
    const ai=member.type==='direct'?(member.first_user===account?member.second_user:member.first_user):body.mentionAccount;
    if(!ai||typeof ai!=='string'||!store.one("SELECT 1 FROM members JOIN users ON number=account WHERE chat=? AND account=? AND kind='ai'",chat,ai))return;
    // A transport replay needs only the original receipt. Store.send checks the immutable payload.
    if(store.one('SELECT 1 FROM messages WHERE chat=? AND sender=? AND nonce=?',chat,account,body.clientId))return;
    const original=roleScope(account,chat,ai,ai);
    let identity;
    try{identity=await receiver?.identity(account,ai);}catch{fail(503,'task_unavailable','Bothouse 任务接收端暂时离线');}
    if(!identity)fail(503,'task_unavailable','这位 AI 的 Bothouse 任务接收端尚未连接');
    return {ai,identity,original};
  }
  function stage(account,m,body,prepared){
    if(!prepared)return false;
    const {ai,identity,original}=prepared,chat=m.conversationId;
    const retryText=retryPattern.exec(m.text.trim());
    const scope=roleScope(account,chat,ai,identity);
    if(!scope||roleScope(account,chat,ai,ai)!==original)
      fail(403,'task_scope','请先在这个会话确认这位 AI 的授权');
    const member=store.access(account,chat);
    const direct=member.type==='direct'&&store.directAiConsent(account,chat);
    if(direct&&direct.revision!==body.aiConsentRevision)
      fail(409,'ai_consent_changed','云聊天设置已变化，请重新确认');
    if(retryText){
      const prior=store.one('SELECT attempt,ai,identity FROM bothouse_work_orders WHERE prompt=? AND chat=? AND human=?',
        Number(retryText[1]),chat,account);
      if(!prior||prior.ai!==ai||prior.identity!==identity)fail(404,'unknown_task','没有可重试的任务');
      retry(account,chat,Number(retryText[1]),{expectedAccount:account,attempt:prior.attempt});
      return true;
    }
    if(store.one("SELECT count(*) n FROM bothouse_work_orders WHERE state IN ('queued','accepted','running','waiting_external','waiting_backend') AND human=?",account).n>=16)
      fail(429,'task_busy','已有多条任务在处理，请稍后再派');
    store.run('INSERT INTO bothouse_work_orders(prompt,request,chat,human,ai,scope,identity) VALUES(?,?,?,?,?,?,?)',
      m.id,randomUUID(),chat,account,ai,scope,identity);
    return true;
  }
  function current(job){
    if(closed||store.one('SELECT removed FROM messages WHERE id=?',job.prompt)?.removed!==0)return false;
    try{return roleScope(job.human,job.chat,job.ai,job.identity)===job.scope;}catch(error){if(error.status===404)return false;throw error;}
  }
  function save(job,state,text,boardId){
    const changed=store.run(`UPDATE bothouse_work_orders SET state=?,board_id=coalesce(?,board_id),next_check=?
      WHERE prompt=? AND request=? AND attempt=? AND state=?`,
      state,boardId??null,Date.now()+(state.startsWith('waiting_')?8000:3000),job.prompt,job.request,job.attempt,job.state);
    if(!changed.changes)return;
    if(state==='returned')store.run("UPDATE bothouse_task_claims SET state='returned' WHERE prompt=? AND attempt=? AND state='verified'",job.prompt,job.attempt);
    if(state==='cancelled')store.run("UPDATE bothouse_task_claims SET state='cancelled',result=NULL WHERE prompt=? AND attempt=? AND state IN ('verified','running')",job.prompt,job.attempt);
    if(text)store.send(job.ai,job.chat,{clientId:'work_'+job.request+'_'+job.attempt+'_'+state,
      text:'任务 #'+job.prompt+' · '+text});
    return true;
  }
  function cancel(job){
    receiver.cancel?.(job.request,job);
    store.transaction(()=>save(job,'cancelled'));
  }
  async function advance(job){
    if(!current(job)){if(!closed)cancel(job);return;}
    let receipt;
    try{
      if(await receiver.identity(job.human,job.ai)!==job.identity||!current(job)){
        if(!closed)cancel(job);
        return;
      }
      job.direct=store.access(job.human,job.chat).type==='direct';
      receipt=await receiver.step(job.state==='queued'?(job.attempt>0?'retry':'submit'):'status',job,
        store.one('SELECT body FROM messages WHERE id=?',job.prompt).body,()=>current(job));
      if(receipt.key!==job.request||receipt.role!==job.identity||!Number.isSafeInteger(receipt.boardId)||receipt.boardId<=0||
         (job.board_id!==null&&receipt.boardId!==job.board_id)||!['accepted','running','returned','failed','uncertain','waiting_input','waiting_external','waiting_backend'].includes(receipt.state))
        throw Error('invalid receipt');
      if(receipt.state==='returned'&&(typeof receipt.text!=='string'||!receipt.text.trim()||Array.from(receipt.text).length>3000||
         createHash('sha256').update(receipt.text).digest('hex')!==receipt.sha256))throw Error('invalid artifact');
      if(closed)return;
      const identity=await receiver.identity(job.human,job.ai);
      if(closed)return;
      if(identity!==job.identity||!current(job)){cancel(job);return;}
    }catch{
      if(closed)return;
      if(!current(job)){cancel(job);return;}
      if(job.board_id!==null){
        store.run('UPDATE bothouse_work_orders SET next_check=? WHERE prompt=?',Date.now()+3000,job.prompt);
        return;
      }
      store.transaction(()=>save(job,'failed','暂时无法核实任务板回执。请发送「重试任务 #'+job.prompt+'」。'));
      return;
    }
    const label={
      accepted:'已登记到看板',
      waiting_external:'等待执行者接手。这项任务需要在聊天外实际操作。',
      waiting_input:'等待补充材料。请把所需原文或数据和任务一起重新交办。',
      waiting_backend:'等待执行者接手。当前角色没有可用的文字执行接口或受支持的原生执行模式。',
      running:'看板执行者已接手，正在核对交付内容',
      failed:'执行失败。请发送「重试任务 #'+job.prompt+'」。',
      uncertain:'暂时无法核实这项任务是否交回。原任务已保留。',
      returned:'已交回\n'+(receipt.text||'')};
    const saved=store.transaction(()=>{
      if(current(job))return save(job,receipt.state,job.state===receipt.state?null:label[receipt.state],receipt.boardId);
      else save(job,'cancelled');
    });
    if(saved&&receipt.state==='returned')console.info('Bothouse task delivered',job.prompt,job.attempt);
  }
  function poll(){
    if(closed||!receiver||active.size>=4)return;
    for(const job of store.all(`SELECT w.* FROM bothouse_work_orders w WHERE next_check<=? AND
      (w.state IN ('queued','accepted','running','waiting_external','waiting_backend') OR
       (w.state='uncertain' AND EXISTS(SELECT 1 FROM bothouse_task_claims c WHERE
        c.prompt=w.prompt AND c.attempt=w.attempt AND c.state='verified')))
      ORDER BY next_check,prompt LIMIT 8`,Date.now())){
      if(active.has(job.prompt))continue;
      active.add(job.prompt);
      void advance(job).catch(error=>console.error('Social task polling failed',error.code||error.name))
        .finally(()=>active.delete(job.prompt));
      if(active.size===4)break;
    }
  }
  function retry(account,chat,id,body){
    store.access(account,chat);
    const job=store.one('SELECT * FROM bothouse_work_orders WHERE prompt=? AND chat=? AND human=?',id,chat,account);
    if(!job||!current(job)||body.expectedAccount!==account)fail(404,'unknown_task','没有可重试的任务');
    if(job.state==='failed'&&body.attempt===job.attempt)
      store.run("UPDATE bothouse_work_orders SET state='queued',attempt=attempt+1,next_check=0 WHERE prompt=?",id);
    return {task:view(id)};
  }
  async function authorizeAction(account,chat,id,attempt,retrying,mine=false){
    const member=store.access(account,chat);
    const job=store.one('SELECT * FROM bothouse_work_orders WHERE chat=? AND prompt=? AND prompt>?',chat,id,member.since);
    const unavailable=()=>fail(404,'unknown_task','任务已移除或不可访问');
    if(!job||!current(job)||(retrying||mine)&&job.human!==account||mine&&member.friendRemoved)unavailable();
    // The group history floor may change while the directory checks the role binding.
    const viewerScope=roleScope(account,chat,job.ai,job.identity);
    if(!viewerScope)unavailable();
    let identities;
    try{identities=await Promise.all([...new Set([job.human,account])].map(a=>receiver?.identity(a,job.ai)));}
    catch{fail(503,'task_unavailable','暂时无法核对角色授权，请稍后再试');}
    if(identities.some(identity=>identity!==job.identity))unavailable();
    if(!current(job)||roleScope(account,chat,job.ai,job.identity)!==viewerScope||
      mine&&store.access(account,chat).friendRemoved)unavailable();
    if(retrying)return true;
    const result=store.one(`SELECT result.id FROM bothouse_work_orders w ${returnedMessageJoin}
      WHERE w.prompt=? AND w.state='returned' AND w.attempt=?`,id,attempt);
    if(!result)unavailable();
    return result.id;
  }
  async function searchMyReturned(account,params,hiddenRole){
    if(params.get('account')!==account)fail(409,'history_session','账号已切换，请重新打开消息页');
    const query=(params.get('q')??'').trim(),cursor=params.get('before');
    if(Array.from(query).length>100)fail(400,'invalid_text','搜索关键词长度不合要求');
    if(cursor!==null&&(!/^[1-9]\d*$/u.test(cursor)||!Number.isSafeInteger(Number(cursor))))
      fail(400,'cursor','消息位置无效');
    // Scan in bounded pages, then verify each distinct role with the same directory
    // used by the original result action. A cursor follows the last inspected task.
    const limit=20;
    const candidates=store.all(`SELECT w.* FROM bothouse_work_orders w ${returnedMessageJoin}
      JOIN members viewer ON viewer.chat=w.chat AND viewer.account=w.human
      JOIN messages prompt ON prompt.id=w.prompt AND prompt.chat=w.chat AND prompt.sender=w.human
      WHERE w.human=? AND w.state='returned' AND w.ai<>? AND w.prompt<? AND w.prompt>viewer.since AND prompt.removed=0
        AND NOT EXISTS(SELECT 1 FROM removed_friends WHERE chat=w.chat)
        AND (?='' OR instr(lower(prompt.body),lower(?))>0)
      ORDER BY w.prompt DESC LIMIT ?`,account,hiddenRole,cursor===null?Number.MAX_SAFE_INTEGER:Number(cursor),query,query,limit+1);
    const page=candidates.slice(0,limit).filter(current);
    let directoryUnavailable=false;
    const identities=new Map(await Promise.all([...new Set(page.map(job=>job.ai))].map(async ai=>{
      try{return [ai,await receiver?.identity(account,ai)];}
      catch{directoryUnavailable=true;return [ai,undefined];}
    })));
    const results=[];
    for(const job of page){
      if(identities.get(job.ai)!==job.identity||!current(job))continue;
      const hit=store.one(`SELECT prompt.id,prompt.body AS text,w.chat AS chatId,c.type AS chatType,c.title AS chatTitle,
        result.created AS createdAt,role.name AS roleName,w.attempt,result.id AS resultId
        FROM bothouse_work_orders w ${returnedMessageJoin}
        JOIN messages prompt ON prompt.id=w.prompt AND prompt.chat=w.chat AND prompt.sender=w.human
        JOIN members viewer ON viewer.chat=w.chat AND viewer.account=w.human
        JOIN chats c ON c.id=w.chat JOIN users role ON role.number=w.ai AND role.kind='ai'
        WHERE w.prompt=? AND w.request=? AND w.attempt=? AND w.state='returned' AND w.scope=? AND w.identity=?
          AND w.prompt>viewer.since AND prompt.removed=0 AND NOT EXISTS(SELECT 1 FROM removed_friends WHERE chat=w.chat)`,
        job.prompt,job.request,job.attempt,job.scope,job.identity);
      if(!hit)continue;
      const role=store.roleWithRemark(account,{kind:'ai',number:job.ai,displayName:hit.roleName});
      results.push({...hit,roleName:role.remark||role.displayName});
    }
    return {results,next:candidates.length>limit?candidates[limit-1].prompt:null,
      ...(directoryUnavailable&&{directoryUnavailable})};
  }
  function summaries(chat,floor,ids){
    return store.all(`SELECT w.prompt AS messageId,w.ai AS target,w.state,w.attempt,w.board_id AS boardId
      FROM bothouse_work_orders w JOIN messages m ON m.id=w.prompt
      WHERE w.chat=? AND w.prompt>? AND m.removed=0 AND w.prompt IN (SELECT value FROM json_each(?))`,
      chat,floor,JSON.stringify(ids));
  }
  function view(id){
    return store.one('SELECT prompt AS messageId,ai AS target,state,attempt,board_id AS boardId FROM bothouse_work_orders WHERE prompt=?',id);
  }
  return {prepare,sharedDirectAvailable,stage,retry,view,authorizeAction,searchMyReturned,summaries,start(){if(receiver)timer=setInterval(poll,500).unref();},
    stop(){closed=true;clearInterval(timer);receiver?.stop?.();},wake(){setImmediate(poll);}};
}
module.exports={createWorkOrders,isAssignment};
