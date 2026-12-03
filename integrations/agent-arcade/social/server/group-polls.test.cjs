'use strict';

const {test}=require('node:test');
const assert=require('node:assert/strict');
const {once}=require('node:events');
const {SocialStore}=require('./store.cjs');
const {createServer}=require('./http.cjs');

async function pollGroup(t,groupTitle='周日河边小队'){
  const store=new SocialStore(':memory:');
  const server=createServer(store).listen(0,'127.0.0.1');
  t.after(async()=>{await new Promise(resolve=>server.close(resolve));store.db.close();});
  await once(server,'listening');
  const base='http://127.0.0.1:'+server.address().port+'/api/v1';
  const cookies=new Map();
  const owner='lin_xiao',peer='zhou_ning',third='chen_yu',guest='wai_ren';
  for(const [number,name] of [[owner,'林晓'],[peer,'周宁'],[third,'陈屿'],[guest,'访客']]){
    const response=await fetch(base+'/register',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({number,displayName:name,password:'synthetic-group-poll'})});
    assert.equal(response.status,200);
    cookies.set(number,response.headers.get('set-cookie').split(';')[0]);
  }
  const direct=store.decide(peer,store.request(owner,peer).id,true).conversation.id;
  store.decide(third,store.request(owner,third).id,true);
  const group=store.createGroup(owner,groupTitle,[peer,third]).id;
  async function api(account,route,body,status=200){
    const response=await fetch(base+route,{method:body?'POST':'GET',
      headers:{Cookie:cookies.get(account),'Content-Type':'application/json','X-Social-Account':account},
      body:body&&JSON.stringify(body)});
    const data=await response.json();
    assert([status].flat().includes(response.status),response.status+' '+JSON.stringify(data));
    return data;
  }
  const request=(account,route,body,status=200,chat=group)=>
    api(account,'/conversations/'+chat+route,body,status);
  const write=(account,clientId)=>({expectedAccount:account,membershipRevision:store.access(account,group).membershipRevision,clientId});
  return {store,owner,peer,third,guest,direct,group,request,write,api};
}

test('required supplies stay on the card when a member releases a claimed item',async t=>{
  const {store,owner,peer,third,group,request,write}=await pollGroup(t,'读书会');
  const source=store.send(owner,group,{clientId:'readers-meeting',text:'来读书会请带上必需品'});
  const create={...write(owner,'book-supplies'),sourceMessageId:source.id,title:'读书会准备',requiredItems:['保温壶','纸杯']};
  const {message}=await request(owner,'/preparations',create);
  const card=message.preparation,route='/messages/'+message.id+'/preparation';
  assert.deepEqual(card.requiredItems.map(r=>[r.requiredId,r.item,r.number]),[[1,'保温壶',null],[2,'纸杯',null]]);
  await request(owner,'/preparations',{...create,requiredItems:['纸杯']},409);
  const choice=(who,nonce,version,action)=>({...write(who,nonce),expectedVersion:version,requiredId:2,action});
  const bodies=[choice(peer,'cup-claim-a',card.version,'claim'),choice(third,'cup-claim-b',card.version,'claim')];
  const people=[peer,third];
  const results=await Promise.all(people.map((who,i)=>request(who,route,bodies[i],[200,409])));
  const i=results.findIndex(r=>r.preparation);
  assert.notEqual(i,-1);assert.equal(results[1-i].error.code,'preparation_changed');
  const chosen=results[i].preparation;
  assert.equal(chosen.requiredItems[1].number,people[i]);
  assert.equal((await request(people[i],route,bodies[i])).preparation.version,chosen.version);
  const marked=(await request(people[i],route,choice(people[i],'cups-ready',chosen.version,'ready'))).preparation;
  assert.equal(marked.requiredItems[1].ready,true);
  await request(people[1-i],route,choice(people[1-i],'foreign-release',marked.version,'release'),409);
  const freed=(await request(people[i],route,choice(people[i],'cup-release',marked.version,'release'))).preparation;
  assert.deepEqual(freed.requiredItems,card.requiredItems);
  const next=(await request(people[1-i],route,choice(people[1-i],'cup-new-owner',freed.version,'claim'))).preparation;
  assert.equal(next.requiredItems[1].number,people[1-i]);assert.equal(next.entries.length,1);
  const reread=await request(owner,route+'?account='+owner);assert.deepEqual(reread.preparation,next);
});

