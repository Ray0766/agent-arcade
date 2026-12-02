import type { GroundWorld } from '../shared/physics/world.ts';
import type { PlanetView } from '../shared/planets.ts';
import { courtyardRoutes, courtyardVisit } from '../shared/courtyard-arrival.ts';
import { cross, heading, unit, walk } from '../shared/planet-plan/sphere.ts';
import { canWalkTutorialConnector, routeToTutorialTarget, tutorialStationApproaches } from '../shared/tutorial-navigation.ts';
import { distance, type Vec3 } from '../shared/world.ts';

export function planResidentCourtyardWalk(world: GroundWorld, planet: PlanetView, start: Vec3) {
  const visit = courtyardVisit(planet, world);
  if (!visit || distance(start, visit.target.position, world.baseRadius) < 2) return null;
  const { target, landmark } = visit;
  const routes = courtyardRoutes(planet);
  const proofs = new Map<string, boolean>();
  const key = (a: Vec3, b: Vec3) => a.join(',') + '|' + b.join(',');
  const prove = (a: Vec3, b: Vec3) => {
    const result = canWalkTutorialConnector(world, a, b);
    proofs.set(key(a, b), result);
    return result;
  };
  for (let attempt = 0; attempt < 8; attempt++) {
    const route = routeToTutorialTarget({
      position: start, target, planetId: world.planetId, radius: world.baseRadius, homeRoutes: routes,
      stationApproaches: tutorialStationApproaches(planet), canConnect: prove, readProofCache: (a, b) => proofs.get(key(a, b)),
    });
    if (route.reason === 'checking') continue;
    if (!route.connected || route.points.length < 2) return null;
    const from = route.points[route.points.length - 2], end = target.position, entry = heading(end, from);
    const side = unit(cross(end, entry));
    // Give the visitor the guide's original standing spot and leave the lane open.
    for (const offset of [1.1, -1.1, 1.45, -1.45]) {
      const rest = walk(end, side, offset, world.baseRadius);
      if (landmark && distance(rest, landmark.position, world.baseRadius) < .75) continue;
      if (!canWalkTutorialConnector(world, end, rest) || !canWalkTutorialConnector(world, from, rest)) continue;
      return { points: [...route.points.slice(0, -1), rest], courtyard: end };
    }
    return null;
  }
  return null;
}
