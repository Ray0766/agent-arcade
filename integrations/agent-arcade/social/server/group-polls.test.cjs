'use strict';

const {test}=require('node:test');
const assert=require('node:assert/strict');
const {once}=require('node:events');
const {createHash}=require('node:crypto');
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
  assert.deepEqual(joined.entries,[{number:peer,displayName:'周宁',item:'保温壶',ready:false}]);
  await request(third,route,thermos,409);
  await request(third,route,claim(third,'claim-paper-cups',0,'纸杯'),409);
  await request(third,route,claim(third,'claim-paper-cups',1,'纸杯'));
  await request(peer,route,claim(peer,'thermos-ready',2,'保温壶',true));
  await request(third,route,claim(third,'cups-quantity',3,'三个纸杯'));
  const current=await view(owner);
  assert.equal(current.version,4);
  assert.deepEqual(current.entries,[
    {number:peer,displayName:'周宁',item:'保温壶',ready:true},
    {number:third,displayName:'陈屿',item:'三个纸杯',ready:false}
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

test('announcement preparation publishes one new explanation and card atomically for a late joiner',async t=>{
  const {store,owner,peer,third,api,request}=await pollGroup(t);
  const group=store.createGroup(owner,'周末河边散步',[peer]).id;
  const write=(account,clientId)=>({expectedAccount:account,membershipRevision:store.access(account,group).membershipRevision,clientId});
  const chat=(account,route,body,status)=>request(account,route,body,status,group);
  const groupRoute='/groups/'+group;
  const count=()=>store.one('SELECT count(*) AS n FROM messages WHERE chat=?',group).n;
  const original=store.send(owner,group,{clientId:'old-agreement',text:'周日十点半在北门集合，蓝色长椅见。'});
  const oldCard=(await chat(owner,'/preparations',{...write(owner,'old-preparations'),
    sourceMessageId:original.id,title:'原先的准备'})).message;
  const bytes=require('node:fs').readFileSync(require('node:path').join(__dirname,'../assets/stickers/whale-happy.png'));
  const photo=store.sendImage(owner,group,'old-photo',{bytes,mime:'image/png',width:bytes.readUInt32BE(16),height:bytes.readUInt32BE(20),
    digest:createHash('sha256').update(bytes).digest('hex')});
  const announcement=async (revision,text)=>(await api(owner,groupRoute+'/announcement',{
    action:'save',expectedAccount:owner,revision,text
  })).announcement;
  const initial=await announcement(null,original.text);
  await api(owner,groupRoute+'/members',{memberNumbers:[third]});
  const history=()=>chat(third,'/messages');
  assert.deepEqual((await history()).messages,[]);
  const preview=await api(third,groupRoute+'/announcement');
  assert.equal(preview.announcement.revision,initial.revision);
  const priorCount=count();
  await api(owner,groupRoute+'/announcement');
  assert.equal(count(),priorCount);
  assert.equal(store.one('SELECT count(*) AS n FROM group_preparation_announcement_receipts').n,0);
  const updated=await announcement(initial.revision,'周日十点半在北门集合，请新加入的伙伴准备纸杯。');
  const draft={...write(owner,'publish-new-preparation'),title:'北门集合准备',
    sourceAnnouncementRevision:initial.revision,sourceText:initial.text};
  assert.equal((await chat(owner,'/preparations',draft,409)).error.code,'preparation_announcement_changed');
  assert.equal(count(),priorCount);
  const confirmed={...draft,sourceAnnouncementRevision:updated.revision,sourceText:updated.text+'\n蓝色长椅见。'};
  await chat(owner,'/preparations',{...confirmed,sourceMessageId:original.id},400);
  store.db.exec('CREATE TEMP TRIGGER skip_preparation BEFORE INSERT ON group_preparations BEGIN SELECT RAISE(IGNORE); END');
  try {
    await chat(owner,'/preparations',confirmed,409);
    assert.equal(count(),priorCount);
  } finally {
    store.db.exec('DROP TRIGGER skip_preparation');
  }
  const [sent,retry]=await Promise.all([chat(owner,'/preparations',confirmed),chat(owner,'/preparations',confirmed)]);
  assert.deepEqual(sent,retry);
  const {sourceMessage,message}=sent;
  assert.equal(count(),priorCount+2);
  assert.equal(message.id,sourceMessage.id+1);
  assert.equal(sourceMessage.text,confirmed.sourceText);
  assert.equal(sourceMessage.attachment,undefined);
  assert.equal(message.preparation.sourceMessageId,sourceMessage.id);
  assert.equal(message.quote.id,sourceMessage.id);
  assert.deepEqual((await history()).messages.map(row=>row.id),[sourceMessage.id,message.id]);
  await chat(third,'/messages/'+photo.id+'/image',undefined,404);
  await chat(third,'/messages/'+oldCard.id+'/preparation?account='+third,undefined,404);
  const claimed=await chat(third,'/messages/'+message.id+'/preparation',{
    ...write(third,'accept-paper-cups'),expectedVersion:0,item:'纸杯',ready:false
  });
  assert.deepEqual(claimed.preparation.entries,[{number:third,displayName:'陈屿',item:'纸杯',ready:false}]);
  const latest=await announcement(updated.revision,'北门安排补充说明。');
  const verified=await chat(owner,'/preparations',confirmed);
  assert.equal(verified.sourceMessage.id,sourceMessage.id);
  assert.equal(verified.message.id,message.id);
  assert.deepEqual(verified.message.preparation,claimed.preparation);
  await chat(owner,'/preparations',{...confirmed,sourceText:'另一条说明'},409);
  const memberDraft={...confirmed,...write(third,'left-member-preparation'),sourceAnnouncementRevision:latest.revision};
  await api(third,groupRoute+'/leave',{});
  await chat(third,'/preparations',memberDraft,404);
  await api(owner,groupRoute+'/members',{memberNumbers:[third]});
  await chat(third,'/preparations',memberDraft,409);
  assert.equal(count(),priorCount+2);
});
