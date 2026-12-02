import { Quaternion, Vector3 } from 'three';
import { placedTransform } from '../assets/claude-geometry/blueprint/placement.ts';
import { partTransform, pivotOf } from './blueprint-model.ts';
import { structureFit } from './blueprints.ts';
import { courtyardRoutes, courtyardVisit } from './courtyard-arrival.ts';
import { courtyardPlanting } from './courtyard-plantings.ts';
import type { HomeSurfaceRoute } from './home-layout.ts';
import type { PlanetView, PlacedObject } from './planets.ts';
import type { GroundWorld } from './physics/world.ts';
import { arc, fromLocal } from './planet-plan/sphere.ts';
import { canWalkTutorialConnector, projectTutorialRoute, TUTORIAL_NAVIGATION_BUDGET, walkableTutorialConnection } from './tutorial-navigation.ts';
import { fieldOf } from './terrain.ts';
import type { Vec3 } from './world.ts';

export type RecommendationKind = 'bed' | 'golden-tree';
export interface CourtyardRecommendation {
  objectId: string;
  kind: RecommendationKind;
  route: HomeSurfaceRoute;
}

export function recommendationKind(object: PlacedObject): RecommendationKind | undefined {
  const kind = object.kind === 'structure' ? courtyardPlanting(object.blueprintHash) : undefined;
  if (kind === 'bed' || kind === 'golden-tree') return kind;
}

const checks = new WeakMap<GroundWorld, Map<string, CourtyardRecommendation | null>>();
export function courtyardRecommendation(planet: PlanetView, world: GroundWorld, objectId: string) {
  const object = planet.objects.find(item => item.id === objectId);
  const kind = object && recommendationKind(object);
  if (!object || !kind || !object.blueprintHash) return null;
  let cached = checks.get(world);
  if (!cached) checks.set(world, cached = new Map());
  const known = cached.get(objectId);
  if (known !== undefined) return known;
  const result = plan(planet, world, object, kind, object.blueprintHash);
  cached.set(objectId, result);
  return result;
}

function plan(planet: PlanetView, world: GroundWorld, object: PlacedObject, kind: RecommendationKind, hash: string): CourtyardRecommendation | null {
  if (!courtyardVisit({ ...planet, mine: false }, world)?.landmark) return null;
  const stands = recommendationStands(planet, world, object, kind, hash);
  const radius = world.baseRadius;
  const lanes = courtyardRoutes(planet);
  const availableSegments = TUTORIAL_NAVIGATION_BUDGET.homeSegments - lanes.reduce((sum, lane) => sum + lane.points.length - 1, 0);
  if (availableSegments < 1) return null;
  const candidates = stands.flatMap(position => lanes.flatMap(lane => {
    const projection = projectTutorialRoute(lane.points, position, radius);
    return projection && projection.distance <= 8 ? [{ position, lane, projection }] : [];
  }));
  candidates.sort((a, b) => a.projection.distance - b.projection.distance);
  const segments = new Map<string, boolean>();
  function connect(from: Vec3, to: Vec3) {
    const key = from.join(',') + '|' + to.join(',');
    const proven = segments.get(key);
    if (proven !== undefined) return proven;
    const safe = canWalkTutorialConnector(world, from, to);
    segments.set(key, safe);
    return safe;
  }
  // Prefer a short, proven connection to current public paving. No static
  // destination survives removal, layout changes or a blocked approach.
  for (const allowBend of [false, true]) {
    for (const { position, lane, projection } of candidates.slice(0, allowBend ? 10 : 32)) {
      const prefix = [...lane.points.slice(0, projection.segment + 1), projection.point];
      if (!prefix.every((point, i) => !i || connect(prefix[i - 1], point))) continue;
      const last = allowBend ? walkableTutorialConnection(world, projection.point, position, []) :
        connect(projection.point, position) ? [projection.point, position] : null;
      if (!last) continue;
      const points = [...prefix, ...last.slice(1)].filter((point, i, all) => !i || arc(point, all[i - 1], radius) > .012);
      if (points.length >= 2 && points.length - 1 <= availableSegments) return { objectId: object.id, kind, route: { id: 'courtyard-recommendation', width: .8, points } };
    }
  }
  return null;
}

export function recommendationStands(planet: PlanetView, world: GroundWorld, object: PlacedObject, kind: RecommendationKind, hash: string, paving=false): Vec3[] {
  const parts = planet.blueprints?.[hash];
  const field = fieldOf(planet.environment, world.baseRadius);
  if (!parts?.length) return [];
  const transform = placedTransform({ dir: object.position, yaw: object.rotation }, structureFit(parts, object.position, object.rotation, field));
  const origin = new Vector3(...transform.position), rotation = new Quaternion(...transform.quaternion);
  const radius = world.baseRadius, pivot = pivotOf(parts);
  const anchorKind = kind === 'bed' ? 'garden.bed' : 'garden.tree';
  const stands: Vec3[] = [];
  for (const part of parts) {
    if (part.part !== anchorKind) continue;
    const anchor = new Vector3(...partTransform(part, pivot).position);
    anchor.y += kind === 'bed' ? .58 : 1.15;
    const point = anchor.applyQuaternion(rotation).add(origin), normal = point.clone().normalize();
    const angles = paving ? 24 : 12;
    for (const offset of (paving ? [1.28, 1.52, 1.7] : [1.28, 1.52])) for (let i = 0; i < angles; i++) {
      const angle = i * Math.PI * 2 / angles;
      const position = fromLocal(normal.toArray(), [Math.cos(angle) * offset, Math.sin(angle) * offset], radius);
      const pose = world.pose(position);
      if (world.blocked(pose)) continue;
      const eye = new Vector3(...position).multiplyScalar(pose.radius + .92);
      const aim = kind === 'bed' ? point : point.clone().addScaledVector(eye.clone().projectOnPlane(normal).normalize(), .56);
      if (world.cameraDistance(eye, aim, .04) + .055 >= eye.distanceTo(aim)) stands.push(position);
    }
  }
  return stands;
}
