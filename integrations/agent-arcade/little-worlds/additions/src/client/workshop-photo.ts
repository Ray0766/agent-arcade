import * as T from 'three';
import { districtWorkshopWithEntryStep, reflectedBlueprint } from '../shared/district-layout.ts';
import type { PartPlacement } from '../shared/blueprint-model.ts';
import type { PlanetView } from '../shared/planets.ts';
import type { GroundPose, GroundWorld } from '../shared/physics/world.ts';
import { fromLocal } from '../shared/planet-plan/sphere.ts';
import { canWalkTutorialConnector } from '../shared/tutorial-navigation.ts';
import { distance } from '../shared/world.ts';
import type { PhotoCamera } from './photo-mode.ts';

export type WorkshopPhotoResult = 'correct' | 'off-frame' | 'obscured' | 'unavailable';
export type WorkshopPhotoCheck = (camera: PhotoCamera) => WorkshopPhotoResult;

const blueprint = districtWorkshopWithEntryStep();
const layouts = [blueprint, reflectedBlueprint(blueprint)].map(({ parts }) => ({
  fixtures: parts.filter(part => part.part === 'stair.straight' || part.part === 'sign.cup'),
  rails: parts.filter(part => part.part === 'rail.guard' && part.level === 1),
}));
const samePart = (a: PartPlacement, b: PartPlacement) =>
  a.part === b.part && a.x === b.x && a.z === b.z && a.level === b.level && a.rot === b.rot;

function findWorkshop(planet: PlanetView) {
  for (const object of planet.objects) {
    if (object.kind !== 'structure' || !object.blueprintHash) continue;
    const parts = planet.blueprints?.[object.blueprintHash];
    if (!parts) continue;
    const layout = layouts.find(({ fixtures }) => fixtures.every(known => parts.some(part => samePart(part, known))));
    if (!layout) continue;
    const rails = parts.filter(part => layout.rails.some(known => samePart(part, known)));
    if (rails.length >= 2) return { object, rails };
  }
  return null;
}

export function getWorkshopPhotoTargetId(planet: PlanetView) {
  return findWorkshop(planet)?.object.id ?? null;
}

export function hasWorkshopPhotoTarget(planet: PlanetView) {
  return getWorkshopPhotoTargetId(planet) !== null;
}

export function createWorkshopPhotoCheck(
  planet: PlanetView, world: GroundWorld, pose: GroundPose, getModel: (id: string) => T.Object3D | undefined,
): WorkshopPhotoCheck | null {
  const workshop = findWorkshop(planet);
  if (!workshop || world.planetId !== planet.id || !pose.grounded || world.blocked(pose) ||
      distance(pose.position, workshop.object.position, world.baseRadius) > 14) return null;
  const { object, rails } = workshop;
  const model = getModel(object.id);
  if (!model?.visible || !model.parent) return null;
  // The row is the real timber cap in village guardRail, rather than a bounding box around the house.
  const segments = rails.flatMap(part => {
    const anchor = model.getObjectByName('part:' + part.n);
    if (anchor?.userData.part !== part.part) return [];
    return [[-.38, 0, .38].map(x => anchor.localToWorld(new T.Vector3(x, 1.045, -.06)))];
  });
  if (segments.length < 2) return null;
  const ray = new T.Raycaster();
  const sightMeshes: T.Mesh[] = [];
  for (const placed of planet.objects) {
    const visibleModel = getModel(placed.id);
    visibleModel?.traverseVisible(node => {
      if (node instanceof T.Mesh && node.name !== 'ink-shell' &&
          (Array.isArray(node.material) ? node.material : [node.material]).some(material => material.visible))
        sightMeshes.push(node);
    });
  }
  const direction = new T.Vector3(), along = new T.Vector3();
  const unobstructed = (eye: T.Vector3, point: T.Vector3) => {
    direction.copy(point).sub(eye);
    const length = direction.length();
    for (let i = 1; i < 24; i++) {
      along.copy(eye).addScaledVector(direction, i / 24);
      const radius = along.length();
      if (radius < world.radius(along.normalize().toArray()) + .025) return false;
    }
    ray.set(eye, direction.normalize());
    // A hit on the cap itself is expected. Anything materially nearer hides the sample.
    ray.far = length - .13;
    return !ray.intersectObjects(sightMeshes, false).length;
  };
  const median = new T.Vector3();
  for (const group of segments) median.add(group[1]);
  median.divideScalar(segments.length);

  const evaluate: WorkshopPhotoCheck = camera => {
    if (!model.visible || !model.parent || getModel(object.id) !== model) return 'unavailable';
    const eye = camera.getWorldPosition(new T.Vector3());
    let framed = 0;
    const visible: T.Vector3[] = [];
    for (const segment of segments) {
      const samples = segment.map(point => ({ point, ndc: point.clone().project(camera) }))
        .filter(({ ndc }) => Math.abs(ndc.x) <= .94 && Math.abs(ndc.y) <= .88 && ndc.z >= -1 && ndc.z <= 1);
      if (samples.length < 2) continue;
      framed++;
      const clear = samples.filter(({ point }) => unobstructed(eye, point));
      if (clear.length >= 2) visible.push(...clear.map(({ ndc }) => ndc));
    }
    if (framed < 2) return 'off-frame';
    if (visible.length < 4) return 'obscured';
    const xs = visible.map(point => point.x);
    return Math.max(...xs) - Math.min(...xs) >= .14 ? 'correct' : 'off-frame';
  };

  const scout = new T.PerspectiveCamera(52, 4 / 3, .1, 70);
  const canSee = (position: GroundPose['position']) => {
    const sample = world.pose(position);
    if (!sample.grounded || world.blocked(sample)) return false;
    scout.up.set(...position);
    scout.position.copy(scout.up).multiplyScalar(sample.radius + 1.4);
    scout.lookAt(median);
    scout.updateMatrixWorld(true);
    return evaluate(scout) === 'correct';
  };
  // Only offer a task with a nearby clear, walkable stand. The scout never changes the live camera.
  if (!canSee(pose.position)) {
    const lookout = [3.5, 5.5, 7.5, 9.5].some(radius => Array.from({ length: 16 }, (_, i) => {
      const angle = i * Math.PI / 8;
      return fromLocal(object.position, [Math.cos(angle) * radius, Math.sin(angle) * radius], world.baseRadius);
    }).some(point => canSee(point) && canWalkTutorialConnector(world, pose.position, point)));
    if (!lookout) return null;
  }
  return evaluate;
}
