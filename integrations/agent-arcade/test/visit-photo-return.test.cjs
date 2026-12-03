'use strict';

const {test}=require('node:test');
const assert=require('node:assert/strict');
const {EventEmitter}=require('node:events');
const {createVisitPhotoReturn,installVisitPhoto}=require('../src/core/visit-photo-return.cjs');

function fixture(authorize=async()=>true,decodePng=()=>true,chooseFile){
  const photos=createVisitPhotoReturn(),delivered=[],returns=[];
  const page='http://127.0.0.1:9020/?visit=p-test',frame={url:page};
  const friend={account:'visitor',number:'owner',visitId:'departure'};
  let sourceCurrent=true;
  const handlers=new Map();
  photos.depart({...friend,current:()=>sourceCurrent,deliver:(...args)=>delivered.push(args)});
  assert.equal(photos.claim({...friend,account:'other'}),undefined);
  const binding=photos.claim(friend);
  assert.equal(photos.claim(friend),undefined);
  const wc=Object.assign(new EventEmitter(),{mainFrame:frame,isDestroyed:()=>false,
    ipc:{handle:(channel,handler)=>handlers.set(channel,handler)}});
  installVisitPhoto({wc,binding,page,planet:'p-test',current:()=>true,authorize,decodePng,chooseFile,onReturn:key=>returns.push(key)});
  const event={sender:wc,senderFrame:frame};
  const bytes=Uint8Array.from(require('node:fs').readFileSync(require.resolve('../social/client/icon-192.png'))).buffer;
  const invoke=channel=>(png=bytes,from=event)=>handlers.get(channel)(from,png);
  return {photos,delivered,returns,wc,event,bytes,invoke:invoke('arcade:bringBackVisitPhoto'),
    save:invoke('arcade:saveWorldPhoto'),switchChat:()=>{sourceCurrent=false;}};
}

test('one accepted photo needs its matching return receipt; a different destination gets no preview',async()=>{
  const f=fixture();
  assert.deepEqual(await f.invoke(),{ok:true});
  assert.deepEqual(await f.invoke(),{ok:false,reason:'expired'});
  f.photos.receive('other');assert.equal(f.delivered.length,0);
  f.photos.receive(f.returns[0]);f.photos.receive(f.returns[0]);
  assert.deepEqual(f.delivered,[[f.bytes,'p-test']]);
  for(const invalidate of [x=>x.photos.cancel(x.returns[0]),x=>x.switchChat(),x=>x.photos.clear()]){
    const next=fixture();
    assert.deepEqual(await next.invoke(),{ok:true});
    invalidate(next);next.photos.receive(next.returns[0]);
    assert.equal(next.delivered.length,0);
  }
});

test('only the current main frame of a permitted visit can stage a bounded static PNG',async()=>{
  const f=fixture();
  assert.equal((await f.invoke(f.bytes,{sender:f.wc,senderFrame:{url:f.wc.mainFrame.url}})).reason,'expired');
  assert.equal((await f.invoke(new ArrayBuffer(4194305))).reason,'too_large');
  assert.equal((await f.invoke(new ArrayBuffer(14))).reason,'invalid_image');
  assert.equal((await fixture(undefined,()=>false).invoke()).reason,'invalid_image');
  assert.equal((await fixture(async()=>false).invoke()).reason,'expired');
  f.wc.emit('did-start-navigation',{},f.wc.mainFrame.url,false,true);
  assert.equal((await f.invoke()).reason,'expired');assert.equal(f.returns.length,0);
});

test('duplicate clicks and a change during the permission read cannot stage a photo',async()=>{
  let finish;
  const f=fixture(()=>new Promise(resolve=>{finish=resolve;}));
  const inflight=f.invoke();
  assert.equal((await f.invoke()).reason,'unavailable');
  f.photos.clear();finish(true);
  assert.equal((await inflight).reason,'expired');assert.equal(f.returns.length,0);
});

test('PNG save checks the visit around the chooser and before replacing the selected file',async t=>{
  const fs=require('node:fs/promises'),path=require('node:path');
  const dir=await fs.mkdtemp(path.join(require('node:os').tmpdir(),'arcade-visit-save-'));
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  const filePath=path.join(dir,'星球照片.png');
  for(const revokeAt of [1,2,3,Infinity]){
    await fs.writeFile(filePath,'previous');
    let checks=0,dialogs=0;
    const f=fixture(async()=>++checks<revokeAt,undefined,async()=>{dialogs++;return {filePath};});
    assert.deepEqual(await f.save(),revokeAt===Infinity?{ok:true}:{ok:false,reason:'expired'});
    assert.equal(dialogs,revokeAt===1?0:1);
    assert.deepEqual(await fs.readFile(filePath),revokeAt===Infinity?Buffer.from(f.bytes):Buffer.from('previous'));
    assert.deepEqual(await fs.readdir(dir),['星球照片.png']);
    assert.equal(f.returns.length,0);
  }
});

test('invalid photos and foreign frames cannot open the chooser; cancellation leaves the return available',async()=>{
  let dialogs=0;
  const f=fixture(undefined,undefined,async()=>{dialogs++;return {canceled:true};});
  assert.equal((await f.save(new ArrayBuffer(8*1024*1024+1))).reason,'too_large');
  assert.equal((await f.save(new ArrayBuffer(31))).reason,'invalid_image');
  assert.equal((await f.save(f.bytes,{sender:f.wc,senderFrame:{url:f.wc.mainFrame.url}})).reason,'expired');
  assert.equal(dialogs,0);
  assert.equal((await f.save()).reason,'cancelled');
  assert.equal(dialogs,1);
  assert.deepEqual(await f.invoke(),{ok:true});
  assert.equal((await f.save()).reason,'expired');
  let finish;
  const pending=fixture(undefined,undefined,()=>new Promise(resolve=>{finish=resolve;}));
  const saving=pending.save();
  await new Promise(setImmediate);
  assert.equal((await pending.save()).reason,'unavailable');
  pending.switchChat();finish({filePath:'unused.png'});
  assert.equal((await saving).reason,'expired');
});
