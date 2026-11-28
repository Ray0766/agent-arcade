import type { Object3D } from 'three';
import type { GroundWorld } from '../shared/physics/world.ts';
import type { BenchSeat } from '../shared/bench-seat.ts';
export { benchSeat, type BenchSeat } from '../shared/bench-seat.ts';

export interface SeatedBenchCompanion {
  residentId: string;
  name: string;
  benchId: string;
  model: Object3D;
  seat: BenchSeat;
}

/** Seats are on different meshes with room and a clear sightline between seated bodies. */
export function adjacentBenchSeats(id: string, seat: BenchSeat, otherId: string, otherSeat: BenchSeat,
  world: Pick<GroundWorld, 'cameraDistance'>) {
  if (id === otherId) return false;
  const other = otherSeat.position;
  const spacing = seat.position.distanceTo(other);
  if (spacing < 1.25 || spacing >= 3.05 || Math.abs(seat.position.length() - other.length()) > .4) return false;
  const from = seat.position.clone().addScaledVector(seat.position.clone().normalize(), .96);
  const to = other.clone().addScaledVector(other.clone().normalize(), .96);
  return world.cameraDistance(from, to, .06) + .05 >= from.distanceTo(to);
}

export function adjacentBenchCompanion(benchId: string, seat: BenchSeat, companions: readonly SeatedBenchCompanion[],
  world: Pick<GroundWorld, 'cameraDistance'>): SeatedBenchCompanion | undefined {
  let nearest: SeatedBenchCompanion | undefined;
  let best = 3.05;
  for (const companion of companions) {
    const spacing = seat.position.distanceTo(companion.seat.position);
    if (spacing >= best || !adjacentBenchSeats(benchId, seat, companion.benchId, companion.seat, world)) continue;
    nearest = companion;
    best = spacing;
  }
  return nearest;
}
