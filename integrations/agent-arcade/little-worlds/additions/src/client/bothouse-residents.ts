import * as T from 'three';
import { canBoard, portPoint } from '../shared/ports.ts';
import { GroundWorld } from '../shared/physics/world.ts';
import { TownResidentMotion } from '../shared/town-resident-motion.ts';
import type { Vec3 } from '../shared/world.ts';
import type { PlanetView } from '../shared/planets.ts';
import type { PlanetResident } from '../shared/planet-residents.ts';
import { residentPortrait } from '../shared/resident-portrait.ts';
import { createBothouseResidentModel } from './bothouse-resident-model.ts';
import { ResidentBodySettings } from './resident-body-settings.ts';
import { landingSites, nearbyDoorstepFlower, residentWalkEnd } from './bothouse-resident-sites.ts';
import { planResidentBench, type ResidentBenchPlan } from './resident-bench-rest.ts';
import type { SeatedBenchCompanion } from './bench-rest.ts';
import { planResidentCourtyardWalk } from './resident-courtyard-walk.ts';
import { projectTutorialRoute } from '../shared/tutorial-navigation.ts';
import { courtyardVisit } from '../shared/courtyard-arrival.ts';
import { distance } from '../shared/world.ts';
import type { ResidentGuideRow } from './world-guide.ts';

import { ResidentHideSeek, type HideSeekResident } from './resident-hide-seek.ts';
import { meetsSeedResident, ResidentSeedDelivery, type SeedDeliveryPrompt, type SeedResident } from './resident-seed-delivery.ts';
import { clearPour, CooperativeWateringMarkers, planResidentWatering, ResidentWateringTool, wateringSoil, type ResidentWateringPlan } from './resident-watering.ts';
type Resident = PlanetResident & Parameters<typeof residentPortrait>[1];
type Portrait = ReturnType<typeof residentPortrait>;
const actions = {
  idle:['Idle','休息中'], thinking:['Thinking','思考中'], working:['Working','工作中'],
  talking:['Talking','说话中'], waiting:['Waiting','等待中'], offline:['Offline','离线'],
  unknown:['Status unknown','状态未知'],
} as const;
const zh=()=>document.documentElement.lang.startsWith('zh');
const noObjects:PlanetView['objects']=[];
const WAVE_MS = 1800;
const GREETING_REACH = 2.6;
const RESIDENT_ACTIVITY_REACH = 18;
const BENCH_REST_SECONDS = 4.2;
const COOPERATIVE_REACH = 4.5;
const COOPERATIVE_LEAVE = 9;
const RESIDENT_POUR_SECONDS = 2.65;
const STATIC_COOPERATIVE_THANKS_MS = 4500;
type BenchModels = { usedByPlayer?: string; getModel(id: string): T.Object3D | undefined };
type WateringPots = { pots: PlanetView['objects']; getModel: BenchModels['getModel']; busy: boolean };

export interface CooperativeWateringStatus {
  id: number;
  phase: 'offered' | 'watering' | 'completed';
  residentId: string;
  residentName: string;
  residentPotId: string;
  visitorPotId: string;
  residentDone: boolean;
  visitorDone: boolean;
}

type CooperativePlans = { resident: ResidentWateringPlan; visitor: ResidentWateringPlan };

type CooperativeRound = CooperativePlans & {
  status: CooperativeWateringStatus;
  figure: ResidentFigure;
  world: GroundWorld;
  epoch: number;
  scope: string;
  markers: CooperativeWateringMarkers;
  deadline: number;
  acceptedAt: number;
};

class ResidentFigure {
  readonly model: ReturnType<typeof createBothouseResidentModel>;
  readonly motion: TownResidentMotion;
  readonly card = document.createElement('span');
  // The ink pass uses scene depth. Write the card's depth so a background
  // outline cannot cut through the text, while walls still occlude the card.
  private label = new T.Sprite(new T.SpriteMaterial({transparent:true,alphaTest:.02,toneMapped:false}));
  private photoName?: {name:string;sprite:T.Sprite};
  private up=new T.Vector3();
  private forward=new T.Vector3();
  private right=new T.Vector3();
  private basis=new T.Matrix4();
  private turn=new T.Quaternion();
  private readonly dockFacing: T.Vector3;
  private phase:number;
  private elapsed=0;
  private flowerPause=0;
  private nextFlowerPause=1.2;
  private nextBenchPause=4;
  private bench: { plan: ResidentBenchPlan; started: number; sat?: number } | null = null;
  private watering: { plan: ResidentWateringPlan; started: number; bend?: Vec3; atPot?: true; pouring?: number; cooperative?: true } | null = null;
  private finishedCooperativePour = false;
  private wateringTool?: ResidentWateringTool;
  private nextWatering:number;
  get wateringPot() { return this.watering?.plan.pot.id; }
  get cooperativePourRunning() { return this.watering?.cooperative === true; }
  get hasLocalActivity() { return this.motion.moving || !!this.watering || !!this.bench || this.flowerPause > 0; }
  get activityElapsed() { return this.elapsed; }
  get wateringSnapshot() {
    return this.watering && {potId:this.watering.plan.pot.id,phase:this.watering.pouring===undefined?'approach':'pour',
      approach:this.watering.plan.approach,stream:this.wateringTool?.endpoints??null};
  }
  get restBenchId() { return this.bench?.plan.id; }
  get occupiedBench() { return this.bench?.sat !== undefined ? this.bench.plan : null; }
  get benchPose() { return this.bench ? this.bench.sat === undefined ? 'approaching' : 'seated' : 'standing'; }
  private waveStart=-Infinity;
  private step=0;
  private badge?:T.Texture;
  private portrait:Portrait;
  private image?:HTMLImageElement;
  private disposed=false;
  private lastText='';
  private text=document.createElement('span');

