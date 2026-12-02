import { expect,it } from 'vitest';
import { openStore } from '../src/server/store.ts';
import { presenceStore } from '../src/server/presence.ts';
import { PLAYER_PHOTO_ACCEPTED_MS, PLAYER_PHOTO_INVITE_MS } from '../src/shared/presence.ts';
import { normalize, SPAWN } from '../src/shared/world.ts';

it('allows only the outdoor host to accept and expires the accepted pose without renewing it',()=>{
  const world=openStore(':memory:');
  try{
    const players=['owner','guest','other'];
    for(const id of players)world.create(id,0);
    const planet=world.universe('owner').planets.find(p=>p.kind==='garden')!.id;
    for(const id of players)world.visit(id,planet);
    const presence=presenceStore(world.state);
    const body={planetId:planet,scope:'exterior',facing:normalize([0,SPAWN[2],-SPAWN[1]]),photoClient:true};
    const ping=(index:number,now:number,command?:{action:string;id:string},browser=index)=>{
      const id=players[index], current=world.state(id);
      return presence.heartbeat(id,{...body,visitEpoch:current.location?.visitEpoch,waveClient:browser.toString().repeat(32),
        ...(command?{photoCommand:command}:{})},now,{kind:index===0?'owner':'guest',until:now+2500});
    };
    const host=ping(0,100), guest=ping(1,110);
    expect(guest.visitors[0].photoPeer).toBe(true);
    expect(ping(0,120,{action:'invite',id:guest.selfId}).photoSession).toBeUndefined();
    const pending=ping(1,130,{action:'invite',id:host.selfId}).photoSession!;
    expect(pending).toMatchObject({host:false,accepted:false,remainingMs:PLAYER_PHOTO_INVITE_MS});
    expect(ping(1,140,{action:'accept',id:pending.id}).photoSession?.accepted).toBe(false);
    expect(ping(2,150,{action:'accept',id:pending.id}).photoSession).toBeUndefined();
    const accepted=ping(0,160,{action:'accept',id:pending.id}).photoSession!;
    expect(accepted).toMatchObject({id:pending.id,host:true,accepted:true,remainingMs:PLAYER_PHOTO_ACCEPTED_MS});
    expect(ping(0,180,{action:'accept',id:pending.id}).photoSession?.remainingMs).toBe(PLAYER_PHOTO_ACCEPTED_MS-20);
    expect(ping(1,190).photoSession).toMatchObject({id:pending.id,peerId:host.selfId,accepted:true});
    // A slow local render can miss the short Friends check without leaving presence.
    expect(ping(0,2750).photoSession?.accepted).toBe(true);
    expect(ping(1,2780).photoSession?.accepted).toBe(true);
    for(let now=2800;now<160+PLAYER_PHOTO_ACCEPTED_MS;now+=1000){ping(0,now);ping(1,now+1);}
    expect(ping(1,160+PLAYER_PHOTO_ACCEPTED_MS).photoSession).toBeUndefined();
    expect(ping(0,160+PLAYER_PHOTO_ACCEPTED_MS+1,{action:'accept',id:pending.id}).photoSession).toBeUndefined();
  }finally{world.close();}
});

it('clears the invitation on cancellation, stale presence, browser replacement and visit departure',()=>{
  const world=openStore(':memory:');
  try{
    world.create('owner',0);world.create('guest',0);
    const planet=world.universe('owner').planets.find(p=>p.kind==='garden')!.id;
    world.visit('owner',planet);world.visit('guest',planet);
    const presence=presenceStore(world.state);
    const body={planetId:planet,scope:'exterior',facing:normalize([0,SPAWN[2],-SPAWN[1]])};
    const ping=(name:'owner'|'guest',now:number,options:Record<string,unknown>={},authorized=true)=>presence.heartbeat(name,
      {...body,visitEpoch:world.state(name).location?.visitEpoch,waveClient:(name==='owner'?'a':'b').repeat(32),photoClient:true,...options},
      now,authorized?{kind:name==='owner'?'owner':'guest',until:now+2500}:undefined);
    let host=ping('owner',100);
    expect(ping('guest',110,{photoClient:undefined}).visitors[0].photoPeer).toBeUndefined();
    const invite=()=>({photoCommand:{action:'invite',id:host.selfId}});
    const respond=(action:string,id:string)=>({photoCommand:{action,id}});
    const first=ping('guest',120,invite()).photoSession!;
    expect(ping('owner',130,respond('cancel',first.id)).photoSession).toBeUndefined();
    const second=ping('guest',140,invite()).photoSession!;
    expect(ping('guest',150,{waveClient:'c'.repeat(32)}).photoSession).toBeUndefined();
    expect(ping('owner',160,respond('accept',second.id)).photoSession).toBeUndefined();
    const third=ping('guest',170,invite()).photoSession!;
    host=ping('owner',6700,respond('accept',third.id));
    expect(host.photoSession).toBeUndefined();
    const fourth=ping('guest',6710,invite()).photoSession!;
    expect(ping('guest',6720,{},false).photoSession).toBeUndefined();
    expect(ping('owner',6730,respond('accept',fourth.id)).photoSession).toBeUndefined();
    const final=ping('guest',6740,invite()).photoSession!;
    presence.leave('guest');
    expect(ping('owner',6750,respond('accept',final.id)).photoSession).toBeUndefined();
    expect(ping('guest',6760).photoSession).toBeUndefined();
    const timed=ping('guest',6770,invite()).photoSession!;
    for(let now=6800;now<6770+PLAYER_PHOTO_INVITE_MS;now+=1000){ping('owner',now);ping('guest',now+1);}
    expect(ping('owner',6770+PLAYER_PHOTO_INVITE_MS,respond('accept',timed.id)).photoSession).toBeUndefined();
  }finally{world.close();}
});
