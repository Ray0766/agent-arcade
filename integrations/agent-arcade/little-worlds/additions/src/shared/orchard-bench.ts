import { Object3D, Quaternion, Vector3 } from 'three';
import { placedTransform } from '../assets/claude-geometry/blueprint/placement.ts';
import { benchSeat, type BenchSeat } from './bench-seat.ts';
import { partTransform, pivotOf, type PartPlacement } from './blueprint-model.ts';
import { structureFit } from './blueprints.ts';
import type { GroundPose, GroundWorld } from './physics/world.ts';
import type { PlacedObject, PlanetView } from './planets.ts';

type Anchor = { part: number; anchor: Object3D };
type Match = Anchor & { seat: BenchSeat };
const anchorsByWorld = new WeakMap<GroundWorld, Map<string, Anchor[]>>();
const up = new Vector3(0, 1, 0);

function orchardAnchors(object: PlacedObject, parts: PartPlacement[], world: GroundWorld) {
  let cached = anchorsByWorld.get(world);
  if (!cached) anchorsByWorld.set(world, cached = new Map());
  const existing = cached.get(object.id);
  if (existing) return existing;
  const anchors: Anchor[] = [];
  if (parts.some(p => p.part === 'garden.tree') && parts.some(p => p.part === 'garden.bed')) {
    const benches = parts.filter(p => p.part === 'furniture.bench' && parts.some(tile =>
      tile.part === 'street.paving' && tile.x === p.x && tile.z === p.z && tile.level === p.level));
    if (benches.length) {
      const pivot = pivotOf(parts);
      const fit = structureFit(parts, object.position, object.rotation, world.field);
      const root = placedTransform({dir:object.position, yaw:object.rotation}, fit);
      const orientation = new Quaternion().fromArray(root.quaternion);
      for (const p of benches) {
        const local = partTransform(p, pivot);
        const anchor = new Object3D();
        anchor.position.fromArray(local.position).applyQuaternion(orientation).add(new Vector3(...root.position));
        anchor.quaternion.copy(orientation).multiply(new Quaternion().setFromAxisAngle(up, local.yaw));
        anchor.updateMatrixWorld();
        anchors.push({part:p.n, anchor});
      }
    }
  }
  cached.set(object.id, anchors);
  return anchors;
}

/** Seat geometry only. The caller owns visit permission, occupancy and the loaded scene identity. */
export function orchardBenchSeats(planet: PlanetView, object: PlacedObject, world: GroundWorld,
  feet: Pick<GroundPose,'position'|'radius'>, part?: number): Match[] {
  if (world.planetId !== planet.id || world.revision !== planet.revision || !planet.claimed || planet.kind !== 'garden' ||
      object.kind !== 'structure' || !object.blueprintHash || object.id === planet.homeManifest?.homeBuildingId) return [];
  const original = planet.homeManifest?.objects.find(o => o.id === object.id);
  const current = planet.objects.find(o => o.id === object.id);
  const parts = planet.blueprints?.[object.blueprintHash];
  if (!original || original.blueprintHash !== object.blueprintHash || !current || current.version !== object.version ||
      current.blueprintHash !== object.blueprintHash || !parts || !Number.isFinite(feet.radius)) return [];
  const matches: Match[] = [];
  for (const entry of orchardAnchors(current, parts, world)) {
    if (part !== undefined && entry.part !== part) continue;
    const {anchor} = entry;
    const seat = benchSeat(anchor, feet, world, .65, .44);
    if (!seat) continue;
    const pose = {...feet, grounded:true, verticalSpeed:0};
    if (world.blocked(pose) || Math.abs(world.support(feet.position, feet.radius + .08).radius - feet.radius) > .09) continue;
    // Check the space occupied by the seated torso and forward knees, above the wooden boards.
    const chest = anchor.localToWorld(new Vector3(0, .95, 0));
    const side = Math.sign(anchor.worldToLocal(new Vector3(...feet.position).multiplyScalar(feet.radius)).z);
    const clear = (to: Vector3, padding: number) => world.cameraDistance(chest, to, padding) + .025 >= chest.distanceTo(to);
    if (!clear(anchor.localToWorld(new Vector3(0, 1.38, 0)), .15) ||
        !clear(anchor.localToWorld(new Vector3(0, .62, .38 * side)), .1)) continue;
    matches.push({...entry, seat});
  }
  return matches.sort((a,b) => a.seat.distance - b.seat.distance || a.part - b.part);
}
