import { expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { presenceStore } from '../src/server/presence.ts';
import { openStore } from '../src/server/store.ts';
import { normalize, SPAWN } from '../src/shared/world.ts';
import type { BouquetCommand } from '../src/shared/bouquet-handoff.ts';

it('requires distinct near participants and never reapplies a completed or declined transfer', () => {
  const store = openStore(':memory:');
  try {
    const people = ['host','guest','other'];
    for (const id of people) store.create(id,0);
    const planet = store.universe('host').planets.find(p=>p.kind==='garden')!.id;
    for (const id of people) store.visit(id,planet);
    const presence = presenceStore(id=>{
      const player=store.state(id);
      return {...player, ground:{...player.ground!, grounded:true}};
    });
    const flowers = {id:randomUUID(), main:'coral', accent:'gold'};
    let now=100;
    const ping=(i:number, command?:BouquetCommand, allowed=true)=>{
      const player=store.state(people[i]);
      return presence.heartbeat(people[i],{planetId:planet,scope:'exterior',visitEpoch:player.location?.visitEpoch,
        facing:normalize([0,SPAWN[2],-SPAWN[1]]),waveClient:String(i).repeat(32),bouquetReady:true,
        ...(i===1?{flowers}:{}),...(command?{bouquetCommand:command}:{})},++now,
        allowed?{kind:i===0?'owner':'guest',until:now+1500}:undefined);
    };
    const host=ping(0).selfId, guest=ping(1).selfId;
    ping(2);
    const give={action:'offer' as const,sequence:1,peerId:host,bouquetId:flowers.id};
    const offer=ping(1,give).bouquetLoan!.offer!;
    expect(ping(2,{action:'accept',offerId:offer.id}).bouquetLoan).toBeUndefined();
    expect(ping(1,{action:'accept',offerId:offer.id}).bouquetLoan?.offer?.phase).toBe('offered');
    const accept={action:'accept' as const,offerId:offer.id};
    expect(ping(0,accept).bouquetLoan).toMatchObject({holderId:guest,offer:{phase:'releasing'}});
    expect(ping(0,accept).bouquetLoan?.holderId).toBe(guest);
    const ack={action:'released' as const,offerId:offer.id};
    expect(ping(1,ack).bouquetLoan?.holderId).toBe(host);
    expect(ping(1,ack).bouquetLoan?.holderId).toBe(host);
    const back=ping(0,{...give,peerId:guest}).bouquetLoan!.offer!;
    expect(ping(1,accept).bouquetLoan?.offer?.id).toBe(back.id);
    ping(1,{action:'accept',offerId:back.id});
    expect(ping(0,{action:'released',offerId:back.id}).bouquetLoan).toBeUndefined();
    expect(ping(1,give).bouquetLoan).toBeUndefined();
    const second={...give,sequence:2};
    const declined=ping(1,second).bouquetLoan!.offer!;
    expect(ping(0,{action:'decline',offerId:declined.id}).bouquetLoan).toBeUndefined();
    expect(ping(1,second).bouquetLoan).toBeUndefined();
    const third=ping(1,{...give,sequence:3}).bouquetLoan!.offer!;
    ping(1,undefined,false);
    expect(ping(0,{action:'accept',offerId:third.id}).bouquetLoan).toBeUndefined();
  } finally {store.close();}
});
