import type { NellFlower } from './nell-seedlings.ts';

export type NellSide = 'left' | 'right';
export type PairedNellMove = 'offer' | 'accept' | 'decline' | 'ready' | 'plantCoral' | 'plantGold' | 'plant' | 'water' | 'place' | 'leave';
export interface PairedNellCommand { action:'nell'; id:string; version:number; move:PairedNellMove }
export interface NellPot { color:NellFlower|null; wet:boolean }
export interface NellDoorDisplay { left:NellFlower; right:NellFlower }
export interface PairedNellView {
  id:string; version:number; phase:'offered'|'walking'|'planting'|'watering'|'done'; side:NellSide;
  nextStop?: import('./paired-next-stop.ts').PairedNextStopView;
  peerId?:string; myReady:boolean; peerReady:boolean; atNell:boolean; left:NellPot; right:NellPot;
  placement?:{left:boolean;right:boolean;canPlace:boolean};
  last:{kind:'plant'|'water'; actor:NellSide; target:NellSide; version:number}|null;
}