  constructor(private readonly scene:T.Scene, private readonly world:GroundWorld, public role:Resident, readonly slot:number,
    feet:T.Vector3, readonly key:string, portrait:Portrait, readonly flower:Vec3|undefined) {
    this.model=createBothouseResidentModel(key);
    this.model.animate(role.activity,0,true);
    const start=feet.clone().normalize(), pad=portPoint(world.planetId);
    this.dockFacing=new T.Vector3(...pad);
    const end=residentWalkEnd(start,this.dockFacing,world.baseRadius).toArray() as Vec3;
    this.phase=slot*.75;
    this.nextWatering=3.65+slot*2.4;
    this.motion=new TownResidentMotion(world,{position:start.toArray() as Vec3,facing:pad,
      route:[start.toArray() as Vec3,end],activity:'walk',phase:this.phase,speed:.55});
    this.label.scale.set(1.38,.33,1);
    scene.add(this.model.root,this.label);
    this.align(true,0);
    this.model.root.visible=this.label.visible=this.motion.valid;
    this.card.append(this.text);
    this.update(role,portrait);
  }
  private setPortrait(portrait:Portrait) {
    if(this.portrait?.url===portrait?.url){this.portrait=portrait;return;}
    this.portrait=portrait;
    this.model.setBadge(null);this.badge?.dispose();this.badge=undefined;
    this.image?.remove();this.image=undefined;
    if(portrait){
      const img=this.image=document.createElement('img');
      img.width=32;img.height=32;img.alt='';img.style.verticalAlign='middle';img.style.objectFit='contain';
      img.addEventListener('error',()=>img.hidden=true,{once:true});
      img.addEventListener('load',()=>{
        if(this.disposed||this.image!==img)return;
        const texture=new T.Texture(img);texture.colorSpace=T.SRGBColorSpace;texture.needsUpdate=true;
        this.badge=texture;this.model.setBadge(texture);
      },{once:true});
      img.src=portrait.url;
      this.card.prepend(img);
    }
  }
  update(role:Resident,portrait:Portrait) {
    this.setPortrait(portrait);
    const changed = role.activity !== this.role.activity;
    this.role=role;
    if(role.activity!=='idle'){
      this.motion.moving=false;
      this.step=0;
      this.waveStart=-Infinity;
      this.flowerPause=0;
      this.stopWatering();
      if(this.bench){this.finishBench();this.align(true,0);}
    }
    if(changed)this.model.animate(role.activity,0,true);
    const activity=actions[role.activity][zh()?1:0], title=role.displayName+' · '+activity;
    this.text.textContent=title+(portrait?' ('+portrait.credit+')':'');
    if(this.lastText===title)return;
    this.lastText=title;
    const canvas=document.createElement('canvas');canvas.width=480;canvas.height=112;
    const ctx=canvas.getContext('2d')!;
    ctx.fillStyle='rgba(26,46,49,.92)';ctx.beginPath();ctx.roundRect(0,0,480,112,24);ctx.fill();
    ctx.fillStyle='#fff';ctx.textAlign='center';ctx.font='600 37px system-ui';
    ctx.fillText(role.displayName,240,47,452);ctx.fillStyle='#ceeddf';ctx.font='31px system-ui';
    ctx.fillText(activity,240,93,452);
    this.label.material.map?.dispose();
    const texture=new T.CanvasTexture(canvas);texture.colorSpace=T.SRGBColorSpace;
    this.label.material.map=texture;this.label.material.needsUpdate=true;
  }
  private align(initial:boolean,dt:number,target?:Vec3) {
    const {motion,model}=this;
    this.up.fromArray(motion.pose.position);
    this.forward.fromArray(motion.heading).projectOnPlane(this.up).normalize();
    if(this.role.activity==='working'){
      // Keep the safe foot position and angle the ledger toward the dock-side path.
      this.forward.copy(this.dockFacing).projectOnPlane(this.up).normalize().applyAxisAngle(this.up,.36);
    }else if(target){
      this.forward.fromArray(target).projectOnPlane(this.up).normalize();
    }
    this.right.crossVectors(this.up,this.forward).normalize();
    this.forward.crossVectors(this.right,this.up).normalize();
    this.turn.setFromRotationMatrix(this.basis.makeBasis(this.right,this.up,this.forward));
    if(initial)model.root.quaternion.copy(this.turn);
    else model.root.quaternion.rotateTowards(this.turn,dt*2.7);
    model.root.position.copy(this.up).multiplyScalar(motion.pose.radius);
    this.label.position.copy(this.up).multiplyScalar(motion.pose.radius+1.99);
  }
  greet(now:number) {
    this.waveStart=now;
    this.flowerPause=0;
    this.stopWatering();
    if(this.bench)this.finishBench();
  }
  stopGreeting() { this.waveStart = -Infinity; }
  canGreet(now:number) { return this.role.activity === 'idle' && now - this.waveStart >= WAVE_MS; }
  startCooperativePour(plan: ResidentWateringPlan) {
    this.stopGreeting();
    this.flowerPause = 0;
    if (this.bench) this.finishBench();
    this.motion.blockedSeconds = 0;
    this.finishedCooperativePour = false;
    this.watering = { plan, started: this.elapsed, bend: plan.bend, cooperative: true };
  }
  takeCooperativePourCompletion() {
    const finished = this.finishedCooperativePour;
    this.finishedCooperativePour = false;
    return finished;
  }
  stopWatering() {
    if(!this.watering)return;
    this.watering=null;
    this.wateringTool?.hide();
    this.motion.blockedSeconds=0;
    this.nextWatering=this.elapsed+21;
  }
  private wateringFrame(allowed:boolean, canStart:boolean, context:WateringPots) {
    if(this.watering){
      const {pot,model}=this.watering.plan;
      const current=context.pots.find(item=>item.id===pot.id);
      if(!allowed||current?.version!==pot.version||context.getModel(pot.id)!==model||!model.parent||!model.visible)
        this.stopWatering();
    }
    if(!allowed)return;
    if(canStart&&!this.watering&&!context.busy&&!this.flowerPause&&this.elapsed>=this.nextWatering){
      this.nextWatering=this.elapsed+6;
      const plan=planResidentWatering(this.world,this.motion.pose,context.pots,context.getModel);
      if(plan){
        this.motion.blockedSeconds=0;
        this.watering={plan,started:this.elapsed};
      }
    }
    const action=this.watering;
    if(!action)return;
    if(action.bend&&distance(this.motion.pose.position,action.bend,this.world.baseRadius)<.13)action.bend=undefined;
    if(action.pouring!==undefined){
      if(this.elapsed-action.pouring>=RESIDENT_POUR_SECONDS){
        this.finishedCooperativePour = action.cooperative === true;
        this.stopWatering();
      }
    }else if(this.elapsed-action.started>14||this.motion.blockedSeconds>1){
      this.stopWatering();
    }else if(this.motion.pose.grounded&&distance(this.motion.pose.position,action.plan.approach,this.world.baseRadius)<.12){
      if(!action.atPot&&!clearPour(this.world,this.motion.pose,action.plan))this.stopWatering();
      else {
        action.atPot=true;
        const up=new T.Vector3(...this.motion.pose.position);
        const toward=new T.Vector3(...action.plan.pot.position).projectOnPlane(up).normalize();
        const facing=new T.Vector3(0,0,1).applyQuaternion(this.model.root.quaternion);
        if(facing.dot(toward)>.985)action.pouring=this.elapsed;
      }
    }
    return this.watering;
  }
  private finishBench() {
    this.bench=null;
    this.motion.blockedSeconds=0;
    this.nextBenchPause=this.elapsed+14;
  }
  private benchFrame(allowed:boolean, canStart:boolean, findBench:()=>ResidentBenchPlan|null, getModel:(id:string)=>T.Object3D|undefined) {
    if(this.bench && (!allowed || getModel(this.bench.plan.id)!==this.bench.plan.model || this.world.blocked(this.motion.pose))) {
      this.finishBench();
    }
    if(!allowed)return 0;
    if(canStart && !this.bench && !this.flowerPause && this.elapsed>=this.nextBenchPause){
      this.nextBenchPause=this.elapsed+7;
      const plan=findBench();
      if(plan)this.bench={plan,started:this.elapsed};
    }
    const bench=this.bench;
    if(!bench)return 0;
    if(bench.sat===undefined){
      if(distance(this.motion.pose.position,bench.plan.approach,this.world.baseRadius)<.12 && this.motion.pose.grounded) bench.sat=this.elapsed;
      else if(this.elapsed-bench.started>=9) this.finishBench();
      return 0;
    }
    const duration=this.elapsed-bench.sat;
    if(duration>=BENCH_REST_SECONDS){this.finishBench();return 0;}
    return T.MathUtils.smoothstep(Math.min(duration,BENCH_REST_SECONDS-duration),0,.32);
  }
  frame(dt:number,reduced:boolean,viewer:Vec3,neighbours:Vec3[],now:number,findBench:()=>ResidentBenchPlan|null,getModel:(id:string)=>T.Object3D|undefined,
    pots:WateringPots,walk?: { destination?: Vec3; waiting: boolean; cooperativeHold?: true }, seedHandoff=false, seedRecipient=false) {
    if(!this.motion.valid)return;
    const activity=this.role.activity, live=activity!=='offline'&&activity!=='unknown';
    const wave=(now-this.waveStart)/WAVE_MS;
    const greeting=!seedHandoff&&!walk&&wave<1&&!reduced&&activity==='idle';
    if(!reduced&&live)this.elapsed+=dt;
    const idle=!seedHandoff&&!walk&&!reduced&&!greeting&&activity==='idle';
    const visible=this.model.root.visible;
    const water=this.wateringFrame(idle&&!this.bench,visible,pots);
    const sitting=this.benchFrame(idle&&!water&&!seedRecipient,visible,findBench,getModel);
    if(idle&&!water&&!this.bench&&this.flower){
      if(this.flowerPause>0)this.flowerPause=Math.max(0,this.flowerPause-dt);
      else if(visible&&this.elapsed>=this.nextFlowerPause){
        this.flowerPause=2.6;
        this.nextFlowerPause=this.elapsed+15;
      }
    }
    const looking=idle&&!water&&this.flowerPause>0;
    const pouring=water?.pouring!==undefined;
    // A short walk between rests uses the same capsule, slope and neighbour checks as town residents.
    const continueWalking=visible||this.motion.moving||!!water||!!this.bench;
    if(!seedHandoff&&activity==='idle'&&(walk ? !!walk.destination : continueWalking&&!reduced&&!looking&&!greeting&&!water?.atPot&&this.bench?.sat===undefined)){
      this.step+=dt;
      if(this.step>=.05){
        const pose=this.motion.pose;
        // Finish a step down onto the destination without advancing past it.
        if(walk?.destination&&!pose.grounded&&distance(pose.position,walk.destination,this.world.baseRadius)<.13)
          this.motion.pose=this.world.move(pose,pose.position,.05);
        else this.motion.tick(this.step,viewer,neighbours,walk?.destination??water?.bend??water?.plan.approach??this.bench?.plan.approach);
        this.step=0;
      }
    }else{this.motion.moving=false;this.step=0;}
    this.align(seedHandoff||reduced&&live,live&&!reduced?dt:0,seedHandoff||greeting||walk?.waiting?viewer:water?.atPot?water.plan.pot.position:looking?this.flower:undefined);
    if(sitting&&this.bench){
      this.model.root.position.lerp(this.bench.plan.seat.position,sitting);
      this.model.root.quaternion.slerp(this.bench.plan.seat.rotation,sitting);
      this.label.position.copy(this.model.root.position).addScaledVector(this.up,1.99);
    }
    if(!visible)return;
    const lean=looking?T.MathUtils.smoothstep(Math.min(this.flowerPause,2.6-this.flowerPause),0,.5):0;
    this.model.animate(activity,this.elapsed+this.phase,reduced||!live,Number(this.motion.moving),greeting?wave:0,lean,sitting);
    if(pouring){
      this.wateringTool??=new ResidentWateringTool(this.scene,this.model.root);
      this.wateringTool.draw(this.elapsed-water.pouring!,wateringSoil(water.plan));
    }
  }
  findBench(models:ReadonlyMap<string,T.Object3D>) {return planResidentBench(this.world,this.motion.pose,models);}
  private photoNameSprite() {
    const name=this.role.displayName;
    if(this.photoName?.name===name)return this.photoName.sprite;
    this.disposePhotoName();
    const canvas=document.createElement('canvas'), context=canvas.getContext('2d')!;
    const font='600 54px system-ui', padding=18, maxTextWidth=320;
    context.font=font;
    let text=name;
    if(context.measureText(text).width>maxTextWidth){
      text='';
      for(const {segment} of new Intl.Segmenter().segment(name)){
        if(context.measureText(text+segment+'…').width>maxTextWidth)break;
        text+=segment;
      }
      text+='…';
    }
    canvas.width=Math.ceil(context.measureText(text).width)+padding*2;
    canvas.height=80;
    context.font=font;context.textAlign='center';context.textBaseline='middle';
    context.fillStyle='rgba(26,46,49,.78)';
    context.beginPath();context.roundRect(0,0,canvas.width,canvas.height,24);context.fill();
    context.fillStyle='#fff';context.fillText(text,canvas.width/2,canvas.height/2);
    const texture=new T.CanvasTexture(canvas);texture.colorSpace=T.SRGBColorSpace;
    const sprite=new T.Sprite(new T.SpriteMaterial({map:texture,transparent:true,alphaTest:.02,toneMapped:false}));
    const height=.125;
    sprite.scale.set(height*canvas.width/canvas.height,height,1);
    this.label.parent?.add(sprite);
    this.photoName={name,sprite};
    return sprite;
  }
  private disposePhotoName() {
    const sprite=this.photoName?.sprite;
    if(!sprite)return;
    sprite.removeFromParent();sprite.material.map?.dispose();sprite.material.dispose();
    this.photoName=undefined;
  }
  setVisible(visible:boolean,labelStyle:'exploration'|'photo'|'hidden') {
    this.model.root.visible=visible;
    if(!visible)this.wateringTool?.hide();
    this.label.visible=visible&&labelStyle==='exploration';
    if(this.photoName)this.photoName.sprite.visible=false;
    if(visible&&labelStyle==='photo'){
      const sprite=this.photoNameSprite();
      sprite.position.copy(this.label.position).addScaledVector(this.up,-.10);
      sprite.visible=true;
    }
  }
  dispose() {
    this.wateringTool?.dispose();
    this.disposed=true;this.model.root.removeFromParent();this.model.dispose();this.badge?.dispose();
    this.label.removeFromParent();this.label.material.map?.dispose();this.label.material.dispose();
    this.disposePhotoName();
    this.card.remove();
  }
}

