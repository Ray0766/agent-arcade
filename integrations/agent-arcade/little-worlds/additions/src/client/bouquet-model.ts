import * as T from 'three';
import type { HeldBouquet } from '../shared/bouquet-handoff.ts';
import type { CourtyardFlower as Flower } from '../shared/courtyard-plantings.ts';
import { disposeObject3D } from '../assets/claude-geometry/core/dispose.ts';
import { flowerFoliage, goldenTreeLeaf } from './nature-art.ts';
import { courtyardPetalMaterial } from './courtyard-petal-material.ts';
import { alignVisitorHandProp } from './visitor-hand-slot.ts';
type Arrangement = Pick<HeldBouquet, 'main' | 'accent'>;

export function makeBouquet({ main, accent }: Arrangement, wrapped = true, goldenLeaf = false) {
  const root = new T.Group();
  if (wrapped) {
    const paper = new T.Mesh(new T.CylinderGeometry(.19, .034, .30, 8, 1, true),
      new T.MeshStandardMaterial({ color: '#f1d9a9', side: T.DoubleSide, roughness: .93 }));
    paper.position.y = -.045;
    root.add(paper);
    const tie = new T.Mesh(new T.CylinderGeometry(.087, .081, .027, 8),
      new T.MeshStandardMaterial({ color: '#718164', roughness: .8 }));
    tie.position.y = -.091;
    root.add(tie);
  }
  const tuck = (flower: Flower, x: number, y: number, z: number, width: number, height: number, tilt: number) => {
    const spray = new T.Group();
    for (const { geometry, material, texture } of flowerFoliage())
      spray.add(new T.Mesh(geometry, texture === 'flowers' ? courtyardPetalMaterial(flower, material) : material));
    spray.position.set(x, y, z);
    spray.scale.set(width, height, width);
    spray.rotation.set(.15, x < 0 ? .28 : -.24, tilt);
    root.add(spray);
  };
  tuck(main, 0, .055, .005, .34, .44, -.04);
  tuck(main, -.072, .065, -.028, .25, .36, .12);
  tuck(accent, .144, .040, .034, .26, .31, -.32);
  tuck(accent, -.144, .031, .09, .25, .30, .32);
  if (goldenLeaf) {
    // Let the leaf fan out from the lip of the paper or vase. Keeping its
    // silhouette outside the flower heads also makes gold-on-gold legible.
    const { leaf } = goldenTreeLeaf();
    leaf.name = 'bouquet-golden-leaf';
    leaf.position.set(-.235, .235, .045);
    leaf.rotation.set(-.18, -.25, .94);
    leaf.scale.setScalar(.70);
    root.add(leaf);
  }
  if (wrapped) root.rotation.z = -.10;
  return root;
}

export class BouquetHandModel {
  private flowers?: HeldBouquet;
  private mesh?: T.Group;
  private inverse = new T.Quaternion();

  frame(root: T.Group, parcel: T.Object3D, flowers?: HeldBouquet) {
    if (this.flowers?.id !== flowers?.id || this.flowers?.main !== flowers?.main ||
        this.flowers?.accent !== flowers?.accent || this.flowers?.goldenLeaf !== flowers?.goldenLeaf) {
      this.clear();
      if (flowers) {
        this.flowers = flowers;
        this.mesh = makeBouquet(flowers, true, flowers.goldenLeaf === true);
        root.add(this.mesh);
      }
    }
    if (this.mesh) alignVisitorHandProp(this.mesh, root, parcel, this.inverse);
  }

  get renderedId() { return this.mesh?.parent && this.mesh.visible ? this.flowers?.id : undefined; }
  get renderedGoldenLeaf() { return !!this.renderedId && !!this.mesh?.getObjectByName('bouquet-golden-leaf'); }

  clear() {
    if (this.mesh) disposeObject3D(this.mesh);
    this.mesh = undefined;
    this.flowers = undefined;
  }
}
