import type {DatabaseSync} from 'node:sqlite';
import type {PairPotteryFinal,PotteryChoice} from '../shared/pair-pottery.ts';
import type {HomePottery} from '../shared/home.ts';
import {RequestError} from './errors.ts';

export function studyPairPottery(db:DatabaseSync) {
  db.exec(`CREATE TABLE IF NOT EXISTS pair_pottery_finals(
    work TEXT PRIMARY KEY, sample TEXT NOT NULL, revision INTEGER NOT NULL,
    pottery TEXT NOT NULL, owner TEXT NOT NULL,guest TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS pair_pottery_decisions(
      work TEXT NOT NULL REFERENCES pair_pottery_finals(work), player TEXT NOT NULL,
      intent TEXT NOT NULL, PRIMARY KEY(work,player));
    CREATE TABLE IF NOT EXISTS study_pair_pottery(
      player TEXT PRIMARY KEY REFERENCES players(id) ON DELETE CASCADE,
      work TEXT NOT NULL REFERENCES pair_pottery_finals(work));`);
  const register=db.prepare('INSERT INTO pair_pottery_finals VALUES(?,?,?,?,?,?) ON CONFLICT(work) DO NOTHING');
  const member=db.prepare('SELECT 1 FROM pair_pottery_finals WHERE work=? AND (owner=? OR guest=?)');
  const prior=db.prepare('SELECT intent FROM pair_pottery_decisions WHERE work=? AND player=?');
  const slot=db.prepare('SELECT work,sample,revision,pottery FROM study_pair_pottery JOIN pair_pottery_finals USING(work) WHERE player=?');
  const decide=db.prepare('INSERT INTO pair_pottery_decisions VALUES(?,?,?)');
  const keep=db.prepare('INSERT INTO study_pair_pottery VALUES(?,?) ON CONFLICT(player) DO UPDATE SET work=excluded.work');
  function read(id:string) {
    const row=slot.get(id);
    return row?{workId:String(row.work),sampleVersion:String(row.sample),designRevision:Number(row.revision),
      pottery:JSON.parse(String(row.pottery)) as HomePottery}:null;
  }
  function participant(id:string,work:string) {
    if(!member.get(work,id,id))throw new RequestError(403,'This work belongs to its two participants.');
  }
  return {
    register(f:PairPotteryFinal){register.run(f.workId,f.sampleVersion,f.designRevision,JSON.stringify(f.pottery),f.ownerId,f.guestId);},
    read,participant,
    exhibitSource(id:string) {
      const current = read(id);
      return current && { version: current.workId, pottery: current.pottery };
    },
    choose(id:string,work:string,intent:PotteryChoice,expected:string|null,active:()=>boolean) {
      db.exec('BEGIN IMMEDIATE');
      try {
        participant(id,work);
        const old=prior.get(work,id);
        if(old && old.intent!==intent)throw new RequestError(409,'Your decision for this work has already been saved.');
        if(!old) {
          if(!active())throw new RequestError(409,'The pottery round has ended.');
          if(intent==='keep') {
            if((read(id)?.workId??null)!==expected)throw new RequestError(409,'Your study pottery has changed.');
            keep.run(id,work);
          }
          decide.run(work,id,intent);
        }
        db.exec('COMMIT');
      } catch(error){db.exec('ROLLBACK');throw error;}
    }
  };
}
