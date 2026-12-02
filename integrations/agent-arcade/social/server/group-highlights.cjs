'use strict';

const {fail}=require('./store.cjs');
const pageSize=20;
const validId=id=>Number.isSafeInteger(id)&&id>0;

function ownerSource(store,account,chat,message){
  if(chat.owner!==account)fail(403,'group_owner','只有群主可以管理群精华');
  if(!validId(message))fail(400,'highlight_message','请选择一条群消息');
  if(!store.one('SELECT 1 FROM messages WHERE chat=? AND id=? AND id>? AND removed=0',chat.id,message,chat.since))
    fail(404,'unknown_message','这条消息已移除或不可查看');
  return store.one(`SELECT h.id AS highlightId,coalesce(r.reason,'') AS reason FROM group_highlights h
    LEFT JOIN group_highlight_reasons r ON r.highlight=h.id WHERE h.chat=? AND h.message=?`,chat.id,message);
}

function highlightItem(row,message){
  const {id,sender,text,createdAt,attachment,poll,event}=message;
  const excerpt=Array.from(text);
  const snippet=excerpt.length>180?excerpt.slice(0,180).join('')+'…':text;
  const kind=poll?'poll':event?'event':attachment?.type??'text';
  const title=poll?.question??event?.title??row.fileName??(kind==='image'?(attachment.caption||text):snippet);
  let status='';
  if(poll)status=poll.closed?'已结束':'投票中';
  if(event)status=event.cancelledAt?'已取消':Date.parse(event.startsAt)<=Date.now()?'已开始':'未开始';
  return {id,sender:sender.displayName,text:snippet,createdAt,image:kind==='image',kind,title,status,
    highlightId:row.highlightId,reason:row.reason};
}

function groupHighlights(store,account,chatId,params,body){
  if((body?body.expectedAccount:params.get('account'))!==account)
    fail(409,'highlight_session','账号已切换，请重新打开群聊');
  const chat=store.group(account,chatId);
  const scope={membershipRevision:chat.membershipRevision,historyFloor:chat.since};
  if(body){
    if(body.membershipRevision!==chat.membershipRevision)fail(409,'highlight_session','群成员身份已变化，请重新打开群聊');
    const previous=ownerSource(store,account,chat,body.message);
    if(typeof body.active!=='boolean')fail(400,'highlight_message','请选择加入或取消精华');
    if(!body.active){
      if(body.expectedHighlightId!==undefined&&previous&&body.expectedHighlightId!==previous.highlightId)
        fail(409,'highlight_changed','精华已有变化，请重新打开核对');
      store.run('DELETE FROM group_highlights WHERE chat=? AND message=?',chatId,body.message);
      return {...scope,active:false};
    }
    const edit=body.reason!==undefined;
    if(edit&&(typeof body.reason!=='string'||Array.from(body.reason).length>120||/[\u0000-\u001f\u007f\u2028\u2029]/u.test(body.reason)))
      fail(400,'highlight_reason','入选理由限一行，最多 120 个字');
    if(edit&&((previous?.highlightId??null)!==body.expectedHighlightId||(previous?.reason??'')!==body.expectedReason))
      fail(409,'highlight_changed','精华或理由已有变化，请重新打开核对');
    store.run('INSERT INTO group_highlights(chat,message) VALUES(?,?) ON CONFLICT(message) DO NOTHING',chatId,body.message);
    if(edit){
      const reason=body.reason.trim();
      const highlight=previous?.highlightId??store.one('SELECT id FROM group_highlights WHERE message=?',body.message).id;
      if(reason)store.run(`INSERT INTO group_highlight_reasons(highlight,reason) VALUES(?,?)
        ON CONFLICT(highlight) DO UPDATE SET reason=excluded.reason`,highlight,reason);
      else store.run('DELETE FROM group_highlight_reasons WHERE highlight=?',highlight);
    }
    return {...scope,active:true};
  }
  if(params.has('message')){
    const state=ownerSource(store,account,chat,Number(params.get('message')));
    return {...scope,active:!!state,highlightId:state?.highlightId??null,reason:state?.reason??''};
  }
  const cursor=params.get('before');
  const before=cursor===null?Number.MAX_SAFE_INTEGER:Number(cursor);
  if(cursor!==null&&(!/^[1-9]\d*$/u.test(cursor)||!validId(before)))fail(400,'cursor','精华位置无效');
  const query=(params.get('q')??'').trim();
  if(Array.from(query).length>100)fail(400,'highlight_query','关键词最多 100 个字');
  const matches=query?` AND (instr(lower(m.body),lower(?))>0 OR instr(lower(f.name),lower(?))>0
    OR instr(lower(c.caption),lower(?))>0 OR instr(lower(r.reason),lower(?))>0)`:'';
  const rows=store.all(`SELECT m.*,h.id AS highlightId,coalesce(r.reason,'') AS reason,f.name AS fileName FROM group_highlights h
    JOIN messages m ON m.id=h.message AND m.chat=h.chat
    JOIN members viewer ON viewer.chat=h.chat AND viewer.account=?
    LEFT JOIN group_highlight_reasons r ON r.highlight=h.id
    LEFT JOIN message_files f ON f.message=m.id
    LEFT JOIN message_image_captions c ON c.message=m.id
    WHERE h.chat=? AND h.id<? AND m.id>viewer.since AND m.removed=0${matches}
    ORDER BY h.id DESC LIMIT ?`,account,chatId,before,...(query?[query,query,query,query]:[]),pageSize+1);
  const page=rows.slice(0,pageSize);
  const messages=store.withGroupCards(account,chatId,page.map(row=>store.message(row)));
  return {...scope,items:messages.map((message,i)=>highlightItem(page[i],message)),
    nextBefore:rows.length>pageSize?page[pageSize-1].highlightId:null};
}

module.exports={groupHighlights};
