import type { DatabaseSync } from 'node:sqlite';
import { Vector3 } from 'three';
import { courtyardVisit } from '../shared/courtyard-arrival.ts';
import type { GroundWorld } from '../shared/physics/world.ts';
import type { PlanetView } from '../shared/planets.ts';
import { distance, type PlayerState } from '../shared/world.ts';
import { courtyardCardVisit, requireCourtyardCardVisit } from './courtyard-stamp-collection.ts';
import { RequestError } from './errors.ts';

const changed=()=>new RequestError(409,'Open the current page with the same available resident.');
export function readingReturnRequest(body:Record<string,unknown>) {
  const {action,residentId,expectedName}=body;
  const visit=courtyardCardVisit(body.planetId,body.visitEpoch);
  if(!['status','dock','fold','board','open','read'].includes(String(action)) ||
      Object.keys(body).length!==(action==='board'?3:action==='read'?5:4) ||
      (action!=='board' && (typeof residentId!=='string'||!/^bh_[0-9a-f]{21}$/.test(residentId))) ||
      (action==='read' && typeof expectedName!=='string'))
    throw new RequestError(400,'Choose an action on the current book or courtyard sign.');
  return {...visit,action:action as 'status'|'dock'|'fold'|'board'|'open'|'read',residentId:residentId as string,expectedName};
}

export function readingTrip(player:PlayerState,visit:ReturnType<typeof courtyardCardVisit>) {
  requireCourtyardCardVisit(player,visit);
  const trip=player.trip;
  if(!trip || trip.status!=='arrived' || trip.targetId!==visit.planetId || trip.journey!==player.flight.journey)
    throw new RequestError(403,'Land on the permitted friend planet for this visit.');
  return trip.id;
}

export function seesReadingSign(planet:PlanetView,world:GroundWorld,player:PlayerState) {
  const court=courtyardVisit(planet,world), ground=player.ground;
  if(!court?.landmark || !ground?.grounded || !planet.name?.trim())return false;
  const pose={...ground,position:player.position};
  if(world.blocked(pose) || distance(pose.position,court.target.position,world.baseRadius)>1.1 ||
     distance(pose.position,court.landmark.position,world.baseRadius)>3.2)return false;
  const eye=new Vector3(...pose.position).multiplyScalar(pose.radius+1.35);
  const sign=new Vector3(...court.landmark.position).multiplyScalar(world.pose(court.landmark.position).radius+1.12);
  return world.cameraDistance(eye,sign,.08)+.10>=eye.distanceTo(sign);
}

type Page={trip:string;epoch:number;planet:string;board?:string;dock?:string;opened?:string};
export function courtyardReadingReturns(db:DatabaseSync) {
  db.exec(`CREATE TABLE IF NOT EXISTS courtyard_reading_promises(
    visitor TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    owner TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    planet TEXT NOT NULL REFERENCES planets(id) ON DELETE CASCADE,resident TEXT NOT NULL,
    folded_trip TEXT NOT NULL,done INTEGER NOT NULL DEFAULT 0 CHECK(done IN(0,1)),
    PRIMARY KEY(visitor,owner,planet,resident),CHECK(visitor<>owner))`);
  const home=db.prepare('SELECT owner_id AS owner,name FROM planets WHERE id=? AND kind=\'garden\' AND owner_id<>?');
  const read=db.prepare('SELECT folded_trip,done FROM courtyard_reading_promises WHERE visitor=? AND owner=? AND planet=? AND resident=?');
  const fold=db.prepare('INSERT INTO courtyard_reading_promises(visitor,owner,planet,resident,folded_trip) VALUES(?,?,?,?,?) ON CONFLICT DO NOTHING');
  const finish=db.prepare('UPDATE courtyard_reading_promises SET done=1 WHERE visitor=? AND owner=? AND planet=? AND resident=? AND folded_trip<>? AND done=0');
  const pages=new Map<string,Page>();
  return {
    forget(session:string){pages.delete(session);},
    act(visitor:string,session:string,trip:string,req:ReturnType<typeof readingReturnRequest>,idle:()=>boolean,atSign:()=>boolean){
      const {planetId,visitEpoch,residentId,action}=req;
      const planet=home.get(planetId,visitor);
      if(!planet)throw new RequestError(403,'Visit the original owner’s courtyard.');
      let page=pages.get(session);
      if(!page || page.trip!==trip || page.epoch!==visitEpoch || page.planet!==planetId){
        page={trip,epoch:visitEpoch,planet:planetId};
        if(pages.size>=1024)pages.delete(pages.keys().next().value!);
        pages.set(session,page);
      }
      if(action==='board'){
        if(!atSign())throw changed();
        page.board=String(planet.name);
        delete page.opened;
        return {state:'none'};
      }
      if(!idle()){delete page.dock;delete page.opened;throw changed();}
      const key=[visitor,String(planet.owner),planetId,residentId];
      const promise=read.get(...key);
      const state=!promise?'none':promise.done?'done':promise.folded_trip!==trip&&page.board===planet.name?'ready':'folded';
      const view=state==='ready'?{state,planetName:page.board}:{state};
      switch(action){
        case 'status': delete page.opened; delete page.dock; return view;
        case 'dock': page.dock=residentId; delete page.opened; return view;
        case 'fold':
          if(page.dock!==residentId)throw changed();
          fold.run(...key,trip);
          return state==='none'?{state:'folded'}:view;
        case 'open':
          if(state!=='ready')throw changed();
          page.opened=residentId;delete page.dock;return view;
        case 'read':
          if(state!=='ready'||page.opened!==residentId||req.expectedName!==planet.name)throw changed();
          if(finish.run(...key,trip).changes!==1)throw changed();
          delete page.opened;
          return {state:'done',planetName:String(planet.name)};
      }
    }
  };
}
