import {advanceLampDuet} from './courtyard-lamp-duet.ts';
import {courtyardLandmark,courtyardVisit} from '../shared/courtyard-arrival.ts';
import type {LampPuzzle} from '../shared/courtyard-lamp-sequence.ts';
import {randomUUID} from 'node:crypto';
import {courtyardBedFlowers,COURTYARD_PLANTINGS} from '../shared/courtyard-plantings.ts';
import {sameSite,type PairView,type PairSite,type PairCommand,type PairRole} from '../shared/courtyard-pair.ts';
import type {PlanetView} from '../shared/planets.ts';
import type {GroundWorld} from '../shared/physics/world.ts';
import {distance,type PlayerState} from '../shared/world.ts';
export interface PairGarden {planet:PlanetView;world:GroundWorld;bedPalette:(id:string)=>import('../shared/courtyard-plantings.ts').CourtyardBedPalette|undefined;puzzle:()=>LampPuzzle|null}
type Party={publicId:string;pairSite?:PairSite;meetingRoute?:string};
type Round=Omit<PairView,'role'>&{guest:string;owner:string;expires:number;signKey?:string};
export class CourtyardPairs {
  private rounds=new Map<string,Round>();
  clear(id:string){const s=this.rounds.get(id);if(s){this.rounds.delete(s.guest);this.rounds.delete(s.owner);}}
  peer(id:string){const s=this.rounds.get(id);return s&&(s.guest===id?s.owner:s.guest);}
  view(id:string):PairView|undefined{
    const s=this.rounds.get(id);if(!s)return;
    const {guest,owner:_owner,expires:_expires,signKey:_sign,...view}=s;
    return {...view,...(s.site.kind==='meeting'?{meetingPeerId:this.peer(id)}:{}),role:guest===id?'guest':'owner'};
  }
  update(actor:PairRole,guest:Party,owner:Party,g:PlayerState,h:PlayerState,garden:()=>PairGarden,
    command:PairCommand|undefined,now:number){
    const self=actor==='guest'?guest:owner;
    let s=this.rounds.get(self.publicId);
    if(s&&(s.owner!==owner.publicId||s.guest!==guest.publicId))return;
    const target=actor==='guest'?owner:guest;
    if(!s){
      if(this.rounds.has(target.publicId)||!command||(command.action!=='invite'&&command.action!=='meet')||
        command.peerId!==target.publicId||command.action==='invite'&&actor!=='guest')return;
    }
    const meeting=guest.meetingRoute&&guest.meetingRoute===owner.meetingRoute?guest.meetingRoute:undefined;
    const site=s?.site??(command?.action==='meet'?(meeting?{kind:'meeting' as const,id:meeting,version:1}:undefined):guest.pairSite);
    if(!site)return;
    if(s&&(s.expires<=now||command?.action==='cancel'&&s.id===command.id)){this.clear(self.publicId);return;}
    if(s?.phase==='done'&&site.kind==='flowers'){
      if(command?.action==='confirm'&&actor==='guest'&&command.id===s.id&&command.revision===s.revision)this.clear(self.publicId);
      return;
    }
    const {planet,world,bedPalette,puzzle}=garden();
    const lamps=site.kind==="lamps"?puzzle():null;
    const nearby=sameSite(site,guest.pairSite)&&sameSite(site,owner.pairSite);
    const bed=site.kind==='flowers'&&planet.objects.find(o=>o.id===site.id&&o.version===site.version&&o.kind==='structure'&&o.blueprintHash===COURTYARD_PLANTINGS.bed.hash);
    const sign=lamps&&courtyardLandmark({...planet,mine:false},world);
    const activeLamp=s&&s.phase!=='invited';
    const visit=site.kind==='meeting'?courtyardVisit({...planet,mine:false},world):null;
    const signKey=visit?.landmark?.position.join('/');
    const valid=site.kind==='meeting'?!!signKey&&meeting===site.id&&visit?.target.routeId===meeting&&(!s||signKey===s.signKey):site.kind==='lamps'?lamps?.id===site.id&&!!sign&&(activeLamp||nearby&&
      [g,h].every(p=>distance(p.position,sign.position,world.baseRadius)<2.55)):bed&&nearby&&[g,h].every(p=>distance(p.position,bed.position,world.baseRadius)<=2.55&&!world.blocked(world.pose(p.position)));
    if(!valid){if(s)this.clear(self.publicId);return;}
    if(!s){
      s={id:randomUUID(),site,inviter:actor,signKey,revision:0,phase:'invited',confirmed:[],guest:guest.publicId,owner:owner.publicId,expires:now+20000};
      if(bed)s.flowers={id:s.id,...courtyardBedFlowers(bedPalette(site.id))};
      this.rounds.set(s.owner,s);this.rounds.set(s.guest,s);return;
    }
    if(site.kind==='meeting'&&s.phase==='active'&&visit?.landmark&&
      [g,h].every(p=>p.ground?.grounded===true&&distance(p.position,visit.landmark!.position,world.baseRadius)<=2.65)&&
      distance(g.position,h.position,world.baseRadius)<=3.5){
      s.phase='done';s.revision++;s.expires=now+30000;
    }
    if(!command||command.action==='invite'||command.action==='meet'||command.id!==s.id||command.revision!==s.revision)return;
    if(command.action==='accept'&&actor!==s.inviter&&s.phase==='invited'){if(lamps)s.progress=advanceLampDuet(lamps,null,actor,null,planet,world,world.pose(h.position)).progress;
      s.phase='active';s.revision++;s.expires=now+120000;return;}
    if(s.phase==='active'&&lamps&&s.progress&&command.action==='station'){
      const at=actor==='guest'?g:h;
      const next=advanceLampDuet(lamps,s.progress,actor,command.lampId,planet,world,world.pose(at.position));
      s.progress=next.progress;s.revision++;if(next.done)s.phase='done';return;
    }
    if(s.phase!=='active'||!s.flowers)return;
    if(command.action==='colour'){
      const key=actor==='guest'?'main':'accent';
      if(s.flowers[key]===command.colour)return;
      s.flowers={...s.flowers,[key]:command.colour};s.confirmed=[];s.revision++;
    }else if(command.action==='confirm'&&!s.confirmed.includes(actor)){
      s.confirmed=[...s.confirmed,actor];
      if(s.confirmed.length===2){s.phase='done';s.revision++;s.expires=now+15000;}
    }
  }
}
