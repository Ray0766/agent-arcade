import { randomUUID } from 'node:crypto';
import type { PotterySample } from '../shared/courtyard-pottery-sample.ts';
import type { DatabaseSync } from 'node:sqlite';
import { isHomePottery, sameHomePottery, type HomePottery } from '../shared/home.ts';
import { RequestError } from './errors.ts';

export function courtyardPotteryStore(db: DatabaseSync) {
  db.exec(`CREATE TABLE IF NOT EXISTS courtyard_pottery (
    planet_id TEXT PRIMARY KEY REFERENCES planets(id) ON DELETE CASCADE,
    pottery TEXT NOT NULL CHECK(json_valid(pottery))
  );
  CREATE TABLE IF NOT EXISTS courtyard_pottery_samples (
    planet_id TEXT PRIMARY KEY REFERENCES planets(id) ON DELETE CASCADE,
    version TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS personal_pottery_samples (
    player_id TEXT PRIMARY KEY REFERENCES players(id) ON DELETE CASCADE,
    version TEXT NOT NULL,
    pottery TEXT NOT NULL CHECK(json_valid(pottery))
  )`);
  const read = db.prepare('SELECT pottery FROM courtyard_pottery WHERE planet_id=?');
  const put = db.prepare(`INSERT INTO courtyard_pottery (planet_id,pottery) VALUES(?,?)
    ON CONFLICT(planet_id) DO UPDATE SET pottery=excluded.pottery`);
  const remove = db.prepare('DELETE FROM courtyard_pottery WHERE planet_id=?');
  const sample = db.prepare('SELECT version FROM courtyard_pottery_samples WHERE planet_id=?');
  const publish = db.prepare('INSERT INTO courtyard_pottery_samples(planet_id,version) VALUES(?,?)');
  const withdraw = db.prepare('DELETE FROM courtyard_pottery_samples WHERE planet_id=?');
  const personal = db.prepare('SELECT version,pottery FROM personal_pottery_samples WHERE player_id=?');
  const collect = db.prepare('INSERT INTO personal_pottery_samples(player_id,version,pottery) VALUES(?,?,?)');
  const replace = db.prepare('UPDATE personal_pottery_samples SET version=?,pottery=? WHERE player_id=? AND version=?');
  const versionOf = (planetId: string) => sample.get(planetId)?.version as string | undefined;
  function transaction<T>(fn: () => T): T {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      db.exec('COMMIT');
      return result;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }
  function personalSample(playerId: string): PotterySample | null {
    const row = personal.get(playerId);
    if (!row) return null;
    const pottery: unknown = JSON.parse(String(row.pottery));
    return isHomePottery(pottery) ? { version: String(row.version), pottery } : null;
  }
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
    sampleVersion: versionOf,
    personalSample,
    offerSample(planetId: string, expectedPottery: HomePottery, expectedVersion: string | null, offer: boolean) {
      transaction(() => {
        const pottery = readPottery(planetId), version = versionOf(planetId) ?? null;
        if (!pottery || !sameHomePottery(pottery, expectedPottery) || version !== expectedVersion)
          throw new RequestError(409, 'The displayed pottery changed. Review the exhibit again.');
        if (offer && !version) publish.run(planetId, randomUUID());
        else if (!offer && version) withdraw.run(planetId);
        else return;
        bumpPlayers.run(planetId);
      });
    },
    collectSample(playerId: string, planetId: string, version: string, expectedPersonalVersion?: string) {
      return transaction(() => {
        const pottery = readPottery(planetId);
        if (!pottery || versionOf(planetId) !== version)
          throw new RequestError(409, 'This pottery sample is no longer on offer.');
        const owned = personalSample(playerId);
        if (owned?.version === version) return owned;
        const offered: PotterySample = { version, pottery };
        if (expectedPersonalVersion !== undefined) {
          if (owned?.version !== expectedPersonalVersion ||
              replace.run(version, JSON.stringify(pottery), playerId, expectedPersonalVersion).changes !== 1)
            return { code: 'sample-replacement-stale', error: 'Your pottery sample changed. Compare the samples again.' } as const;
        } else {
          if (owned) return {
            code: 'sample-replacement-required',
            error: 'You already have a pottery sample.',
            personal: owned,
            offered,
          } as const;
          collect.run(playerId, version, JSON.stringify(pottery));
        }
        return offered;
      });
    },
    save(planetId: string, expectedRevision: number, expected: HomePottery | null, value: HomePottery | null) {
      transaction(() => {
        const previous = readPottery(planetId);
        const matches = previous ? !!expected && sameHomePottery(previous, expected) : expected === null;
        if (sceneRevision.get(planetId)?.revision !== expectedRevision || !matches)
          throw new RequestError(409, 'Your planet changed. Choose the pottery again.');
        if (value) {
          const { belly, mouth, glaze } = value;
          put.run(planetId, JSON.stringify({ belly, mouth, glaze }));
        } else remove.run(planetId);
        if (!value || !previous || !sameHomePottery(previous, value)) withdraw.run(planetId);
        // Reject stale display snapshots without invalidating walkers' ground geometry.
        bumpPlayers.run(planetId);
      });
    },
  };
}
