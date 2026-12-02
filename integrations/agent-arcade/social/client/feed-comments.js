// Opened from a post in the current, account-scoped feed.
export function openComments(post,{account,api,el,button,openDialog,closeDialog,clientNonce,textError,current,refresh}){
  const path='/friend-feed/'+post.id+'/comments',key='arcade.feed.comment.'+account+'.'+post.id;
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
    input.focus();
  },'text-button');
  replyContext.append(replyAuthor,replyText,cancelReply);
  const send=el('button','发送评论','primary');send.type='submit';
  form.append(replyContext,label,el('p','评论对能看这条动态的你和你的好友可见。','minor'),send);
  more.hidden=reload.hidden=form.hidden=true;
  let cursor=null,failedPage=null,pending,target,replyId,readVersion=0,posting=false,checkingReply=false;
  try{pending=JSON.parse(sessionStorage.getItem(key));}catch{}
  if(pending?.expectedAccount===account&&typeof pending.text==='string'){
    input.value=pending.text;
    if(Number.isSafeInteger(pending.replyTo)&&pending.replyTo>0)replyId=pending.replyTo;
  }else pending=null;
  const scope=openDialog('动态评论',[el('p',post.text,'feed-post__body feed-comment-post'),list,more,reload,form,status]);
  const authorName=author=>author.displayName+'（'+author.number+'）';
  function remember(value){
    pending=value;
    try{if(value)sessionStorage.setItem(key,JSON.stringify(value));else sessionStorage.removeItem(key);}catch{}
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
    if(target||replyId===undefined)return;
    const id=replyId;
    const visible=rows.find(row=>row.id===id);
    if(visible){selectReply(visible);return;}
    checkingReply=true;
    paintComposer();
    try{
      const result=await api(path+'?comment='+id);
      if(!current(scope)||replyId!==id)return;
      if(result.account!==account){unavailable(new Error('feed_session'));return;}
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
      if(!before)list.replaceChildren();
      list.append(...result.comments.map(commentRow));
      cursor=result.nextBefore;more.hidden=!cursor;reload.hidden=true;form.hidden=false;
      status.textContent=focusId?'回复已发送。':list.childElementCount?'':'还没有评论。';
      paintComposer();
      if(focusId)list.querySelector('[data-feed-comment="'+focusId+'"]')?.focus();
      if(!before)await restoreReply(result.comments);
    }catch(error){
      if(!active()||unavailable(error))return;
      failedPage=before;status.textContent=textError(error);reload.hidden=false;
    }finally{if(active())more.disabled=reload.disabled=false;}
  }
  form.addEventListener('submit',async event=>{
    event.preventDefault();
    const text=input.value.trim();
    if(!text||send.disabled||!current(scope))return;
    if(Array.from(text).length>500){status.textContent='评论最多 500 字。';return;}
    const attempt=pending?.text===text&&pending.replyTo===replyId?pending:
      {clientId:clientNonce(),text,expectedAccount:account,...(replyId!==undefined&&{replyTo:replyId})};
    remember(attempt);posting=true;paintComposer();
    status.textContent=replyId===undefined?'正在发送评论…':'正在发送回复…';
    try{
      const result=await api(path,attempt);
      if(!current(scope))return;
      if(result.account!==account){unavailable(new Error('feed_session'));return;}
      remember(null);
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
  void read(null);
}