/** Fence every asynchronous roster read to its acknowledged outdoor visit. */
export class BothouseResidents {
  private courtyardWalk: { figure: ResidentFigure; world: GroundWorld; epoch: number;
    plan: NonNullable<ReturnType<typeof planResidentCourtyardWalk>>; waypoint: number; waiting: boolean } | null = null;
  private courtyardWalkArrived = false;
  private readonly seedTask=new ResidentSeedDelivery();
  private cooperativeRound: CooperativeRound | null = null;
  private cooperativeOfferVisit = '';
  private cooperativeOfferId = 0;
  private nextCooperativeSearch = 0;
  private readonly cooperativePreview = new Map<ResidentFigure, { until: number; available: boolean }>();
  private cooperativeViewer?: Vec3;
  private cooperativeModels?: BenchModels['getModel'];
  private visit='';private next=0;
  private readonly friendPlanet = new URLSearchParams(location.search).get('visit');
  private greetingTarget=this.friendPlanet;
  private visitorWorld: GroundWorld | null = null;
  private visitorAllowed = false;
  private friendVisitAllowed = false;
  private visitorGreeting: { figure: ResidentFigure; until: number } | null = null;
  private arrivalWorld:GroundWorld|null=null;
  private request:AbortController|null=null;
  private seats:T.Vector3[]=[];
  private center=new T.Vector3();
  private frustum=new T.Frustum();
  private projection=new T.Matrix4();
  private rosterSize:number|null=null;
  private publicRoster: Pick<PlanetResident, 'id' | 'displayName' | 'activity'>[] = [];
  private bounds=new T.Sphere(new T.Vector3(),1.5);
  private figures=new Map<string,ResidentFigure>();
  private benchIds: string[] = [];
  private potObjects:PlanetView['objects']=noObjects;
  private pots:PlanetView['objects']=noObjects;
  private summary=document.createElement('p');
  private settings=document.createElement('a');
  private bodySettings:ResidentBodySettings;
  private closure=document.createElement('aside');
  private closureText=document.createElement('p');
  private back=document.createElement('a');
  constructor(private scene:T.Scene,private reduced:boolean,private readonly notice: (message: string) => void) {
    this.summary.className='presence-summary';this.summary.id='bothouse-residents';
    this.summary.dataset.i18nVerbatim='';this.summary.hidden=true;
    document.querySelector('#presence-summary')!.after(this.summary);
    this.closure.id='friend-visit-closure';this.closure.hidden=true;this.closure.dataset.i18nVerbatim='';
    this.closureText.setAttribute('role','status');
    this.back.href='/.well-known/agent-arcade-return-chat';this.back.className='quiet';
    this.back.hidden=new URLSearchParams(location.search).get('appReturn')!=='chat';
    this.closure.append(this.closureText,this.back);
    document.querySelector('.minimal-bar')!.after(this.closure);
    this.settings.href='/resident-settings';this.settings.className='quiet';this.settings.hidden=true;
    const actions=document.querySelector('#planet-card .planet-actions')!;
    actions.append(this.settings);
    this.bodySettings=new ResidentBodySettings(actions);
  }
  private readonly hideSeek=new ResidentHideSeek();
  private visitorEpoch=0;

