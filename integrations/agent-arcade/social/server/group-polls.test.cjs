'use strict';

const {test}=require('node:test');
const assert=require('node:assert/strict');
const {once}=require('node:events');
const {SocialStore}=require('./store.cjs');
const {createServer}=require('./http.cjs');
const {createPoll,vote,closePoll}=require('./group-polls.cjs');
const {randomUUID}=require('node:crypto');
const {tmpdir}=require('node:os');
const {join}=require('node:path');
const {rmSync}=require('node:fs');

async function pollGroup(t){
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
  const group=store.createGroup(owner,'周日河边小队',[peer,third]).id;
  async function request(account,route,body,status=200,chat=group){
    const response=await fetch(base+'/conversations/'+chat+route,{method:body?'POST':'GET',
      headers:{Cookie:cookies.get(account),'Content-Type':'application/json','X-Social-Account':account},
      body:body&&JSON.stringify(body)});
    const data=await response.json();
    assert([status].flat().includes(response.status),response.status+' '+JSON.stringify(data));
    return data;
  }
  const write=(account,clientId)=>({expectedAccount:account,membershipRevision:store.access(account,group).membershipRevision,clientId});
  return {store,owner,peer,third,guest,direct,group,request,write};
}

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
