import type { DatabaseSync } from 'node:sqlite';
import { isHomePottery, sameHomePottery, type HomePottery } from '../shared/home.ts';
import { RequestError } from './errors.ts';

export function courtyardPotteryStore(db: DatabaseSync) {
  db.exec(`CREATE TABLE IF NOT EXISTS courtyard_pottery (
    planet_id TEXT PRIMARY KEY REFERENCES planets(id) ON DELETE CASCADE,
    pottery TEXT NOT NULL CHECK(json_valid(pottery))
  )`);
  const read = db.prepare('SELECT pottery FROM courtyard_pottery WHERE planet_id=?');
  const put = db.prepare(`INSERT INTO courtyard_pottery (planet_id,pottery) VALUES(?,?)
    ON CONFLICT(planet_id) DO UPDATE SET pottery=excluded.pottery`);
  const remove = db.prepare('DELETE FROM courtyard_pottery WHERE planet_id=?');
  const sceneRevision = db.prepare('SELECT revision FROM planets WHERE id=?');
  const bumpPlayers = db.prepare('UPDATE players SET revision=revision+1 WHERE planet_id=?');
  function readPottery(planetId: string): HomePottery | undefined {
    const row = read.get(planetId);
    if (!row) return;
    const value: unknown = JSON.parse(String(row.pottery));
    return isHomePottery(value) ? value : undefined;
  }
  return {
    read: readPottery,
    save(planetId: string, expectedRevision: number, expected: HomePottery | null, value: HomePottery | null) {
      db.exec('BEGIN IMMEDIATE');
      try {
        const previous = readPottery(planetId);
        const matches = previous ? !!expected && sameHomePottery(previous, expected) : expected === null;
        if (sceneRevision.get(planetId)?.revision !== expectedRevision || !matches)
          throw new RequestError(409, 'Your planet changed. Choose the pottery again.');
        if (value) {
          const { belly, mouth, glaze } = value;
          put.run(planetId, JSON.stringify({ belly, mouth, glaze }));
        } else remove.run(planetId);
        // Reject stale display snapshots without invalidating walkers' ground geometry.
        bumpPlayers.run(planetId);
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
  };
}
