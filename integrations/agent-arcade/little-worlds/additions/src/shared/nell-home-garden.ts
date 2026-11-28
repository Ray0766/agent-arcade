import type { NellFlower } from './nell-seedlings.ts';

export type NellGardenStage = 'sprout' | 'bloom' | 'root';
export type NellGardenCell = 1 | 2;
export interface NellGardenPlant {
  objectId: string;
  cell: NellGardenCell;
  color: NellFlower;
  stage: NellGardenStage;
  revision: number;
}
export const NELL_GARDEN_POUR_MS = 1650;
