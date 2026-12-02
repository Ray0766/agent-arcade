'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {once}=require('node:events');
const {createHash}=require('node:crypto');
const {setTimeout:delay}=require('node:timers/promises');
const {SocialStore}=require('./store.cjs');
const {createServer}=require('./http.cjs');
const {bothouseDirectory}=require('./bothouse/directory.cjs');

test('task bubbles resolve the current attempt in the original authorized history',async t=>{
  const store=new SocialStore(':memory:');
  const role={id:'fixture-editor',number:'bh_'+'7'.repeat(21),displayName:'南枝',configured:true};
  const owner='bubble_reader',password='fixture-password';
  let shared=true;
  const directory=bothouseDirectory(store,async()=>({contacts:shared?[role]:[]}));
  const first='给你一个任务：把周末散步的集合地点缩成一句话。';
  const second='给你一个任务：给河边的读书会起一个名字。';
  const release=Promise.withResolvers();
  const groupRelease=Promise.withResolvers();
  const receiver={
    identity:async(account,number)=>(await directory.resolveMember(account,number))?.id,
    async step(action,job,text){
      const receipt={role:role.id,key:job.request,boardId:job.prompt};
      if(!job.direct)await groupRelease.promise;
      if(text===first)await release.promise;
      if(text===first&&!job.attempt)return {...receipt,state:'failed'};
      const result=text===first?'周日上午十点，北门长椅见。':'河畔书友会';
      return {...receipt,state:'returned',text:result,sha256:createHash('sha256').update(result).digest('hex')};
    },
  };
  const server=createServer(store,{bothouse:directory,taskReceiver:receiver}).listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(async()=>{release.resolve();groupRelease.resolve();server.closeAllConnections();await new Promise(done=>server.close(done));store.db.close();});
  const origin='http://127.0.0.1:'+server.address().port;
  let cookie;
  async function api(route,body,status=200){
    const response=await fetch(origin+'/api/v1/'+route,{method:body?'POST':'GET',headers:{
      cookie:cookie??'','content-type':'application/json'},body:body&&JSON.stringify(body)});
    cookie=response.headers.getSetCookie()[0]?.split(';')[0]??cookie;
    const json=await response.json();assert.equal(response.status,status,JSON.stringify(json));return json;
  }
  await api('register',{number:owner,displayName:'林晓',password});
  const {conversation:{id:chat}}=await api('ai-contacts/start',{number:role.number,expectedAccount:owner});
  const messages='conversations/'+chat+'/messages';
  const send=async(text,clientId)=>(await api(messages,{text,clientId})).message;
  const a=await send(first,'first-task');
  let page,browser;
  if(process.env.ARCADE_TASK_BUBBLE_SCREENSHOT){
    const {chromium}=require('playwright');
    browser=await chromium.launch({channel:'msedge',args:['--disable-background-networking']});
    t.after(()=>browser.close());
    const context=await browser.newContext({baseURL:origin,viewport:{width:390,height:844},serviceWorkers:'block'});
    await context.request.post('/api/v1/login',{data:{number:owner,password}});
    page=await context.newPage();await page.goto(origin+'/#chat/'+chat);
    await page.getByText('等待接单',{exact:true}).waitFor();
  }
  const b=await send(second,'second-task');
  async function waitState(id,state){
    for(let i=0;i<160;i++){
      const {messages:rows}=await api(messages);
      if(rows.some(m=>m.id===id&&m.task?.state===state))return;
      await delay(50);
    }
    assert.fail('task '+id+' did not reach '+state);
  }
  await waitState(b.id,'returned');
  release.resolve();await waitState(a.id,'failed');
  const result=(id,attempt=0)=>messages+'/'+id+'/task-result?account='+owner+'&attempt='+attempt;
  const retry=messages+'/'+a.id+'/task-retry';
  const retryBody={expectedAccount:owner,attempt:0};
  shared=false;await api(retry,retryBody,404);shared=true;
  if(page)await page.getByRole('button',{name:'重试任务',exact:true}).click();
  else await api(retry,retryBody);
  await waitState(a.id,'returned');
  const secondPage=await api(result(b.id)),firstPage=await api(result(a.id,1));
  const firstResult=firstPage.anchor,secondResult=secondPage.anchor;
  assert(secondResult<firstResult);
  assert.match(firstPage.messages.find(row=>row.id===firstResult).text,/北门长椅见/);
  assert.match(secondPage.messages.find(row=>row.id===secondResult).text,/河畔书友会/);
  await api(result(a.id),undefined,404);
  await api(retry,retryBody);
  assert.equal((await api(result(a.id,1))).anchor,firstResult);
  if(page){
    const firstBubble=page.locator('[data-history-message="'+a.id+'"]');
    await firstBubble.getByRole('button',{name:'查看结果'}).waitFor();
    await firstBubble.scrollIntoViewIfNeeded();
    await page.screenshot({path:process.env.ARCADE_TASK_BUBBLE_SCREENSHOT});
    await firstBubble.getByRole('button',{name:'查看结果'}).click();
    await page.locator('.history-anchor[data-history-message="'+firstResult+'"]').waitFor();
  }
  for(let i=0;i<55;i++)store.send(owner,chat,{text:'散步随记 '+i,clientId:'walk-note-'+i});
  assert(!(await api(messages)).messages.some(row=>row.id===a.id));
  if(page){
    await page.reload();
    await page.getByRole('button',{name:'加载更早消息'}).click();
    await page.locator('[data-history-message="'+b.id+'"]').getByRole('button',{name:'查看结果'}).click();
    await page.locator('.history-anchor[data-history-message="'+secondResult+'"]').waitFor();
  }
  shared=false;await api(result(b.id),undefined,404);shared=true;
  const ownerCookie=cookie,friend='bubble_walker';
  cookie=undefined;
  await api('register',{number:friend,displayName:'周宁',password});
  const friendCookie=cookie;
  cookie=ownerCookie;
  store.openDirect(owner,friend);
  const group=store.createGroup(owner,'周末散步',[friend]).id;
  await api(result(b.id).replace(chat,group),undefined,404);
  await directory.group(owner,group,{number:role.number,expectedAccount:owner,enabled:true});
  const groupRoute='conversations/'+group+'/messages';
  const {message:assigned}=await api(groupRoute,{text:second,clientId:'group-task',mentionAccount:role.number});
  for(let i=0;i<55;i++)store.send(owner,group,{text:'行程讨论 '+i,clientId:'group-note-'+i});
  groupRelease.resolve();
  const groupResult=result(assigned.id).replace(chat,group);
  for(let i=0;i<100&&store.one('SELECT state FROM bothouse_work_orders WHERE prompt=?',assigned.id).state!=='returned';i++)await delay(30);
  const located=await api(groupResult);
  assert(!located.messages.some(m=>m.id===assigned.id));
  assert.match(located.messages.find(m=>m.id===located.anchor).text,/河畔书友会/);
  cookie=friendCookie;
  const friendResult=groupResult.replace('account='+owner,'account='+friend);
  assert.equal((await api(friendResult)).anchor,located.anchor);
  store.remove(owner,group,friend,false);await api(friendResult,undefined,404);
  store.addMembers(owner,group,[friend]);await api(friendResult,undefined,404);
  cookie=ownerCookie;
  await directory.group(owner,group,{number:role.number,expectedAccount:owner,enabled:false});
  await api(groupResult,undefined,404);
  store.run('UPDATE messages SET removed=1 WHERE id=?',secondResult);
  await api(result(b.id),undefined,404);
  t.diagnostic(JSON.stringify({chat,first:a.id,attempt:1,firstResult,second:b.id,secondResult,
    groupPrompt:assigned.id,groupResult:located.anchor,role:role.displayName,paged:55,browser:browser?.version()}));
});
