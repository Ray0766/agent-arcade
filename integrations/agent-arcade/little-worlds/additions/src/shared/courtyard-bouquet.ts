import type { HeldBouquet } from './bouquet-handoff.ts';

export type BouquetColours = Pick<HeldBouquet, 'main' | 'accent'>;

export interface CourtyardBouquet extends BouquetColours {
  version: string;
}

export interface CourtyardBouquetUpdate {
  planetId: string;
  visitEpoch: number;
  expectedVersion: string | null;
  studyVersion: string | null;
}

export function isBouquetVersion(value: unknown): value is string {
  return typeof value === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value);
}
