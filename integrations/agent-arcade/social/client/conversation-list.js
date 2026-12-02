// Adapted from OpenIM Electron's conversationSort (AGPL-3.0) and Tinode Web's
// ContactList filter and pin/unpin menu (Apache-2.0). See THIRD_PARTY_NOTICES.md.
export const normalizeDirectoryText = text => (text??'').normalize('NFKC').trim().toLowerCase();
const draftCharacters = new Intl.Segmenter(undefined,{granularity:'grapheme'});

function draftExcerpt(text,query=''){
  if(!text)return;
  const match=query?normalizeDirectoryText(text).indexOf(query):-1;
  const characters=Array.from(draftCharacters.segment(text),entry=>entry.segment);
  let start=0,end=72;
  if(match>=0){
    let offset=0,first,last;
    for(let index=0;index<characters.length;index++){
      offset+=characters[index].normalize('NFKC').toLowerCase().length;
      if(first===undefined&&offset>match)first=index;
      if(offset>=match+query.length){last=index+1;break;}
    }
    start=Math.max(0,(first??0)-10);
    end=Math.max(start+72,last??0);
  }
  return (start?'…':'')+characters.slice(start,end).join('')+(end<characters.length?'…':'');
}


export async function importConversationPins(account,api) {
  const key='arcade.conversation-pins.v1.'+account;
  let raw,ids;
  try{
    raw=localStorage.getItem(key);
    ids=JSON.parse(raw);
  }catch{return;}
  if(!Array.isArray(ids))return;
  const valid=[...new Set(ids.filter(id=>typeof id==='string'&&/^[a-f0-9-]{36}$/u.test(id)))];
  for(let start=0;start<valid.length;start+=100){
    await api('/conversation-pins/import',{expectedAccount:account,ids:valid.slice(start,start+100)});
  }
  try{if(localStorage.getItem(key)===raw)localStorage.removeItem(key);}catch{}
}

function build(tag, className, text = '') {
  const element = document.createElement(tag);
  element.className = className;
  if (text) element.textContent = text;
  if (tag === 'button') element.type = 'button';
  return element;
}

function summaryPhoto(item,account){
  const id=item.lastPhotoId,revision=item.draftAnchor?.revision;
  if(!account||!revision||!id||id!==item.lastMessage?.id||item.friendRemoved)return;
  const image=build('img','conversation-summary-photo');
  image.alt='';
  image.loading='lazy';
  image.decoding='async';
  image.addEventListener('error',()=>image.remove(),{once:true});
  image.src='./api/v1/conversations/'+encodeURIComponent(item.id)+'/messages/'+id+'/thumbnail?'+
    new URLSearchParams({account,revision});
  return image;
}

