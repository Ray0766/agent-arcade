import { MathUtils, Vector3, type Object3D } from 'three';
import type { BenchSeat } from './bench-rest.ts';
import { SEATED_PHOTO_HEAD_TURN, type SeatedPhotoSubjects } from './group-photo-framing.ts';

export interface PlayerBenchPhotoActor {
  root: Object3D;
  model: Object3D;
  seat: BenchSeat;
}

type BenchActors = readonly [PlayerBenchPhotoActor, PlayerBenchPhotoActor];
const courierHead = 'courier-head';

/** Measure the current seated rigs. The invitation and live bench checks stay with the caller. */
export function playerBenchPhotoSubjects(actors: BenchActors): SeatedPhotoSubjects | null {
  const [visitor, owner] = actors;
  if (visitor.root === owner.root || visitor.model === owner.model) return null;
  const firstHead = visitor.root.getObjectByName(courierHead);
  const secondHead = owner.root.getObjectByName(courierHead);
  if (!firstHead || !secondHead || actors.some(({root, seat}) => root.getWorldPosition(new Vector3()).distanceTo(seat.position) > .09)) return null;
  const front = (actor: PlayerBenchPhotoActor) => new Vector3(0, 0, 1).applyQuaternion(actor.seat.rotation);

  return {
    heads: [firstHead.localToWorld(new Vector3(0, 0, .17)), secondHead.localToWorld(new Vector3(0, 0, .17))],
    facing: [front(visitor), front(owner)],
    benches: actors.flatMap(({model}) => [-.58, .58].flatMap(x => [.09, .44].flatMap(y =>
      [-.18, .18].map(z => model.localToWorld(new Vector3(x, y, z)))))),
    knees: actors.flatMap(({root}) => [-.102, .102].map(x =>
      // The settled Courier hips are .65 m above the rig and the thighs extend .25 m forward.
      root.localToWorld(new Vector3(x, .65, .25)))),
  };
}

/** Give the seated pair a bounded glance for one render, leaving the live seat poses alone. */
export function glancePlayerBenchPhotoHeads(actors: BenchActors, eye: Vector3): () => void {
  const originals = actors.flatMap(({root}) => {
    const head = root.getObjectByName(courierHead);
    if (!head?.parent) return [];
    const rotation = head.quaternion.clone();
    const toward = head.parent.worldToLocal(eye.clone()).sub(head.position);
    head.rotation.y = MathUtils.clamp(Math.atan2(toward.x, toward.z), -SEATED_PHOTO_HEAD_TURN, SEATED_PHOTO_HEAD_TURN);
    return [{head, rotation}];
  });
  return () => {
    for (const {head, rotation} of originals.splice(0)) head.quaternion.copy(rotation);
  };
}
