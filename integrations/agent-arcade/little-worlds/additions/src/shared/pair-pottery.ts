import { HOME_POTTERY_GLAZES, type HomePottery } from './home.ts';

export type PotteryEdit =
  | { field: 'belly' | 'mouth'; value: number }
  | { field: 'glaze'; value: HomePottery['glaze'] };
export type PotteryChoice = 'keep' | 'skip';
export interface PairPotteryFinal {
  workId: string;
  ownerId: string;
  guestId: string;
  sampleVersion: string;
  designRevision: number;
  pottery: HomePottery;
}

export function isPotteryEdit(value: unknown): value is PotteryEdit {
  if (!value || typeof value !== 'object' || Object.keys(value).length !== 2) return false;
  const edit = value as PotteryEdit;
  if (edit.field === 'glaze') return HOME_POTTERY_GLAZES.includes(edit.value);
  return (edit.field === 'belly' || edit.field === 'mouth') &&
    typeof edit.value === 'number' && Number.isFinite(edit.value) && edit.value >= 0 && edit.value <= 1;
}
