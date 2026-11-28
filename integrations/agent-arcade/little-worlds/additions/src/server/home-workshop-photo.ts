import { createHash } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { courtyardCardVisit } from './courtyard-stamp-collection.ts';
import { RequestError } from './errors.ts';
import { checkPng } from './resident-art.ts';
import type { HomeItem } from '../shared/home.ts';

export const HOME_WORKSHOP_PHOTO_LIMIT = 4 * 1024 * 1024;

export function workshopPhotoVisit(params: URLSearchParams) {
  if ([...params.keys()].length !== 2 || !params.has('planetId') || !params.has('visitEpoch'))
    throw new RequestError(400, 'Choose the current workshop visit.');
  const epoch = params.get('visitEpoch')!;
  return courtyardCardVisit(params.get('planetId'), /^\d+$/.test(epoch) ? Number(epoch) : null);
}

function migrateWorkshopPhotoSlot(db: DatabaseSync) {
  db.exec(`CREATE TABLE IF NOT EXISTS home_workshop_photos (
    player_id TEXT PRIMARY KEY NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    digest TEXT NOT NULL,
    png BLOB NOT NULL CHECK(length(png) BETWEEN 1 AND ${HOME_WORKSHOP_PHOTO_LIMIT})
  )`);
}

export function homeWorkshopPhotos(db: DatabaseSync) {
  migrateWorkshopPhotoSlot(db);
  const version = db.prepare('SELECT digest FROM home_workshop_photos WHERE player_id=?');
  const read = db.prepare('SELECT digest,png FROM home_workshop_photos WHERE player_id=?');
  const insert = db.prepare('INSERT INTO home_workshop_photos(player_id,digest,png) VALUES (?,?,?) ON CONFLICT DO NOTHING');
  const replace = db.prepare('UPDATE home_workshop_photos SET digest=?,png=? WHERE player_id=? AND digest=?');
  const current = (player: string) => (version.get(player)?.digest as string | undefined) ?? 'empty';
  return {
    version: current,
    read(player: string) { return read.get(player) as { digest: string; png: Uint8Array } | undefined; },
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

function workshopPhotoSnapshot(db: DatabaseSync, table: 'workshop_puzzle_photos' | 'workshop_frame_photos') {
  migrateWorkshopPhotoSlot(db);
  db.exec(`CREATE TABLE IF NOT EXISTS ${table} (
    player_id TEXT PRIMARY KEY NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    digest TEXT NOT NULL,
    png BLOB NOT NULL CHECK(length(png) BETWEEN 1 AND ${HOME_WORKSHOP_PHOTO_LIMIT})
  )`);
  const read = db.prepare(`SELECT png FROM ${table} WHERE player_id=? AND digest=?`);
  const has = db.prepare(`SELECT 1 FROM ${table} WHERE player_id=? AND digest=?`);
  const current = db.prepare('SELECT png FROM home_workshop_photos WHERE player_id=? AND digest=?');
  const remove = db.prepare(`DELETE FROM ${table} WHERE player_id=?`);
  const keep = db.prepare(`INSERT INTO ${table}(player_id,digest,png) VALUES (?,?,?)
    ON CONFLICT(player_id) DO UPDATE SET digest=excluded.digest,png=excluded.png`);
  return {
    read(player: string, digest: string) { return read.get(player,digest)?.png as Uint8Array | undefined; },
    sync(player: string, digest: string | undefined, stalePhoto: string, capture?: Uint8Array) {
      if (!digest) { remove.run(player); return; }
      if (has.get(player,digest)) return;
      const photo = capture ?? (current.get(player,digest)?.png as Uint8Array | undefined);
      if (!photo) throw new RequestError(409, stalePhoto);
      keep.run(player,digest,photo);
    },
  };
}

export function roomPuzzleDigest(png: Buffer) {
  checkPng(png,{limit:HOME_WORKSHOP_PHOTO_LIMIT,browserColorChunks:true,
    error:()=>new RequestError(400,'Choose a still room PNG up to 1024 pixels.')});
  return createHash('sha256').update(png).digest('hex');
}

export function workshopPuzzlePhotos(db: DatabaseSync) {
  const snapshot=workshopPhotoSnapshot(db,'workshop_puzzle_photos');
  return {
    read:snapshot.read,
    sync(player: string, items: readonly HomeItem[], capture?: Buffer) {
      const digests = new Set(items.flatMap(item => item.puzzlePhoto ? [item.puzzlePhoto] : []));
      if (digests.size > 1) throw new RequestError(409, 'Clear the existing photo puzzle before keeping a different photo.');
      snapshot.sync(player,digests.values().next().value,'Your study photo changed before you left this puzzle on the table.',capture);
    },
  };
}

/** A home has one private framed print, independent of any table puzzle. */
export function workshopFramePhotos(db: DatabaseSync) {
  const snapshot=workshopPhotoSnapshot(db,'workshop_frame_photos');
  return {
    read:snapshot.read,
    sync(player: string, digest: string | undefined, capture?: Uint8Array) {
      snapshot.sync(player,digest,'Your study photo changed. Choose the current photo again.',capture);
    },
  };
}
