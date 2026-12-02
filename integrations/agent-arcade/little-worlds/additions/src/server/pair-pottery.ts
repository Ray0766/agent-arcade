import { courtyardLandmark } from '../shared/courtyard-arrival.ts';
import type { PairRole } from '../shared/courtyard-pair.ts';
import type { HomePottery } from '../shared/home.ts';
import { isPotteryEdit, type PotteryEdit } from '../shared/pair-pottery.ts';
import type { PlanetView } from '../shared/planets.ts';
import type { GroundWorld } from '../shared/physics/world.ts';
import { distance, type PlayerState } from '../shared/world.ts';

export function atPotterySample(planet: PlanetView, world: GroundWorld, version: string,
    guest: PlayerState, owner: PlayerState) {
  if (!planet.courtyardPottery || planet.courtyardPotterySample !== version) return false;
  const sign = courtyardLandmark({ ...planet, mine: false }, world);
  return !!sign && [guest, owner].every(p => p.planetId === planet.id && p.flight.mode === 'ground' &&
    p.ground?.grounded === true && p.location?.kind !== 'interior' &&
    distance(p.position, sign.position, world.baseRadius) < 2.55);
}

export function editPairPottery(pottery: HomePottery, role: PairRole, edit: PotteryEdit) {
  if (!isPotteryEdit(edit) || (role === 'owner') !== (edit.field === 'belly') ||
      edit.value === pottery[edit.field]) return null;
  return { ...pottery, [edit.field]: edit.value };
}
