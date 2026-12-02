import { courtyardRecommendation, recommendationKind, type CourtyardRecommendation } from '../shared/courtyard-recommendation.ts';
import type { PlanetView } from '../shared/planets.ts';
import type { GroundWorld } from '../shared/physics/world.ts';
import { canWalkTutorialConnector } from '../shared/tutorial-navigation.ts';

const checked = new WeakMap<GroundWorld, Map<string, boolean>>();

export function canPickLeafForBed(planet: PlanetView, world: GroundWorld, bed: CourtyardRecommendation): boolean {
  if (bed.kind !== 'bed' || planet.revision !== world.revision) return false;
  let beds = checked.get(world);
  if (!beds) checked.set(world, beds = new Map());
  const known = beds.get(bed.objectId);
  if (known !== undefined) return known;

  const reachable = planet.objects.some(object => {
    if (recommendationKind(object) !== 'golden-tree') return false;
    const tree = courtyardRecommendation(planet, world, object.id);
    if (!tree) return false;
    // The published bed route already validates walking forward. Walk the tree
    // route backwards only as far as a shared point on that paving.
    const points = tree.route.points;
    for (let i = points.length - 1; i >= 0; i--) {
      if (bed.route.points.some(p => p.every((v, axis) => v === points[i][axis]))) return true;
      if (i && !canWalkTutorialConnector(world, points[i], points[i - 1])) return false;
    }
    return false;
  });
  beds.set(bed.objectId, reachable);
  return reachable;
}
