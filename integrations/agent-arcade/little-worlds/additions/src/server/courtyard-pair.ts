import { atPotterySample, editPairPottery } from './pair-pottery.ts';
import type { PairPotteryFinal } from '../shared/pair-pottery.ts';
import {scoreNotes,type ScoreFinal} from '../shared/pair-score.ts';
import {isCourtyardRadio} from '../shared/courtyard-radio.ts';
import {RADIO_DUET_REACH} from '../shared/radio-duet.ts';
import {randomUUID} from 'node:crypto';
import {courtyardBedFlowers,COURTYARD_PLANTINGS} from '../shared/courtyard-plantings.ts';
import {sameSite,type PairView,type PairSite,type PairCommand,type PairRole} from '../shared/courtyard-pair.ts';
import type {PlanetView} from '../shared/planets.ts';
import type {GroundWorld} from '../shared/physics/world.ts';
import {distance,type PlayerState} from '../shared/world.ts';
export interface PairGarden {planet:PlanetView;sample?:()=>Pick<PlanetView,'courtyardPottery'|'courtyardPotterySample'>;world:GroundWorld;bedPalette:(id:string)=>import('../shared/courtyard-plantings.ts').CourtyardBedPalette|undefined}
type Party={playerId?:string;publicId:string;pairSite?:PairSite};
type Round=Omit<PairView,'role'>&{guest:string;owner:string;expires:number};
export class CourtyardPairs {
  private readonly onPotteryFinal?: (work: PairPotteryFinal) => void;
  private readonly onScoreFinal?: (work:ScoreFinal)=>void;
  constructor(onPotteryFinal?: (work:PairPotteryFinal)=>void,onScoreFinal?: (work:ScoreFinal)=>void) {
    this.onPotteryFinal=onPotteryFinal;
    this.onScoreFinal=onScoreFinal;
  }
  private rounds=new Map<string,Round>();
  clear(id:string){const s=this.rounds.get(id);if(s){this.rounds.delete(s.guest);this.rounds.delete(s.owner);}}
  peer(id:string){const s=this.rounds.get(id);return s&&(s.guest===id?s.owner:s.guest);}
  view(id:string):PairView|undefined{
    const s=this.rounds.get(id);if(!s)return;
    const {guest,owner:_owner,expires:_expires,...view}=s;
    return {...view,role:guest===id?'guest':'owner'};
  }
  update(actor:PairRole,guest:Party,owner:Party,g:PlayerState,h:PlayerState,garden:()=>PairGarden,
    command:PairCommand|undefined,now:number){
    const self=actor==='guest'?guest:owner;
    let s=this.rounds.get(self.publicId);
    if(s&&(s.owner!==owner.publicId||s.guest!==guest.publicId))return;
    if(!s&&(actor!=='guest'||command?.action!=='invite'||command.peerId!==owner.publicId||this.rounds.has(owner.publicId)))return;
    const site=s?.site??(command?.action==='invite'&&command.radio?{kind:'score' as const,id:command.radio.id,version:command.radio.version}:command?.action==='invite'&&command.sampleVersion?{kind:'pottery' as const,id:command.sampleVersion,version:1}:guest.pairSite);
    if(!site)return;
    if(s&&(s.expires<=now||command?.action==='cancel'&&s.id===command.id)){this.clear(self.publicId);return;}
    if(s?.phase==='done'&&site.kind==='flowers'){
      if(command?.action==='confirm'&&actor==='guest'&&command.id===s.id&&command.revision===s.revision)this.clear(self.publicId);
      return;
    }
    const source=garden();
    const {world,bedPalette}=source;
    const planet=site.kind==='pottery'&&source.sample?{...source.planet,...source.sample()}:source.planet;
    const nearby=sameSite(site,guest.pairSite)&&sameSite(site,owner.pairSite);
    const bed=site.kind==='flowers'&&planet.objects.find(o=>o.id===site.id&&o.version===site.version&&o.kind==='structure'&&o.blueprintHash===COURTYARD_PLANTINGS.bed.hash);
    const radio=site.kind==='score'&&planet.objects.find(o=>o.id===site.id&&o.version===site.version&&isCourtyardRadio(o));
    const valid=site.kind==='score'?!!guest.playerId&&!!owner.playerId&&!!radio&&[g,h].every(p=>
      p.ground?.grounded&&distance(p.position,radio.position,world.baseRadius)<=RADIO_DUET_REACH):site.kind==='pottery'?!!owner.playerId&&!!guest.playerId&&atPotterySample(planet,world,site.id,g,h):bed&&nearby&&[g,h].every(p=>distance(p.position,bed.position,world.baseRadius)<=2.55&&!world.blocked(world.pose(p.position)));
    if(!valid){if(s)this.clear(self.publicId);return;}
    if(!s){
      s={id:randomUUID(),site,revision:0,phase:'invited',confirmed:[],guest:guest.publicId,owner:owner.publicId,expires:now+20000};
      if(site.kind==='pottery'){s.pottery={...planet.courtyardPottery!};s.designRevision=0;}
      if(site.kind==='score')s.score={guest:[null,null,null],owner:[null,null,null]};
      if(bed)s.flowers={id:s.id,...courtyardBedFlowers(bedPalette(site.id))};
      this.rounds.set(s.owner,s);this.rounds.set(s.guest,s);return;
    }
    if(!command||command.action==='invite'||command.id!==s.id||command.revision!==s.revision)return;
    if(command.action==='accept'&&actor==='owner'&&s.phase==='invited'){s.phase='active';s.revision++;s.expires=now+120000;return;}
    if(s.score){
      if(s.phase==='done'&&command.action==='finishScore'){
        if(!s.finished?.includes(actor))s.finished=[...(s.finished??[]),actor];
        if(s.finished.length===2)this.clear(self.publicId);
      }
      if(s.phase!=='active')return;
      if(command.action==='note'){
        const {part,index,note}=command.edit;
        if(part!==actor||s.score[part][index]===note)return;
        s.score[part][index]=note;
        s.revision++;
        s.confirmed=[];
      }else if(command.action==='confirm'&&!s.confirmed.includes(actor)){
        const notes=scoreNotes(s.score);
        if(!notes)return;
        if(s.confirmed.length===1){
          this.onScoreFinal?.({workId:s.id,notes,guestId:guest.playerId!,ownerId:owner.playerId!});
          s.phase='done';s.revision++;s.expires=now+120000;
        }
        s.confirmed=[...s.confirmed,actor];
      }
      return;
    }
    if(s.pottery){
      if(s.phase==='done'&&command.action==='finishPottery'){
        if(!s.finished?.includes(actor))s.finished=[...(s.finished??[]),actor];
        if(s.finished.length===2)this.clear(self.publicId);
      }
      if(s.phase!=='active')return;
      if(command.action==='shape'){
        const next=editPairPottery(s.pottery,actor,command.edit);
        if(next){s.pottery=next;s.designRevision=++s.revision;s.confirmed=[];}
      }else if(command.action==='confirm'&&!s.confirmed.includes(actor)){
        if(s.confirmed.length===1){
          this.onPotteryFinal?.({workId:s.id,sampleVersion:s.site.id,designRevision:s.designRevision!,
            pottery:{...s.pottery},ownerId:owner.playerId!,guestId:guest.playerId!});
          s.phase='done';s.revision++;s.expires=now+120000;
        }
        s.confirmed=[...s.confirmed,actor];
      }
      return;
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
