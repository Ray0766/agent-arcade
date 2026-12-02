'use strict';

const {test}=require('node:test');
const assert=require('node:assert/strict');
const {once}=require('node:events');
const {randomUUID}=require('node:crypto');
const {SocialStore}=require('./store.cjs');
const {createServer}=require('./http.cjs');

test('private calls bind signaling to the current friend, session and accepted window',async t=>{
  const store=new SocialStore(':memory:');
  const server=createServer(store).listen(0,'127.0.0.1');
  t.after(async()=>{
    server.closeAllConnections();
    await new Promise(done=>server.close(done));
    store.db.close();
  });
  await once(server,'listening');
  const base='http://127.0.0.1:'+server.address().port;
  async function account(number){
    const response=await fetch(base+'/api/v1/register',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({number,displayName:number,password:'synthetic call fixture'})});
    assert.equal(response.status,200);
    return {number,cookie:response.headers.getSetCookie()[0].split(';')[0]};
  }
  const alice=await account('call_alice');
  const ben=await account('call_ben');
  const outsider=await account('call_other');
  const chat=store.decide(ben.number,store.request(alice.number,ben.number).id,true).conversation.id;
  const group=store.createGroup(alice.number,'Synthetic group',[ben.number]).id;
  const windowFor=({number,cookie})=>{
    const device=randomUUID();
    return async(body,{status=200,known='',expectedAccount=number}={})=>{
      const response=await fetch(base+'/api/v1/calls/'+device+(known?'?known='+known:''),{
        method:body?'POST':'GET',headers:{Cookie:cookie,'X-Social-Account':expectedAccount,'Content-Type':'application/json'},
        body:body&&JSON.stringify(body)});
      const result=await response.json();
      assert.equal(response.status,status,JSON.stringify(result));
      return result;
    };
  };
  const caller=windowFor(alice),callee=windowFor(ben),second=windowFor(ben),unrelated=windowFor(outsider);
  const page=await fetch(base+'/');
  assert.match(page.headers.get('permissions-policy'),/camera=\(self\).*display-capture=\(\)/u);
  const versionedApp=(await page.text()).match(/\/_friends\/[a-f0-9]{64}\/app\.js/u)[0];
  const moduleResponse=await fetch(base+versionedApp.replace(/app\.js$/u,'live-calls.js'));
  assert.equal(moduleResponse.status,200);
  assert.match(await moduleResponse.text(),/export function mountLiveCalls/u);

  await caller({action:'dial',kind:'audio',chat:group},{status:403});
  assert.equal((await caller(undefined,{status:409,expectedAccount:ben.number})).error.code,'call_session');
  const video=(await caller({action:'dial',kind:'video',chat})).call;
  assert.equal(video.accepted,false);
  assert.equal((await unrelated()).call,null);
  assert.equal((await callee()).call.id,video.id);
  const offer='v=0\r\ns=synthetic-offer\r\n',answer='v=0\r\ns=synthetic-answer\r\n';
  await caller({action:'signal',id:video.id,sdp:offer},{status:409});
  assert.equal((await callee({action:'accept',id:video.id})).call.accepted,true);
  assert.equal((await second()).call,null);
  await second({action:'end',id:video.id},{status:409});
  await caller({action:'signal',id:video.id,sdp:offer});
  assert.equal((await callee()).call.remote,offer);
  await callee({action:'signal',id:video.id,sdp:answer});
  assert.equal((await caller()).call.remote,answer);
  assert.equal((await caller(undefined,{known:video.id})).call.remote,undefined);

  await fetch(base+'/api/v1/logout',{method:'POST',headers:{Cookie:ben.cookie,'Content-Type':'application/json'},body:'{}'});
  assert.equal((await caller()).call,null);
  const audio=(await caller({action:'dial',kind:'audio',chat})).call;
  assert.equal(audio.kind,'audio');
  const membership=store.access(alice.number,chat);
  store.removeFriend(alice.number,chat,{number:ben.number,expectedAccount:alice.number,revision:membership.membershipRevision});
  assert.equal((await caller()).call,null);
  assert.equal(store.one('SELECT count(*) n FROM messages').n,0);
});
const {createLiveCalls}=require('./live-calls.cjs');

test('only the other active call window receives the latest explicit microphone state', t=>{
  const store=new SocialStore(':memory:');
  const calls=createLiveCalls(store);
  t.after(()=>{calls.close();store.db.close();});
  for(const number of ['lin_xiao','zhou_ning','chen_yu'])
    store.register(number,number,'human','fixture');
  const chat=store.decide('zhou_ning',store.request('lin_xiao','zhou_ning').id,true).conversation.id;
  const windowFor=number=>{
    const session=randomUUID(),device=randomUUID();
    return body=>calls.handle(number,session,device,body).call;
  };
  const lin=windowFor('lin_xiao'),zhou=windowFor('zhou_ning');
  const otherZhou=windowFor('zhou_ning'),chen=windowFor('chen_yu');
  const dial=()=>lin({action:'dial',kind:'audio',chat}).id;
  const microphone=(id,muted,version)=>({action:'microphone',id,muted,version});
  const id=dial();
  assert.throws(()=>lin(microphone(id,true,1)),{code:'call_microphone'});
  assert.throws(()=>zhou(microphone(id,true,1)),{code:'call_microphone'});
  zhou({action:'accept',id});
  assert.equal(lin().remoteMicrophone,undefined);
  assert.equal(zhou().remoteMicrophone,undefined);

  assert.throws(()=>zhou(microphone(id,'true',1)),{code:'call_microphone'});
  assert.throws(()=>zhou(microphone(id,true,0)),{code:'call_microphone'});
  zhou(microphone(id,true,1));
  assert.deepEqual(lin().remoteMicrophone,{muted:true,version:1});
  assert.equal(zhou().remoteMicrophone,undefined);
  assert.equal(otherZhou(),null);
  assert.equal(chen(),null);
  assert.throws(()=>otherZhou(microphone(id,false,2)),{code:'call_device'});
  assert.throws(()=>chen(microphone(id,false,2)),{code:'call_ended'});

  lin(microphone(id,true,1));
  assert.deepEqual(zhou().remoteMicrophone,{muted:true,version:1});
  zhou(microphone(id,false,3));
  zhou(microphone(id,true,2));
  zhou(microphone(id,true,3));
  assert.deepEqual(lin().remoteMicrophone,{muted:false,version:3});
  assert.deepEqual(zhou().remoteMicrophone,{muted:true,version:1});

  lin({action:'end',id});
  const next=dial();
  assert.notEqual(next,id);
  zhou({action:'accept',id:next});
  assert.throws(()=>zhou(microphone(id,true,4)),{code:'call_ended'});
  assert.equal(lin().remoteMicrophone,undefined);
  assert.equal(zhou().remoteMicrophone,undefined);
  zhou(microphone(next,true,1));
  assert.deepEqual(lin().remoteMicrophone,{muted:true,version:1});
});
