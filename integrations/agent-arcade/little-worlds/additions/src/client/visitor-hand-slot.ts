import * as T from 'three';
import type { VisitorLeafHands } from './visitor-leaf-pickup-contract.ts';

/** Both visitor props use the courier's existing torso-space parcel anchor. */
export function alignVisitorHandProp(mount: T.Object3D, root: T.Object3D, parcel: T.Object3D, inverse: T.Quaternion) {
  parcel.localToWorld(mount.position.set(0, .025, .07));
  root.worldToLocal(mount.position);
  root.getWorldQuaternion(inverse).invert();
  parcel.getWorldQuaternion(mount.quaternion).premultiply(inverse);
}

export class VisitorHandSlot implements VisitorLeafHands {
  private scope: string | null = null;
  private leaf: T.Object3D | null = null;
  private readonly mount = new T.Group();
  private readonly inverse = new T.Quaternion();

  constructor(private readonly root: T.Group, private readonly canUseHands: () => boolean) {
    this.mount.name = 'visitor-held-leaf';
    this.mount.visible = false;
    root.add(this.mount);
  }

  get holdingLeaf() { return this.leaf !== null; }
  leafForBouquet(scope: string) { return this.scope === scope ? this.leaf : null; }

  canHoldLeaf() { return !!this.scope && !this.leaf && this.canUseHands(); }

  tryHoldLeaf(model: T.Object3D) {
    if (!this.canHoldLeaf()) return false;
    this.leaf = model;
    this.mount.add(model);
    return true;
  }

  holdsLeaf(model: T.Object3D) { return this.leaf === model; }

  releaseLeaf(model: T.Object3D) {
    if (this.leaf === model) this.clear();
  }

  clear() {
    this.leaf?.removeFromParent();
    this.leaf = null;
    this.mount.visible = false;
  }

  frame(scope: string | null, higherPriority: boolean) {
    if (scope !== this.scope || higherPriority) this.clear();
    this.scope = scope;
  }

  attach(parcel: T.Object3D, visible: boolean) {
    this.mount.visible = visible && this.holdingLeaf;
    if (this.mount.visible) alignVisitorHandProp(this.mount, this.root, parcel, this.inverse);
  }
}
