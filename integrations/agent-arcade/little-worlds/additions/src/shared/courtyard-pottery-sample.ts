import type { HomePottery } from './home.ts';

// The version identifies a particular offer, even if the same form is offered again.
export interface PotterySample { version: string; pottery: HomePottery }
export const isPotterySampleVersion = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value);