export function mountConversationList(directory, render, savePin, hasUnread, markUnread, markRead, saveMute, addFriend) {
  const search = build('div','conversation-search');
  search.hidden = true;
  const input = build('input','');
  input.type = 'search';
  input.placeholder = '搜索备注、名称、账号、群成员或草稿';
  input.setAttribute('aria-label','搜索会话');
  input.setAttribute('aria-controls',directory.id);
  input.autocomplete = 'off';
  input.maxLength = 100;
  const clear = build('button','text-button','清除');
  clear.hidden = true;
  clear.setAttribute('aria-label','清除会话搜索');
  const status = build('p','sr-only');
  status.setAttribute('role','status');
  const problem = build('p','feedback conversation-pin-error');
  problem.setAttribute('role','alert');
  problem.hidden = true;
  const unread = build('button','conversation-unread-filter','只看未读');
  unread.setAttribute('aria-pressed','false');
  unread.setAttribute('aria-controls',directory.id);
  search.append(input,clear,unread,status,problem);
  directory.parentElement.querySelector('header').append(search);

  const menu = build('div','action-popover conversation-menu');
  menu.id = 'conversation-list-menu';
  menu.popover = 'auto';
  menu.setAttribute('role','group');
  menu.setAttribute('aria-label','会话操作');
  const pin = build('button','');
  const mark = build('button','','标为未读');
  const read = build('button','','标为已读');
  const mute = build('button','');
  menu.append(pin,mark,read,mute);
  document.body.append(menu);

  let account, visible = false, query = '', unreadOnly = false, pinned = new Set(), target, targetRevision, saving, changingRow;
  const opened = () => menu.matches(':popover-open');
  const findRow = id => [...directory.querySelectorAll('.conversation-row')].find(row => row.dataset.id === id);
  const triggerOf = row => row?.querySelector('.conversation-row-actions');
  const previews = new WeakMap();
  const rowItems = new WeakMap();
  const setExpanded = (id,on) => triggerOf(findRow(id))?.setAttribute('aria-expanded',String(on));
  function close() {
    if (opened()) menu.hidePopover();
    setExpanded(target,false);
    target = undefined;
    targetRevision = undefined;
  }
  menu.addEventListener('toggle',()=>{ if (!opened()) close(); });
  function place(row) {
    const rect = triggerOf(row).getBoundingClientRect();
    const left = Math.max(8,Math.min(rect.right-menu.offsetWidth,innerWidth-menu.offsetWidth-8));
    const top = rect.bottom + menu.offsetHeight + 5 < innerHeight ?
      rect.bottom + 3 : Math.max(8,rect.top-menu.offsetHeight-3);
    menu.style.left = left+'px';
    menu.style.top = top+'px';
  }
  function paintMenu(row){
    const item=rowItems.get(row),unreadRow=row.dataset.unread!==undefined;
    pin.textContent = pinned.has(item.id) ? '取消置顶' : '置顶会话';
    mark.hidden = unreadRow;
    read.hidden = !unreadRow;
    mute.textContent = item.muted?'关闭免打扰':'开启免打扰';
  }
  function open(row) {
    const id = row.dataset.id;
    if (row.dataset.pinUnavailable!==undefined) return;
    if (opened() && id === target) { close(); return; }
    close();
    target = id;
    targetRevision=rowItems.get(row)?.draftAnchor?.revision;
    paintMenu(row);
    menu.showPopover({source:triggerOf(row)});
    setExpanded(id,true);
    place(row);
    pin.focus({preventScroll:true});
  }
  directory.addEventListener('contextmenu',event=>{
    const row = event.target.closest('.conversation-row');
    if (!visible || !row) return;
    event.preventDefault();
    open(row);
  });
  directory.addEventListener('keydown',event=>{
    if (!(event.key === 'ContextMenu' || event.shiftKey && event.key === 'F10')) return;
    const row = event.target.closest('.conversation-row');
    if (!visible || !row) return;
    event.preventDefault();
    open(row);
  });
  directory.addEventListener('scroll',close);
  window.addEventListener('resize',close);
  menu.addEventListener('keydown',event=>{
    if (event.key !== 'Escape') return;
    event.preventDefault();
    const trigger = triggerOf(findRow(target));
    close();
    trigger?.focus({preventScroll:true});
  });
  pin.onclick = async()=>{
    const id=target,owner=account;
    if(!owner||!visible||!findRow(id)||saving)return;
    const selected=!pinned.has(id),lock={};
    saving=lock;
    pin.disabled=true;
    problem.hidden=true;
    close();
    triggerOf(findRow(id))?.focus({preventScroll:true});
    try{
      await savePin(owner,id,selected);
      if(saving===lock)status.textContent=selected?'已置顶。':'已取消置顶。';
    }catch{
      if(saving===lock){
        problem.textContent='未能保存置顶，请刷新会话后重试。';
        problem.hidden=false;
      }
    }finally{
      if(saving===lock){saving=undefined;pin.disabled=false;}
    }
  };
  async function changeRow(control,apply,failure){
    const row=findRow(target),item=rowItems.get(row),owner=account;
    if(!owner||!visible||control.hidden||changingRow||!item?.draftAnchor?.revision||item.draftAnchor.revision!==targetRevision)return;
    const lock={};
    changingRow=lock;
    close();
    triggerOf(row)?.focus({preventScroll:true});
    problem.hidden=true;
    mark.disabled=read.disabled=mute.disabled=true;
    try{
      const message=await apply(owner,item);
      if(changingRow===lock)status.textContent=message;
    }catch{
      if(changingRow===lock){
        problem.textContent=failure+'，请刷新会话后重试。';
        problem.hidden=false;
      }
    }finally{
      if(changingRow===lock){changingRow=undefined;mark.disabled=read.disabled=mute.disabled=false;}
    }
  }
  mark.onclick=()=>changeRow(mark,async(owner,item)=>
    await markUnread(owner,item.id,item.draftAnchor.revision)?'已标为未读。':'会话已有新消息。','未能标为未读');
  read.onclick=()=>changeRow(read,async(owner,item)=>{
    await markRead(owner,item);return '已读到点击时的消息。';
  },'未能标为已读');
  mute.onclick=()=>changeRow(mute,async(owner,item)=>{
    await saveMute(owner,item.id,!item.muted,item.draftAnchor.revision);
    return item.muted?'已关闭免打扰。':'已开启免打扰。';
  },'未能设置免打扰');
  function updateQuery() {
    query = normalizeDirectoryText(input.value);
    clear.hidden = !input.value;
    render();
  }
  function resetQuery() {
    input.value = '';
    updateQuery();
    input.focus();
  }
  clear.onclick = resetQuery;
  unread.onclick = ()=>{
    unreadOnly = !unreadOnly;
    unread.setAttribute('aria-pressed',String(unreadOnly));
    render();
  };
  input.addEventListener('input',updateQuery);
  input.addEventListener('keydown',event=>{
    if (event.isComposing || event.keyCode === 229) return;
    if (event.key === 'Escape' && input.value) {
      event.preventDefault();
      resetQuery();
    }
    if (event.key === 'ArrowDown' || event.key === 'Enter' && query) {
      const result = directory.querySelector('[data-chat-id]');
      if (!result) return;
      event.preventDefault();
      result.focus({preventScroll:true});
      if (event.key === 'Enter') result.click();
    }
  });

  function paintDraft(row,text) {
    const preview=previews.get(row);
    if(!preview||Object.hasOwn(preview,'draft')&&preview.draft===text)return;
    preview.draft=text;
    if(text){
      preview.small.replaceChildren(build('span','conversation-draft-label','草稿'),' ',text);
      row.removeAttribute('aria-label');
    }else{
      preview.small.textContent=preview.original;
      const image=summaryPhoto(preview.item,account);
      if(image)preview.small.prepend(image);
      if(preview.label!==null)row.setAttribute('aria-label',preview.label);
    }
  }
  return {
    updateDraft(owner,id,text) {
      if(!visible||account!==owner)return;
      if(query)render();
      else paintDraft(findRow(id)?.querySelector('[data-chat-id]'),draftExcerpt(text));
    },
    scope(next,show = false) {
      if(next!==account){
        close();
        account=next;
        saving=changingRow=undefined;
        pin.disabled=mark.disabled=read.disabled=mute.disabled=false;
        pinned.clear();
        input.value = query = status.textContent = '';
        unreadOnly = false;
        unread.setAttribute('aria-pressed','false');
        clear.hidden = problem.hidden = true;
      }
      visible = show;
      if (!visible) close();
      search.hidden = !visible;
    },
    render(items,drawRow,empty,draftOf,searchFields=item=>[item.title]) {
      const focus = document.activeElement;
      const oldRow = focus?.closest('.conversation-row');
      const oldId = oldRow?.dataset.id;
      const focusedTrigger = focus === triggerOf(oldRow);
      // The server already sorts by activity. Preserve that order inside each
      // bucket and change only the pinned/unpinned rank (OpenIM conversationSort).
      pinned=new Set(items.filter(item=>item.pinned&&!item.friendRemoved).map(item=>item.id));
      const draftQuery=query.replace(/\s+/gu,' ');
      const visibleDrafts=new Map();
      const matching = items.filter(item=>{
        const draft=draftOf?.(item);
        if(draft)visibleDrafts.set(item.id,draft);
        return (!unreadOnly||hasUnread(item))&&(!query||normalizeDirectoryText(draft).includes(draftQuery)||
          searchFields(item).some(value=>normalizeDirectoryText(value).includes(query)));
      });
      const groupNames=new Map();
      if(query)for(const item of matching){
        if(item.type!=='group')continue;
        const title=normalizeDirectoryText(item.title);
        groupNames.set(title,(groupNames.get(title)??0)+1);
      }
      matching.sort((a,b)=>Number(pinned.has(b.id))-Number(pinned.has(a.id)));
      const rows = matching.map(item=>{
        const sameGroupName=item.type==='group'&&groupNames.get(normalizeDirectoryText(item.title))>1;
        const row = drawRow(item,sameGroupName);
        const name = row.querySelector('strong');
        const wrapper = build('div','conversation-row');
        wrapper.dataset.id = item.id;
        rowItems.set(wrapper,item);
        if(hasUnread(item))wrapper.dataset.unread='';
        if(item.friendRemoved)wrapper.dataset.pinUnavailable='';
        if (pinned.has(item.id)||item.muted) {
          if(pinned.has(item.id))wrapper.dataset.pinned = '';
          const time = row.querySelector('time');
          const meta = build('span','conversation-row-meta');
          if (time) {
            time.replaceWith(meta);
            meta.append(time);
          } else row.append(meta);
          const labels=build('span','conversation-row-labels');
          if(pinned.has(item.id))labels.append(build('span','conversation-pin','置顶'));
          if(item.muted)labels.append(build('span','conversation-muted','免打扰'));
          labels.setAttribute('aria-hidden','true');
          meta.append(labels);
          row.setAttribute('aria-description',[pinned.has(item.id)&&'已置顶',item.muted&&'消息免打扰'].filter(Boolean).join('，'));
        }
        const small=row.querySelector('.conversation-copy > small');
        if(small&&draftOf){
          const draft=visibleDrafts.get(item.id);
          previews.set(row,{small,item,original:small.textContent,label:row.getAttribute('aria-label')});
          small.classList.toggle('conversation-draft-match',Boolean(draftQuery&&normalizeDirectoryText(draft).includes(draftQuery)));
          paintDraft(row,draftExcerpt(draft,draftQuery));
        }
        name.id = 'conversation-name-'+item.id;
        const trigger = build('button','conversation-row-actions','⋯');
        trigger.setAttribute('aria-label','会话操作');
        trigger.setAttribute('aria-describedby',name.id);
        trigger.setAttribute('aria-controls',menu.id);
        trigger.setAttribute('aria-expanded',String(item.id === target && opened()));
        trigger.onclick = ()=>open(wrapper);
        wrapper.append(row);
        if(!item.friendRemoved)wrapper.append(trigger);
        return wrapper;
      });
      if(!rows.length){
        const onboarding=!items.length&&!query&&!unreadOnly;
        const message=unreadOnly?query?'没有匹配的未读会话。':'没有未读会话。':
          query?'未找到会话，请试试其他备注、名称、账号、成员或草稿关键词。':'输入对方的用户号，发送好友申请。';
        const action=onboarding?build('button','primary','添加好友'):undefined;
        if(action)action.onclick=addFriend;
        directory.replaceChildren(empty(message,action));
      }else directory.replaceChildren(...rows);
      if (opened()) {
        const current = findRow(target);
        if (current&&triggerOf(current)&&rowItems.get(current)?.draftAnchor?.revision===targetRevision) {
          paintMenu(current);
          place(current);
        } else close();
      }
      if (oldId && focus !== document.activeElement) {
        const restored = findRow(oldId);
        const control = focusedTrigger ? triggerOf(restored) : restored?.querySelector('[data-chat-id]');
        (control??unread).focus({preventScroll:true});
      }
      const result = unreadOnly?'显示 '+rows.length+' 个未读会话。':query?'找到 '+rows.length+' 个会话。':'';
      if (status.textContent !== result) status.textContent = result;
    }
  };
}
