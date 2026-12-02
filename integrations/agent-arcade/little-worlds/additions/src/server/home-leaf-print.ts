import type { DatabaseSync } from 'node:sqlite';
import { isLeafPrint, type LeafPrint, type SavedLeafPrint } from '../shared/home-leaf-print.ts';
import type { PlayerState } from '../shared/world.ts';
import { courtyardCardVisit } from './courtyard-stamp-collection.ts';
import { RequestError } from './errors.ts';

export function leafPrintVisit(params: URLSearchParams) {
  if ([...params.keys()].length !== 2 || !params.has('planetId') || !params.has('visitEpoch'))
    throw new RequestError(400, 'Choose the current leaf rubbing visit.');
  const epoch = params.get('visitEpoch')!;
  return courtyardCardVisit(params.get('planetId'), /^\d+$/.test(epoch) ? Number(epoch) : null);
}

export function leafPrintWrite(body: Record<string, unknown>) {
  const { planetId, visitEpoch, expectedVersion, direction, color } = body;
  const print = { direction, color };
  if (Object.keys(body).length !== 5 || !isLeafPrint(print) || typeof expectedVersion !== 'number' ||
      !Number.isSafeInteger(expectedVersion) || expectedVersion < 0)
    throw new RequestError(400, 'Choose a leaf print and check your study slot.');
  return { visit: courtyardCardVisit(planetId, visitEpoch), expectedVersion, print };
}

export function requireOwnLeafPrint(player: PlayerState) {
  if (player.location?.kind !== 'interior' || !player.home?.canEdit || player.location.buildingId !== player.home.buildingId)
    throw new RequestError(403, 'Open the leaf print in your own study.');
}

export function homeLeafPrints(db: DatabaseSync) {
  db.exec(`CREATE TABLE IF NOT EXISTS home_leaf_prints (
    player_id TEXT PRIMARY KEY NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    direction TEXT NOT NULL CHECK(direction IN ('northwest','northeast','southeast','southwest')),
    color TEXT NOT NULL CHECK(color IN ('ochre','pine','amber')),
    version INTEGER NOT NULL CHECK(version > 0)
  )`);
  const read = db.prepare('SELECT direction,color,version FROM home_leaf_prints WHERE player_id=?');
  const insert = db.prepare('INSERT INTO home_leaf_prints(player_id,direction,color,version) VALUES(?,?,?,1) ON CONFLICT DO NOTHING');
  const replace = db.prepare('UPDATE home_leaf_prints SET direction=?,color=?,version=version+1 WHERE player_id=? AND version=?');
  const current = (playerId: string) => {
    const row = read.get(playerId);
    const version = row?.version;
    return row && isLeafPrint(row) && typeof version === 'number'
      ? {direction:row.direction, color:row.color, version} : null;
  };
  return {
    read: current,
    save(playerId: string, expected: number, print: LeafPrint): SavedLeafPrint {
      const previous = current(playerId);
      if (previous?.direction === print.direction && previous.color === print.color) return previous;
      const result = expected === 0
        ? insert.run(playerId, print.direction, print.color)
        : replace.run(print.direction, print.color, playerId, expected);
      if (!result.changes) throw new RequestError(409, 'Your study rubbing changed. Check it again before replacing it.');
      return { ...print, version: expected + 1 };
    },
  };
}
