import type { CourtyardFlower } from './courtyard-plantings.ts';

export interface HeldBouquet { id: string; main: CourtyardFlower; accent: CourtyardFlower; goldenLeaf?: true }
export type BouquetCommand =
  | { action: 'offer'; peerId: string; bouquetId: string; sequence: number }
  | { action: 'accept' | 'decline' | 'cancel' | 'released'; offerId: string };
export interface BouquetLoan {
  originalId: string;
  peerId: string;
  holderId: string;
  flowers: HeldBouquet;
  offer?: { id: string; phase: 'offered' | 'releasing' };
}
const uuid = (v: unknown) => typeof v === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(v);
const flower = (v: unknown) => v === 'gold' || v === 'coral';
export function isHeldBouquet(v: unknown, allowGoldenLeaf = false): v is HeldBouquet {
  if (!v || typeof v !== 'object') return false;
  const b = v as Record<string, unknown>;
  const keys = Object.keys(b);
  const plain = keys.length === 3 && !Object.hasOwn(b, 'goldenLeaf');
  const withLeaf = allowGoldenLeaf && keys.length === 4 && b.goldenLeaf === true;
  return (plain || withLeaf) && uuid(b.id) && flower(b.main) && flower(b.accent);
}
export function isBouquetCommand(v: unknown): v is BouquetCommand {
  if (!v || typeof v !== 'object') return false;
  const c = v as Record<string, unknown>;
  if (c.action === 'offer') return Object.keys(c).length === 4 && uuid(c.peerId) && uuid(c.bouquetId) &&
    typeof c.sequence === 'number' && Number.isSafeInteger(c.sequence) && c.sequence > 0;
  return Object.keys(c).length === 2 && uuid(c.offerId) && typeof c.action === 'string' &&
    ['accept','decline','cancel','released'].includes(c.action);
}