test('group poll messages keep one private choice per voter across reads, retries and membership changes',async t=>{
  const {store,owner,peer,third,guest,group,direct,request,write}=await pollGroup(t);
  const options=['北门蓝色长椅','东桥入口','桥下台阶'];
  const input={...write(owner,'create-first'),question:'周日在哪里碰面？',options};
  assert.equal((await request(owner,'/polls',{...input,options:['东桥',' 东桥 ']},400)).error.code,'poll_invalid');
  assert.equal((await request(owner,'/polls',{...input,membershipRevision:store.access(owner,direct).membershipRevision},400,direct)).error.code,'group_required');
  const [first,retry]=await Promise.all([request(owner,'/polls',input),request(owner,'/polls',input)]);
  assert.deepEqual(first,retry);
  assert.equal((await request(owner,'/polls',{...input,options:options.toReversed()},409)).error.code,'message_conflict');
  const {id,poll}=first.message;
  assert.equal(poll.myOptionId,null);
  assert.equal(poll.version,0);
  assert.deepEqual(poll.options.map(option=>option.text),options);
  const route='/messages/'+id+'/vote';
  const ballot=(account,optionId,clientId)=>({...write(account,clientId),optionId});
  const firstBallot=ballot(peer,1,'zhou-first');
  const secondBallot=ballot(third,2,'chen-first');
  const settled=await Promise.all([request(peer,route,firstBallot),request(peer,route,firstBallot),request(third,route,secondBallot)]);
  assert(settled.every(row=>row.poll.myOptionId!==null));
  const altered=ballot(peer,2,'zhou-alter');
  const {poll:changed}=await request(peer,route,altered);
  assert.equal(changed.total,2);
  assert.deepEqual(changed.options.map(option=>option.count),[0,2,0]);
  assert.equal(changed.version,3);
  assert.deepEqual((await request(peer,route,firstBallot)).poll,changed);
  assert.deepEqual((await request(peer,route,ballot(peer,2,'zhou-same'))).poll,changed);
  assert.equal((await request(peer,route,{...altered,optionId:3},409)).error.code,'message_conflict');
  assert.equal((await request(peer,route,{...altered,optionId:4},400)).error.code,'poll_option');
  assert.equal((await request(third,route,altered,409)).error.code,'poll_session');
  const updates='/messages?after='+id+'&reactionIds='+id+'&pollUpdates=1';
  const {messages,pollUpdates}=await request(owner,updates);
  assert.deepEqual(messages,[]);
  const ownerView={...changed,myOptionId:null};
  assert.deepEqual(pollUpdates[id],ownerView);
  assert.deepEqual(Object.keys(ownerView).sort(),['myOptionId','options','question','total','version']);
  assert.deepEqual(Object.keys(ownerView.options[0]).sort(),['count','id','text']);
  assert.equal((await request(third,'/messages')).messages.length,1);
  assert.deepEqual((await request(third,'/messages')).messages[0].poll,changed);
  assert.deepEqual((await request(peer,'/history-search?account='+peer+'&around='+id)).messages[0].poll,changed);
  assert.deepEqual((await request(owner,'')).conversation.lastMessage.poll,ownerView);
  await request(guest,updates,undefined,404);
  await request(guest,route,{...altered,expectedAccount:guest},404);
  store.remove(owner,group,peer,false);
  await request(peer,updates,undefined,404);
  store.addMembers(owner,group,[peer]);
  assert.deepEqual((await request(peer,updates)).pollUpdates,{});
  assert.deepEqual((await request(peer,'/messages')).messages,[]);
  assert.equal((await request(peer,route,altered,409)).error.code,'poll_session');
  assert.equal((await request(peer,route,ballot(peer,3,'zhou-rejoin'),404)).error.code,'unknown_poll');
  assert.deepEqual((await request(owner,updates)).pollUpdates[id],ownerView);
  store.run("UPDATE messages SET removed=1,body='' WHERE id=?",id);
  assert.deepEqual((await request(owner,updates)).pollUpdates,{});
  assert.equal((await request(third,'/messages')).messages[0].poll,undefined);
  assert.equal((await request(third,route,secondBallot,404)).error.code,'unknown_poll');
});

