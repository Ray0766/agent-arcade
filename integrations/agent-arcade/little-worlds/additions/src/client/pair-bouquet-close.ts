import * as T from 'three';
import { disposeObject3D } from '../assets/claude-geometry/core/dispose.ts';
import type { GroundWorld } from '../shared/physics/world.ts';
import { frameBouquetClose, type BouquetClosePose } from './bouquet-close-view.ts';
import { makeBouquet } from './bouquet-model.ts';
import { alignVisitorHandProp } from './visitor-hand-slot.ts';

type Arrangement = Parameters<typeof makeBouquet>[0];

/** Local fitting model. The shared arrangement and held prop stay in their own flows. */
export class PairBouquetClose {
  private readonly mount = new T.Group();
  private readonly inverse = new T.Quaternion();
  private model?: T.Group;
  private signature = '';
  private shot?: { world: GroundWorld; aspect: number; value: BouquetClosePose | null };

  constructor(private readonly root: T.Group) {
    this.mount.name = 'pair-bouquet-preview';
    this.mount.visible = false;
    root.add(this.mount);
  }

  frame(flowers: Arrangement | undefined, parcel: T.Object3D) {
    const signature = flowers ? flowers.main + '/' + flowers.accent : '';
    if (signature !== this.signature) {
      if (this.model) disposeObject3D(this.model);
      this.model = flowers ? makeBouquet(flowers) : undefined;
      if (this.model) this.mount.add(this.model);
      this.signature = signature;
    }
    this.mount.visible = !!flowers;
    if (flowers) alignVisitorHandProp(this.mount, this.root, parcel, this.inverse);
    else this.shot = undefined;
  }

  pose(world: GroundWorld, aspect: number, head: T.Vector3, up: T.Vector3, facing: T.Vector3,
    probe: (start: T.Vector3, end: T.Vector3) => number) {
    if (this.shot?.world !== world || this.shot.aspect !== aspect) {
      const centre = this.mount.localToWorld(new T.Vector3(0, .30, 0));
      this.shot = { world, aspect, value: frameBouquetClose(head, centre, up, facing, aspect, probe) };
    }
    return this.shot.value;
  }
}
