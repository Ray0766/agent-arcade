import type { NellDoorDisplay, NellPot, NellSide, PairedNellCommand, PairedNellView } from '../shared/paired-nell.ts';
import { RequestError } from './errors.ts';

const changed = () => new RequestError(409,'Check the greenhouse, your position and your assigned pot.');
export function isNellCommand(cmd:Record<string,unknown>) {
  return cmd.action === 'nell' && Object.keys(cmd).length === 4 && Number.isSafeInteger(cmd.version) &&
    Number(cmd.version)>0 && typeof cmd.move === 'string' &&
    ['offer','accept','decline','ready','plantCoral','plantGold','plant','water','place','leave'].includes(cmd.move);
}

export class PairedNellRound {
  private readonly id:string;
  private version:number;
  private readonly proposer:string;
  private phase:PairedNellView['phase']='offered';
  private readonly ready=new Set<NellSide>();
  private readonly leftTable=new Set<NellSide>();
  private readonly placed=new Set<NellSide>();
  private placementClosed=false;
  private readonly pots:Record<NellSide,NellPot>={left:{color:null,wet:false},right:{color:null,wet:false}};
  private last:PairedNellView['last']=null;

  constructor(id:string,version:number,proposer:string) {
    this.id=id; this.version=version; this.proposer=proposer;
  }
  static walking(id:string, proposer:string) {
    const round = new PairedNellRound(id,1,proposer);
    round.phase = 'walking';
    return round;
  }
  get bothPresent() { return this.leftTable.size === 0; }
  get togetherAtFinish() { return this.phase === 'done' && this.leftTable.size === 0; }
  closePlacement() {
    if (this.phase!=='done' || this.placementClosed) return;
    this.placementClosed=true;
    if (this.placed.size===1) this.placed.clear();
    this.version++;
  }
  private side(player:string):NellSide { return player===this.proposer?'left':'right'; }
  stillAtTable(player:string,near:boolean) { return this.phase==='done'||!this.ready.has(this.side(player))||near; }
  view(player:string,near:boolean):PairedNellView|undefined {
    const side=this.side(player);
    if(this.leftTable.has(side))return;
    return {id:this.id,version:this.version,phase:this.phase,side,atNell:near,myReady:this.ready.has(side),
      peerReady:this.ready.has(side==='left'?'right':'left'),left:{...this.pots.left},right:{...this.pots.right},last:this.last,
      ...(this.phase==='done'?{placement:{left:this.placed.has('left'),right:this.placed.has('right'),
        canPlace:near&&!this.placementClosed&&!this.placed.has(side)}}:{})};
  }
  apply(player:string,cmd:PairedNellCommand,near:boolean,atBoard:()=>boolean,saveDisplay?:(pots:NellDoorDisplay)=>void) {
    const side=this.side(player),peer=side==='left'?'right':'left';
    if(cmd.id!==this.id||this.leftTable.has(side)||cmd.version!==this.version)throw changed();
    switch(cmd.move){
      case 'leave':
        if(this.phase!=='done')return false;
        this.leftTable.add(side);
        this.closePlacement();
        return this.leftTable.size<2;
      case 'decline':
      case 'accept':
        if(this.phase!=='offered'||side!=='right')throw changed();
        if(cmd.move==='decline')return false;
        if(!atBoard())throw changed();
        this.phase='walking';break;
      case 'ready':
        if(this.phase!=='walking'||!near||this.ready.has(side))throw changed();
        this.ready.add(side);
        if(this.ready.size===2)this.phase='planting';
        break;
      case 'plantCoral':
      case 'plantGold':
      case 'plant':
        if(this.phase!=='planting'||!near||this.pots[side].color)throw changed();
        if(side==='left'){
          if(cmd.move==='plant')throw changed();
          this.pots.left.color=cmd.move==='plantGold'?'gold':'coral';
        }else{
          if(cmd.move!=='plant'||!this.pots.left.color)throw changed();
          this.pots.right.color=this.pots.left.color==='coral'?'gold':'coral';
          this.phase='watering';
        }
        this.last={kind:'plant',actor:side,target:side,version:this.version+1};break;
      case 'water':
        if(this.phase!=='watering'||!near)throw changed();
        if(this.pots[peer].wet)return true;
        this.pots[peer].wet=true;
        this.last={kind:'water',actor:side,target:peer,version:this.version+1};
        if(this.pots.left.wet&&this.pots.right.wet)this.phase='done';
        break;
      case 'place': {
        const {left,right}=this.pots;
        if(!this.togetherAtFinish||!near||this.placementClosed||!saveDisplay||
            !left.wet||!right.wet||!left.color||!right.color)throw changed();
        if(this.placed.has(side))return true;
        if(this.placed.has(peer))saveDisplay({left:left.color,right:right.color});
        this.placed.add(side);
        break;
      }
      default: throw changed();
    }
    this.version++;
    return true;
  }
}
