import type { DatabaseSync } from 'node:sqlite';
import type { HeldBouquet } from '../shared/bouquet-handoff.ts';
import { RequestError } from './errors.ts';

export function studyBouquets(db: DatabaseSync) {
  db.exec(`CREATE TABLE IF NOT EXISTS study_bouquets (
    player TEXT PRIMARY KEY REFERENCES players(id) ON DELETE CASCADE,
    id TEXT NOT NULL UNIQUE, main TEXT NOT NULL, accent TEXT NOT NULL)`);
  const read = db.prepare('SELECT id,main,accent FROM study_bouquets WHERE player=?');
  const write = db.prepare(`INSERT INTO study_bouquets(player,id,main,accent) VALUES(?,?,?,?)
    ON CONFLICT(player) DO UPDATE SET id=excluded.id,main=excluded.main,accent=excluded.accent
    WHERE study_bouquets.id=?`);
  return {
    read(player:string) { return read.get(player) as HeldBouquet | undefined; },
    save(player:string, flowers:HeldBouquet, expected:string|null) {
      db.exec('BEGIN IMMEDIATE');
      try {
        const current=read.get(player);
        if(current?.id!==flowers.id) {
          if((current?.id??null)!==expected || !write.run(player,flowers.id,flowers.main,flowers.accent,expected).changes)
            throw new RequestError(409,'Your study bouquet changed.');
        }
        db.exec('COMMIT');
      } catch(error) {
        db.exec('ROLLBACK');
        throw error;
      }
    }
  };
}
