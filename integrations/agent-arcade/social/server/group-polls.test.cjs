'use strict';

const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {join}=require('node:path');
const {once}=require('node:events');
const {SocialStore}=require('./store.cjs');
const {createServer}=require('./http.cjs');
const {createPoll,vote,closePoll}=require('./group-polls.cjs');
const {randomUUID}=require('node:crypto');
const {tmpdir}=require('node:os');
const {join}=require('node:path');
const {rmSync}=require('node:fs');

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

test('personal event list keeps an active registration through the event location’s day',async t=>{
  const {store,owner,peer,third,group,api,request,write}=await pollGroup(t,'河边小队');
  const instant=value=>Date.parse(value);
  t.mock.timers.enable({apis:['Date'],now:instant('2026-11-28T23:29:00.000Z')});
  const startsAt='2026-11-28T23:30:00.000Z',timeZone='Australia/Sydney';
  const location='东入口桥下台阶';
  async function event(clientId,title,begin=startsAt){
    const {message}=await request(owner,'/events',{
      ...write(owner,clientId),title,startsAt:begin,timeZone,location
    });
    await request(peer,'/messages/'+message.id+'/attendance',{...write(peer,clientId+'-join'),attending:true});
    return message.id;
  }
  const main=await event('event-day-main','周日河边散步');
  const legacy=await event('event-day-legacy','旧档无时区');
  store.run("UPDATE group_message_events SET time_zone='' WHERE message=?",legacy);
  const cancelled=await event('event-day-cancelled','昨日已取消','2026-11-27T23:30:00.000Z');
  await request(owner,'/messages/'+cancelled+'/cancel-event',{...write(owner,'cancel-prev-event'),expectedRevision:0});
  const list=(account=peer)=>api(account,'/my-group-events?account='+account);
  const rows=async ()=>(await list()).events;
  const goTo=id=>request(peer,'/history-search?account='+peer+'&around='+id);
  const changes=()=>store.one('SELECT total_changes() AS n').n;
  const futureAndCancelled=await rows();
  assert.deepEqual(futureAndCancelled.map(item=>item.id),[main,legacy,cancelled]);
  assert.equal(futureAndCancelled[1].timeZone,undefined);
  assert(futureAndCancelled.every(item=>item.startedToday===undefined));
  assert.equal((await list(third)).events.length,0);
  await api(peer,'/my-group-events?account='+owner,undefined,409);
  const previous=changes();
  for(const now of ['2026-11-28T23:30:00.000Z','2026-11-28T23:35:00.000Z','2026-11-29T12:59:59.999Z']){
    t.mock.timers.setTime(instant(now));
    const listed=await rows();
    assert.deepEqual(listed.map(item=>item.id),[main,cancelled]);
    assert.deepEqual(listed[0],{id:main,chatId:group,groupName:'河边小队',title:'周日河边散步',
      startsAt,timeZone,location,cancelledAt:null,startedToday:true});
    assert.equal(listed[1].startedToday,undefined);
    const context=await goTo(main);
    assert.equal(context.anchor,main);
    const card=context.messages.find(item=>item.id===main).event;
    assert.deepEqual([card.myAttending,card.myArrived,card.location],[true,false,location]);
    assert.equal(context.messages.find(item=>item.id===legacy).event.timeZone,undefined);
  }
  t.mock.timers.setTime(instant('2026-11-29T13:00:00.000Z'));
  assert.deepEqual((await rows()).map(item=>item.id),[cancelled]);
  assert.equal(changes(),previous);
  assert.equal(store.one('SELECT count(*) AS n FROM conversation_reads').n,0);
  const edit=(clientId,expectedRevision,startsAt,timeZone,location)=>request(owner,'/messages/'+main+'/edit-event',{
    ...write(owner,clientId),expectedRevision,startsAt,timeZone,location
  });
  await edit('event-zone-paris',0,startsAt,'Europe/Paris','改在东桥书亭');
  const [changed]=await rows();
  assert.deepEqual([changed.id,changed.timeZone,changed.location,changed.startedToday],
    [main,'Europe/Paris','改在东桥书亭',true]);
  await edit('event-moved-tomorrow',1,'2026-11-30T00:00:00.000Z','Europe/Paris','改在东桥书亭');
  const [future]=await rows();
  assert.deepEqual([future.id,future.startedToday],[main,undefined]);
  await request(peer,'/messages/'+main+'/attendance',{...write(peer,'leave-event-signup'),attending:false});
  assert.deepEqual((await rows()).map(item=>item.id),[cancelled]);
  await request(peer,'/messages/'+main+'/attendance',{...write(peer,'rejoin-event-signup'),attending:true});
  store.run('UPDATE messages SET removed=1 WHERE id=?',main);
  assert.deepEqual((await rows()).map(item=>item.id),[cancelled]);
  await request(peer,'/history-search?account='+peer+'&around='+main,undefined,404);
  await api(peer,'/groups/'+group+'/leave',{});
  assert.deepEqual(await rows(),[]);
  await api(owner,'/groups/'+group+'/members',{memberNumbers:[peer]});
  assert.deepEqual(await rows(),[]);
});

