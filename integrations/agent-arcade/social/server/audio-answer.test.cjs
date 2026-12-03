'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {SocialStore}=require('./store.cjs');
const {createLiveCalls}=require('./live-calls.cjs');

test('the answering window chooses audio once on the original capable video invitation',t=>{
  const store=new SocialStore(':memory:'),calls=createLiveCalls(store);
  t.after(()=>{calls.close();store.db.close();});
  const lin='lin_xiao',zhou='zhou_ning';
  store.register(lin,'林晓','human','fixture');store.register(zhou,'周宁','human','fixture');
  const chat=store.decide(zhou,store.request(lin,zhou).id,true).conversation.id;
  function window(account,session){
    const device=randomUUID();
    return body=>calls.handle(account,session,device,body).call;
  }
  const caller=window(lin,'lin-session'),callee=window(zhou,'zhou-session'),second=window(zhou,'zhou-session');
  const voice='v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\n',video=voice+'m=video 9 UDP/TLS/RTP/SAVPF 96\r\n';
  const records=()=>store.all('SELECT call_id,kind,status FROM private_call_records ORDER BY message');
  const dial=(kind,capable)=>caller({action:'dial',kind,chat,audioAnswerCapable:capable}).id;
  const id=dial('video',true);
  assert.equal(callee().invitedKind,'video');assert.equal(callee().canAnswerAudio,true);assert.equal(caller().canAnswerAudio,undefined);
  assert.throws(()=>caller({action:'signal',id,sdp:voice}),{code:'call_signal'});
  assert.throws(()=>caller({action:'accept',id,acceptKind:'audio'}),{code:'call_direction'});
  assert.throws(()=>callee({action:'accept',id,acceptKind:'other'}),{code:'call_answer_kind'});
  assert.equal(callee().accepted,false);
  const accepted=callee({action:'accept',id,acceptKind:'audio'});
  for(const view of [accepted,caller(),callee({action:'accept',id}),callee({action:'accept',id,acceptKind:'audio'})]){
    assert.equal(view.id,id);assert.equal(view.kind,'audio');assert.equal(view.invitedKind,'video');assert.equal(view.accepted,true);
    assert.equal(view.canAnswerAudio,undefined);
  }
  assert.equal(second(),null);
  assert.throws(()=>second({action:'accept',id}),{code:'call_device'});
  assert.throws(()=>callee({action:'accept',id,acceptKind:'video'}),{code:'call_answer_kind'});
  assert.throws(()=>caller({action:'camera',id,state:'on',version:1}),{code:'call_camera'});
  assert.throws(()=>caller({action:'signal',id,sdp:video}),{code:'call_signal'});
  caller({action:'signal',id,sdp:voice});
  assert.equal(callee().remote,voice);
  assert.throws(()=>callee({action:'signal',id,sdp:video}),{code:'call_signal'});
  callee({action:'signal',id,sdp:voice});assert.equal(caller().remote,voice);
  assert.deepEqual(records(),[]);
  callee({action:'end',id});assert.equal(caller(),null);
  assert.throws(()=>callee({action:'end',id}),{code:'call_ended'});
  assert.deepEqual(records().map(row=>({...row})),[{call_id:id,kind:'audio',status:'accepted'}]);
  assert.equal(store.history(zhou,chat,new URLSearchParams()).length,1);

  const old=dial('video');
  assert.equal(callee().canAnswerAudio,undefined);
  assert.throws(()=>callee({action:'accept',id:old,acceptKind:'audio'}),{code:'call_answer_kind'});
  assert.equal(callee({action:'accept',id:old}).kind,'video');
  caller({action:'end',id:old});
  const ordinary=dial('audio',true);
  assert.equal(callee().canAnswerAudio,undefined);
  assert.equal(callee({action:'accept',id:ordinary}).kind,'audio');
  callee({action:'end',id:ordinary});
  const refused=dial('video',true);
  callee({action:'end',id:refused});assert.equal(records().at(-1).status,'missed');assert.equal(records().at(-1).kind,'video');
  const again=callee({action:'redial',chat,id:refused,audioAnswerCapable:true});
  assert.equal(caller().canAnswerAudio,true);assert.equal(again.invitedKind,'video');
  caller({action:'accept',id:again.id,acceptKind:'audio'});
  callee({action:'end',id:again.id});assert.equal(records().at(-1).kind,'audio');
  // An old callee uses the ordinary button even if the caller understands audio answers.
  const normal=dial('video',true);
  assert.equal(second({action:'accept',id:normal}).kind,'video');
  assert.throws(()=>callee({action:'accept',id:normal,acceptKind:'audio'}),{code:'call_device'});
  assert.throws(()=>second({action:'accept',id:normal,acceptKind:'audio'}),{code:'call_answer_kind'});
  caller({action:'end',id:normal});assert.equal(records().at(-1).kind,'video');
});
