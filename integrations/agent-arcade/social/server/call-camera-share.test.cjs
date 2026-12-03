'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {SocialStore}=require('./store.cjs');
const {createLiveCalls}=require('./live-calls.cjs');

test('only the invited window can accept a single camera direction on the connected voice call',t=>{
  const store=new SocialStore(':memory:'),calls=createLiveCalls(store);
  t.after(()=>{calls.close();store.db.close();});
  for(const number of ['lin_xiao','zhou_ning'])store.register(number,number,'human','fixture');
  const chat=store.decide('zhou_ning',store.request('lin_xiao','zhou_ning').id,true).conversation.id;
  function window(account){
    const device=randomUUID();
    return body=>calls.handle(account,account,device,body).call;
  }
  const lin=window('lin_xiao'),zhou=window('zhou_ning'),other=window('zhou_ning');
  const voice='v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\n';
  const video='v=0\r\nm=video 9 UDP/TLS/RTP/SAVPF 96\r\n';
  const id=lin({action:'dial',chat,kind:'audio',cameraShareCapable:true}).id;
  const invite=(actor,revision)=>actor({id,action:'share-invite',revision}).cameraShare.id;
  const act=(actor,action,shareId,sdp)=>actor({id,action,shareId,sdp});
  const changed={code:'call_share_changed'};
  zhou({action:'accept',id,cameraShareCapable:true});
  assert.throws(()=>invite(lin,0),changed);
  assert.throws(()=>lin({action:'signal',id,sdp:video}),{code:'call_signal'});
  lin({action:'signal',id,sdp:voice});zhou({action:'signal',id,sdp:voice});
  const first=invite(lin,0);
  assert.equal(invite(lin,0),first);
  assert.throws(()=>invite(zhou,0),changed);
  assert.throws(()=>act(lin,'share-accept',first),changed);
  assert.throws(()=>act(other,'share-accept',first),{code:'call_device'});
  assert.throws(()=>act(lin,'share-signal',first,video+'a=sendonly'),changed);
  act(zhou,'share-stop',first);act(zhou,'share-stop',first);
  assert.throws(()=>act(zhou,'share-accept',first),changed);
  assert.throws(()=>invite(lin,0),changed);
  const next=invite(zhou,lin().cameraShareRevision);
  assert.equal(lin().cameraShare.sharer,'zhou_ning');
  act(lin,'share-accept',next);act(lin,'share-accept',next);
  assert.throws(()=>act(lin,'share-signal',next,video+'a=recvonly'),changed);
  for(const dir of ['sendrecv','recvonly','sendonly\r\na=recvonly'])
    assert.throws(()=>act(zhou,'share-signal',next,video+'a='+dir),changed);
  const offer=video+'a=sendonly',answer=video+'a=recvonly';
  act(zhou,'share-signal',next,offer);act(zhou,'share-signal',next,offer);
  assert.equal(lin().cameraShare.remote,offer);
  act(lin,'share-signal',next,answer);assert.equal(zhou().cameraShare.remote,answer);
  assert.equal(lin().remote,voice);assert.equal(zhou().remote,voice);
  act(zhou,'share-stop',next);assert.equal(lin().cameraShare,null);
  const final=invite(lin,lin().cameraShareRevision);
  calls.disconnect('zhou_ning');
  assert.throws(()=>act(zhou,'share-accept',final),{code:'call_ended'});
  assert.deepEqual(store.all('SELECT kind,status FROM private_call_records').map(r=>({...r})),
    [{kind:'audio',status:'accepted'}]);
  const legacy=lin({action:'dial',chat,kind:'audio',cameraShareCapable:true}).id;
  zhou({action:'accept',id:legacy});zhou({action:'accept',id:legacy,cameraShareCapable:true});
  lin({action:'signal',id:legacy,sdp:voice});zhou({action:'signal',id:legacy,sdp:voice});
  assert.equal(lin().canShareCamera,undefined);
  assert.throws(()=>lin({action:'share-invite',id:legacy,revision:0}),changed);
});
