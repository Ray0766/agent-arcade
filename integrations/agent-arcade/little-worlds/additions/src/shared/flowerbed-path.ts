import { recommendationKind, recommendationStands } from './courtyard-recommendation.ts';
import type { HomeBedPathPreview } from './home-paths.ts';
import { planRoutePaths } from './path-layout.ts';
import type { RoutePathPlan } from './path-layout.ts';
import { PathPlacementCache } from './path-structure-placement.ts';
import { fieldOf } from './terrain.ts';
import { facePoint } from './harbour-layout.ts';
import { GroundWorld } from './physics/world.ts';
import { arc, slerp, heading, cross, unit, walk } from './planet-plan/sphere.ts';
import { CATALOGUE, MAX_OBJECTS, placementProblem } from './planets.ts';
import type { PlanetView } from './planets.ts';
import { BOARD_RADIUS, portPoint } from './ports.ts';
import { canWalkTutorialConnector, walkableTutorialConnection } from './tutorial-navigation.ts';
import type { Vec3 } from './world.ts';

type Branch = RoutePathPlan & Pick<HomeBedPathPreview,'route'|'status'>;

/** The first stone can sit outside the reserved boarding apron. All later
 * edges link neighbouring installed stones, with the normal walking solver. */
function reachableStones(planet:PlanetView, world:GroundWorld) {
  const paths=planet.objects.filter(o=>o.kind==='path');
  const dock=portPoint(planet.id), r=world.baseRadius;
  const parents=new Map<Vec3,Vec3>();
  const queue=[dock];
  for(const from of queue){
    const reach=from===dock ? BOARD_RADIUS+CATALOGUE.path.radius+.55 : 1.02;
    for(const {position} of paths){
      if(parents.has(position)||arc(from,position,r)>reach||!canWalkTutorialConnector(world,from,position))continue;
      parents.set(position,from);
      queue.push(position);
    }
  }
  return parents;
}

export function planFlowerbedPath(planet:PlanetView,bedId:string,door:Vec3|undefined):Branch {
  const capacity=Math.max(0,MAX_OBJECTS-planet.objects.length);
  const empty:Branch={status:'blocked',objects:[],route:[],capacity,added:0,requested:0,blocked:0,budgetLimited:false,coverage:[]};
  const bed=planet.objects.find(o=>o.id===bedId);
  if(!bed?.blueprintHash||recommendationKind(bed)!=='bed')return empty;
  const world=new GroundWorld(planet), r=world.baseRadius;
  const dock=portPoint(planet.id);
  const farFromEntrances=(p:Vec3)=>arc(p,dock,r)>BOARD_RADIUS+CATALOGUE.path.radius&&(!door||arc(p,door,r)>1.25+CATALOGUE.path.radius);
  const parents=reachableStones(planet,world);
  const stands=recommendationStands(planet,world,bed,'bed',bed.blueprintHash,true);
  const candidates=stands.flatMap(to=>Array.from(parents.keys(),from=>({from,to,d:arc(from,to,r)})))
    .filter(c=>c.d<=6&&farFromEntrances(c.to)).sort((a,b)=>a.d-b.d);
  const nearbyBeds=planet.objects.filter(o=>o!==bed&&recommendationKind(o)==='bed');
  // At an overlapping interaction point the original action selects the
  // closest visible bed. Prefer a point where only this bed is in reach.
  const unambiguous=(p:Vec3)=>nearbyBeds.every(o=>arc(p,o.position,r)>2.55);
  const tried=new Set<string>();
  let attempts=0, capacityLimited=false;
  for(const {from,to,d} of candidates){
    if(!unambiguous(to))continue;
    if(d<=.25&&canWalkTutorialConnector(world,from,to))return {...empty,status:'covered',route:[from,to]};
  }
  if(!capacity)return {...empty,status:'capacity',budgetLimited:true};
  const cache=new PathPlacementCache(),field=fieldOf(planet.environment??null,r);
  function canPave(point:Vec3,toward:Vec3){
    return !placementProblem('path',point,planet.objects,undefined,undefined,r,2,
      {rotation:facePoint(point,toward),blueprints:planet.blueprints??{},field,terrainSeating:!!planet.environment,cache});
  }
  // Walking can clear a lamp or doorway that is too narrow to lay stones
  // through. Try short lateral bends even when the direct *walk* is legal.
  function* branches(){
    const feasible=candidates.filter(({from,to})=>unambiguous(to)&&canPave(to,from));
    for(const offset of [0,.85,-.85,1.45,-1.45])for(const {from,to} of feasible.slice(0,32)){
      let points:Vec3[]|null;
      if(!offset)points=walkableTutorialConnection(world,from,to,[]);
      else{
        const middle=slerp(from,to,.5);
        const bend=walk(middle,unit(cross(middle,heading(middle,to))),offset,r);
        points=canPave(bend,to)&&canWalkTutorialConnector(world,from,bend)&&canWalkTutorialConnector(world,bend,to)?[from,bend,to]:null;
      }
      if(points)yield {from,to,points};
    }
  }
  for(const {from,to,points} of branches()){
    const key=points.flat().map(v=>v.toFixed(5)).join(',');
    if(tried.has(key))continue;
    tried.add(key);
    if(++attempts>80)break;
    const enters=points.slice(1).some((end,i)=>{
      const segments=Math.max(1,Math.ceil(arc(points[i],end,r)/.15));
      for(let step=1;step<=segments;step++){
        if(!farFromEntrances(slerp(points[i],end,step/segments)))return true;
      }
      return false;
    });
    if(enters)continue;
    const plan=planRoutePaths({routes:[{id:'flowerbed-branch',width:.8,points}],radius:r,
      environment:planet.environment??null,objects:planet.objects,blueprints:planet.blueprints,idPrefix:'bed-path-preview'});
    if(plan.budgetLimited){capacityLimited=true;continue;}
    if(!plan.coverage[0]?.connected||plan.objects.some(o=>!farFromEntrances(o.position)))continue;
    // Ordinary paths can grade the terrain. Replay the dock approach and the
    // proposed branch on the resulting scene, in saved placement order.
    const after={...planet,objects:[...planet.objects,...plan.objects]};
    const finalWorld=new GroundWorld(after);
    const full=[...points];
    for(let current=from;parents.has(current);){
      current=parents.get(current)!;
      full.unshift(current);
    }
    if(!full.every((p,i)=>!i||canWalkTutorialConnector(finalWorld,full[i-1],p)))continue;
    if(!recommendationStands(after,finalWorld,bed,'bed',bed.blueprintHash,true).some(p=>arc(p,to,r)<.025))continue;
    return {...plan,route:points,status:plan.added?'ready':'covered'};
  }
  return {...empty,status:capacityLimited?'capacity':'blocked',budgetLimited:capacityLimited};
}
