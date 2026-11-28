import type { HeldBouquet } from './bouquet-handoff.ts';

export type PairRole='guest'|'owner';
export type PairSite={kind:'flowers'|'lamps'|'meeting';id:string;version:number};
export interface PairView {
  id:string;site:PairSite;phase:'invited'|'active'|'done';role:PairRole;revision:number;
  inviter?:PairRole; meetingPeerId?:string;
  progress?:import("./courtyard-lamp-duet.ts").LampDuetProgress;
  flowers?:HeldBouquet;confirmed:PairRole[];
}
export type PairCommand =
  | {action:'invite';peerId:string;sequence:number}
  | {action:'meet';peerId:string;sequence:number}
  | {action:'accept'|'cancel'|'confirm';id:string;revision:number}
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
  if(v.action==='invite'||v.action==='meet')return keys===3&&uuid(v.peerId)&&integer(v.sequence);
  if(!uuid(v.id)||!integer(v.revision))return false;
  if(v.action==='colour')return keys===4&&(v.colour==='coral'||v.colour==='gold');
  if(v.action==='station')return keys===4&&uuid(v.lampId);
  return keys===3&&['accept','cancel','confirm'].includes(v.action);
}
