import { courtyardVisit } from '../shared/courtyard-arrival.ts';
import type { GroundWorld } from '../shared/physics/world.ts';
import type { Universe } from '../shared/planets.ts';

/** Resolve the same public arrival and physical sign as the approved visitor guide. */
export function ownerCourtyardGuide(universe: Universe, world: GroundWorld) {
  const { currentPlanet: planet, player, ownedPlanetId } = universe;
  if (!planet.mine || ownedPlanetId !== planet.id || player.planetId !== planet.id ||
      player.flight.mode !== 'ground' || player.location?.kind === 'interior') return null;

  // This reuses layout geometry only. Visitor access stays with its existing guide gate.
  const visit = courtyardVisit({ ...planet, mine: false }, world);
  return visit?.landmark ? { target: visit.target, landmark: visit.landmark.position } : null;
}
