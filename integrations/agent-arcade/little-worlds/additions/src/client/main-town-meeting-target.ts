import { mainTownDockBoard } from '../shared/main-town-dock-board.ts';
import type { PublicFlightView } from '../shared/paired-public-flight.ts';
import { walk } from '../shared/planet-plan/sphere.ts';
import { portPoint } from '../shared/ports.ts';
import { TOWN_RESIDENT_ANCHORS } from '../shared/town-residents.ts';
import type { GroundWorld } from '../shared/physics/world.ts';
import type { PlayerState, Vec3 } from '../shared/world.ts';
import { planetMinimapTerrain, type MinimapPoint, type MinimapTerrain } from './planet-minimap-contract.ts';

export interface TownMeetingMapFrame {
  key:string;
  target:'board'|'nell'|'repair';
  terrain:MinimapTerrain;
  player:MinimapPoint;
  dock:MinimapPoint;
  point:MinimapPoint;
  bearing?:number;
}

const dockDirection=portPoint('hub');
const destinations={
  board:mainTownDockBoard(),
  nell:TOWN_RESIDENT_ANCHORS['nell-garden'].position,
  repair:TOWN_RESIDENT_ANCHORS['ivo-repair'].position,
};

export function townMeetingMapFrame(view:PublicFlightView|null, state:PlayerState, world:GroundWorld,
  name:string, feet:Vec3, heading:Vec3):TownMeetingMapFrame|null {
  const trip=state.trip;
  if(!view || world.planetId!=='hub' || state.planetId!=='hub' || state.location?.kind!=='exterior' ||
      state.flight.mode!=='ground' || trip?.targetId!=='hub' || trip.status!=='arrived' || trip.journey!==state.flight.journey) return null;

  let target:TownMeetingMapFrame['target'], id:string;
  if(view.round?.phase==='agreed' && view.round.mine==='arrived') {
    target='board'; id=view.round.id;
  } else if(view.nell?.phase==='walking') {
    target='nell'; id=view.nell.id;
  } else if(view.repair?.phase==='walking') {
    target='repair'; id=view.repair.id;
  } else return null;

  const terrain=planetMinimapTerrain(world,name);
  const project=terrain.projection.project;
  const player=project(feet), dock=project(dockDirection), point=project(destinations[target]);
  if(!player || !dock || !point) return null;
  const ahead=project(walk(feet,heading,1,world.baseRadius));
  const bearing=ahead ? Math.atan2(ahead.x-player.x,player.y-ahead.y) : undefined;
  return {key:[trip.id,trip.journey,state.location.visitEpoch,id,target].join('/'),target,terrain,player,dock,point,bearing};
}
