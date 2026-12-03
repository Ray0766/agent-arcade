import type {PairRole} from './courtyard-pair.ts';

export type Note = 1 | 2 | 3;
type Bar = [Note|null,Note|null,Note|null];
export type ScoreParts = Record<PairRole,Bar>;
export interface NoteEdit {part:PairRole; index:0|1|2; note:Note}
export type Notes = [Note,Note,Note,Note,Note,Note];
export interface ScoreFinal {workId:string; notes:Notes; guestId:string; ownerId:string}
export interface ScoreReplay {
  id:string; notes:Notes; mine:PairRole; step:number; revision:number;
  last?:{note:Note;correct:boolean};
}

export function scoreNotes(parts:ScoreParts):Notes|null {
  const notes=[...parts.guest,...parts.owner];
  return notes.every(n=>n!==null)?notes as Notes:null;
}
export function isNoteEdit(value:unknown):value is NoteEdit {
  if(!value||typeof value!=='object')return false;
  const e=value as NoteEdit;
  return Object.keys(e).length===3 && (e.part==='guest'||e.part==='owner') &&
    [0,1,2].includes(e.index) && [1,2,3].includes(e.note);
}
