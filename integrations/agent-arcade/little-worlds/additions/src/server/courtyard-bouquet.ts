import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { isHeldBouquet, type HeldBouquet } from '../shared/bouquet-handoff.ts';
import { isBouquetVersion, type CourtyardBouquet, type CourtyardBouquetUpdate } from '../shared/courtyard-bouquet.ts';
import { RequestError } from './errors.ts';

export function courtyardBouquetStore(db: DatabaseSync) {
  db.exec(`CREATE TABLE IF NOT EXISTS courtyard_bouquets (
    planet TEXT PRIMARY KEY REFERENCES planets(id) ON DELETE CASCADE,
    version TEXT NOT NULL, main TEXT NOT NULL CHECK(main IN ('gold','coral')),
    accent TEXT NOT NULL CHECK(accent IN ('gold','coral'))
  )`);
  const read = db.prepare('SELECT version,main,accent FROM courtyard_bouquets WHERE planet=?');
  const remove = db.prepare('DELETE FROM courtyard_bouquets WHERE planet=?');
  const write = db.prepare(`INSERT INTO courtyard_bouquets VALUES(?,?,?,?)
    ON CONFLICT(planet) DO UPDATE SET version=excluded.version,main=excluded.main,accent=excluded.accent`);
  const bump = db.prepare('UPDATE players SET revision=revision+1 WHERE planet_id=?');

  return {
    read(planetId: string) { return read.get(planetId) as CourtyardBouquet | undefined; },
    save(update: CourtyardBouquetUpdate, readStudy: () => HeldBouquet | undefined) {
      const { planetId, expectedVersion, studyVersion } = update;
      db.exec('BEGIN IMMEDIATE');
      try {
        const current = read.get(planetId);
        if ((current?.version ?? null) !== expectedVersion)
          throw new RequestError(409, 'Your courtyard exhibit changed. Preview it again.');
        if (studyVersion === null) {
          if (remove.run(planetId).changes) bump.run(planetId);
        } else {
          const bouquet = readStudy();
          if (!isHeldBouquet(bouquet) || bouquet.id !== studyVersion)
            throw new RequestError(409, 'Your study bouquet changed. Preview it again.');
          write.run(planetId, randomUUID(), bouquet.main, bouquet.accent);
          bump.run(planetId);
        }
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
  };
}

export function courtyardBouquetUpdate(body: Record<string, unknown>): CourtyardBouquetUpdate {
  const { planetId, visitEpoch, expectedVersion, studyVersion } = body;
  if (Object.keys(body).length !== 4 || typeof planetId !== 'string' ||
      typeof visitEpoch !== 'number' || !Number.isSafeInteger(visitEpoch) || visitEpoch < 0 ||
      !(expectedVersion === null || isBouquetVersion(expectedVersion)) ||
      !(studyVersion === null || isBouquetVersion(studyVersion)))
    throw new RequestError(400, 'Choose the current courtyard exhibit and study bouquet.');
  return { planetId, visitEpoch, expectedVersion, studyVersion };
}
