import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { RecommendationTrack } from '../shared/courtyard-recommendation.ts';
import { RequestError } from './errors.ts';

export function courtyardRecommendationStore(db: DatabaseSync) {
  db.exec(`CREATE TABLE IF NOT EXISTS courtyard_recommendations (
    planet_id TEXT PRIMARY KEY REFERENCES planets(id) ON DELETE CASCADE,
    object_id TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS courtyard_recommendation_editions (
    planet_id TEXT PRIMARY KEY REFERENCES courtyard_recommendations(planet_id) ON DELETE CASCADE,
    object_id TEXT NOT NULL, version TEXT NOT NULL, track TEXT
  )`);
  const read = db.prepare(`SELECT r.object_id, e.version, e.track FROM courtyard_recommendations r
    LEFT JOIN courtyard_recommendation_editions e USING (planet_id, object_id) WHERE r.planet_id=?`);
  function current(planet: string) {
    return read.get(planet) as { object_id: string; version: string | null; track: RecommendationTrack | null } | undefined;
  }
  const put = db.prepare(`INSERT INTO courtyard_recommendations (planet_id,object_id) VALUES(?,?)
    ON CONFLICT(planet_id) DO UPDATE SET object_id=excluded.object_id`);
  const edition = db.prepare(`INSERT INTO courtyard_recommendation_editions (planet_id,object_id,version,track) VALUES(?,?,?,?)
    ON CONFLICT(planet_id) DO UPDATE SET object_id=excluded.object_id, version=excluded.version, track=excluded.track`);
  const remove = db.prepare('DELETE FROM courtyard_recommendations WHERE planet_id=? AND object_id=?');
  const revision = db.prepare('SELECT revision FROM planets WHERE id=?');
  const bump = db.prepare('UPDATE players SET revision=revision+1 WHERE planet_id=?');
  return {
    current,
    discard(planet: string, stale: string) { remove.run(planet, stale); },
    save(planet: string, expectedRevision: number, expected: string | null, target: string | null,
        expectedVersion?: string | null, track: RecommendationTrack | null = null) {
      db.exec('BEGIN IMMEDIATE');
      try {
        const before = current(planet);
        const stale = expectedVersion === undefined ? !!before?.track : (before?.version ?? null) !== expectedVersion;
        if (stale || revision.get(planet)?.revision !== expectedRevision || (before?.object_id ?? null) !== expected)
          throw new RequestError(409, 'Your planet changed. Choose a recommendation again.');
        if (expected !== target || (before?.track ?? null) !== track) {
          if (target) {
            put.run(planet, target);
            if (expectedVersion !== undefined || before?.version) edition.run(planet, target, randomUUID(), track);
          } else if (expected) remove.run(planet, expected);
          bump.run(planet);
        }
        db.exec('COMMIT');
      } catch (error) { db.exec('ROLLBACK'); throw error; }
    },
  };
}