test('group event attendance follows the original message and current group membership',async t=>{
  const {store,owner,peer,third,group,direct,request,write}=await pollGroup(t);
  const create={...write(owner,'event-create'),title:'周日河边散步 · 东桥集合',location:'东桥入口的蓝色长椅',
    startsAt:'2026-11-28T23:00:00.000Z',timeZone:'Australia/Sydney'};
  for(const change of [{startsAt:'2026-02-31T09:00:00.000Z'},{timeZone:'Nowhere/City'},{location:'  '}])
    await request(owner,'/events',{...create,...change},400);
  await request(owner,'/events',create,400,direct);
  const [first,retry]=await Promise.all([request(owner,'/events',create),request(owner,'/events',create)]);
  assert.deepEqual(retry,first);
  const {message}=first,id=message.id,route='/messages/'+id+'/attendance';
  assert.equal(message.event.title,create.title);
  assert.equal(message.event.total,0);
  await request(owner,'/events',{...create,location:'北门'},409);
  const signup={...write(peer,'event-zhou-join'),attending:true};
  await Promise.all([request(peer,route,signup),request(peer,route,signup),
    request(third,route,{...write(third,'event-chen-join'),attending:true})]);
  const update='/messages?after='+id+'&reactionIds='+id+'&eventUpdates=1';
  const view=async account=>(await request(account,update)).eventUpdates[id];
  const joined=await view(peer);
  assert.deepEqual(joined.participants,[{number:third,displayName:'陈屿'},{number:peer,displayName:'周宁'}]);
  assert.deepEqual([joined.total,joined.version,joined.myAttending],[2,2,true]);
  assert.equal((await view(owner)).myAttending,false);
  assert.deepEqual((await request(peer,'/history-search?account='+peer+'&around='+id)).messages[0].event,joined);
  assert.deepEqual((await request(peer,'')).conversation.lastMessage.event,joined);
  assert.equal((await request(peer,'/messages')).messages.length,1);
  const second=store.createGroup(owner,'另一河边小队',[peer,third]).id;
  const otherWrite={...signup,membershipRevision:store.access(peer,second).membershipRevision};
  await request(peer,route,otherWrite,404,second);
  assert.deepEqual((await request(peer,update,undefined,200,second)).eventUpdates,{});
  await request(third,route,signup,409);
  await request(peer,route,{...signup,attending:false},409);
  const cancel={...write(peer,'event-zhou-cancel'),attending:false};
  const cancelled=(await request(peer,route,cancel)).event;
  assert.deepEqual([cancelled.myAttending,cancelled.total,cancelled.version],[false,1,3]);
  assert.deepEqual((await request(peer,route,signup)).event,cancelled);
  assert.deepEqual((await request(peer,route,cancel)).event,cancelled);
  assert.equal((await request(owner,'/events',create)).message.id,id);
  store.remove(owner,group,third,false);
  const empty=await view(owner);
  assert.deepEqual([empty.total,empty.participants,empty.version],[0,[],4]);
  await request(third,update,undefined,404);
  await request(third,route,{...signup,expectedAccount:third},404);
  store.addMembers(owner,group,[third]);
  assert.deepEqual((await request(third,update)).eventUpdates,{});
  assert.equal((await request(third,'/messages')).messages.length,0);
  await request(third,route,{...write(third,'event-rejoin'),attending:true},404);
  assert.deepEqual(await view(owner),empty);
  store.run("UPDATE messages SET removed=1,body='' WHERE id=?",id);
  assert.deepEqual((await request(owner,update)).eventUpdates,{});
  await request(peer,route,signup,404);
});

