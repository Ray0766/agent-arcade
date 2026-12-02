import { Box3, Ray, Vector3 } from 'three';
import { fromLocal } from '../shared/planet-plan/sphere.ts';
import { objectHeight, type PlanetView, type PlacedObject } from '../shared/planets.ts';
import { GroundWorld, STEP_HEIGHT, type GroundPose } from '../shared/physics/world.ts';
import { portPoint } from '../shared/ports.ts';
import { canWalkTutorialConnector, walkableTutorialConnection } from '../shared/tutorial-navigation.ts';
import { distance, type Vec3 } from '../shared/world.ts';

const MAX_DISTANCE=9;
const FIND_REACH=1.65;
const HIDING_TIMEOUT=48_000;
const SEEKING_TIMEOUT=100_000;
const BODY_HEIGHTS=[.55,1.1,1.68];

interface HideSpot {
  cover:PlacedObject;
  position:Vec3;
  approach:Vec3;
  route:Vec3[];
  length:number;
  clue:'dock'|'courtyard';
}

export interface HideSeekResident {
  id:string;
  name:string;
  pose:GroundPose;
  blockedSeconds:number;
  available:boolean;
  working:boolean;
}

type Ending='found'|'revealed'|'cancelled'|'working'|'unavailable'|'no-safe-approach'|'timed-out';
type Round={
  world:GroundWorld;epoch:number; id:string;name:string;
  spot:HideSpot; index:number; phase:'hiding'|'seeking'; deadline:number;
};
export type HideSeekStatus=
  | {phase:'hiding'|'seeking'; id:string;name:string;clue:HideSpot['clue']}
  | {phase:'ended'; name:string; result:Ending};

function stance(world:GroundWorld,position:Vec3){
  const pose=world.pose(position);
  pose.radius=world.support(position,pose.radius+STEP_HEIGHT).radius;
  return pose;
}

function head(position:Vec3, radius:number, height:number){
  return new Vector3(...position).multiplyScalar(radius+height);
}

function canSee(world:GroundWorld,eye:Vector3,point:Vector3){
  return world.cameraDistance(eye,point,.06)+.10>=eye.distanceTo(point);
}

function nearestCover(world:GroundWorld,eye:Vector3,target:Vector3){
  const direction=target.clone().sub(eye), ray=new Ray(), box=new Box3(), hit=new Vector3();
  const localDirection=new Vector3();
  let nearest=direction.length(), result:string|undefined;
  direction.normalize();
  for(const body of world.bodies){
    for(const shape of body.colliders){
      ray.origin.copy(eye).sub(shape.center).applyQuaternion(shape.inverse);
      ray.direction.copy(localDirection.copy(direction).applyQuaternion(shape.inverse));
      box.min.copy(shape.half).negate();box.max.copy(shape.half);
      if(!ray.intersectBox(box,hit))continue;
      const metres=hit.distanceTo(ray.origin);
      if(metres<nearest){nearest=metres;result=body.objectId;}
    }
  }
  return result;
}

function positions(from:Vec3,radius:number,worldRadius:number,count:number){
  return Array.from({length:count},(_,index)=>{
    const angle=index*2*Math.PI/count;
    return fromLocal(from,[Math.cos(angle)*radius,Math.sin(angle)*radius],worldRadius);
  });
}

function connection(world:GroundWorld,from:Vec3,to:Vec3){
  if(canWalkTutorialConnector(world,from,to))return [from,to];
  return walkableTutorialConnection(world,from,to,[]);
}