  frame(world:GroundWorld|null,planet:string|null,epoch:number,now:number,owner:boolean,objects=noObjects,scenery?:PlanetView['homeManifest']) {
    this.visitorEpoch=epoch;
    this.arrivalWorld=!owner&&planet===this.greetingTarget?world:null;
    this.settings.hidden=!owner;
    const settingsText=zh()?'连接星球搭档':'Connect planet companions';
    if(owner&&this.settings.textContent!==settingsText)this.settings.textContent=settingsText;
    this.bodySettings.update(owner?planet:null);
    if(!this.closure.hidden){
      const welcome=document.querySelector('#welcome-panel[open] .welcome-card');
      const host=document.querySelector('.scene-loading-overlay[open]')??welcome??document.body;
      if(this.closure.parentElement!==host){
        if(host===welcome)host.prepend(this.closure);
        else host.append(this.closure);
      }
    }
    const visit=planet?planet+'/'+epoch+'/'+(world?.revision??'loading'):'';
    if(visit!==this.visit){
      this.visit=visit;this.request?.abort();this.request=null;this.clear();this.closure.hidden=true;this.next=0;
    }
    if(this.potObjects!==objects){
      this.potObjects=objects;
      const installed=new Set(scenery?.objects?.map(object=>object.id));
      this.pots=objects.filter(object=>object.kind==='flowers'&&!installed.has(object.id));
    }
    this.visitorWorld = !owner && planet === this.friendPlanet ? world : null;
    if (!this.visitorWorld) {
      this.cancelVisitorGreeting();
      this.cancelCooperativeWatering();
    }
    if(!planet||now<this.next||this.request)return;
    const request=this.request=new AbortController();
    void this.refresh(planet,world,request,objects);
  }
  private cancelVisitorGreeting() {
    this.visitorGreeting?.figure.stopGreeting();
    this.visitorGreeting = null;
  }
  get cooperativeWatering(): Readonly<CooperativeWateringStatus> | null {
    return this.cooperativeRound?.status ?? null;
  }

  answerCooperativeWatering(id: number, accept: boolean) {
    const round = this.cooperativeRound;
    const now = performance.now();
    if (!round || round.status.id !== id || round.status.phase !== 'offered') return false;
    if (!accept || now >= round.deadline || !this.cooperativeValid(round, COOPERATIVE_REACH)) {
      this.cancelCooperativeWatering();
      return !accept;
    }
    const plan = this.cooperativeResidentPlan(round.world, round.figure, [round.resident.pot],
      this.cooperativeModels!, this.cooperativeViewer!);
    if (!plan) {
      this.cancelCooperativeWatering();
      return false;
    }
    round.resident = plan;
    return this.beginCooperativeWatering(round, now);
  }

  private beginCooperativeWatering(round: CooperativeRound, now: number) {
    this.cancelVisitorGreeting();
    round.status.phase = 'watering';
    round.acceptedAt = now;
    round.deadline = now + 45000;
    if (!this.reduced) round.figure.startCooperativePour(round.resident);
    return true;
  }

  recordCooperativeWatering(scope: string, potId: string, startedAt: number) {
    const round = this.cooperativeRound;
    if (!round || round.status.phase !== 'watering' || round.scope !== scope ||
        round.status.visitorPotId !== potId || startedAt < round.acceptedAt ||
        !this.cooperativeValid(round, COOPERATIVE_LEAVE)) return;
    round.status.visitorDone = true;
  }

  cancelCooperativeWatering() {
    const round = this.cooperativeRound;
    if (!round) return;
    this.cooperativeRound = null;
    if (round.figure.cooperativePourRunning) round.figure.stopWatering();
    if (round.status.phase === 'completed') round.figure.stopGreeting();
    round.markers.dispose();
  }

  private cooperativeBusy() {
    const seed = this.seedTask.status;
    return !!this.hideSeek.activeId || !!this.courtyardWalk ||
      !!(seed && seed.phase !== 'ended' && seed.phase !== 'delivered');
  }

  private cooperativeValid(round: CooperativeRound, reach: number) {
    const { world, epoch, figure, resident, visitor } = round;
    const viewer = this.cooperativeViewer;
    if (!viewer || !this.hasCurrentFriendVisit(world, epoch) || this.cooperativeBusy() ||
        this.figures.get(figure.role.id) !== figure || !figure.motion.valid || figure.role.activity !== 'idle' ||
        distance(viewer, visitor.pot.position, world.baseRadius) > reach) return false;
    return [resident, visitor].every(({ pot, model }) => model.parent && model.visible &&
      this.cooperativeModels?.(pot.id) === model &&
      this.pots.some(current => current.id === pot.id && current.version === pot.version));
  }

  private cooperativeResidentPlan(world: GroundWorld, figure: ResidentFigure, pots: PlanetView['objects'],
    getModel: BenchModels['getModel'], viewer: Vec3) {
    const avoid = [viewer, ...Array.from(this.figures.values()).filter(other => other !== figure && other.motion.valid)
      .map(other => other.motion.pose.position)];
    return planResidentWatering(world, figure.motion.pose, pots, getModel, avoid);
  }

  private updateCooperativeWatering(world: GroundWorld, viewer: Vec3, now: number, visible: ResidentFigure[],
    getModel: BenchModels['getModel']) {
    this.cooperativeViewer = viewer;
    this.cooperativeModels = getModel;
    const round = this.cooperativeRound;
    if (round) {
      if (now >= round.deadline || !this.cooperativeValid(round, round.status.phase === 'offered' ? COOPERATIVE_REACH : COOPERATIVE_LEAVE)) {
        this.cancelCooperativeWatering();
        return;
      }
      if (round.status.phase !== 'watering') return;
      // Keep the same pour time while the resident stays in a static pose.
      const residentFinished = !round.status.residentDone && (this.reduced
        ? now - round.acceptedAt >= RESIDENT_POUR_SECONDS * 1000
        : round.figure.takeCooperativePourCompletion());
      if (residentFinished) {
        round.status.residentDone = true;
        round.markers.showWetSoil(round.resident);
      }
      if (!round.status.residentDone && !this.reduced && !round.figure.cooperativePourRunning) {
        this.cancelCooperativeWatering();
      } else if (round.status.residentDone && round.status.visitorDone) {
        round.status.phase = 'completed';
        round.deadline = now + (this.reduced ? STATIC_COOPERATIVE_THANKS_MS : WAVE_MS);
        if (!this.reduced) round.figure.greet(now);
      }
      return;
    }
    const epoch = this.visitorEpoch, offerVisit = world.planetId + '/' + epoch;
    if (this.cooperativeOfferVisit === offerVisit || this.cooperativeBusy() ||
        !this.hasCurrentFriendVisit(world, epoch) || now < this.nextCooperativeSearch) return;
    this.nextCooperativeSearch = now + 800;
    for (const figure of visible) {
      const plans = this.cooperativePlans(world, figure, viewer, getModel, now);
      if (!plans) continue;
      this.createCooperativeRound(world, epoch, figure, plans, now);
      return;
    }
  }

  private cooperativePlans(world: GroundWorld, figure: ResidentFigure, viewer: Vec3,
    getModel: BenchModels['getModel'], now: number): CooperativePlans | null {
    const radius = world.baseRadius;
    const feet = figure.motion.pose;
    if (!figure.motion.valid || figure.wateringPot || figure.benchPose !== 'standing' || !figure.canGreet(now) ||
        distance(feet.position, viewer, radius) > COOPERATIVE_REACH) return null;
    const nearby = this.pots.filter(pot => distance(viewer, pot.position, radius) <= COOPERATIVE_REACH);
    const visitorFeet = world.pose(viewer);
    let remaining = nearby;
    while (remaining.length >= 2) {
      const resident = this.cooperativeResidentPlan(world, figure, remaining, getModel, viewer);
      if (!resident) break;
      const visitor = planResidentWatering(world, visitorFeet, nearby.filter(pot =>
        pot.id !== resident.pot.id && distance(feet.position, pot.position, radius) <= 5.5), getModel);
      if (visitor) return { resident, visitor };
      remaining = remaining.filter(pot => pot.id !== resident.pot.id);
    }
    return null;
  }

