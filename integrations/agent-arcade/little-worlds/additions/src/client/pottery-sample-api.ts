import type { PotterySample } from '../shared/courtyard-pottery-sample.ts';
import type { CourtyardCardVisit } from '../shared/courtyard-stamp-collection.ts';

export type PotterySampleOffer = CourtyardCardVisit & { version: string };

export async function readPersonalPotterySample(signal: AbortSignal): Promise<PotterySample | null> {
  const reply=await fetch('/api/home/pottery-sample',{cache:'no-store',signal:AbortSignal.any([signal,AbortSignal.timeout(6000)])});
  if(!reply.ok)throw Error('Pottery sample unavailable');
  return reply.json();
}

export function collectPotterySample(offer: PotterySampleOffer, expectedPersonalVersion?: string) {
  return fetch('/api/courtyard/pottery-sample/collect',{
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...offer,expectedPersonalVersion}),
    signal:AbortSignal.timeout(7000),cache:'no-store',
  });
}
