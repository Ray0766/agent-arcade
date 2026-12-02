'use strict';

// Keeps the Friends picker pattern of a name, stable account and a local search.
window.ArcadeFriendVisitSettings=({request,setOverlay,current,openInvite,tr,opener,announce})=>{
  const normalize=value=>value.normalize('NFKC').trim().toLowerCase();
  const names={
    closed:()=>tr('关闭','Closed'),
    all:()=>tr('所有真人好友','All human friends'),
    selected:()=>tr('仅选定好友','Selected friends only'),
  };
  const node=(tag,cls,text)=>el(tag,cls,text);
  const button=(text,action,cls='shell-ws-button')=>{
    const control=node('button',cls,text);
    control.type='button';
    control.onclick=action;
    return control;
  };
  const dialog=node('dialog','friend-visit-settings');
  dialog.setAttribute('aria-labelledby','friend-visit-title');
  document.body.append(dialog);
  let epoch=0,opening=false,busy=false,snapshot,mode,selected=new Set();
  let stateLine,modeInputs,form,heading,search,picker,pickerBox,allowed,feedback,save,closeButton,reloadButton;

  function reset(){
    ++epoch;opening=busy=false;
    snapshot=undefined;
    selected.clear();
    if(dialog.open)dialog.close();
    dialog.replaceChildren();
  }

  function close(){
    if(busy)return;
    reset();
    void setOverlay(false).catch(()=>{});
    if(current())opener.focus({preventScroll:true});
  }

  dialog.addEventListener('cancel',event=>{event.preventDefault();close();});
  function settingsDirty(){
    const before=snapshot?.selectedNumbers??[];
    return snapshot&&(mode!==snapshot.mode||mode==='selected'&&
      (before.length!==selected.size||before.some(number=>!selected.has(number))));
  }

  function paintControls(){
    const dirty=settingsDirty();
    save.disabled=busy||!dirty;
    for(const control of allowed.querySelectorAll('button'))control.disabled=
      busy||control.classList.contains('friend-visit-invite')&&dirty;
    closeButton.disabled=busy;
    reloadButton.disabled=busy;
    form.disabled=busy||!snapshot;
  }

  function paintPicker(){
    picker.replaceChildren();
    const query=normalize(search.value);
    for(const friend of snapshot.friends){
      if(![friend.displayName,friend.number].some(value=>normalize(value).includes(query)))continue;
      const item=node('label','friend-visit-choice'),box=node('input');
      box.type='checkbox';box.checked=selected.has(friend.number);
      box.onchange=()=>{
        if(box.checked)selected.add(friend.number);
        else selected.delete(friend.number);
        paintAllowed();paintControls();
      };
      item.append(box,identity(friend));
      picker.append(item);
    }
    if(!picker.childElementCount)picker.append(node('p','friend-visit-muted',snapshot.friends.length?
      tr('没有匹配的好友。','No friends found.') : tr('暂无真人好友。','No human friends yet.')));
  }

  function identity(friend){
    const label=node('span','friend-visit-identity');
    label.append(node('strong','',friend.displayName),node('small','',friend.number));
    return label;
  }

  function paintAllowed(){
    allowed.replaceChildren();
    const saved=new Set(snapshot.selectedNumbers);
    const effective=snapshot.friends.filter(friend=>snapshot.mode==='all'||snapshot.mode==='selected'&&saved.has(friend.number));
    heading.textContent=tr('当前可来访的好友（'+effective.length+'）','Friends who can visit now ('+effective.length+')');
    if(!effective.length)allowed.append(node('p','friend-visit-muted',tr('当前没有好友专属来访授权。','No friends have dedicated visit access.')));
    for(const friend of effective){
      const row=node('div','friend-visit-allowed'),removing=mode==='closed'||mode==='selected'&&!selected.has(friend.number);
      row.append(identity(friend));
      if(removing)row.append(node('span','friend-visit-muted',tr('待收回','Pending removal')));
      else{
        const remove=button(tr('收回','Remove'),()=>{
          if(busy||!current())return;
          if(mode==='all')selected=new Set(effective.map(item=>item.number));
          mode='selected';selected.delete(friend.number);
          feedback.textContent=tr('保存后仅名单中的好友可以来访。','After saving, only friends on the list can visit.');
          paintSelection();search.focus({preventScroll:true});
        });
        remove.setAttribute('aria-label',tr('收回 '+friend.displayName+' 的来访权限，','Remove visit access for '+friend.displayName+', ')+friend.number);
        const invite=button(tr('邀请来访','Invite'),()=>void inviteFriend(friend.number),
          'shell-ws-button friend-visit-invite');
        invite.setAttribute('aria-label',tr('邀请 '+friend.displayName+' 来访，','Invite '+friend.displayName+' to visit, ')+friend.number);
        const actions=node('div','friend-visit-row-actions');
        actions.append(invite,remove);
        row.append(actions);
      }
      allowed.append(row);
    }
  }

  function paintSelection(){
    for(const input of modeInputs)input.checked=input.value===mode;
    pickerBox.hidden=mode!=='selected';
    if(!pickerBox.hidden)paintPicker();
    paintAllowed();paintControls();
  }

  const failures={
    home:()=>tr('请先在小星球建立自己的家园。','Build your home in Little Worlds first.'),
    login:()=>tr('好友账号已切换，请返回消息后重开小星球。','The Friends account changed. Return to messages and reopen Little Worlds.'),
    unavailable:()=>tr('暂时无法核对来访设置，请重试。','Visit settings are unavailable. Try again.'),
  };
  const failure=state=>(failures[state]??failures.unavailable)();
  function apply(data){
    snapshot=data;
    mode=data.mode;
    selected=new Set(data.selectedNumbers);
    stateLine.textContent=tr('当前范围　','Current access: ')+names[mode]();
    paintSelection();
  }

  async function read(message){
    const mark=epoch;
    busy=true;snapshot=undefined;
    stateLine.textContent='';
    pickerBox.hidden=true;allowed.replaceChildren();heading.textContent='';
    feedback.textContent=tr('正在读取来访设置…','Loading visit settings…');
    paintControls();
    let data;
    try{data=await request({action:'visits-status'});}catch{}
    if(mark!==epoch||!dialog.open||!current())return;
    busy=false;
    if(data?.state==='ready'){
      apply(data);
      feedback.textContent=message??'';
    }else{
      feedback.textContent=failure(data?.state);
      paintControls();
    }
  }

  async function inviteFriend(number){
    if(busy||settingsDirty()||!current())return;
    const mark=epoch;
    busy=true;
    feedback.textContent=tr('正在核对这位好友的来访权限…','Checking this friend’s visit access…');
    paintControls();
    let data;
    try{data=await request({action:'visits-invite',number});}catch{}
    if(mark!==epoch||!dialog.open||!current())return;
    busy=false;
    if(data?.state==='ready'&&data.invite?.number===number){
      openInvite(data.invite);
    }else if(data?.state==='changed'){
      await read(tr('这位好友的来访权限已变化，请查看当前名单。','This friend’s visit access changed. Review the current list.'));
      if(mark===epoch&&dialog.open)reloadButton.focus({preventScroll:true});
    }else{
      feedback.textContent=failure(data?.state);
      paintControls();
      reloadButton.focus({preventScroll:true});
    }
  }

  async function submit(){
    if(!snapshot||save.disabled||!current())return;
    const mark=epoch;
    busy=true;
    feedback.textContent=tr('正在保存…','Saving…');
    paintControls();
    let data;
    try{
      data=await request({action:'visits-save',mode,revision:snapshot.revision,
        selectedNumbers:mode==='selected'?[...selected]:[]});
    }catch{}
    if(mark!==epoch||!dialog.open||!current())return;
    busy=false;
    if(data?.state==='ready'){
      apply(data);
      feedback.textContent=tr('来访设置已保存。','Visit settings saved.');
      reloadButton.focus({preventScroll:true});
    }else if(data?.state==='changed'||data?.state==='invalid'){
      reloadButton.focus({preventScroll:true});
      await read(tr('名单或权限已变化。请按当前名单重新选择并确认。','The list or access changed. Review the current list before saving again.'));
      reloadButton.focus({preventScroll:true});
    }else{
      feedback.textContent=failure(data?.state);
      paintControls();
    }
  }

  function build(){
    const title=node('h2','',tr('谁可以来我家','Who can visit my home'));
    title.id='friend-visit-title';
    closeButton=button(tr('关闭','Close'),close);
    const header=node('header','friend-visit-header');
    header.append(title,closeButton);
    const intro=node('p','friend-visit-muted',tr('这里管理好友专属来访。普通星图和公共航行照常。','These settings control dedicated friend visits. Public travel still works as usual.'));
    stateLine=node('p','friend-visit-current');
    form=node('fieldset','friend-visit-modes');
    form.append(node('legend','',tr('设置来访范围','Set visit access')));
    modeInputs=Object.keys(names).map(value=>{
      const label=node('label','friend-visit-choice'),input=node('input');
      input.type='radio';input.name='friend-visit-mode';input.value=value;
      input.onchange=()=>{mode=value;paintSelection();};
      label.append(input,node('span','',names[value]()));
      form.append(label);
      return input;
    });
    pickerBox=node('div','friend-visit-picker');
    search=node('input');
    search.type='search';search.maxLength=100;
    search.placeholder=tr('按姓名或完整好友号查找','Find by name or full Friends number');
    search.setAttribute('aria-label',search.placeholder);
    search.oninput=paintPicker;
    picker=node('div','friend-visit-list');
    pickerBox.append(search,picker);
    form.append(pickerBox);
    heading=node('h3','');
    allowed=node('div','friend-visit-list');
    feedback=node('p','friend-visit-feedback');
    feedback.setAttribute('role','status');
    const actions=node('footer','friend-visit-actions');
    reloadButton=button(tr('刷新名单','Refresh list'),()=>void read());
    save=button(tr('保存设置','Save settings'),()=>void submit(),'shell-ws-button friend-visit-save');
    actions.append(reloadButton,save);
    dialog.replaceChildren(header,intro,stateLine,form,heading,allowed,feedback,actions);
  }

  async function open(){
    if(opening||dialog.open||!current())return;
    opening=true;
    const mark=++epoch;
    let hidden;
    try{hidden=await setOverlay(true);}catch{}
    if(mark!==epoch||!current())return;
    opening=false;
    if(!hidden){announce(tr('暂时打不开来访设置。','Could not open visit settings.'));return;}
    announce('');
    build();
    dialog.showModal();
    closeButton.focus();
    void read();
  }
  return {open,reset};
};