  private createCooperativeRound(world: GroundWorld, epoch: number, figure: ResidentFigure,
    plans: CooperativePlans, now: number) {
    const { id: residentId, displayName: residentName } = figure.role;
    const { resident, visitor } = plans;
    this.cooperativeOfferVisit = world.planetId + '/' + epoch;
    return this.cooperativeRound = {
      status: { id: ++this.cooperativeOfferId, phase: 'offered', residentId, residentName,
        residentPotId: resident.pot.id, visitorPotId: visitor.pot.id, residentDone: false, visitorDone: false },
      figure, world, epoch, scope: this.visit, ...plans,
      markers: new CooperativeWateringMarkers(this.scene, resident, visitor,
        zh() ? residentName + '浇这盆' : residentName + ' waters', zh() ? '你浇这盆' : 'Your pot'),
      deadline: now + 24000, acceptedAt: Infinity,
    };
  }

  private canInviteCooperativeWatering(world: GroundWorld, epoch: number) {
    return this.hasCurrentFriendVisit(world, epoch) && !this.cooperativeRound && !this.cooperativeBusy();
  }

  cooperativeWateringInvitation(world: GroundWorld, epoch: number, viewer: T.Vector3, camera: T.Camera,
    onlyResident: string | null) {
    const getModel = this.cooperativeModels;
    if (!getModel || !this.canInviteCooperativeWatering(world, epoch)) return null;
    const now = performance.now(), position = viewer.toArray() as Vec3;
    let nearest: ResidentFigure | undefined, reach = Infinity;
    for (const figure of this.figures.values()) {
      if (onlyResident !== null && figure.role.id !== onlyResident) continue;
      const range = this.greetingDistance(figure, viewer, camera);
      if (range >= reach || !figure.canGreet(now) || figure.wateringPot || figure.benchPose !== 'standing') continue;
      let preview = this.cooperativePreview.get(figure);
      if (!preview || now >= preview.until) {
        preview = { until: now + 300, available: !!this.cooperativePlans(world, figure, position, getModel, now) };
        this.cooperativePreview.set(figure, preview);
      }
      if (preview.available) { nearest = figure; reach = range; }
    }
    return nearest ? { id: nearest.role.id, name: nearest.role.displayName } : null;
  }

  inviteCooperativeWatering(id: string, world: GroundWorld, epoch: number, viewer: T.Vector3, camera: T.Camera) {
    const figure = this.figures.get(id), getModel = this.cooperativeModels;
    if (!figure || !getModel || !this.canInviteCooperativeWatering(world, epoch) ||
        !Number.isFinite(this.greetingDistance(figure, viewer, camera))) return false;
    const now = performance.now();
    const plans = this.cooperativePlans(world, figure, viewer.toArray() as Vec3, getModel, now);
    if (!plans) return false;
    return this.beginCooperativeWatering(this.createCooperativeRound(world, epoch, figure, plans, now), now);
  }

  occupiesBench(id: string) {
    for (const figure of this.figures.values()) {
      if (figure.restBenchId === id && figure.benchPose === 'seated') return true;
    }
    return false;
  }
  seatedBenchCompanions(world: GroundWorld, epoch: number): SeatedBenchCompanion[] {
    if (!this.hasApprovedVisit(world) || !this.friendVisitAllowed || !this.closure.hidden ||
        this.visit !== world.planetId+'/'+epoch+'/'+world.revision) return [];
    const companions: SeatedBenchCompanion[] = [];
    for (const figure of this.figures.values()) {
      const bench = figure.occupiedBench;
      if (bench && figure.motion.valid && figure.role.activity === 'idle') {
        companions.push({ residentId: figure.role.id, name: figure.role.displayName, benchId: bench.id, model: bench.model, seat: bench.seat });
      }
    }
    return companions;
  }
  hasApprovedVisit(world: GroundWorld) {
    return world === this.visitorWorld && this.visitorAllowed;
  }
  photoResident(world:GroundWorld,id:string) {
    const figure=this.figures.get(id);
    if(!this.hasApprovedVisit(world)||!this.closure.hidden||!figure?.motion.valid)return null;
    return figure.model.root;
  }
  photoBystanders(subject:T.Object3D) {
    return [...this.figures.values()].map(figure=>figure.model.root).filter(root=>root!==subject&&root.visible).map(root=>root.position);
  }
  nearbyPhotoResidents(world:GroundWorld,viewer:T.Vector3,camera:T.Camera) {
    return this.nearbyVisibleResidents(world,viewer,camera,.8,3.4);
  }
  nearbyChatResidents(world:GroundWorld,epoch:number,viewer:T.Vector3,camera:T.Camera) {
    const roster=this.guideRoster(world,epoch);
    if(!roster.length)return [];
    return this.nearbyVisibleResidents(world,viewer,camera,0,GREETING_REACH)
      .filter(peer=>roster.some(row=>row.id===peer.id&&row.pose&&/^bh_[a-f0-9]{21}$/.test(row.id)))
      .sort((a,b)=>a.screenX-b.screenX||a.id.localeCompare(b.id))
      .map(({id,name})=>({id,name}));
  }
  private nearbyVisibleResidents(world:GroundWorld,viewer:T.Vector3,camera:T.Camera,min:number,max:number) {
    if(!this.hasApprovedVisit(world)||!this.closure.hidden)return [];
    const direction=viewer.toArray() as Vec3;
    const eye=viewer.clone().multiplyScalar(world.support(direction,world.radius(direction)+.45).radius+1.1);
    return [...this.figures.values()].flatMap(figure=>{
      if(figure.role.id===this.hideSeek.activeId)return [];
      const root=figure.model.root;
      const distance=viewer.angleTo(root.position)*world.baseRadius;
      if(!root.visible||!figure.motion.valid||distance<min||distance>max)return [];
      const point=root.position.clone().addScaledVector(root.position.clone().normalize(),1.35);
      if(world.cameraDistance(eye,point,.06)+.05<eye.distanceTo(point))return [];
      const screen=point.project(camera);
      if(Math.abs(screen.x)>.96||Math.abs(screen.y)>.94||screen.z>=1)return [];
      return [{id:figure.role.id,name:figure.role.displayName,root,screenX:screen.x,rank:Math.abs(screen.x)+distance*.08}];
    }).sort((a,b)=>a.rank-b.rank);
  }
  guideRoster(world: GroundWorld, epoch: number): ResidentGuideRow[] {
    if (world !== this.visitorWorld || !this.friendVisitAllowed || !this.closure.hidden ||
        this.visit !== world.planetId+'/'+epoch+'/'+world.revision) return [];
    const language = zh() ? 1 : 0;
    return this.publicRoster.filter(role=>role.id!==this.hideSeek.activeId).map(({ id, displayName, activity }) => {
      const motion = this.figures.get(id)?.motion;
      const activityLabel = activity === 'working' || activity === 'idle' ? actions[activity][language] : undefined;
      return { id, name: displayName, pose: motion?.valid ? motion.pose : null, activityLabel, status:actions[activity][language] };
    });
  }
  private greetingDistance(figure: ResidentFigure, viewer: T.Vector3, camera: T.Camera) {
    const world = this.visitorWorld;
    if (!world || this.figures.get(figure.role.id) !== figure || !figure.model.root.visible || figure.role.activity !== 'idle') return Infinity;
    const direction = figure.motion.pose.position;
    const distance = viewer.angleTo(new T.Vector3(...direction)) * world.baseRadius;
    if (distance > GREETING_REACH) return Infinity;
    const target = new T.Vector3(...direction).multiplyScalar(figure.motion.pose.radius + .9);
    const viewerDirection = viewer.toArray() as Vec3;
    const support = world.support(viewerDirection, world.radius(viewerDirection) + .45);
    const eye = viewer.clone().multiplyScalar(support.radius + 1.1);
    for (const from of [eye, camera.position]) {
      if (world.cameraDistance(from, target, .06) + .05 < from.distanceTo(target)) return Infinity;
    }
    return distance;
  }
  greetingPrompt(viewer: T.Vector3, camera: T.Camera, allowed: boolean) {
    if (!allowed || !this.visitorWorld || !this.closure.hidden) {
      this.cancelVisitorGreeting();
      return null;
    }
    const now = performance.now();
    const greeting = this.visitorGreeting;
    if (greeting) {
      if (now < greeting.until && Number.isFinite(this.greetingDistance(greeting.figure, viewer, camera))) {
        return { id: greeting.figure.role.id, name: greeting.figure.role.displayName, greeted: true };
      }
      this.cancelVisitorGreeting();
    }
    let closest: ResidentFigure | undefined, range = Infinity;
    for (const figure of this.figures.values()) {
      if (figure===this.courtyardWalk?.figure || figure===this.cooperativeRound?.figure || figure.role.id===this.hideSeek.activeId || !figure.canGreet(now)) continue;
      const distance = this.greetingDistance(figure, viewer, camera);
      if (distance < range) { closest = figure; range = distance; }
    }
    return closest ? { id: closest.role.id, name: closest.role.displayName, greeted: false } : null;
  }
  greetVisitor(id: string, viewer: T.Vector3, camera: T.Camera) {
    const prompt = this.greetingPrompt(viewer, camera, true);
    if (prompt?.id !== id || prompt.greeted) return;
    const figure = this.figures.get(id)!;
    const now = performance.now();
    if (!this.reduced) figure.greet(now);
    this.visitorGreeting = { figure, until: now + WAVE_MS };
    return true;
  }
  visitorGreetingDirection(id: string) {
    const greeting = this.visitorGreeting;
    if (!this.visitorWorld || !this.visitorAllowed || !this.closure.hidden || !greeting ||
        greeting.figure !== this.figures.get(id) || greeting.figure.role.activity !== 'idle' ||
        !greeting.figure.motion.valid || performance.now() >= greeting.until) return null;
    return greeting.figure.motion.pose.position;
  }
  keepsWorkshopClue(id: string) {
    const figure = this.figures.get(id);
    return !!figure?.motion.valid && figure.role.activity === 'idle';
  }
  workshopClueResident(world: GroundWorld, epoch: number, viewer: T.Vector3, camera: T.Camera, keeper?: string) {
    if (!this.hasCurrentFriendVisit(world, epoch)) return null;
    let closest: ResidentFigure | undefined, range = Infinity;
    for (const figure of this.figures.values()) {
      const id = figure.role.id;
      if (id === this.hideSeek.activeId ||
          !figure.motion.pose.grounded || figure.benchPose !== 'standing' ||
          figure === this.courtyardWalk?.figure || figure === this.cooperativeRound?.figure) continue;
      const distance = this.greetingDistance(figure, viewer, camera);
      if (distance < range) { closest = figure; range = distance; }
    }
    return closest && (!keeper || closest.role.id === keeper)
      ? { id: closest.role.id, name: closest.role.displayName } : null;
  }
  thankWorkshopVisitor(id: string, world: GroundWorld, epoch: number, viewer: T.Vector3, camera: T.Camera) {
    if (this.workshopClueResident(world, epoch, viewer, camera, id)?.id !== id) return false;
    if (!this.reduced) this.figures.get(id)?.greet(performance.now());
    return true;
  }
  private seedPerson(id:string):SeedResident|undefined {
    const figure=this.figures.get(id);
    if(!figure?.motion.valid||!figure.motion.pose.grounded||figure.role.activity!=='idle'||
        figure.benchPose!=='standing'||this.courtyardWalk?.figure===figure||this.cooperativeRound?.figure===figure)return;
    return {id,name:figure.role.displayName,pose:figure.motion.pose,root:figure.model.root};
  }

