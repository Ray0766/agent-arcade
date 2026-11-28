import * as T from 'three';
import type { GroundPose, GroundWorld } from '../shared/physics/world.ts';
import { canWalkTutorialConnector, walkableTutorialConnection } from '../shared/tutorial-navigation.ts';
import { distance, type Vec3 } from '../shared/world.ts';
import { residentGuideTargets, type ResidentGuideEntry } from './resident-guide-target.ts';

export interface SeedResident extends ResidentGuideEntry {
  pose: GroundPose;
  root: T.Object3D;
}

type Pair = { fromId: string; fromName: string; toId: string; toName: string };
export type SeedDeliveryPrompt = Pair & { action: 'collect' | 'deliver' };
type StopReason = 'cancelled' | 'visit-ended' | 'resident-unavailable' | 'no-safe-approach';
type Trip = Pair & { world: GroundWorld; epoch: number; phase: 'collecting' | 'carrying' | 'delivering' | 'delivered' };
type Gesture = { id: string; start: number; end: number; transfer: number; transferred: boolean; parcel: T.Object3D; receiving: boolean };
type Lookup = (id: string) => SeedResident | undefined;

const HANDOFF_REACH=1.55;
const ROUTE_RECHECK=950;

export function meetsSeedResident(world:GroundWorld, viewer:Vec3, resident:SeedResident) {
  const metres=distance(viewer,resident.pose.position,world.baseRadius);
  if(metres<.68||metres>HANDOFF_REACH)return false;
  const pose=world.pose(viewer);
  pose.radius=world.support(viewer,pose.radius+.45).radius;
  if(world.blocked(pose)||world.blocked(resident.pose))return false;
  const eye=new T.Vector3(...viewer).multiplyScalar(pose.radius+.85);
  const hands=new T.Vector3(...resident.pose.position).multiplyScalar(resident.pose.radius+.85);
  return world.cameraDistance(eye,hands,.06)+.05>=eye.distanceTo(hands);
}

function reachable(world:GroundWorld, viewer:Vec3, resident:SeedResident, roster:readonly ResidentGuideEntry[]) {
  if(meetsSeedResident(world,viewer,resident))return true;
  const points=residentGuideTargets(world,viewer,resident,roster);
  if(points.some(point=>canWalkTutorialConnector(world,viewer,point.position)))return true;
  return !!points[0]&&!!walkableTutorialConnection(world,viewer,points[0].position,[]);
}

/** One temporary parcel, fenced to the outdoor visit that offered it. */
export class ResidentSeedDelivery {
  private trip:Trip|null=null;
  private gesture:Gesture|null=null;
  private lastEnd:(Pair & { phase:'ended'; reason:StopReason })|null=null;
  private nextRouteCheck=0;
  private missedRoutes=0;
  private offer:{world:GroundWorld;epoch:number;fromId:string;until:number;prompt:SeedDeliveryPrompt|null}|null=null;

  get status() {
    if(!this.trip)return this.lastEnd;
    const {world:_world,epoch:_epoch,...status}=this.trip;
    return status;
  }
  get carrying() {
    const phase=this.trip?.phase;
    const transferring=this.gesture?.transferred===true;
    return phase==='carrying'||phase==='collecting'&&transferring||phase==='delivering'&&!transferring;
  }
  get participant() { return this.gesture?.id; }
  get recipient() { return this.trip?.phase==='delivered' ? undefined : this.trip?.toId; }
  get parcelOnResident() { return this.gesture?.parcel.visible===true; }

  end(reason:StopReason) {
    const trip=this.trip;
    if(trip&&trip.phase!=='delivered'){
      const {fromId,fromName,toId,toName}=trip;
      this.lastEnd={fromId,fromName,toId,toName,phase:'ended',reason};
    }
    this.trip=null;
    this.offer=null;
    this.clearGesture();
  }

