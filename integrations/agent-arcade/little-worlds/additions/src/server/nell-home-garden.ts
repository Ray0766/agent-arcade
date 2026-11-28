import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { Quaternion, Vector3 } from 'three';
import { placedTransform } from '../assets/claude-geometry/blueprint/placement.ts';
import { STONE_BED } from '../assets/claude-geometry/blueprint/parts/home/bed.ts';
import { partTransform, pivotOf } from '../shared/blueprint-model.ts';
import { structureFit } from '../shared/blueprints.ts';
import { COURTYARD_PLANTINGS } from '../shared/courtyard-plantings.ts';
import { NELL_GARDEN_POUR_MS, type NellGardenCell, type NellGardenPlant } from '../shared/nell-home-garden.ts';
import { isNellFlower, type NellFlower } from '../shared/nell-seedlings.ts';
import type { NellCutSprigRecord } from '../shared/nell-cut-sprig.ts';
import type { GroundWorld } from '../shared/physics/world.ts';
import type { PlacedObject, PlanetView } from '../shared/planets.ts';
import type { PlayerState } from '../shared/world.ts';
import { RequestError } from './errors.ts';

const bed = COURTYARD_PLANTINGS.bed;
type Pour = {id:string; planetId:string; epoch:number; objectId:string; objectVersion:number;
  cell:NellGardenCell; revision:number; sequence:number; started:number};

function requireCell(player: PlayerState, world: GroundWorld, obj: PlacedObject, cell: NellGardenCell) {
  const feet = player.ground;
  if (!feet?.grounded || world.blocked({...feet,position:player.position}))
    throw new RequestError(409,'Stand on clear ground beside the flower bed.');
  const part = bed.parts.find(p=>p.part==='garden.bed' && p.n===cell)!;
  const transform = placedTransform({dir:obj.position,yaw:obj.rotation},structureFit(bed.parts,obj.position,obj.rotation,world.field));
  const rotation = new Quaternion(...transform.quaternion);
  const center = new Vector3(...partTransform(part,pivotOf(bed.parts)).position)
    .applyQuaternion(rotation).add(new Vector3(...transform.position));
  const target = center.clone().add(new Vector3(.18,STONE_BED.soil+.15,0).applyQuaternion(rotation));
  const up = new Vector3(...player.position);
  const distance = center.angleTo(up)*world.baseRadius;
  const eye = up.multiplyScalar(feet.radius+.9);
  // Match the original cell picker's annulus and line of sight using the saved ground pose.
  if (distance < .65 || distance > 1.75 || Math.abs(eye.length()-target.length())>1.9 ||
      world.cameraDistance(eye,target,.02)+.05 < eye.distanceTo(target))
    throw new RequestError(409,'Move within reach of that bed cell.');
  return feet.sequence;
}

