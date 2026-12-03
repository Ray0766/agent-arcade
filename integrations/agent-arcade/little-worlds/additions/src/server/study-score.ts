import type {DatabaseSync} from 'node:sqlite';
import type {ScoreFinal,Notes} from '../shared/pair-score.ts';
import {RequestError} from './errors.ts';

export function studyScores(db:DatabaseSync){
  db.exec(`CREATE TABLE IF NOT EXISTS score_finals(work TEXT PRIMARY KEY,notes TEXT NOT NULL,guest TEXT NOT NULL,owner TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS score_choices(work TEXT NOT NULL REFERENCES score_finals(work), player TEXT NOT NULL,
      intent TEXT NOT NULL, PRIMARY KEY(work,player));
    CREATE TABLE IF NOT EXISTS study_scores(player TEXT PRIMARY KEY REFERENCES players(id) ON DELETE CASCADE,
      work TEXT NOT NULL REFERENCES score_finals(work));`);
  const insert=db.prepare('INSERT INTO score_finals VALUES(?,?,?,?) ON CONFLICT(work) DO NOTHING');
  const member=db.prepare('SELECT 1 FROM score_finals WHERE work=? AND (guest=? OR owner=?)');
  const saved=db.prepare('SELECT work,notes,guest FROM study_scores JOIN score_finals USING(work) WHERE player=?');
  const savedForReunion=db.prepare(`SELECT work, notes, guest, owner FROM study_scores JOIN score_finals USING(work)
    WHERE player=? AND ((guest=? AND owner=?) OR (guest=? AND owner=?))`);
  const prior=db.prepare('SELECT intent FROM score_choices WHERE work=? AND player=?');
  const decide=db.prepare('INSERT INTO score_choices VALUES(?,?,?)');
  const store=db.prepare('INSERT INTO study_scores VALUES(?,?) ON CONFLICT(player) DO UPDATE SET work=excluded.work');
  function read(id:string){
    const row=saved.get(id);
    return row?{version:1,workId:row.work,notes:JSON.parse(String(row.notes)) as Notes,mine:row.guest===id?'guest':'owner'}:null;
  }
  function participant(id:string,work:string){
    if(!member.get(work,id,id))throw new RequestError(403,'Only the two composers can choose.');
  }
  return {read,participant,
    reunion(id:string,peer:string,expected?:string):ScoreFinal|undefined{
      const row=savedForReunion.get(id,id,peer,peer,id);
      if(!row||expected!==undefined&&row.work!==expected)return;
      const notes:unknown=JSON.parse(String(row.notes));
      if(!Array.isArray(notes)||notes.length!==6||!notes.every(note=>note===1||note===2||note===3))return;
      return {workId:String(row.work),notes:notes as Notes,guestId:String(row.guest),ownerId:String(row.owner)};
    },
    register(f:ScoreFinal){insert.run(f.workId,JSON.stringify(f.notes),f.guestId,f.ownerId);},
    choose(id:string,work:string,intent:'keep'|'skip',expected:string|null,active:()=>boolean){
      db.exec('BEGIN IMMEDIATE');
      try{
        participant(id,work);
        const old=prior.get(work,id);
        if(old&&old.intent!==intent)throw new RequestError(409,'You already chose for this tune.');
        if(!old){
          if(!active())throw new RequestError(409,'The duet has ended.');
          if(intent==='keep'){
            if((read(id)?.workId??null)!==expected)throw new RequestError(409,'Your score has changed.');
            store.run(id,work);
          }
          decide.run(work,id,intent);
        }
        db.exec('COMMIT');
      }catch(error){db.exec('ROLLBACK');throw error;}
    }
  };
}