test('preparation claims follow the original group text, each member and the current history floor',async t=>{
  const {store,owner,peer,third,guest,direct,group,request,write}=await pollGroup(t,'周末河边散步');
  const source=store.send(owner,group,{text:'周日十点半在北门集合，蓝色长椅见。',clientId:'preparation-source'});
  const create={...write(owner,'preparation-create'),sourceMessageId:source.id,title:'出发前准备'};
  const count=()=>store.one('SELECT count(*) n FROM messages WHERE chat=?',group).n;
  await request(owner,'/messages');
  assert.equal(count(),1);
  await request(owner,'/preparations',create,400,direct);
  store.decide(guest,store.request(owner,guest).id,true);
  store.addMembers(owner,group,[guest]);
  const [{message},retry]=await Promise.all([request(owner,'/preparations',create),request(owner,'/preparations',create)]);
  assert.deepEqual(message,retry.message);
  assert.equal(message.quote.id,source.id);
  assert.deepEqual(message.preparation.entries,[]);
  assert.equal(count(),2);
  await request(owner,'/preparations',{...create,title:'另一次准备'},409);
  await request(peer,'/preparations',{...write(peer,'another-card'),sourceMessageId:message.id,title:'另一次准备'},400);
  const route='/messages/'+message.id+'/preparation';
  const view=async account=>(await request(account,route+'?account='+account)).preparation;
  const claim=(account,nonce,expectedVersion,item,ready=false)=>({...write(account,nonce),expectedVersion,item,ready});
  const thermos=claim(peer,'claim-thermos',0,'保温壶');
  const {preparation:joined}=await request(peer,route,thermos);
  const thermosId=joined.entries[0].claimId;
  assert(Number.isSafeInteger(thermosId));
  assert.deepEqual(joined.entries,[{claimId:thermosId,number:peer,displayName:'周宁',item:'保温壶',ready:false}]);
  await request(third,route,thermos,409);
  await request(third,route,claim(third,'claim-paper-cups',0,'纸杯'),409);
  const cups=await request(third,route,claim(third,'claim-paper-cups',1,'纸杯'));
  const cupsId=cups.preparation.entries.find(entry=>entry.number===third).claimId;
  assert.notEqual(cupsId,thermosId);
  await request(peer,route,claim(peer,'thermos-ready',2,'保温壶',true));
  await request(third,route,claim(third,'cups-quantity',3,'三个纸杯'));
  const current=await view(owner);
  assert.equal(current.version,4);
  assert.deepEqual(current.entries,[
    {claimId:thermosId,number:peer,displayName:'周宁',item:'保温壶',ready:true},
    {claimId:cupsId,number:third,displayName:'陈屿',item:'三个纸杯',ready:false}
  ]);
  assert.deepEqual((await request(peer,route,thermos)).preparation,current);
  await request(peer,route,{...thermos,ready:true},409);
  await request(third,route,{...claim(third,'write-for-peer',4,'新物品'),account:peer},400);
  const around=await request(owner,'/history-search?account='+owner+'&around='+message.id);
  assert.deepEqual(around.messages.find(m=>m.id===message.id).preparation,current);
  assert.equal(around.messages.find(m=>m.id===source.id).text,source.text);
  const updates='/messages?after='+message.id+'&reactionIds='+message.id+'&preparationUpdates=1';
  assert.deepEqual((await request(peer,updates)).preparationUpdates[message.id],current);
  await request(guest,route+'?account='+guest,undefined,404);
  const hidden=(await request(guest,'/messages')).messages.find(m=>m.id===message.id);
  assert.deepEqual(hidden.quote,{unavailable:true});
  assert.equal(hidden.preparation,undefined);
  await request(third,route+'?account='+peer,undefined,409);
  await request(owner,route+'?account='+owner,undefined,400,direct);
  const other=store.createGroup(owner,'另一散步群',[peer,third]).id;
  await request(owner,route+'?account='+owner,undefined,404,other);
  const withdrawn=(await request(peer,route,claim(peer,'release-thermos',4,null))).preparation;
  assert.deepEqual(withdrawn.entries,current.entries.slice(1));
  const back=(await request(peer,route,claim(peer,'reclaim-thermos',5,'保温壶'))).preparation;
  assert.deepEqual(back.entries.map(x=>x.number),[third,peer]);
  store.remove(owner,group,third,false);
  assert.deepEqual((await view(owner)).entries.map(x=>x.number),[peer]);
  await request(third,route+'?account='+third,undefined,404);
  store.addMembers(owner,group,[third]);
  await request(third,route+'?account='+third,undefined,404);
  await request(third,route,claim(third,'old-card-after-rejoin',7,'纸杯'),404);
  store.recallMessage(owner,group,source.id,{expectedAccount:owner,revision:create.membershipRevision});
  await request(peer,route,thermos,404);
  await request(owner,'/preparations',create,404);
  await request(owner,route+'?account='+owner,undefined,404);
  assert.deepEqual((await request(owner,updates)).preparationUpdates,{});
  assert.equal(count(),2);
});

