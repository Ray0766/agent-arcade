'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {once}=require('node:events');
const {createServer}=require('./http.cjs');
const {SocialStore}=require('./store.cjs');

test('availability answers replace the entire private selection and a closed slot can seed a group event',async t=>{
  const store=new SocialStore(':memory:'),server=createServer(store).listen(0,'127.0.0.1');
  t.after(async()=>{await new Promise(resolve=>server.close(resolve));store.db.close();});
  await once(server,'listening');
  const url='http://127.0.0.1:'+server.address().port+'/api/v1';
  const lin='lin_xiao',zhou='zhou_ning',chen='chen_yu',cookies=new Map();
  for(const [number,displayName] of [[lin,'林晓'],[zhou,'周宁'],[chen,'陈屿']]){
    const r=await fetch(url+'/register',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({number,displayName,password:'availability-poll-fixture'})});
    assert.equal(r.status,200);
    cookies.set(number,r.headers.get('set-cookie').split(';')[0]);
  }
  for(const peer of [zhou,chen])store.decide(peer,store.request(lin,peer).id,true);
  const group=store.createGroup(lin,'小组排练',[zhou,chen]).id;
  let serial=0;
  async function post(account,route,body={},revision=store.group(account,group).membershipRevision){
    const r=await fetch(url+'/conversations/'+group+route,{method:'POST',
      headers:{Cookie:cookies.get(account),'Content-Type':'application/json'},
      body:JSON.stringify({clientId:'time-poll-'+(++serial),expectedAccount:account,membershipRevision:revision,...body})});
    return {status:r.status,...await r.json()};
  }
  const slots=['11','12','13'].map(day=>({startsAt:'2026-12-'+day+'T08:00:00.000Z',timeZone:'Australia/Sydney'}));
  const draft={question:'哪几晚能来排练？',mode:'availability',slots,clientId:'create-time-poll'};
  const created=await post(lin,'/polls',draft);assert.equal(created.status,200);
  const id=created.message.id,action='/messages/'+id;
  const read=account=>store.pollSummaries(account,group,[id])[id];
  const counts=()=>read(lin).options.map(o=>o.count);
  assert.equal(read(lin).myOptionIds,null);
  assert.equal((await post(lin,'/polls',draft)).message.id,id);
  assert.equal((await post(lin,'/polls',{...draft,slots:[slots[0],slots[0]]})).error.code,'poll_invalid');
  assert.equal((await post(lin,'/polls',{...draft,slots:[slots[1],slots[0]]})).error.code,'message_conflict');
  assert.equal((await post(lin,'/polls',{...draft,slots:[slots[0],{...slots[1],timeZone:'Invalid/Place'}]})).status,400);
  const vote=(who,body)=>post(who,action+'/vote',body);
  assert.equal((await vote(zhou,{optionIds:[]})).status,400);
  assert.equal((await vote(zhou,{optionIds:[2,2]})).status,400);
  assert.equal((await vote(zhou,{optionId:1})).status,400);
  assert.equal((await vote(zhou,{optionIds:[2],none:true})).status,400);
  assert.deepEqual((await vote(zhou,{optionIds:[],none:true})).poll.myOptionIds,[]);
  assert.equal(read(lin).responded,1);assert.deepEqual(counts(),[0,0,0]);
  assert.equal(read(chen).myOptionIds,null);
  const answer={optionIds:[2,3],clientId:'zhou-final-answer'};
  const replay=await Promise.all([vote(zhou,answer),vote(zhou,{...answer,optionIds:[3,2]})]);
  assert.deepEqual(replay[0],replay[1]);assert.equal(replay[0].status,200);
  assert.equal((await vote(zhou,{...answer,optionIds:[1,2]})).error.code,'message_conflict');
  await vote(lin,{optionIds:[1,3]});await vote(chen,{optionIds:[3,1]});
  const visible=read(zhou);
  assert.equal(visible.responded,3);assert.deepEqual(counts(),[2,1,3]);assert.deepEqual(visible.myOptionIds,[2,3]);
  assert.doesNotMatch(JSON.stringify(visible),/lin_xiao|chen_yu|林晓|陈屿/);
  assert.equal((await post(chen,action+'/close-poll')).status,403);
  assert.equal((await post(lin,action+'/close-poll')).poll.canSchedule,true);
  assert.equal(read(chen).canSchedule,false);
  assert.equal((await vote(zhou,{optionIds:[1]})).error.code,'poll_closed');
  assert.equal((await vote(zhou,answer)).status,200);
  const activity={...slots[2],title:'周日晚排练',location:'一号排练室',sourcePollMessageId:id,sourcePollOptionId:3,clientId:'sunday-event'};
  assert.equal((await post(chen,'/events',activity)).status,409);
  assert.equal((await post(lin,'/events',{...activity,sourcePollOptionId:2})).status,409);
  const event=await post(lin,'/events',activity);assert.equal(event.status,200);
  assert.equal(event.message.event.startsAt,slots[2].startsAt);assert.equal(event.message.event.timeZone,slots[2].timeZone);
  assert.equal(event.message.event.location,'一号排练室');assert.equal(event.message.event.total,0);
  assert.equal((await post(lin,'/events',activity)).message.id,event.message.id);
  assert.equal((await post(lin,'/events',{...activity,sourcePollOptionId:2})).error.code,'message_conflict');
  const joined=await post(zhou,'/messages/'+event.message.id+'/attendance',{attending:true});
  assert.equal(joined.event.myAttending,true);
  const plain=await post(lin,'/polls',{question:'去哪里？',options:['东桥','北门']});
  const plainVote='/messages/'+plain.message.id+'/vote';
  await post(zhou,plainVote,{optionId:1});
  const changed=await post(zhou,plainVote,{optionId:2});
  assert.equal(changed.poll.myOptionId,2);assert.deepEqual(changed.poll.options.map(o=>o.count),[0,1]);
  assert.ok(!('mode' in changed.poll));
  assert.equal((await post(zhou,plainVote,{optionIds:[1,2]})).status,400);
  const rev=store.group(zhou,group).membershipRevision;
  store.remove(lin,group,zhou,false);
  assert.equal((await post(zhou,action+'/vote',answer,rev)).status,404);
  store.addMembers(lin,group,[zhou]);
  assert.equal((await post(zhou,action+'/vote',answer,rev)).status,409);
  assert.equal((await vote(zhou,answer)).status,404);
  assert.equal(read(zhou),undefined);
});