  private seedOffer(world:GroundWorld,epoch:number,viewer:T.Vector3,camera:T.Camera,force=false) {
    if(!this.hasCurrentFriendVisit(world,epoch)||this.hideSeek.activeId)return null;
    const position=viewer.toArray() as Vec3;
    const roster=this.guideRoster(world,epoch);
    const eligible=roster.flatMap(({id})=>{const person=this.seedPerson(id);return person?[person]:[];});
    const active=this.seedTask.status;
    if(active&&active.phase!=='ended'){
      const recipient=this.figures.get(active.toId);
      if(!recipient?.model.root.visible||!Number.isFinite(this.greetingDistance(recipient,viewer,camera)))return null;
    }
    const from=active&&active.phase!=='ended'?undefined:eligible
      .filter(person=>person.root.visible&&meetsSeedResident(world,position,person))
      .sort((a,b)=>distance(position,a.pose.position,world.baseRadius)-distance(position,b.pose.position,world.baseRadius))
      .find(person=>Number.isFinite(this.greetingDistance(this.figures.get(person.id)!,viewer,camera)));
    return this.seedTask.prompt(world,epoch,position,from,eligible,roster,performance.now(),force);
  }

  seedDeliveryPrompt(world:GroundWorld,epoch:number,viewer:T.Vector3,camera:T.Camera) {
    return this.seedOffer(world,epoch,viewer,camera);
  }

  interactSeedDelivery(prompt:SeedDeliveryPrompt,world:GroundWorld,epoch:number,viewer:T.Vector3,camera:T.Camera,parcel:T.Object3D) {
    const current=this.seedOffer(world,epoch,viewer,camera,true);
    if(!current||current.action!==prompt.action||current.fromId!==prompt.fromId||current.toId!==prompt.toId)return false;
    const actor=this.seedPerson(current.action==='collect'?current.fromId:current.toId)!;
    const figure=this.figures.get(actor.id)!;
    this.cancelVisitorGreeting();
    figure.stopGreeting();
    figure.stopWatering();
    this.seedTask.interact(current,world,epoch,actor,parcel,performance.now());
    return true;
  }

  get seedDelivery(){return this.seedTask.status;}
  get seedDeliveryCarrying(){return this.friendVisitAllowed&&this.seedTask.carrying;}
  get seedDeliveryFacing(){return this.friendVisitAllowed?this.seedTask.facing(id=>this.seedPerson(id)):null;}
  cancelSeedDelivery(){this.seedTask.end('cancelled');}

  get hideSeekStatus(){return this.hideSeek.status;}

  hideSeekInvitation(world:GroundWorld,epoch:number,viewer:T.Vector3,camera:T.Camera){
    const seed=this.seedTask.status;
    if(!this.hasCurrentFriendVisit(world,epoch)||this.hideSeek.activeId||this.courtyardWalk||this.cooperativeRound||
       (seed&&seed.phase!=='ended'&&seed.phase!=='delivered'))return null;
    const prompt=this.greetingPrompt(viewer,camera,true);
    if(!prompt)return null;
    const actor=this.hideSeekResident(prompt.id);
    return actor?.available&&actor.pose.grounded?{id:actor.id,name:actor.name}:null;
  }

  startHideSeek(id:string,world:GroundWorld,epoch:number,objects:PlanetView['objects'],viewer:T.Vector3,camera:T.Camera){
    if(this.hideSeekInvitation(world,epoch,viewer,camera)?.id!==id)return false;
    const actor=this.hideSeekResident(id)!;
    if(!this.hideSeek.start(world,epoch,objects,viewer.toArray() as Vec3,camera.position,actor,performance.now()))return false;
    this.cancelVisitorGreeting();
    this.figures.get(id)?.stopGreeting();
    return true;
  }

  canFindHideSeek(world:GroundWorld,epoch:number,viewer:T.Vector3,camera:T.Camera){
    const id=this.hideSeek.activeId;
    if(!id||!this.hasCurrentFriendVisit(world,epoch)||!this.figures.get(id)?.model.root.visible)return false;
    return this.hideSeek.canFind(world,epoch,viewer.toArray() as Vec3,camera.position,this.hideSeekResident(id));
  }

  findHideSeek(world:GroundWorld,epoch:number,viewer:T.Vector3,camera:T.Camera){
    if(!this.canFindHideSeek(world,epoch,viewer,camera))return false;
    this.hideSeek.finish('found');
    return true;
  }

  revealHideSeek(){this.hideSeek.finish('revealed');}
  cancelHideSeek(){this.hideSeek.finish('cancelled');}

  private hideSeekResident(id:string):HideSeekResident|undefined{
    const figure=this.figures.get(id);
    if(!figure)return;
    return {id,name:figure.role.displayName,pose:figure.motion.pose,blockedSeconds:figure.motion.blockedSeconds,
      available:figure.motion.valid&&figure.role.activity==='idle'&&figure.benchPose==='standing',
      working:figure.role.activity==='working'};
  }

