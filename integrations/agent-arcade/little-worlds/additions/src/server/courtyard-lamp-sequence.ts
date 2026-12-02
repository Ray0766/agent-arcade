import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { lampPuzzleReachable, sequenceValid, type LampPuzzle, type LampRef } from '../shared/courtyard-lamp-sequence.ts';
import { courtyardLandmark } from '../shared/courtyard-arrival.ts';
import type { GroundWorld } from '../shared/physics/world.ts';
import type { PlanetView } from '../shared/planets.ts';
import { distance, type PlayerState } from '../shared/world.ts';
import { RequestError } from './errors.ts';

const validId=(value:unknown):value is string=>typeof value==='string' && /^[a-f0-9-]{36}$/i.test(value);
const lampRef=(value:unknown):value is LampRef=>{
  if(!value||typeof value!=='object')return false;
  const ref=value as Record<string,unknown>;
  return Object.keys(ref).length===2&&validId(ref.id)&&Number.isSafeInteger(ref.version)&&Number(ref.version)>=0;
};
export function courtyardLampSequences(db:DatabaseSync) {
  db.exec(`CREATE TABLE IF NOT EXISTS courtyard_lamp_sequences (
    planet_id TEXT PRIMARY KEY REFERENCES planets(id) ON DELETE CASCADE, puzzle TEXT NOT NULL
  )`);
  const get=db.prepare('SELECT puzzle FROM courtyard_lamp_sequences WHERE planet_id=?');
  const set=db.prepare('INSERT INTO courtyard_lamp_sequences VALUES(?,?) ON CONFLICT(planet_id) DO UPDATE SET puzzle=excluded.puzzle');
  const remove=db.prepare('DELETE FROM courtyard_lamp_sequences WHERE planet_id=?');
  const current=(planet:string)=>{
    const row=get.get(planet);
    return row?JSON.parse(String(row.puzzle)) as LampPuzzle:null;
  };
  const read=(planet:PlanetView,world:GroundWorld)=>{
    const puzzle=current(planet.id);
    return puzzle&&lampPuzzleReachable(planet,world,puzzle.lamps)?puzzle:null;
  };
  return {
    read,
    save(planet:PlanetView, world:GroundWorld, player:PlayerState, body:Record<string,unknown>){
      const {expected,lamps,sequence}=body;
      if(Object.keys(body).length!==5 || !(expected===null||validId(expected)))
        throw new RequestError(400,'Choose the current lamp sequence.');
      const board=courtyardLandmark({...planet,mine:false},world);
      if(!planet.mine||!board||player.ground?.grounded!==true||distance(player.position,board.position,world.baseRadius)>=2.55)
        throw new RequestError(403,'Return to your courtyard sign.');
      if((read(planet,world)?.id??null)!==expected)
        throw new RequestError(409,'The lamp sequence changed.');
      if(lamps===null&&sequence===null){remove.run(planet.id);return null;}
      if(!Array.isArray(lamps)||lamps.length!==2||!lamps.every(lampRef)||!sequenceValid(sequence)||
          !lampPuzzleReachable(planet,world,lamps))
        throw new RequestError(409,'Choose two different courtyard lamps connected by a safe walk from the sign.');
      const puzzle:LampPuzzle={id:randomUUID(),lamps:[lamps[0],lamps[1]],sequence};
      set.run(planet.id,JSON.stringify(puzzle));
      return puzzle;
    },
  };
}
