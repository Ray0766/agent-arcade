import { Vector3 } from 'three';
import { courtyardLandmark, courtyardRoutes } from './courtyard-arrival.ts';
import { COURTYARD_LAMP_REACH, isPlacedCourtyardLamp, type PlanetView, type PlacedObject } from './planets.ts';
import { fromLocal } from './planet-plan/sphere.ts';
import { canWalkTutorialConnector, walkableTutorialConnection } from './tutorial-navigation.ts';
import type { GroundPose, GroundWorld } from './physics/world.ts';
import { distance, type Vec3 } from './world.ts';

export type LampLetter = 'A' | 'B';
export type LampSequence = [LampLetter, LampLetter, LampLetter];
export interface LampRef { id: string; version: number }
export interface LampPuzzle {
  id: string;
  lamps: [LampRef, LampRef];
  sequence: LampSequence;
}
export function sequenceValid(sequence:unknown):sequence is LampSequence {
  return Array.isArray(sequence) && sequence.length===3 && sequence.every(step=>step==='A'||step==='B') &&
    sequence.includes('A') && sequence.includes('B');
}
export function puzzleLamps(planet:PlanetView, lamps:readonly LampRef[]) {
  return lamps.map(ref=>planet.objects.find(o=>o.id===ref.id&&o.version===ref.version&&isPlacedCourtyardLamp(o,planet.homeManifest)));
}
export function lampWithinReach(world:GroundWorld, pose:GroundPose, lamp:PlacedObject) {
  if(!pose.grounded || distance(pose.position,lamp.position,world.baseRadius)>COURTYARD_LAMP_REACH) return false;
  const eye=new Vector3(...pose.position).multiplyScalar(pose.radius+1.1);
  const up=new Vector3(...lamp.position);
  const light=up.clone().multiplyScalar(world.radius(lamp.position)+1.24);
  light.addScaledVector(eye.clone().sub(light).projectOnPlane(up).normalize(),.36);
  return world.cameraDistance(eye,light,.03)+.07>=eye.distanceTo(light);
}

const proofs=new WeakMap<GroundWorld,Map<string,boolean>>();
export function lampPuzzleReachable(planet:PlanetView, world:GroundWorld, refs:readonly LampRef[]) {
  const [a,b]=puzzleLamps(planet,refs), sign=courtyardLandmark({...planet,mine:false},world);
  if(!sign || !a || !b || a.id===b.id || distance(a.position,b.position,world.baseRadius)<2.05)return false;
  let cache=proofs.get(world);
  if(!cache)proofs.set(world,cache=new Map());
  const key=[a,b].map(lamp=>lamp.id+'/'+lamp.version).join('|');
  const proven=cache.get(key);
  if(proven!==undefined)return proven;
  const result=lampStandsConnected(planet,world,sign.position,a,b);
  if(cache.size>=24)cache.clear();
  cache.set(key,result);
  return result;
}

/** The first station uses the same stand sampling and road graph as publication. */
export function firstLampReachable(planet:PlanetView,world:GroundWorld,lamp:PlacedObject){
  const sign=courtyardLandmark({...planet,mine:false},world);
  return !!sign&&lampStandsConnected(planet,world,sign.position,lamp);
}

function lampStandsConnected(planet:PlanetView,world:GroundWorld,sign:Vec3,a:PlacedObject,b?:PlacedObject){
  const radius=world.baseRadius;
  const stands=(lamp:PlacedObject, other?:PlacedObject) => {
    const result:Vec3[]=[];
    for(let index=0;index<12;index++){
      const angle=index*Math.PI/6;
      const point=fromLocal(lamp.position,[1.12*Math.cos(angle),1.12*Math.sin(angle)],radius);
      const pose=world.pose(point);
      if(!world.blocked(pose)&&lampWithinReach(world,pose,lamp)&&
         (!other||distance(point,other.position,radius)>distance(point,lamp.position,radius)))result.push(point);
    }
    return result.sort((x,y)=>distance(sign,x,radius)-distance(sign,y,radius));
  };
  const first=stands(a,b), second=b?stands(b,a):[];
  const roads=courtyardRoutes(planet).flatMap(route=>route.points);
  const nodes=[sign,...first,...second,...roads.filter(point=>distance(point,sign,radius)<19)];
  const seen=new Set([0]), frontier=[0];
  while(frontier.length){
    const index=frontier.shift()!;
    for(let j=1;j<nodes.length;j++){
      if(seen.has(j)||distance(nodes[index],nodes[j],radius)>7.6)continue;
      if(!canWalkTutorialConnector(world,nodes[index],nodes[j]) &&
         !(index===0 && walkableTutorialConnection(world,nodes[index],nodes[j],[])))continue;
      seen.add(j);frontier.push(j);
    }
    if(first.some((_,i)=>seen.has(i+1))&&(!b||second.some((_,i)=>seen.has(i+first.length+1))))break;
  }
  return first.some((_,i)=>seen.has(i+1))&&(!b||second.some((_,i)=>seen.has(i+first.length+1)));
}