  animate(dt:number,viewer:Vec3,camera:T.Camera,enabled:boolean,labelStyle:'exploration'|'photo'|'hidden'='exploration',benches?:BenchModels) {
    const world=this.visitorWorld, now=performance.now();
    this.cooperativeRound?.markers.showLabels(labelStyle === 'exploration');
    const seedDelivery=this.seedTask.status;
    if(seedDelivery&&seedDelivery.phase!=='ended'&&seedDelivery.phase!=='delivered'){
      this.seedTask.update(!!world&&this.friendVisitAllowed&&this.closure.hidden===true,viewer,id=>this.seedPerson(id),
        this.publicRoster.map(role=>({id:role.id,name:role.displayName,pose:this.figures.get(role.id)?.motion.pose??null})),now);
    }
    const activeHider=this.hideSeek.activeId;
    const seekWalk=activeHider&&this.hideSeek.update(world,this.visitorEpoch,
      !!world&&this.hasCurrentFriendVisit(world,this.visitorEpoch),this.hideSeekResident(activeHider),viewer,now);
    const hider=seekWalk?this.figures.get(activeHider!):undefined;
    if(!this.figures.size){
      this.cancelCooperativeWatering();
      return;
    }
    camera.updateMatrixWorld();
    this.frustum.setFromProjectionMatrix(this.projection.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse));
    const near:ResidentFigure[]=[];
    let visibleNearby=false;
    let dockGreeter:ResidentFigure|undefined;
    for(const f of this.figures.values()){
      const pose=f.motion.pose;
      this.center.fromArray(pose.position);
      this.bounds.center.copy(this.center).multiplyScalar(pose.radius+.9);
      const visible=f.motion.valid&&this.frustum.intersectsSphere(this.bounds)&&
        this.bounds.center.dot(camera.position)>=pose.radius**2-2.8*camera.position.length();
      f.setVisible(visible,f===hider?'hidden':labelStyle);
      const inView=visible&&this.bounds.center.distanceToSquared(camera.position)<RESIDENT_ACTIVITY_REACH**2;
      // A glance only culls drawing. Already active neighbours keep their existing
      // physics step and timers, bounded by the player's ground distance.
      const continuing=!visible&&f.motion.valid&&f.hasLocalActivity&&
        distance(viewer,pose.position,pose.radius)<RESIDENT_ACTIVITY_REACH;
      if(enabled&&(inView||continuing)){
        near.push(f);
        if(inView){
          visibleNearby=true;
          if(!dockGreeter&&f!==hider&&f!==this.cooperativeRound?.figure&&f.role.activity==='idle')dockGreeter=f;
        }
      }else if(enabled||!f.cooperativePourRunning)f.stopWatering();
    }
    if(enabled&&hider&&!near.includes(hider))near.push(hider);
    const walkFrame=enabled ? this.courtyardWalkFrame(viewer) : undefined;
    const walkingFigure=walkFrame && this.courtyardWalk?.figure;
    if(walkingFigure&&!near.includes(walkingFigure)){
      near.push(walkingFigure);
      if(walkingFigure.model.root.visible){
        visibleNearby=true;
        if(!dockGreeter&&walkingFigure.role.activity==='idle')dockGreeter=walkingFigure;
      }
    }
    if(this.arrivalWorld&&visibleNearby){
      // Consume this arrival even if all the visible residents are busy.
      if(!this.reduced&&canBoard(this.arrivalWorld.planetId,viewer,this.arrivalWorld.baseRadius)){
        dockGreeter?.greet(now);
      }
      this.greetingTarget=null;
      this.arrivalWorld=null;
    }
    const cooperative = this.cooperativeRound;
    const reserved = cooperative && cooperative.status.phase !== 'completed'
      ? this.pots.filter(pot => pot.id !== cooperative.resident.pot.id && pot.id !== cooperative.visitor.pot.id)
      : this.pots;
    // Include neighbours just outside the camera, as well as those being animated.
    for(const f of near){
      const neighbours:Vec3[]=[];
      if(f.role.activity==='idle'&&(!this.reduced||f===walkingFigure||f===hider)){
        for(const other of this.figures.values())if(other!==f&&other.motion.valid)neighbours.push(other.motion.pose.position);
      }
      const getModel=(id:string)=>id===benches?.usedByPlayer?undefined:benches?.getModel(id);
      const partner = cooperative?.figure === f && cooperative.status.phase !== 'completed' ? cooperative : null;
      const waitingToWater = partner && (partner.status.phase === 'offered' || partner.status.residentDone);
      f.frame(dt,this.reduced,viewer,neighbours,now,()=>{
        const inUse=new Set(Array.from(this.figures.values(),other=>other.restBenchId));
        const available=new Map<string,T.Object3D>();
        for(const id of this.benchIds){
          const model=!inUse.has(id)&&getModel(id);
          if(model)available.set(id,model);
        }
        return f.findBench(available);
      },getModel,{pots:this.visitorAllowed?(partner?this.pots:reserved):noObjects,getModel,
        busy:!!partner||Array.from(this.figures.values()).some(other=>other!==f&&!!other.wateringPot)},
        waitingToWater?{waiting:true,cooperativeHold:true}:f===hider&&seekWalk?seekWalk:f===walkingFigure?walkFrame:undefined,
        f.role.id===this.seedTask.participant,f.role.id===this.seedTask.recipient);
      if(f.role.id===this.seedTask.participant&&f.model.root.visible)
        this.seedTask.pose(f.model.root,now,this.reduced);
    }
    if (world && benches && enabled && labelStyle === 'exploration') {
      this.updateCooperativeWatering(world, viewer, now, near.filter(f=>f.model.root.visible), benches.getModel);
    }
  }
  /** Opt-in frame evidence; uses the same transforms rendered in the game. */
  snapshot(camera:T.Camera) {
    return Array.from(this.figures.values(),f=>{
      const root=f.model.root;
      const center=root.position.clone().addScaledVector(new T.Vector3(...f.motion.pose.position),.8).project(camera);
      let meshes=0,sprites=0;
      root.traverse(node=>{if(node instanceof T.Mesh)meshes++;if(node instanceof T.Sprite)sprites++;});
      const badge=root.getObjectByName('public-portrait-badge') as T.Mesh<T.BufferGeometry,T.MeshStandardMaterial>|undefined;
      const badgeImage=badge?.visible?badge.material.map?.image as HTMLImageElement|undefined:undefined;
      return {id:f.role.id,model:root.name,body:root.uuid,badge:badgeImage?.getAttribute('src')??null,look:f.key,activity:f.role.activity,position:root.position.toArray(),
        rotation:root.quaternion.toArray(),armAngle:root.getObjectByName('upper1')!.rotation.z,
        moving:f.motion.moving,activityElapsed:f.activityElapsed,meshes,sprites,center:center.toArray(),benchPose:f.benchPose,occupiedBench:f.occupiedBench?.id??null,
        watering:f.wateringSnapshot,
        seedParcel:f.role.id===this.seedTask.participant&&this.seedTask.parcelOnResident,
        kneeAngle:root.getObjectByName('knee1')!.rotation.x,ledgerVisible:root.getObjectByName('work-ledger')!.visible,
        checkingFlowers:root.getObjectByName('body')!.rotation.x>.25,flower:f.flower};
    });
  }
  canPhotographVisit(world:GroundWorld,epoch:number) {
    return world === this.visitorWorld && this.friendVisitAllowed
      && this.visit === world.planetId+'/'+epoch+'/'+world.revision;
  }
  hasCurrentFriendVisit(world: GroundWorld, epoch: number) {
    return world === this.visitorWorld && this.friendVisitAllowed && this.closure.hidden
      && this.visit === world.planetId+'/'+epoch+'/'+world.revision;
  }
  courtyardInvitation(planet: PlanetView, world: GroundWorld, epoch: number, viewer: T.Vector3, camera: T.Camera) {
    if (!this.hasCurrentFriendVisit(world, epoch) || this.courtyardWalk || this.hideSeek.activeId || this.cooperativeRound) return null;
    const target = courtyardVisit(planet, world)?.target;
    if (!target) return null;
    const prompt = this.greetingPrompt(viewer, camera, true);
    const figure = prompt && this.figures.get(prompt.id);
    if (!figure?.motion.valid || figure.benchPose !== 'standing' ||
        distance(figure.motion.pose.position, target.position, world.baseRadius) < 2) return null;
    return { id: figure.role.id, name: figure.role.displayName };
  }
  inviteCourtyardWalk(id: string, planet: PlanetView, world: GroundWorld, epoch: number, viewer: T.Vector3, camera: T.Camera) {
    if (this.courtyardInvitation(planet, world, epoch, viewer, camera)?.id !== id) return false;
    const figure = this.figures.get(id)!;
    const plan = planResidentCourtyardWalk(world, planet, figure.motion.pose.position);
    if (!plan) return false;
    this.cancelVisitorGreeting();
    figure.stopGreeting();
    this.courtyardWalkArrived = false;
    this.courtyardWalk = { figure, world, epoch, plan, waypoint: 1, waiting: false };
    return true;
  }
  get courtyardCompanion() {
    const walk = this.courtyardWalk;
    if (walk && (!this.hasCurrentFriendVisit(walk.world, walk.epoch) ||
        this.figures.get(walk.figure.role.id) !== walk.figure || walk.figure.role.activity !== 'idle'))
      this.stopCourtyardWalk();
    return this.courtyardWalk && {
      id: this.courtyardWalk.figure.role.id, name: this.courtyardWalk.figure.role.displayName,
      waiting: this.courtyardWalk.waiting, waypoint: this.courtyardWalk.waypoint,
      target: this.courtyardWalk.plan.courtyard,
    };
  }
  stopCourtyardWalk() { this.courtyardWalk = null; }
  takeCourtyardWalkArrival() {
    const arrived = this.courtyardWalkArrived;
    this.courtyardWalkArrived = false;
    return arrived;
  }
  private courtyardWalkFrame(viewer: Vec3) {
    if (!this.courtyardCompanion) return;
    const walk = this.courtyardWalk!, { points, courtyard } = walk.plan;
    const pose = walk.figure.motion.pose, radius = walk.world.baseRadius;
    if (walk.world.blocked(pose) || walk.figure.motion.blockedSeconds >= 1.5 || distance(viewer, pose.position, radius) > 8) {
      this.stopCourtyardWalk();
      return;
    }
    while (points[walk.waypoint] && distance(pose.position, points[walk.waypoint], radius) < .13) walk.waypoint++;
    const playerAtCourtyard = distance(viewer, courtyard, radius) < 1.45;
    if (playerAtCourtyard && walk.waypoint === points.length) {
      this.courtyardWalkArrived = true;
      this.stopCourtyardWalk();
      return;
    }
    const playerOnRoute = projectTutorialRoute(points, viewer, radius)!;
    const residentOnRoute = projectTutorialRoute(points, pose.position, radius)!;
    walk.waiting = walk.waypoint === points.length || (!playerAtCourtyard && residentOnRoute.along > playerOnRoute.along + (walk.waiting ? 1.05 : 1.55));
    return { destination: walk.waiting ? undefined : points[walk.waypoint], waiting: walk.waiting };
  }
  private clear() {
    this.cancelCooperativeWatering();
    this.cooperativePreview.clear();
    this.seedTask.end('visit-ended');
    this.hideSeek.clear();
    this.stopCourtyardWalk();
    this.courtyardWalkArrived = false;
    this.benchIds=[];
    this.friendVisitAllowed = false;
    this.visitorAllowed = false;
    this.cancelVisitorGreeting();
    for(const figure of this.figures.values())figure.dispose();
    this.seats=[];this.figures.clear();this.summary.hidden=true;this.summary.replaceChildren();
    this.rosterSize=null;
    this.publicRoster=[];
  }
  /** Only expose a count from the acknowledged outdoor scene to its owner. */
  ownerRosterSize(planet:PlanetView, epoch:number) {
    return planet.mine && this.visit === planet.id+'/'+epoch+'/'+planet.revision ? this.rosterSize : null;
  }
  private async refresh(planet:string,world:GroundWorld|null,request:AbortController,objects:PlanetView['objects']) {
    try{
      const signal=AbortSignal.any([request.signal,AbortSignal.timeout(5000)]);
      const response=await fetch('/api/planets/'+encodeURIComponent(planet)+'/residents',{cache:'no-store',signal});
      if(!response.ok)throw Error('Roster unavailable');
      const {residents,visitClosed,visitReopen,friendVisitAllowed}=await response.json() as {
        residents:Resident[];visitClosed?:boolean;visitReopen?:boolean;friendVisitAllowed?:boolean
      };
      if(request!==this.request)return;
      this.closure.hidden=!visitClosed&&!visitReopen;
      if(visitClosed||visitReopen){
        this.clear();
        if(visitClosed){
          this.closureText.textContent=zh()?'好友来访已关闭。':'This friend visit has closed.';
        }else if(this.back.hidden){
          this.closureText.textContent=zh()
            ?'请用上方的「返回消息」回到原聊天，再打开好友星球。'
            :'Use Return to messages above, then reopen your friend’s planet from the original chat.';
        }else{
          this.closureText.textContent=zh()
            ?'请返回原聊天，再打开好友星球。'
            :'Return to the original chat, then reopen your friend’s planet.';
        }
        this.back.textContent=zh()?'返回原聊天':'Return to chat';
        return;
      }
      if(!world)return;
      this.benchIds=objects.filter(object=>object.kind==='bench'&&object.assetVersion===2).map(object=>object.id);
      this.visitorAllowed = true;
      this.friendVisitAllowed = friendVisitAllowed === true;
      const round = this.cooperativeRound;
      const activity = round && residents.find(role => role.id === round.status.residentId)?.activity;
      if (round && (!this.friendVisitAllowed || activity !== 'idle')) {
        this.cancelCooperativeWatering();
        if (this.friendVisitAllowed && activity === 'working' && round.status.phase !== 'completed') {
          const name = round.status.residentName;
          this.notice(zh() ? name + '去忙了，等空闲时可以再约。' : name + ' is working now. Ask again when they are free.');
        }
      }
      this.cooperativePreview.clear();
      const ids=new Set(residents.map(r=>r.id));
      for(const [id,figure] of this.figures)if(!ids.has(id)){figure.dispose();this.figures.delete(id);}
      const used=new Set(Array.from(this.figures.values(),f=>f.slot));
      const needed=Math.max(residents.length,...Array.from(used,i=>i+1));
      if(this.seats.length<needed)this.seats=landingSites(world,needed);
      const seats=this.seats;
      const cards:(Node|string)[]=[];
      for(const role of residents){
        if(!Object.hasOwn(actions,role.activity))role.activity='unknown';
        const portrait=residentPortrait(planet,role);
        const key=role.appearanceKey;
        let figure=this.figures.get(role.id);
        if(!figure||figure.key!==key){
          const slot=figure?.slot??seats.findIndex((_,i)=>!used.has(i));
          if(slot<0||!seats[slot])continue;
          const flower=nearbyDoorstepFlower(world,seats[slot],objects);
          figure?.dispose();figure=new ResidentFigure(this.scene,world,role,slot,seats[slot],key,portrait,flower);
          used.add(slot);this.figures.set(role.id,figure);
        }else figure.update(role,portrait);
        if(cards.length)cards.push(' / ');cards.push(figure.card);
      }
      this.summary.replaceChildren(...cards);this.summary.hidden=!cards.length;
      this.rosterSize=residents.length;
      this.publicRoster=residents.map(({id,displayName,activity})=>({id,displayName,activity}));
    }catch{
      if(request!==this.request)return;
      this.clear();
      if(new URLSearchParams(location.search).get('visit')===planet&&!this.closure.hidden)return;
      this.summary.textContent=zh()?'暂时看不到搭档的动态。':'Companion activity is unavailable.';this.summary.hidden=false;
    }finally{if(request===this.request){this.request=null;this.next=performance.now()+3000;}}
  }
}
