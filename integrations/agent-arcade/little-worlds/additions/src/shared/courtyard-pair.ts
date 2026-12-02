import { isPotteryEdit, type PotteryEdit } from './pair-pottery.ts';
import {isNoteEdit,type NoteEdit,type ScoreParts} from './pair-score.ts';
import type { HeldBouquet } from './bouquet-handoff.ts';

export type PairRole='guest'|'owner';
export type PairSite={kind:'flowers'|'lamps'|'pottery'|'score';id:string;version:number};
export interface PairView {
  id:string;site:PairSite;phase:'invited'|'active'|'done';role:PairRole;revision:number;
  pottery?:import('./home.ts').HomePottery; designRevision?:number; finished?:PairRole[];
  score?:ScoreParts;
  flowers?:HeldBouquet;confirmed:PairRole[];
}
export type PairCommand =
  | {action:'invite';peerId:string;sequence:number;sampleVersion?:string;radio?:{id:string;version:number}}
  | {action:'note';id:string;revision:number;edit:NoteEdit}
  | {action:'shape';id:string;revision:number;edit:PotteryEdit}
  | {action:'accept'|'cancel'|'confirm'|'finishPottery'|'finishScore';id:string;revision:number}
  | {action:'colour';id:string;revision:number;colour:'coral'|'gold'}
  | {action:'station';id:string;revision:number;lampId:string};
const uuid=(x:unknown)=>typeof x==='string'&&/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(x);
const integer=(x:unknown)=>Number.isSafeInteger(x)&&Number(x)>=0;
export function isPairSite(x:unknown):x is PairSite{
  if(!x||typeof x!=='object')return false;
  const v=x as PairSite;
  return Object.keys(v).length===3&&(v.kind==='flowers'||v.kind==='lamps')&&uuid(v.id)&&integer(v.version);
}
export function sameSite(a?:PairSite,b?:PairSite){return !!a&&a.kind===b?.kind&&a.id===b.id&&a.version===b.version;}
export function isPairCommand(x:unknown):x is PairCommand{
  if(!x||typeof x!=='object')return false;
  const v=x as PairCommand,keys=Object.keys(v).length;
  if(v.action==='invite')return uuid(v.peerId)&&integer(v.sequence)&&(keys===3||keys===4&&(uuid(v.sampleVersion)||!!v.radio&&typeof v.radio==='object'&&Object.keys(v.radio).length===2&&uuid(v.radio.id)&&integer(v.radio.version)));
  if(!uuid(v.id)||!integer(v.revision))return false;
  if(v.action==='note')return keys===4&&isNoteEdit(v.edit);
  if(v.action==='shape')return keys===4&&isPotteryEdit(v.edit);
  if(v.action==='colour')return keys===4&&(v.colour==='coral'||v.colour==='gold');
  if(v.action==='station')return keys===4&&uuid(v.lampId);
  return keys===3&&['accept','cancel','confirm','finishPottery','finishScore'].includes(v.action);
}
