import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { NellCutSprigRecord, NellSprigVaseState } from '../shared/nell-cut-sprig.ts';
import type { NellGardenPlant } from '../shared/nell-home-garden.ts';
import { RequestError } from './errors.ts';

type Slot = keyof NellSprigVaseState;
const uuid = (v: unknown): v is string => typeof v === 'string' &&
  /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(v);

export function nellCutSprigs(db: DatabaseSync, requireSite: (id:string, indoor:boolean)=>void) {
  // The cut outlives the bed. Keep its provenance even after an owner removes the original planting.
  db.exec(`CREATE TABLE IF NOT EXISTS nell_cut_sprigs (
    player_id TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    slot TEXT NOT NULL CHECK(slot IN ('held','vase')),
    harvest_id TEXT NOT NULL UNIQUE,
    color TEXT NOT NULL CHECK(color IN ('coral','gold')),
    planet_id TEXT NOT NULL, object_id TEXT NOT NULL,
    cell INTEGER NOT NULL CHECK(cell IN (1,2)), cut_revision INTEGER NOT NULL,
    PRIMARY KEY(player_id,slot)
  )`);
  const rows = db.prepare('SELECT slot,harvest_id AS id,color FROM nell_cut_sprigs WHERE player_id=?');
  const insert = db.prepare("INSERT INTO nell_cut_sprigs VALUES(?,'held',?,?,?,?,?,?)");
  const remove = db.prepare('DELETE FROM nell_cut_sprigs WHERE player_id=? AND slot=?');
  const place = db.prepare("UPDATE nell_cut_sprigs SET slot='vase' WHERE player_id=? AND slot='held'");
  function slots(player: string): NellSprigVaseState {
    const state: NellSprigVaseState = {held:null,vase:null};
    for (const item of rows.all(player) as unknown as (NellCutSprigRecord & {slot:Slot})[])
      state[item.slot] = {id:item.id,color:item.color};
    return state;
  }
  return {
    // Called inside the garden's transaction, after the exact blooming cell has been checked.
    harvest(player:string, planetId:string, plant:NellGardenPlant): NellCutSprigRecord {
      if (slots(player).held) throw new RequestError(409,'Place or put down the sprig you already hold.');
      const id = randomUUID();
      insert.run(player,id,plant.color,planetId,plant.objectId,plant.cell,plant.revision+1);
      return {id,color:plant.color};
    },
    read(player:string, indoor:boolean) {
      requireSite(player,indoor);
      const state=slots(player);
      return indoor ? state : {held:state.held};
    },
    change(player:string, indoor:boolean, body:Record<string,unknown>) {
      const {action,sprigId,expectedVaseId}=body;
      if (!uuid(sprigId) || (indoor
        ? action!=='place' || Object.keys(body).length!==3 || !(expectedVaseId===null || uuid(expectedVaseId))
        : action!=='discard' || Object.keys(body).length!==2))
        throw new RequestError(400,'Choose the sprig in your own hand.');
      db.exec('BEGIN IMMEDIATE');
      try {
        requireSite(player,indoor);
        const state=slots(player);
        if (indoor && state.vase?.id!==sprigId) {
          if (state.held?.id!==sprigId || (state.vase?.id??null)!==expectedVaseId)
            throw new RequestError(409,'The sprig or the vase changed. Preview it again.');
          remove.run(player,'vase');
          place.run(player);
        } else if (!indoor && state.held) {
          if (state.held.id!==sprigId) throw new RequestError(409,'Check the sprig you now hold.');
          remove.run(player,'held');
        }
        const result=indoor ? slots(player) : {held:null};
        db.exec('COMMIT');
        return result;
      } catch(error) {
        if (db.isTransaction) db.exec('ROLLBACK');
        throw error;
      }
    },
  };
}