test('pending preparations page only includes the signed-in member’s visible unfinished claims',async t=>{
  const {store,owner,peer,third,group,request,api,write}=await pollGroup(t,'周末河边散步');
  const other=store.createGroup(owner,'周日河边小队',[peer,third]).id;
  const source=store.send(owner,group,{text:'周日十点半在北门集合，蓝色长椅见。',clientId:'preparation-source'});
  const otherSource=store.send(owner,other,{text:'东桥集合，坐靠水的一侧。',clientId:'preparation-source'});
  const card=async (chat,original,title,clientId)=>(await request(owner,'/preparations',{
    expectedAccount:owner,membershipRevision:store.access(owner,chat).membershipRevision,
    clientId,sourceMessageId:original.id,title
  },200,chat)).message.id;
  const claim=(account,chat,id,clientId,expectedVersion,item,ready=false)=>request(account,'/messages/'+id+'/preparation',{
    expectedAccount:account,membershipRevision:store.access(account,chat).membershipRevision,clientId,expectedVersion,item,ready
  },200,chat);
  const path='/message-pending/preparations?account=';
  const pending=(account,before)=>api(account,path+account+(before?'&before='+before:''));
  const privatePath='/message-pending?account=';
  const privateMark={expectedAccount:peer,chat:group,message:source.id,revision:write(peer,'private-mark').membershipRevision};
  const first=await card(group,source,'出发前准备','preparation-card-1');
  const second=await card(other,otherSource,'野餐准备','preparation-card-2');
  await claim(peer,group,first,'claim-first',0,'保温壶');
  await claim(third,group,first,'claim-cups',1,'纸杯');
  await claim(peer,other,second,'claim-second',0,'保温壶');
  assert.deepEqual((await api(peer,privatePath+peer)).messages,[]);
  await api(peer,'/message-pending',{...privateMark,pending:true});
  const changes=()=>store.one('SELECT total_changes() AS n').n;
  const previous=changes();
  assert.deepEqual(await pending(peer),{preparations:[
    {id:second,conversationId:other,item:'保温壶',title:'野餐准备',groupName:'周日河边小队'},
    {id:first,conversationId:group,item:'保温壶',title:'出发前准备',groupName:'周末河边散步'}
  ],nextBefore:null});
  assert.equal(changes(),previous);
  await api(third,path+peer,undefined,409);
  await api(peer,path+peer+'&before=0',undefined,400);
  assert.deepEqual((await pending(third)).preparations.map(row=>row.item),['纸杯']);
  await api(peer,'/message-pending',{...privateMark,pending:false});
  assert.equal((await pending(peer)).preparations.length,2);
  await claim(peer,group,first,'claim-ready',2,'保温壶',true);
  assert.deepEqual((await pending(peer)).preparations.map(row=>row.id),[second]);
  await claim(peer,other,second,'claim-withdraw',1,null);
  assert.deepEqual((await pending(peer)).preparations,[]);

  // Build enough cards to put eligible items past the page boundary. Include newer items
  // with an inaccessible source or a completed claim so they cannot consume page slots.
  const ids=[];
  for(let index=0;index<23;index++){
    const id=await card(other,otherSource,'野餐准备 '+index,'page-card-'+index);
    await claim(peer,other,id,'page-claim-'+index,0,'餐垫',index===22);
    if(index!==22)ids.unshift(id);
  }
  const hiddenSource=store.send(owner,other,{text:'已撤回的安排',clientId:'hidden-preparation-source'});
  const hidden=await card(other,hiddenSource,'临时安排','hidden-card');
  await claim(peer,other,hidden,'hidden-claim',0,'水杯');
  store.recallMessage(owner,other,hiddenSource.id,{expectedAccount:owner,revision:store.access(owner,other).membershipRevision});
  const page=await pending(peer);
  assert.deepEqual(page.preparations.map(row=>row.id),ids.slice(0,20));
  assert.equal(page.nextBefore,String(ids[19]));
  const last=await pending(peer,page.nextBefore);
  assert.deepEqual(last.preparations.map(row=>row.id),ids.slice(20));
  assert.equal(last.nextBefore,null);

  store.remove(owner,other,peer,false);
  assert.deepEqual((await pending(peer)).preparations,[]);
  store.addMembers(owner,other,[peer]);
  assert.deepEqual((await pending(peer)).preparations,[]);
  store.recallMessage(owner,group,first,{expectedAccount:owner,revision:store.access(owner,group).membershipRevision});
  assert.deepEqual((await pending(third)).preparations,[]);
});

