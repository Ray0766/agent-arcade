import { createHash } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { courtyardCardVisit } from './courtyard-stamp-collection.ts';
import { RequestError } from './errors.ts';
import { checkPng } from './resident-art.ts';

export const HOME_WORKSHOP_PHOTO_LIMIT = 4 * 1024 * 1024;

export function workshopPhotoVisit(params: URLSearchParams) {
  if ([...params.keys()].length !== 2 || !params.has('planetId') || !params.has('visitEpoch'))
    throw new RequestError(400, 'Choose the current workshop visit.');
  const epoch = params.get('visitEpoch')!;
  return courtyardCardVisit(params.get('planetId'), /^\d+$/.test(epoch) ? Number(epoch) : null);
}

export function homeWorkshopPhotos(db: DatabaseSync) {
  db.exec(`CREATE TABLE IF NOT EXISTS home_workshop_photos (
    player_id TEXT PRIMARY KEY NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    digest TEXT NOT NULL,
    png BLOB NOT NULL CHECK(length(png) BETWEEN 1 AND ${HOME_WORKSHOP_PHOTO_LIMIT})
  )`);
  const version = db.prepare('SELECT digest FROM home_workshop_photos WHERE player_id=?');
  const read = db.prepare('SELECT png FROM home_workshop_photos WHERE player_id=?');
  const insert = db.prepare('INSERT INTO home_workshop_photos(player_id,digest,png) VALUES (?,?,?) ON CONFLICT DO NOTHING');
  const replace = db.prepare('UPDATE home_workshop_photos SET digest=?,png=? WHERE player_id=? AND digest=?');
  const current = (player: string) => (version.get(player)?.digest as string | undefined) ?? 'empty';
  return {
    version: current,
    read(player: string) { return read.get(player)?.png as Uint8Array | undefined; },
    save(player: string, expected: string, png: Buffer) {
      checkPng(png, { limit: HOME_WORKSHOP_PHOTO_LIMIT, browserColorChunks: true,
        error: () => new RequestError(400, 'Expected a still workshop PNG.') });
      const digest = createHash('sha256').update(png).digest('hex');
      if (current(player) === digest) return digest;
      const result = expected === 'empty' ? insert.run(player,digest,png) : replace.run(digest,png,player,expected);
      if (!result.changes) throw new RequestError(409, 'Your study photo changed. Review the replacement again.');
      return digest;
    },
  };
}
