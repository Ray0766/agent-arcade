import type { DatabaseSync } from 'node:sqlite';
import { RequestError } from './errors.ts';

export function courtyardRecommendationStore(db: DatabaseSync) {
  db.exec(`CREATE TABLE IF NOT EXISTS courtyard_recommendations (
    planet_id TEXT PRIMARY KEY REFERENCES planets(id) ON DELETE CASCADE,
    object_id TEXT NOT NULL
  )`);
  const read = db.prepare('SELECT object_id FROM courtyard_recommendations WHERE planet_id=?');
  const put = db.prepare(`INSERT INTO courtyard_recommendations VALUES(?,?)
    ON CONFLICT(planet_id) DO UPDATE SET object_id=excluded.object_id`);
  const remove = db.prepare('DELETE FROM courtyard_recommendations WHERE planet_id=? AND object_id=?');
  const revision = db.prepare('SELECT revision FROM planets WHERE id=?');
  const bump = db.prepare('UPDATE players SET revision=revision+1 WHERE planet_id=?');
  const current = (planet: string) => read.get(planet)?.object_id as string | undefined;
  return {
    current,
    discard(planet: string, stale: string) { remove.run(planet, stale); },
    save(planet: string, expectedRevision: number, expected: string | null, target: string | null) {
      db.exec('BEGIN IMMEDIATE');
      try {
        if (revision.get(planet)?.revision !== expectedRevision || (current(planet) ?? null) !== expected)
          throw new RequestError(409, 'Your planet changed. Choose a recommendation again.');
        if (target) put.run(planet, target);
        else if (expected) remove.run(planet, expected);
        bump.run(planet);
        db.exec('COMMIT');
      } catch (error) { db.exec('ROLLBACK'); throw error; }
    },
  };
}