test('individual preparation items retain their identity across updates, retries and pending pages',async t=>{
  const {store,owner,peer,third,group,request,api,write}=await pollGroup(t,'周日河边小队');
  const source=store.send(owner,group,{clientId:'multi-source',text:'周日河边集合，请带上水和杯子。'});
  const {message}=await request(owner,'/preparations',{...write(owner,'multi-card'),title:'散步物品',sourceMessageId:source.id});
  const route='/messages/'+message.id+'/preparation';
  const read=async who=>(await request(who,route+'?account='+who)).preparation;
  const claim=(who,nonce,version,claimId,item,ready=false)=>({...write(who,nonce),expectedVersion:version,claimId,item,ready});
  const pending=(account,cursor='')=>api(account,'/message-pending/preparations?v=2&account='+account+(cursor?'&before='+cursor:''));
  const add=claim(peer,'add-thermos',0,null,'保温壶',true);
  const [first,retry]=await Promise.all([request(peer,route,add),request(peer,route,add)]);
  assert.deepEqual(first,retry);
  const thermos=first.preparation.entries[0].claimId;
  const second=await request(peer,route,claim(peer,'add-paper-cups',1,null,'纸杯'));
  const cups=second.preparation.entries[1].claimId;
  assert(cups>thermos);
  assert.deepEqual((await read(third)).entries.map(e=>[e.number,e.item,e.ready]),[[peer,'保温壶',true],[peer,'纸杯',false]]);
  const page=await pending(peer);
  assert.deepEqual(page.preparations,[{id:message.id,claimId:cups,conversationId:group,item:'纸杯',title:'散步物品',groupName:'周日河边小队'}]);
  assert.deepEqual((await pending(third)).preparations,[]);
  await request(third,route,claim(third,'change-peer-item',2,cups,'雨具'),404);
  await request(peer,route,{...write(peer,'legacy-ambiguous'),expectedVersion:2,item:null,ready:false},409);
  await request(peer,route,claim(peer,'add-paper-cups',1,thermos,'纸杯'),409);
  await request(peer,route,claim(peer,'ready-paper-cups',2,cups,'三个纸杯',true));
  assert.deepEqual((await pending(peer)).preparations,[]);
  assert.deepEqual((await read(owner)).entries.map(e=>[e.claimId,e.item,e.ready]),[[thermos,'保温壶',true],[cups,'三个纸杯',true]]);
  const race=await Promise.all([request(peer,route,claim(peer,'release-thermos',3,thermos,null),[200,409]),
    request(peer,route,claim(peer,'reopen-cups',3,cups,'三个纸杯'),[200,409])]);
  assert.equal(race.filter(r=>r.preparation).length,1);
  let state=await read(peer);
  if(state.entries.some(e=>e.claimId===thermos))state=(await request(peer,route,claim(peer,'release-again',state.version,thermos,null))).preparation;
  await request(peer,route,claim(peer,'stale-thermos-id',state.version,thermos,'新物品'),404);
  let version=state.version;
  const ids=[];
  for(let i=0;i<22;i++){
    const made=await request(peer,route,claim(peer,'more-items-'+i,version,null,'路线物品 '+i));
    ids.unshift(made.preparation.entries.at(-1).claimId);
    version=made.preparation.version;
  }
  const one=await pending(peer),two=await pending(peer,one.nextBefore);
  assert.equal(one.preparations.length,20);
  assert.equal(two.nextBefore,null);
  const actual=[...one.preparations,...two.preparations].map(e=>e.claimId);
  assert.deepEqual(actual.slice(0,22),ids);
  assert.equal(new Set(actual).size,actual.length);
  const old=await api(peer,'/message-pending/preparations?account='+peer);
  assert.equal(old.preparations.length,1);
  store.remove(owner,group,peer,false);
  store.addMembers(owner,group,[peer]);
  assert.deepEqual((await pending(peer)).preparations,[]);
  await request(peer,route+'?account='+peer,undefined,404);
});
