// Opened from a post in the current, account-scoped feed.
export function openComments(post,{account,draftScope,api,el,button,openDialog,closeDialog,clientNonce,textError,current,refresh,
  anchor,backToInbox,feedImageUrl}){
  const path='/friend-feed/'+post.id+'/comments',key='arcade.feed.comment.'+account+'.'+post.id;
  const draftKey='arcade.feed.comment-local.'+account+'.'+(draftScope?.epoch??'')+'.'+post.id;
  function storageActive(){
    return draftScope&&(localStorage.getItem(draftScope.root)??'')===draftScope.epoch;
  }
  function saved(suffix=''){
    try{return storageActive()?JSON.parse(localStorage.getItem(draftKey+suffix)):null;}catch{return null;}
  }
  function save(value,suffix=''){
    try{
      if(!storageActive())return;
      if(value)localStorage.setItem(draftKey+suffix,JSON.stringify(value));
      else localStorage.removeItem(draftKey+suffix);
    }catch{}
  }
  const list=el('div',null,'feed-comment-list'),status=el('p',null,'minor');
  status.setAttribute('role','status');
  const more=button('更早的评论',()=>void read(cursor));
  const reload=button('重新读取',()=>void read(failedPage));
  const form=el('form'),label=el('label'),input=el('textarea');
  const prompt=document.createTextNode('写评论');
  label.append(prompt);
  input.rows=2;input.maxLength=1000;input.required=true;label.append(input);
  const replyContext=el('div',null,'feed-comment-quote');
  replyContext.id='feed-comment-reply-context';
  const replyAuthor=el('strong'),replyText=el('p'),cancelReply=button('取消回复',()=>{
    remember(null);
    selectReply();
    saveInput();
    input.focus();
  },'text-button');
  replyContext.append(replyAuthor,replyText,cancelReply);
  const send=el('button','发送评论','primary');send.type='submit';
  const discard=button('丢弃草稿',()=>{
    if(!current(scope)||posting)return;
    remember(null);
    input.value='';
    selectReply();
    saveInput();
    input.focus();
  },'text-button');
  form.append(replyContext,label,el('p','评论对能看这条动态的你和你的好友可见。','minor'),send,discard);
  more.hidden=reload.hidden=form.hidden=true;
  let cursor=null,failedPage=null,pending,target,replyId,readVersion=0,posting=false,checkingReply=false;
  let hydrated=false,draftId;
  function restoreInput(){
    if(hydrated)return;
    hydrated=true;
    pending=saved('.attempt');
    // Migrate a pending send from the previous tab-scoped implementation.
    try{
      if(!pending&&!draftScope?.epoch)pending=JSON.parse(sessionStorage.getItem(key));
    }catch{}
    if(pending?.expectedAccount!==account||typeof pending?.text!=='string'||typeof pending?.clientId!=='string')pending=null;
    const draft=saved()??pending;
    if(typeof draft?.text!=='string')return;
    input.value=draft.text;
    if(Number.isSafeInteger(draft.replyTo)&&draft.replyTo>0)replyId=draft.replyTo;
    draftId=draft.draftId;
  }
  function saveInput(){
    if(!hydrated||!current(scope))return;
    if(pending&&(pending.text!==input.value.trim()||pending.replyTo!==replyId))remember(null);
    draftId=clientNonce();
    save(input.value||replyId!==undefined?{draftId,text:input.value,...(replyId!==undefined&&{replyTo:replyId})}:null);
    discard.hidden=!input.value&&replyId===undefined;
  }
  input.addEventListener('input',saveInput);
  const latest=button('查看最新评论',()=>void read(null));
  latest.hidden=!anchor;
  const nodes=[];
  if(anchor){
    const actions=el('div',null,'actions');
    actions.append(button('返回回复我的',backToInbox,'text-button'),latest);
    nodes.push(actions,el('p',post.author.displayName+'（'+post.author.number+'）','minor'));
  }
  const postBody=el('p',null,'feed-post__body feed-comment-post');
  nodes.push(postBody);
  if(anchor&&post.images?.length){
    const gallery=el('div',null,'feed-images');
    for(const {position} of post.images){
      const image=el('img');
      image.src=feedImageUrl(post,position);image.alt='动态配图 '+position;
      image.addEventListener('error',()=>image.remove(),{once:true});
      gallery.append(image);
    }
    nodes.push(gallery);
  }
  const scope=openDialog('动态评论',[...nodes,list,more,reload,form,status]);
  const authorName=author=>author.displayName+'（'+author.number+'）';
  function remember(value){
    pending=value;
    save(value,'.attempt');
    try{
      if(draftScope&&storageActive())sessionStorage.removeItem(key);
      else if(!draftScope&&value)sessionStorage.setItem(key,JSON.stringify(value));
      else sessionStorage.removeItem(key);
    }catch{}
  }
  function paintComposer(){
    const replying=replyId!==undefined;
    replyContext.hidden=!replying;
    replyAuthor.textContent=target?'回复 '+authorName(target.author):
      checkingReply?'正在核对原评论…':'原评论已删除或不再可见';
    replyText.textContent=target?.text??'';
    replyText.hidden=!target;
    prompt.data=replying?'写回复':'写评论';
    send.textContent=replying?'发送回复':'发送评论';
    if(replying)input.setAttribute('aria-describedby',replyContext.id);
    else input.removeAttribute('aria-describedby');
    discard.hidden=!input.value&&!replying;
    discard.disabled=posting;
    send.disabled=posting||replying&&!target;
    input.disabled=cancelReply.disabled=posting;
    list.querySelectorAll('[data-comment-reply]').forEach(control=>control.disabled=posting);
  }
  function selectReply(row){
    target=row;
    replyId=row?.id;
    checkingReply=false;
    status.textContent='';
    paintComposer();
  }
  function unavailable(error){
    if(error?.message!=='unknown_post'&&error?.message!=='feed_session')return false;
    remember(null);closeDialog();
    void refresh(error.message==='unknown_post'?'这条动态已删除或不再可见。':'账号已切换，请重新打开好友动态。');
    return true;
  }
  function commentRow(row){
    const line=el('article',null,'feed-comment-row');
    line.dataset.feedComment=row.id;
    line.tabIndex=-1;
    const header=el('div',null,'feed-comment-head');
    const reply=button('回复',()=>{
      if(!current(scope)||posting)return;
      if(replyId!==row.id)remember(null);
      selectReply(row);
      saveInput();
      input.focus();
    },'text-button');
    reply.dataset.commentReply='';
    reply.setAttribute('aria-label','回复 '+authorName(row.author));
    header.append(el('strong',authorName(row.author)),reply);
    line.append(header);
    if(row.replyTo)line.append(el('p',row.replyTo.unavailable?'回复一条不可查看的评论':
      '回复 '+authorName(row.replyTo.author),'feed-comment-recipient'));
    line.append(el('p',row.text,'feed-comment-text'));
    return line;
  }
  async function restoreReply(rows){
    if(replyId===undefined)return;
    const id=replyId;
    const visible=rows.find(row=>row.id===id);
    if(visible){selectReply(visible);return;}
    target=undefined;
    checkingReply=true;
    paintComposer();
    try{
      const result=await api(path+'?comment='+id);
      if(!current(scope)||replyId!==id)return;
      if(result.account!==account){unavailable(new Error('feed_session'));return;}
      if(result.comment?.id!==id)throw Error('unknown_comment');
      selectReply(result.comment);
    }catch(error){
      if(!current(scope)||replyId!==id||unavailable(error))return;
      checkingReply=false;
      paintComposer();
      if(error.message!=='unknown_comment'){
        failedPage=null;
        reload.hidden=false;
        status.textContent='暂时无法核对原评论，可以重新读取或取消回复。';
      }
    }
  }
  async function read(before,focusId){
    const readId=++readVersion;
    const active=()=>current(scope)&&readVersion===readId;
    more.disabled=reload.disabled=true;status.textContent='正在读取评论…';
    try{
      const result=await api(path+(before?'?before='+before:''));
      if(!active())return;
      if(result.account!==account){unavailable(new Error('feed_session'));return;}
      if(!before)latest.hidden=true;
      renderPage(result,before);
      status.textContent=focusId?'回复已发送。':list.childElementCount?'':'还没有评论。';
      paintComposer();
      if(focusId)list.querySelector('[data-feed-comment="'+focusId+'"]')?.focus();
      if(!before)await restoreReply(result.comments);
    }catch(error){
      if(!active()||unavailable(error))return;
      failedPage=before;status.textContent=textError(error);reload.hidden=false;
    }finally{if(active())more.disabled=reload.disabled=false;}
  }
  function renderPage(result,before){
    postBody.textContent=post.text;
    restoreInput();
    if(!before)list.replaceChildren();
    list.append(...result.comments.map(commentRow));
    cursor=result.nextBefore;
    more.hidden=!cursor;reload.hidden=true;form.hidden=false;
  }
  form.addEventListener('submit',async event=>{
    event.preventDefault();
    const text=input.value.trim();
    if(!text||send.disabled||!current(scope))return;
    if(Array.from(text).length>500){status.textContent='评论最多 500 字。';return;}
    const attempt=pending?.text===text&&pending.replyTo===replyId?pending:
      {clientId:clientNonce(),text,expectedAccount:account,...(replyId!==undefined&&{replyTo:replyId})};
    const submittedDraft=draftId;
    remember(attempt);posting=true;paintComposer();
    status.textContent=replyId===undefined?'正在发送评论…':'正在发送回复…';
    try{
      const result=await api(path,attempt);
      if(result.account!==account){if(current(scope))unavailable(new Error('feed_session'));return;}
      // A late acknowledgement may clear only the edit and send it belongs to.
      if(saved()?.draftId===submittedDraft)save(null);
      if(!draftScope||saved('.attempt')?.clientId===attempt.clientId)remember(null);
      pending=null;
      if(!current(scope))return;
      if(attempt.replyTo===undefined){
        closeDialog();
        await refresh('评论已发送。');
      }else{
        input.value='';
        selectReply();
        void refresh();
        await read(null,result.commentId);
      }
    }catch(error){
      if(!current(scope)||unavailable(error))return;
      if(error.message==='comment_conflict')remember(null);
      if(error.message==='unknown_comment'){
        target=undefined;
        status.textContent='原评论已不可查看。可以取消回复后发送普通评论。';
      }else status.textContent=textError(error)+' 可以重试。';
    }finally{posting=false;if(current(scope))paintComposer();}
  });
  if(anchor){
    renderPage(anchor,null);
    paintComposer();
    const targetRow=list.querySelector('[data-feed-comment="'+anchor.targetId+'"]');
    targetRow?.focus({preventScroll:true});
    targetRow?.scrollIntoView({block:'center'});
    void restoreReply(anchor.comments);
  }else void read(null);
}

