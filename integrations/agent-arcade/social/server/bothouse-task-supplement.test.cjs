'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {once}=require('node:events');
const {setTimeout:delay}=require('node:timers/promises');
const {SocialStore}=require('./store.cjs');
const {createServer}=require('./http.cjs');
const {bothouseDirectory}=require('./bothouse/directory.cjs');

test('only the source author can confirm a supplement to the same authorized role, once',async t=>{
  const store=new SocialStore(':memory:'),owner='supplement_lin',friend='supplement_zhou';
  const role={id:'fixture-editor',number:'bh_'+'7'.repeat(21),displayName:'南枝',configured:true};
  const originalText='给你一个任务：帮我总结附件',material='周日九点在东桥桥头集合。沿河向西走两公里，在河湾咖啡店休息。';
  const fullText=originalText+'\n\n补充材料：\n'+material,password='fixture-password';
  let granted=true;
  const directory=bothouseDirectory(store,async()=>({contacts:granted?[role]:[]}));
  const submissions=[];
  const receiver={
    identity:async(a,number)=>(await directory.resolveMember(a,number))?.id,
    async step(action,job,text){
      if(action==='submit')submissions.push({prompt:job.prompt,text});
      return {role:role.id,key:job.request,boardId:job.prompt,state:text===originalText?'waiting_input':'accepted'};
    }
  };
  const server=createServer(store,{bothouse:directory,taskReceiver:receiver}).listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(async()=>{await new Promise(done=>server.close(done));store.db.close();});
  const origin='http://127.0.0.1:'+server.address().port,cookies=new Map();
  async function post(a,route,data,status=200){
    const response=await fetch(origin+'/api/v1/'+route,{method:'POST',headers:{cookie:cookies.get(a)||'',
      'Content-Type':'application/json','X-Social-Account':a},body:JSON.stringify(data)});
    const cookie=response.headers.getSetCookie()[0];
    if(cookie)cookies.set(a,cookie.split(';')[0]);
    const result=await response.json();assert.equal(response.status,status,JSON.stringify(result));return result;
  }
  await post(owner,'register',{number:owner,displayName:'林晓',password});
  await post(friend,'register',{number:friend,displayName:'周宁',password});
  const other=store.openDirect(owner,friend).id;
  const chat=store.createGroup(owner,'周日河边小队',[friend]).id;
  await directory.group(owner,chat,{number:role.number,expectedAccount:owner,enabled:true});
  const messages='conversations/'+chat+'/messages';
  const {message:source}=await post(owner,messages,{clientId:'missing-attachment',text:originalText,mentionAccount:role.number});
  const route=messages+'/'+source.id+'/task-supplement';
  const payload={expectedAccount:owner,attempt:0,target:role.number,originalText,material,
    membershipRevision:store.access(owner,chat).membershipRevision};
  const count=()=>store.one('SELECT count(*) n FROM bothouse_work_orders').n;
  const sourceState=()=>store.one('SELECT state FROM bothouse_work_orders WHERE prompt=?',source.id).state;
  for(let i=0;i<100&&sourceState()!=='waiting_input';i++)await delay(30);
  assert.equal(sourceState(),'waiting_input');
  await post(friend,route,{...payload,expectedAccount:friend},404);
  await post(friend,route,payload,409);
  await post(owner,route.replace(chat,other),payload,404);
  await post(owner,route,{...payload,attempt:1},409);
  await post(owner,route,{...payload,target:'other-role'},404);
  await post(owner,route,{...payload,originalText:'另一项任务'},409);
  granted=false;await post(owner,route,payload,404);granted=true;
  const draft='周宁，散步路线我写到一半，晚点发你。';
  let browser;
  if(process.env.ARCADE_TASK_SUPPLEMENT_SCREENSHOT){
    const {chromium}=require('playwright');
    browser=await chromium.launch({channel:'msedge',args:['--disable-background-networking']});
    t.after(()=>browser.close());
    const context=await browser.newContext({baseURL:origin,viewport:{width:390,height:844}});
    await context.request.post('/api/v1/login',{data:{number:owner,password}});
    const page=await context.newPage();await page.goto(origin+'/#chat/'+chat);
    const control=name=>page.getByRole('button',{name,exact:true});
    await page.locator('#message').fill(draft);
    const input=page.getByRole('textbox',{name:'补充材料',exact:true});
    const start=async()=>{await control('补充材料').click();await input.fill(material);
      await control('预览新交办').click();assert.equal(await page.locator('.announcement-copy').innerText(),fullText);};
    let requests=0;
    page.on('request',req=>{if(req.url().endsWith('/task-supplement')&&req.method()==='POST')requests++;});
    await start();
    await control('取消').click();
    assert.equal(await page.locator('#message').inputValue(),draft);assert.equal(requests,0);assert.equal(count(),1);
    await start();await control('返回修改').click();
    assert.equal(await input.inputValue(),material);
    await control('预览新交办').click();
    await page.screenshot({path:process.env.ARCADE_TASK_SUPPLEMENT_SCREENSHOT});
    await control('确认新交办').click();
    await page.locator('#dialog').waitFor({state:'hidden'});
    assert.equal(requests,1);assert.equal(count(),2);assert.equal(await page.locator('#message').inputValue(),draft);
  }
  const [a,b]=await Promise.all([post(owner,route,payload),post(owner,route,payload)]);
  assert.equal(a.message.id,b.message.id);assert.equal(a.message.text,fullText);
  assert.equal(a.message.mention.number,role.number);assert.equal(a.message.conversationId,chat);
  assert.equal(a.message.sender.number,owner);assert.equal(count(),2);assert.equal(sourceState(),'waiting_input');
  for(let i=0;i<100&&submissions.length<2;i++)await delay(30);
  assert.deepEqual(submissions,[{prompt:source.id,text:originalText},{prompt:a.message.id,text:fullText}]);
  await directory.group(owner,chat,{number:role.number,expectedAccount:owner,enabled:false});
  await post(owner,route,payload,404);assert.equal(count(),2);
  t.diagnostic(JSON.stringify({source:source.id,confirmed:a.message.id,concurrentReplays:[a.message.id,b.message.id],
    sourceState:sourceState(),submittedTexts:submissions.map(row=>row.text),browser:browser?.version()}));
});