/** Look for existing solid cover and safe approaches for both actors. */
export function planHideSeek(world:GroundWorld,objects:PlanetView['objects'],viewer:Vec3,eye:Vector3,resident:GroundPose){
  const radius=world.baseRadius,player=stance(world,viewer),dock=portPoint(world.planetId);
  if(!resident.grounded||world.blocked(resident)||world.blocked(player))return [];
  const sight=head(viewer,player.radius,1.32);
  const nearby=objects.filter(o=>objectHeight(o)>2&&distance(viewer,o.position,radius)<7.5)
    .sort((a,b)=>distance(viewer,a.position,radius)-distance(viewer,b.position,radius)).slice(0,7);
  const usable=new Map(nearby.map(item=>[item.id,item]));
  const choices:HideSpot[]=[];
  for(const object of nearby){
    for(const spacing of [2.4,3.35,4.3]){
      for(const position of positions(object.position,spacing,radius,12)){
        const metres=distance(viewer,position,radius),pose=stance(world,position);
        if(metres<2.7||metres>MAX_DISTANCE||world.blocked(pose))continue;
        const points=BODY_HEIGHTS.map(height=>head(position,pose.radius,height));
        if(points.some(point=>canSee(world,sight,point)||canSee(world,eye,point)))continue;
        const blocker=nearestCover(world,sight,points[1]!);
        const cover=blocker&&usable.get(blocker);
        if(!cover||nearestCover(world,sight,points[2]!)!==cover.id)continue;
        if(choices.some(choice=>distance(choice.position,position,radius)<1.1))continue;
        const route=connection(world,resident.position,position);
        if(!route)continue;
        const length=route.slice(1).reduce((sum,to,index)=>sum+distance(route[index]!,to,radius),0);
        if(length>11)continue;
        const approach=positions(position,1.28,radius,10).find(point=>{
          const standing=stance(world,point);
          return !world.blocked(standing)&&canWalkTutorialConnector(world,point,position)&&
            canSee(world,head(point,standing.radius,1.3),points[2]!)&&!!connection(world,viewer,point);
        });
        if(!approach)continue;
        const clue=distance(position,dock,radius)<distance(viewer,dock,radius)?'dock':'courtyard';
        choices.push({cover,position,approach,route,length,clue});
      }
    }
  }
  choices.sort((a,b)=>a.length-b.length||a.cover.id.localeCompare(b.cover.id));
  return choices;
}

export class ResidentHideSeek {
  private round:Round|null=null;
  private result:HideSeekStatus|null=null;
  private lastCover:string|null=null;

  get activeId(){return this.round?.id;}
  get status():HideSeekStatus|null {
    if(!this.round)return this.result;
    const {phase,id,name,spot}=this.round;
    return {phase,id,name,clue:spot.clue};
  }

  start(world:GroundWorld,epoch:number,objects:PlanetView['objects'],viewer:Vec3,eye:Vector3,
    resident:HideSeekResident,now:number) {
    if(!resident.available||!resident.pose.grounded||this.round)return false;
    const choices=planHideSeek(world,objects,viewer,eye,resident.pose);
    const first=choices[0];
    const alternate=first&&choices.find(spot=>distance(first.position,spot.position,world.baseRadius)>2.4);
    if(!first||!alternate){
      this.result={phase:'ended',name:resident.name,result:'no-safe-approach'};
      return false;
    }
    const spot=first.cover.id===this.lastCover?alternate:first;
    this.lastCover=spot.cover.id;
    this.result=null;
    this.round={world,epoch,id:resident.id,name:resident.name,spot,index:1,phase:'hiding',deadline:now+HIDING_TIMEOUT};
    return true;
  }

  clear() { this.round=null;this.result=null;this.lastCover=null; }

  finish(result:Ending){
    const round=this.round;
    if(!round)return;
    this.result={phase:'ended',name:round.name,result};
    this.round=null;
  }

  update(world:GroundWorld|null,epoch:number,authorized:boolean,resident:HideSeekResident|undefined,
    viewer:Vec3,now:number){
    const round=this.round;
    if(!round)return;
    if(!authorized||round.world!==world||round.epoch!==epoch){this.clear();return;}
    if(resident?.working){this.finish('working');return;}
    if(!resident?.available||resident.id!==round.id){this.finish('unavailable');return;}
    if(resident.blockedSeconds>=1.5||(resident.pose.grounded&&round.world.blocked(resident.pose))||
        distance(viewer,round.spot.position,round.world.baseRadius)>17){
      this.finish('no-safe-approach');return;
    }
    if(now>=round.deadline){this.finish('timed-out');return;}
    if(round.phase==='seeking')return {waiting:true};
    const points=round.spot.route;
    while(points[round.index]&&distance(resident.pose.position,points[round.index]!,round.world.baseRadius)<.13)round.index++;
    const destination=points[round.index];
    if(destination)return {destination,waiting:false};
    if(!resident.pose.grounded)return {destination:round.spot.position,waiting:false};
    round.phase='seeking';
    round.deadline=now+SEEKING_TIMEOUT;
    return {waiting:true};
  }

  canFind(world:GroundWorld,epoch:number,viewer:Vec3,camera:Vector3,resident:HideSeekResident|undefined){
    const round=this.round;
    if(!round||round.phase!=='seeking'||world!==round.world||epoch!==round.epoch||
        !resident?.available||!resident.pose.grounded||resident.id!==round.id)return false;
    const metres=distance(viewer,resident.pose.position,world.baseRadius);
    if(metres>FIND_REACH||metres<.58)return false;
    const pose=stance(world,viewer);
    const point=head(resident.pose.position,resident.pose.radius,1.15);
    return !world.blocked(pose)&&canSee(world,head(viewer,pose.radius,1.22),point)&&canSee(world,camera,point);
  }
}
