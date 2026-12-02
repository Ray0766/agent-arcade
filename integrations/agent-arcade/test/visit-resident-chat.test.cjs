'use strict';

const {test}=require('node:test');
const assert=require('node:assert/strict');
const {EventEmitter}=require('node:events');
const {installVisitResidentChat}=require('../src/core/visit-resident-chat.cjs');

const resident='bh_123456789012345678901',native='bh_111111111111111111111';
const id='12345678-1234-1234-1234-123456789012';
function visit({afterStart=()=>{},invitation,legacy=false}={}){
  const origin='http://127.0.0.1:9201',socialOrigin='http://127.0.0.1:9200', planet='p-destination';
  const account='visitor',number='owner',page=origin+'/?visit='+planet;
  const host={account,number,worldOrigin:origin,planetId:planet},worldRows={friendVisitAllowed:true,residents:[{id:resident}]};
  const role={number:legacy?native:resident,...(legacy&&{legacyNumber:resident}),source:'bothouse',configured:true};
  const conversation={id,type:'direct',members:[{number:account,kind:'human'},{number:resident,kind:'ai'}]};
  const directory={directoryStatus:'ready',contacts:[role]},opens=[],routes=[];
  const state={host,worldRows,role,conversation,directory,current:true,opens,routes};
  const response=value=>({ok:true,json:async()=>value});
  const friends={async fetch(url,opt){
    assert.equal(opt.headers['X-Social-Account'],account);
    const route=url.slice((socialOrigin+'/api/v1/').length);routes.push(route);
    if(route==='ai-contacts/start'){
      assert.equal(opt.method,'POST');assert.deepEqual(JSON.parse(opt.body),{number:resident,expectedAccount:account});
      await afterStart(state);
      return response({conversation});
    }
    assert.equal(opt.method,undefined);
    if(route==='ai-contacts')return response(directory);
    assert.equal(route,invitation?'conversations/human-chat/planet-invite/'+invitation:'friend-planet?number=owner');
    return response(host);
  }};
  const world={async fetch(url,opt){
    assert.equal(url,origin+'/api/planets/'+planet+'/residents');assert.equal(opt.headers['X-Social-Account'],undefined);
    return response(worldRows);
  }};
  let call;
  const frame={url:page},wc=Object.assign(new EventEmitter(),{mainFrame:frame,isDestroyed:()=>false,
    ipc:{handle:(_channel,fn)=>{call=fn;}}});
  installVisitResidentChat({wc,page,origin,socialOrigin,planet,world,friends,current:()=>state.current,
    friend:{account,number,...(invitation&&{chat:'human-chat',invitation})},onOpen:target=>opens.push(target)});
  return Object.assign(state,{click:(input=resident,event={sender:wc,senderFrame:frame})=>call(event,input),wc});
}

test('only the bound top frame opens its authorized original chat once, including an existing legacy chat',async()=>{
  for(const options of [{},{invitation:12,legacy:true}]){
    const f=visit(options);
    assert.deepEqual(await f.click(resident,{sender:f.wc,senderFrame:{url:f.wc.mainFrame.url}}),{ok:false});
    assert.deepEqual(await f.click('海边读书会'),{ok:false});
    assert.equal(f.routes.length,0);
    const result=await f.click();assert.deepEqual(result,{ok:true},JSON.stringify({routes:f.routes,id,options}));
    assert.deepEqual(await f.click(),{ok:false});
    assert.deepEqual(f.opens,[{account:'visitor',id}]);
    assert.equal(f.routes.filter(p=>p==='ai-contacts/start').length,1);
  }
});
test('a stale visit, changed destination, unshared role or mismatched original conversation discloses nothing',async()=>{
  for(const change of [
    f=>{f.host.planetId='elsewhere';},f=>{f.worldRows.residents=[];},
    f=>{f.worldRows.visitReopen=true;},f=>{f.role.configured=false;},
    f=>{f.conversation.members[1].number=native;},f=>{f.host.account='other';},
    f=>{f.directory.contacts.push({...f.role});},f=>{f.current=false;},
  ]){
    const f=visit({afterStart:change});
    assert.deepEqual(await f.click(),{ok:false});assert.deepEqual(f.opens,[]);
  }
  const f=visit(); f.worldRows.residents[0]={id:native,displayName:'海边读书会'};
  assert.deepEqual(await f.click(),{ok:false});assert(!f.routes.includes('ai-contacts/start'));
});
test('repeated clicks during a pending start and a navigated world cannot open a chat',async()=>{
  let entered,release;
  const ready=new Promise(r=>{entered=r;}),gate=new Promise(r=>{release=r;});
  const f=visit({afterStart:()=>{entered();return gate;}});
  const pending=f.click();await ready;
  assert.deepEqual(await f.click(),{ok:false});
  f.wc.emit('did-start-navigation',{},'elsewhere',false,true);
  release();assert.deepEqual(await pending,{ok:false});assert.deepEqual(f.opens,[]);
});
