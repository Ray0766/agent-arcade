import type { PartPlacement } from './blueprint-model.ts';
import type { PlacedObject } from './planets.ts';

// The deck and cabinet carry the regular placement and collision contract.
// Fixed high part numbers keep ordinary workshop copies of those two parts distinct.
export const COURTYARD_RADIO = {
  name: 'Courtyard radio',
  hash: 'ff352d29186aae9289254d8b31ca0eec2866bddb4f6ab88753765c69290a188d',
  parts: [
    { n: 89051, part: 'furniture.sideboard', x: 3, z: 3, level: 0, rot: 0 },
    { n: 89052, part: 'floor.deck', x: 3, z: 3, level: 0, rot: 0 },
  ] satisfies PartPlacement[],
};

export const isCourtyardRadio = (object: Pick<PlacedObject, 'kind' | 'blueprintHash'>) =>
  object.kind === 'structure' && object.blueprintHash === COURTYARD_RADIO.hash;