export function openFeedReplyInbox({account,api,el,button,openDialog,textError,current,time,openTarget}){
  const path='/friend-feed/replies-inbox';
  const status=el('p',null,'history-search-status');
  status.setAttribute('role','status');
  const results=el('ul',null,'history-search-results mentions-inbox');
  let cursor=null,failedBefore=null,opening=false,readVersion=0;
  const more=button('更早的回复',()=>void read(cursor));
  const retry=button('重新读取',()=>void read(failedBefore));
  more.hidden=retry.hidden=true;
  const scope=openDialog('回复我的',[status,results,more,retry]);
  async function locate(id){
    if(opening||!current(scope))return;
    opening=true;
    ++readVersion;
    results.replaceChildren();
    more.hidden=retry.hidden=true;
    status.textContent='正在核对动态和原评论…';
    try{
      const result=await api(path+'/'+id,undefined,{expectedAccount:account});
      if(!current(scope))return;
      if(result.account!==account)throw new Error('feed_session');
      openTarget(result);
    }catch(error){
      if(current(scope))await read(null,error.status===404?'这条回复已删除或不再可见。':textError(error));
    }finally{opening=false;}
  }
  async function read(before,notice=''){
    const version=++readVersion;
    const active=()=>current(scope)&&readVersion===version;
    more.disabled=retry.disabled=true;
    status.textContent=notice||'正在读取回复…';
    try{
      const page=await api(path+(before===null?'':'?before='+before),undefined,{expectedAccount:account});
      if(!active())return;
      if(page.account!==account)throw new Error('feed_session');
      if(before===null)results.replaceChildren();
      for(const reply of page.replies){
        const row=el('li'),hit=button('',()=>void locate(reply.id),'history-search-hit');
        const meta=el('span',null,'history-search-meta'),who=el('span',null,'history-search-author');
        const date=el('time',time(reply.createdAt));
        date.dateTime=reply.createdAt;
        who.append(el('strong',reply.author.displayName),el('span',reply.author.number,'history-search-account'));
        meta.append(who,date);
        hit.append(meta,el('span',reply.excerpt,'history-search-snippet'));
        row.append(hit);results.append(row);
      }
      cursor=page.nextBefore;
      more.hidden=cursor===null;
      retry.hidden=true;
      status.textContent=notice||(results.childElementCount?'':'还没有收到针对你评论的回复。');
    }catch(error){
      if(!active())return;
      if(error.message==='feed_session'){
        results.replaceChildren();
        more.hidden=true;
      }
      failedBefore=before;
      retry.hidden=false;
      status.textContent=notice||textError(error);
    }finally{if(active())more.disabled=retry.disabled=false;}
  }
  void read(null);
}
