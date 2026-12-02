import { lampDuetRole, lampDuetStation, type LampDuetProgress, type LampDuetRole } from '../shared/courtyard-lamp-duet.ts';
import type { LampPuzzle } from '../shared/courtyard-lamp-sequence.ts';
import type { GroundPose, GroundWorld } from '../shared/physics/world.ts';
import type { PlanetView } from '../shared/planets.ts';

/** The presence session has already checked the participant, visit, live puzzle and revision. */
export function advanceLampDuet(
  puzzle: LampPuzzle,
  previous: LampDuetProgress | null,
  actor: LampDuetRole,
  lampId: string | null,
  planet: PlanetView,
  world: GroundWorld,
  pose: GroundPose,
): { progress: LampDuetProgress; done: boolean } {
  const progress = previous ?? { puzzle: structuredClone(puzzle), step: 0 };
  const letter = progress.puzzle.sequence[progress.step];
  if (!letter || lampId === null) return { progress, done: !letter };

  const reject = (reason: NonNullable<LampDuetProgress['rejected']>['reason']) =>
    ({ progress: { ...progress, rejected: { role: actor, reason } }, done: false });
  if (lampDuetRole(letter) !== actor) return reject('wrong_player');

  const station = lampDuetStation(planet, world, pose, progress.puzzle);
  if (!station || station.lamp.id !== lampId) return reject('not_at_lamp');
  if (station.letter !== letter) return reject('wrong_lamp');

  const step = progress.step + 1;
  return { progress: { puzzle: progress.puzzle, step }, done: step === progress.puzzle.sequence.length };
}
