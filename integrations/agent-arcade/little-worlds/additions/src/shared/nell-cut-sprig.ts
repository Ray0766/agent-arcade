import type { NellFlower } from './nell-seedlings.ts';

export interface NellCutSprigRecord {
  id: string;
  color: NellFlower;
}
export interface NellSprigVaseState {
  held: NellCutSprigRecord | null;
  vase: NellCutSprigRecord | null;
}