type Owner = {planet:PlanetView;player:PlayerState};
export function nellHomeGardenStore(db:DatabaseSync,owner:(id:string)=>Owner,
  terrain:(planetId:string)=>GroundWorld,colors:(id:string)=>NellFlower[],
  harvest:(id:string,planetId:string,plant:NellGardenPlant)=>NellCutSprigRecord) {
  db.exec(`CREATE TABLE IF NOT EXISTS nell_garden_plants (
    object_id TEXT NOT NULL REFERENCES planet_objects(id) ON DELETE CASCADE,
    cell INTEGER NOT NULL CHECK(cell IN (1,2)),
    color TEXT NOT NULL CHECK(color IN ('coral','gold')),
    stage TEXT NOT NULL CHECK(stage IN ('sprout','bloom','root')),
    revision INTEGER NOT NULL,
    PRIMARY KEY(object_id,cell)
  )`);
  const listRows=db.prepare(`SELECT g.object_id AS objectId, g.cell,g.color,g.stage,g.revision
    FROM nell_garden_plants g JOIN planet_objects o ON o.id=g.object_id
    WHERE o.planet_id=? AND o.blueprint_hash=? ORDER BY g.object_id,g.cell`);
  const list=(planetId:string)=>listRows.all(planetId,bed.hash) as unknown as NellGardenPlant[];
  const insert=db.prepare("INSERT INTO nell_garden_plants VALUES(?,?,?,'sprout',1)");
  const advance=db.prepare('UPDATE nell_garden_plants SET stage=?,revision=revision+1 WHERE object_id=? AND cell=? AND revision=?');
  const bump=db.prepare('UPDATE players SET revision=revision+1 WHERE planet_id=?');
  const pours=new Map<string,Pour>();
  return {
    list,
    read(id:string) {
      return {colors:colors(id),plants:list(owner(id).planet.id)};
    },
    change(id:string,body:Record<string,unknown>,now=Date.now()) {
      const {action,planetId,objectId,objectVersion,cell,visitEpoch,expectedRevision,color,roundId}=body;
      if (action==='cancel' && typeof roundId==='string' && Object.keys(body).length===2) {
        if (pours.get(id)?.id===roundId) pours.delete(id);
        return {cancelled:true};
      }
      if (typeof planetId!=='string' || typeof objectId!=='string' || (cell!==1 && cell!==2) ||
          !Number.isSafeInteger(objectVersion) || !Number.isSafeInteger(visitEpoch) || !Number.isSafeInteger(expectedRevision) ||
          !(action==='plant'&&isNellFlower(color)&&Object.keys(body).length===8 ||
            action==='finish'&&typeof roundId==='string'&&Object.keys(body).length===8 ||
            (action==='begin'||action==='cut')&&Object.keys(body).length===7))
        throw new RequestError(400,'Select a valid flower bed cell and action.');
      db.exec('BEGIN IMMEDIATE');
      try {
        const {planet,player}=owner(id);
        if (planet.id!==planetId || player.location?.visitEpoch!==visitEpoch)
          throw new RequestError(409,'Return to your current courtyard.');
        const obj=planet.objects.find(o=>o.id===objectId && o.kind==='structure' && o.blueprintHash===bed.hash);
        if (!obj || obj.version!==objectVersion) throw new RequestError(409,'Choose the current flower bed.');
        const seq=requireCell(player,terrain(planet.id),obj,cell);
        const current=list(planetId).find(p=>p.objectId===objectId&&p.cell===cell);
        if ((current?.revision??0)!==expectedRevision) throw new RequestError(409,'This plant changed. Look at it again.');
        let sprig:NellCutSprigRecord|undefined, nextPour:Pour|undefined;
        if (action==='plant') {
          if (!isNellFlower(color) || !colors(id).includes(color)) throw new RequestError(403,'Keep that colour from Nell first.');
          if (current) throw new RequestError(409,'This bed cell already has a plant.');
          insert.run(objectId,cell,color);
        } else {
          if (!current || (action==='cut')!==(current.stage==='bloom')) throw new RequestError(409,'Choose an action for the current growth stage.');
          if (action==='begin') {
            nextPour={id:randomUUID(),planetId,objectId,objectVersion:obj.version,cell,epoch:Number(visitEpoch),
              revision:current.revision,started:now,sequence:seq};
          } else if (action==='finish') {
            const p=pours.get(id);
            if (!p || p.id!==roundId || p.planetId!==planetId || p.epoch!==visitEpoch || p.objectId!==objectId ||
                p.objectVersion!==objectVersion || p.cell!==cell || p.revision!==expectedRevision || p.sequence!==seq ||
                now-p.started<NELL_GARDEN_POUR_MS || now-p.started>20000)
              throw new RequestError(409,'Finish watering the same plant while standing beside it.');
            advance.run('bloom',objectId,cell,current.revision);
          } else {
            advance.run('root',objectId,cell,current.revision);
            sprig=harvest(id,planetId,current);
          }
        }
        if (!nextPour) bump.run(planetId);
        const plants=list(planetId);
        db.exec('COMMIT');
        if (nextPour) {
          for(const [key,old] of pours) if(now-old.started>20000) pours.delete(key);
          pours.set(id,nextPour);
        } else pours.delete(id);
        return {plants,...(sprig && {cut:sprig.color,harvest:sprig}),...(nextPour && {roundId:nextPour.id})};
      } catch(error) {
        if (db.isTransaction) db.exec('ROLLBACK');
        throw error;
      }
    },
  };
}