test('group poll messages keep one private choice per voter across reads, retries and membership changes',async t=>{
  const {store,owner,peer,third,guest,direct,group,request,write}=await pollGroup(t);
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
  const ownerView={...changed,myOptionId:null,canClose:true};
  assert.deepEqual(pollUpdates[id],ownerView);
  assert.deepEqual(Object.keys(ownerView).sort(),['canClose','closed','myOptionId','options','question','total','version']);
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

test('only the visible poll author can close; racing and repeated operations preserve the final result',async t=>{
  const {store,owner,peer,third,group,request,write}=await pollGroup(t);
  const input={...write(peer,'create-for-close'),question:'周日走哪一段？',options:['河边步道','桥上观景']};
  const {message}=await request(peer,'/polls',input);
  const route='/messages/'+message.id;
  const updates='/messages?after='+message.id+'&reactionIds='+message.id+'&pollUpdates=1';
  const close=write(peer,'close-first'),initial={...write(owner,'owner-first'),optionId:1};
  assert.deepEqual([message.poll.closed,message.poll.canClose],[false,true]);
  assert.equal((await request(owner,updates)).pollUpdates[message.id].canClose,false);
  assert.equal((await request(owner,route+'/close-poll',write(owner,'owner-close'),403)).error.code,'poll_creator_only');
  await request(owner,route+'/vote',initial);
  const racing={...write(third,'third-at-close'),optionId:2};
  const [raced,ended,repeated]=await Promise.all([
    request(third,route+'/vote',racing,[200,409]),request(peer,route+'/close-poll',close),request(peer,route+'/close-poll',close)
  ]);
  if(raced.error)assert.equal(raced.error.code,'poll_closed');
  const counts=raced.poll?[1,1]:[1,0];
  assert.deepEqual(ended,repeated);
  const {poll}=ended;
  assert.deepEqual([poll.closed,poll.canClose,poll.total,poll.version],[true,false,counts[0]+counts[1],2+counts[1]]);
  assert.deepEqual(poll.options.map(option=>option.count),counts);
  assert.deepEqual(await request(peer,route+'/close-poll',write(peer,'close-again')),ended);
  assert.equal((await request(owner,route+'/close-poll',write(owner,'owner-after'),403)).error.code,'poll_creator_only');
  assert.equal((await request(third,route+'/vote',{...write(third,'late-vote'),optionId:1},409)).error.code,'poll_closed');
  const ownerFinal={...poll,myOptionId:1};
  assert.deepEqual((await request(owner,route+'/vote',initial)).poll,ownerFinal);
  assert.deepEqual((await request(owner,updates)).pollUpdates[message.id],ownerFinal);
  assert.deepEqual((await request(peer,'/messages')).messages.map(row=>row.poll),[poll]);
  assert.deepEqual((await request(peer,'/polls',input)).message.poll,poll);
  store.remove(owner,group,peer,false);
  await request(peer,route+'/close-poll',close,404);
  store.addMembers(owner,group,[peer]);
  assert.equal((await request(peer,route+'/close-poll',close,409)).error.code,'poll_session');
  assert.equal((await request(peer,route+'/close-poll',write(peer,'after-rejoin'),404)).error.code,'unknown_poll');
});

test('an existing poll opens on upgrade and its final version and counts survive reopening',t=>{
  const filename=join(tmpdir(),'arcade-poll-'+randomUUID()+'.sqlite');
  let store=new SocialStore(filename);
  t.after(()=>{
    if(store.db.isOpen)store.db.close();
    for(const suffix of ['','-wal','-shm'])rmSync(filename+suffix,{force:true});
  });
  const author='lin_xiao',voter='zhou_ning';
  for(const account of [author,voter])store.register(account,account,'human','fixture');
  store.decide(voter,store.request(author,voter).id,true);
  const chat=store.createGroup(author,'步道集合',[voter]).id;
  const authorScope={expectedAccount:author,membershipRevision:store.access(author,chat).membershipRevision};
  const {message}=store.transaction(()=>createPoll(store,author,chat,{...authorScope,clientId:'legacy-create',
    question:'从哪座桥出发？',options:['东桥','西桥']}));
  store.transaction(()=>vote(store,voter,chat,message.id,{expectedAccount:voter,clientId:'legacy-vote',optionId:2,
    membershipRevision:store.access(voter,chat).membershipRevision}));
  // The previous schema had the poll, options, votes and receipts but no closure table.
  store.db.exec('DROP TABLE group_poll_closures');
  store.db.close();
  store=new SocialStore(filename);
  const read=()=>store.history(voter,chat,new URLSearchParams())[0].poll;
  const open=read();
  assert.deepEqual([open.closed,open.myOptionId,open.total,open.version],[false,2,1,1]);
  store.transaction(()=>closePoll(store,author,chat,message.id,{...authorScope,clientId:'close-legacy'}));
  store.db.close();
  store=new SocialStore(filename);
  assert.deepEqual(read(),{...open,closed:true,version:2});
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

test('the visible event creator corrects meeting details without replacing concurrent attendance',async t=>{
  const {store,owner,peer,third,group,request,write}=await pollGroup(t);
  // The sender is an ordinary member. Group ownership alone grants no edit right.
  const input={...write(peer,'event-create'),title:'周末散步',startsAt:'2026-11-28T23:30:00.000Z',timeZone:'Australia/Sydney',location:'河边'};
  const {message}=await request(peer,'/events',input),id=message.id,path='/messages/'+id;
  const edit={...write(peer,'event-correct'),expectedRevision:0,startsAt:input.startsAt,timeZone:input.timeZone,location:'桥下台阶'};
  await request(owner,path+'/edit-event',{...edit,...write(owner,'owner-edit')},403);
  const attend=(a,nonce)=>request(a,path+'/attendance',{...write(a,nonce),attending:true});
  await attend(owner,'owner-joins');
  await Promise.all([attend(third,'third-joins'),request(peer,path+'/edit-event',edit),request(peer,path+'/edit-event',edit)]);
  const current=(await request(peer,path+'/edit-event',edit)).event;
  assert.deepEqual([current.version,current.editRevision,current.lastEdit,current.total,current.myAttending],
    [3,1,{time:false,location:true},2,false]);
  assert.equal(current.location,'桥下台阶');
  assert.equal((await request(peer,'/events',input)).message.id,id);
  await request(peer,'/events',{...input,location:edit.location},409);
  await request(peer,path+'/edit-event',{...edit,location:'改写旧请求'},409);
  await request(peer,path+'/edit-event',{...edit,clientId:'stale-edit'},409);
  const later={...edit,clientId:'time-edit',expectedRevision:1,startsAt:'2026-11-29T00:15:00.000Z'};
  const updated=(await request(peer,path+'/edit-event',later)).event;
  assert.deepEqual([updated.lastEdit,updated.version,updated.total],[{time:true,location:false},4,2]);
  assert.deepEqual((await request(peer,path+'/edit-event',edit)).event,updated);
  const read=(await request(third,'/messages?after='+id+'&reactionIds='+id+'&eventUpdates=1')).eventUpdates[id];
  assert.equal(typeof read.myRegistration,'string');
  assert.deepEqual(read,{...updated,myAttending:true,myRegistration:read.myRegistration,canEdit:false});
  assert.equal((await request(owner,'/messages')).messages.length,1);
  store.remove(owner,group,peer,false);
  await request(peer,path+'/edit-event',later,404);
  store.addMembers(owner,group,[peer]);
  await request(peer,path+'/edit-event',{...later,...write(peer,'rejoin-edit')},404);
});

test('event arrivals are self-reported and bound to a single registration',async t=>{
  const {store,owner,peer,third,group,request,write}=await pollGroup(t);
  const {message}=await request(owner,'/events',{...write(owner,'fixture-event'),title:'河边见',location:'桥头',
    startsAt:'2026-11-28T23:30:00.000Z',timeZone:'Australia/Sydney'});
  const path='/messages/'+message.id,change=path+'/arrival',signup=path+'/attendance';
  const updates='/messages?after='+message.id+'&reactionIds='+message.id+'&eventUpdates=1';
  const register=async(account,nonce)=>(await request(account,signup,{...write(account,nonce),attending:true})).event;
  await register(peer,'first-signup');
  // Simulate an existing signup made by the previous release.
  store.db.exec('DROP TRIGGER group_event_registration_created; DROP TABLE group_event_checkins');
  store.db.exec(readFileSync(join(__dirname,'schema.sql'),'utf8'));
  const first=(await request(peer,updates)).eventUpdates[message.id];
  assert.match(first.myRegistration,/^[a-f0-9]{32}$/);
  assert.equal(first.myArrived,false);
  const yes={...write(peer,'first-arrival'),registration:first.myRegistration,arrived:true};
  await request(owner,change,{...yes,...write(owner,'report-other')},409);
  await request(peer,change,{...yes,number:third},400);
  await register(third,'chen-signup');
  await request(third,change,{...yes,...write(third,'wrong-registration')},409);
  const [one,two]=await Promise.all([request(peer,change,yes),request(peer,change,yes)]);
  assert.deepEqual(one,two);
  assert.equal(one.event.myArrived,true);
  const view=async account=>(await request(account,updates)).eventUpdates[message.id];
  const seen=await view(owner);
  assert.equal(seen.myRegistration,undefined);
  assert.deepEqual(seen.participants,[{number:third,displayName:'陈屿'},{number:peer,displayName:'周宁',arrived:true}]);
  const undo={...yes,clientId:'undo-arrival',arrived:false};
  await request(peer,change,undo);
  assert.equal((await request(peer,change,yes)).event.myArrived,false);
  await request(peer,change,{...yes,arrived:false},409);
  await Promise.all([request(peer,change,{...yes,clientId:'racing-arrival'},[200,409]),
    request(peer,signup,{...write(peer,'cancel-signup'),attending:false})]);
  const newSignup=await register(peer,'new-signup');
  assert.notEqual(newSignup.myRegistration,first.myRegistration);
  assert.equal(newSignup.myArrived,false);
  await request(peer,change,{...yes,clientId:'delayed-arrival'},409);
  await request(peer,change,{...yes,registration:newSignup.myRegistration,clientId:'new-arrival'});
  store.remove(owner,group,peer,false);
  assert.deepEqual((await view(owner)).participants,[{number:third,displayName:'陈屿'}]);
  await request(peer,change,undo,404);
  store.addMembers(owner,group,[peer]);
  assert.equal(await view(peer),undefined);
  await request(peer,change,{...yes,...write(peer,'rejoin-arrival')},404);
});

test('meeting changes reach the other current registrants and resolve only to a visible card',async t=>{
  const {store,group,owner,peer,third,api,request,write}=await pollGroup(t);
  const original={startsAt:'2026-12-05T23:00:00.000Z',timeZone:'Australia/Sydney',location:'东桥'};
  const {message}=await request(owner,'/events',{...write(owner,'create-meeting'),...original,title:'周末散步'});
  const route='/messages/'+message.id;
  const list=account=>'/group-event-change-reminders?account='+account;
  const target=account=>list(account)+'&chatId='+group+'&messageId='+message.id;
  const attend=(who,value,nonce)=>request(who,route+'/attendance',{...write(who,nonce),attending:value});
  const change=(revision,nonce,fields)=>({...write(owner,nonce),...original,...fields,expectedRevision:revision});
  const edit=body=>request(owner,route+'/edit-event',body);
  await attend(peer,true,'zhou-joins');
  await attend(owner,true,'owner-joins');
  await edit(change(0,'no-change',{}));
  assert.deepEqual(await api(peer,list(peer)),{items:[],next:null});
  const moved=change(0,'move-to-north',{location:'北门蓝色长椅'});
  await edit(moved);
  const first=(await api(peer,target(peer))).item;
  assert.equal(first.messageId,message.id);
  assert.equal(first.location,'北门蓝色长椅');
  assert.equal(first.locationChanged,true);
  assert.equal(first.timeChanged,false);
  await edit(moved);
  assert.deepEqual((await api(peer,list(peer))).items,[first]);
  assert.deepEqual((await api(owner,list(owner))).items,[]);
  await api(third,target(third),undefined,404);
  await api(third,list(peer),undefined,409);
  await attend(third,true,'chen-joins');
  await api(third,target(third),undefined,404);
  const later={location:moved.location,startsAt:'2026-12-06T00:00:00.000Z'};
  await edit(change(1,'later-start',later));
  const latest=(await api(peer,target(peer))).item;
  assert(latest.id>first.id);
  assert.equal(latest.revision,2);
  assert.equal(latest.timeChanged,true);
  assert.equal(latest.locationChanged,false);
  assert.deepEqual((await api(peer,list(peer))).items,[latest]);
  assert.equal((await api(third,target(third))).item.startsAt,later.startsAt);
  await attend(peer,false,'zhou-cancels');
  await attend(peer,true,'zhou-returns');
  await api(peer,target(peer),undefined,404);
  await edit(change(2,'change-again',{...later,location:'北门'}));
  store.remove(owner,group,peer,false);
  store.addMembers(owner,group,[peer]);
  await api(peer,target(peer),undefined,404);
  assert.deepEqual((await api(peer,list(peer))).items,[]);
  assert.equal(store.one('SELECT count(*) AS n FROM messages WHERE chat=?',group).n,1);
  await request(owner,route+'/cancel-event',{...write(owner,'cancel-event'),expectedRevision:3});
  await api(third,target(third),undefined,404);
});

test('reminder pagination follows edits and excludes removed cards before the page limit',async t=>{
  const {store,group,owner,peer,api,request,write}=await pollGroup(t);
  const meeting={startsAt:'2026-12-05T23:00:00.000Z',timeZone:'Australia/Sydney',location:'东桥'};
  const ids=[];
  for(let i=0;i<22;i++){
    const {message}=await request(owner,'/events',{...write(owner,'page-event-'+i),...meeting,title:'河边集合 '+i});
    const path='/messages/'+message.id;
    await request(peer,path+'/attendance',{...write(peer,'page-attend-'+i),attending:true});
    await request(owner,path+'/edit-event',{...write(owner,'page-edit-'+i),...meeting,location:'北门',expectedRevision:0});
    ids.push(message.id);
  }
  const removed=ids.pop();
  store.run('UPDATE messages SET removed=1 WHERE id=?',removed);
  const list='/group-event-change-reminders?account='+peer;
  const first=await api(peer,list);
  const second=await api(peer,list+'&before='+first.next);
  assert.equal(first.items.length,20);
  assert.equal(second.next,null);
  assert.deepEqual([...first.items,...second.items].map(item=>item.messageId),ids.reverse());
  await api(peer,list+'&chatId='+group+'&messageId='+removed,undefined,404);
  store.run('UPDATE members SET since=? WHERE account=? AND chat=?',removed,peer,group);
  assert.deepEqual((await api(peer,list)).items,[]);
  await api(peer,list+'&chatId='+group+'&messageId='+ids[0],undefined,404);
});

test('cancellation replaces a correction only for people registered and authorized at cancellation',async t=>{
  const {store,group,owner,peer,third,request,write,api}=await pollGroup(t);
  const meeting={title:'周末河边散步',location:'东桥',startsAt:'2026-12-05T23:00:00.000Z',timeZone:'Australia/Sydney'};
  const create=async nonce=>(await request(owner,'/events',{...meeting,...write(owner,nonce)})).message.id;
  const direct=await create('direct-cancel'),moved=await create('edited-cancel');
  const route=(id,action)=>'/messages/'+id+'/'+action;
  const register=(id,who,attending,nonce)=>request(who,route(id,'attendance'),{...write(who,nonce),attending});
  const cancel=(id,rev,nonce)=>request(owner,route(id,'cancel-event'),{...write(owner,nonce),expectedRevision:rev});
  const list=who=>'/group-event-change-reminders?account='+who+'&v=2';
  const exact=(id,kind)=>list(peer)+'&chatId='+group+'&messageId='+id+'&kind='+kind;
  for(const id of [direct,moved]){
    await register(id,peer,true,'zhou-joins-'+id);
    await register(id,owner,true,'host-joins-'+id);
  }
  await register(moved,third,true,'chen-joins');
  await request(owner,route(moved,'edit-event'),{...meeting,...write(owner,'new-location'),location:'北门',expectedRevision:0});
  const old=(await api(peer,exact(moved,'changed'))).item;
  assert.equal(old.kind,'changed');
  assert.equal(old.cancelledAt,null);
  await register(moved,third,false,'chen-withdraws');
  await cancel(direct,0,'cancel-direct');
  const directRow=(await api(peer,exact(direct,'cancelled'))).item;
  assert.equal(directRow.revision,0);
  assert.equal(directRow.location,meeting.location);
  const [first,retry]=await Promise.all([cancel(moved,1,'cancel-moved'),cancel(moved,1,'cancel-moved')]);
  assert.equal(first.event.cancelledAt,retry.event.cancelledAt);
  const latest=(await api(peer,exact(moved,'cancelled'))).item;
  assert(latest.id>old.id);
  assert.equal(latest.cancelledAt,first.event.cancelledAt);
  assert.equal(latest.kind,'cancelled');
  assert.equal(latest.revision,1);
  assert.equal(latest.location,'北门');
  assert.deepEqual([latest.timeChanged,latest.locationChanged],[false,false]);
  await cancel(moved,1,'cancel-moved');
  assert.deepEqual((await api(peer,list(peer))).items,[latest,directRow]);
  await api(peer,exact(moved,'changed'),undefined,404);
  assert.deepEqual((await api(peer,'/group-event-change-reminders?account='+peer)).items,[]);
  for(const who of [owner,third])assert.deepEqual((await api(who,list(who))).items,[]);
  await api(third,list(peer),undefined,409);
  assert.equal(store.one('SELECT count(*) AS n FROM messages WHERE chat=?',group).n,2);
  store.run('UPDATE members SET since=? WHERE chat=? AND account=?',direct,group,peer);
  await api(peer,exact(direct,'cancelled'),undefined,404);
  assert.deepEqual((await api(peer,list(peer))).items,[latest]);
  store.run('UPDATE messages SET removed=1 WHERE id=?',moved);
  await api(peer,exact(moved,'cancelled'),undefined,404);
  const next=await create('leave-cancel');
  await register(next,third,true,'chen-second');
  store.remove(owner,group,third,false);
  store.addMembers(owner,group,[third]);
  await cancel(next,0,'cancel-after-leave');
  assert.deepEqual((await api(third,list(third))).items,[]);
  store.remove(owner,group,peer,false);
  assert.deepEqual((await api(peer,list(peer))).items,[]);
  store.addMembers(owner,group,[peer]);
  assert.deepEqual((await api(peer,list(peer))).items,[]);
});