  prompt(world:GroundWorld,epoch:number,viewer:Vec3,from:SeedResident|undefined,
    eligible:readonly SeedResident[],roster:readonly ResidentGuideEntry[],now:number,force=false):SeedDeliveryPrompt|null {
    const trip=this.trip;
    if(trip){
      if(trip.world!==world||trip.epoch!==epoch||trip.phase!=='carrying')return null;
      const to=eligible.find(person=>person.id===trip.toId);
      if(!to||!meetsSeedResident(world,viewer,to))return null;
      const {fromId,fromName,toId,toName}=trip;
      return {action:'deliver',fromId,fromName,toId,toName};
    }
    if(!from||!meetsSeedResident(world,viewer,from))return null;
    const cache=this.offer;
    if(!force&&cache?.world===world&&cache.epoch===epoch&&cache.fromId===from.id&&now<cache.until){
      return cache.prompt&&eligible.some(person=>person.id===cache.prompt?.toId)?cache.prompt:null;
    }
    const to=eligible.filter(person=>person.id!==from.id&&distance(viewer,person.pose.position,world.baseRadius)<10)
      .sort((a,b)=>distance(viewer,a.pose.position,world.baseRadius)-distance(viewer,b.pose.position,world.baseRadius)||a.id.localeCompare(b.id))
      .slice(0,3).find(person=>reachable(world,viewer,person,roster));
    const prompt:SeedDeliveryPrompt|null=to?{action:'collect',fromId:from.id,fromName:from.name,toId:to.id,toName:to.name}:null;
    this.offer={world,epoch,fromId:from.id,until:now+ROUTE_RECHECK,prompt};
    return prompt;
  }

  interact(prompt:SeedDeliveryPrompt,world:GroundWorld,epoch:number,actor:SeedResident,parcel:T.Object3D,now:number) {
    const {action,...pair}=prompt;
    const receiving=action==='deliver';
    this.clearGesture();
    this.lastEnd=null;
    this.trip={...pair,world,epoch,phase:receiving?'delivering':'collecting'};
    this.nextRouteCheck=now+ROUTE_RECHECK;
    this.missedRoutes=0;
    const copy=parcel.clone(true);
    copy.name='resident-seed-parcel';
    copy.position.set(0,-.115,.37);
    copy.visible=!receiving;
    actor.root.getObjectByName('body')!.add(copy);
    this.gesture={id:actor.id,start:now,end:now+1150,transfer:now+480,transferred:false,parcel:copy,receiving};
  }

  update(authorized:boolean,viewer:Vec3,lookup:Lookup,roster:readonly ResidentGuideEntry[],now:number) {
    const trip=this.trip;
    if(!trip||trip.phase==='delivered')return;
    if(!authorized){this.end('visit-ended');return;}
    const to=lookup(trip.toId);
    if(!to){this.end('resident-unavailable');return;}
    const gesture=this.gesture;
    if(gesture){
      const actor=lookup(gesture.id);
      if(!actor){this.end('resident-unavailable');return;}
      if(now<gesture.end){
        if(!gesture.transferred){
          if(distance(viewer,actor.pose.position,trip.world.baseRadius)>HANDOFF_REACH+.18){
            this.end('no-safe-approach');return;
          }
          gesture.transferred=now>=gesture.transfer;
        }
        gesture.parcel.visible=gesture.receiving===gesture.transferred;
        return;
      }
      this.clearGesture();
      trip.phase=gesture.receiving?'delivered':'carrying';
      if(trip.phase==='delivered')return;
    }
    if(now<this.nextRouteCheck)return;
    this.nextRouteCheck=now+ROUTE_RECHECK;
    this.missedRoutes=reachable(trip.world,viewer,to,roster)?0:this.missedRoutes+1;
    if(this.missedRoutes>=2)this.end('no-safe-approach');
  }

  facing(lookup:Lookup) { return this.gesture ? lookup(this.gesture.id)?.pose.position??null : null; }

  pose(root:T.Object3D,now:number,reduced:boolean) {
    const gesture=this.gesture;
    if(!gesture||now>=gesture.end)return;
    const age=now-gesture.start;
    const reach=reduced?1:T.MathUtils.smoothstep(age,0,230)*(1-T.MathUtils.smoothstep(age,850,1150));
    for(const side of [-1,1]){
      const upper=root.getObjectByName('upper'+side)!;
      const elbow=root.getObjectByName('elbow'+side)!;
      upper.rotation.x=T.MathUtils.lerp(upper.rotation.x,-.86,reach);
      upper.rotation.z=T.MathUtils.lerp(upper.rotation.z,-side*.20,reach);
      elbow.rotation.x=T.MathUtils.lerp(elbow.rotation.x,-.65,reach);
    }
  }

  private clearGesture() {
    this.gesture?.parcel.removeFromParent();
    this.gesture=null;
  }
}
