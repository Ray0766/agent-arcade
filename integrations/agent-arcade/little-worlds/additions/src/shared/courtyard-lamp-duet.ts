import { lampWithinReach, puzzleLamps, type LampLetter, type LampPuzzle } from './courtyard-lamp-sequence.ts';
import type { GroundPose, GroundWorld } from './physics/world.ts';
import type { PlanetView } from './planets.ts';
import { distance } from './world.ts';

export type LampDuetRole = 'owner' | 'guest';
export interface LampDuetProgress {
  puzzle: LampPuzzle;
  step: number;
  rejected?: { role: LampDuetRole; reason: 'wrong_player' | 'wrong_lamp' | 'not_at_lamp' };
}

export function lampDuetRole(letter: LampLetter): LampDuetRole {
  return letter === 'A' ? 'guest' : 'owner';
}

export function lampDuetStation(planet: PlanetView, world: GroundWorld, pose: GroundPose, puzzle: LampPuzzle) {
  const [a, b] = puzzleLamps(planet, puzzle.lamps);
  if (!a || !b) return null;
  const atA = lampWithinReach(world, pose, a);
  const atB = lampWithinReach(world, pose, b);
  if (!atA && !atB) return null;
  const useA = atA && (!atB || distance(pose.position, a.position, world.baseRadius) <= distance(pose.position, b.position, world.baseRadius));
  return useA ? { lamp: a, letter: 'A' as const } : { lamp: b, letter: 'B' as const };
}
