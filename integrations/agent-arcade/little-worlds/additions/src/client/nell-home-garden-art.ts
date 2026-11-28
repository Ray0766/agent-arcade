import { CylinderGeometry, Group, Mesh, MeshStandardMaterial, Quaternion, type Object3D } from 'three';
import { disposeObject3D } from '../assets/claude-geometry/core/dispose.ts';
import type { NellFlower } from '../shared/nell-seedlings.ts';
import { applyArtMaterial } from './art-profile.ts';
import { makeBouquet } from './bouquet-model.ts';
import { courtyardPetalMaterial } from './courtyard-petal-material.ts';
import { flowerFoliage } from './nature-art.ts';
import { alignVisitorHandProp } from './visitor-prop-anchor.ts';

export interface NellBedGrowth {
  color: NellFlower;
  stage: 'sprout' | 'bloom' | 'root';
}

function foliage(color: NellFlower, blooming: boolean) {
  const group=new Group();
  for (const {geometry,material,texture} of flowerFoliage()) {
    const petal=texture==='flowers';
    if (petal&&!blooming) continue;
    const mesh=new Mesh(geometry,petal?courtyardPetalMaterial(color,material):material);
    mesh.castShadow=true;
    mesh.receiveShadow=true;
    group.add(mesh);
  }
  return group;
}

function stem(length: number, clipped = false) {
  const section=new Mesh(new CylinderGeometry(.024,.030,length,5),
    applyArtMaterial(new MeshStandardMaterial({color:clipped?'#bcb686':'#557743',roughness:.95})));
  section.position.y=length/2;
  return section;
}

export function createNellBedGrowth({color,stage}:NellBedGrowth) {
  const plant=new Group();
  plant.name='nell-bed-'+stage;
  if(stage==='bloom'){
    const shoot=makeBouquet({main:color,accent:color});
    shoot.scale.set(1,1.33,1);
    plant.add(shoot);
  }else{
    const leaves=foliage(color,false);
    if(stage==='sprout'){
      leaves.scale.set(.48,.45,.43);
    }else{
      leaves.scale.set(.55,.22,.48);
      plant.add(stem(.18,true));
    }
    plant.add(leaves);
  }
  return plant;
}

export function createNellCutSprig(color:NellFlower) {
  const branch=new Group(), floweringTip=foliage(color,true);
  floweringTip.scale.set(.27,.40,.28);
  floweringTip.position.y=.16;
  branch.add(stem(.29),floweringTip);
  branch.rotation.z=-.35;
  return branch;
}

/** Uses the same torso-space mount and arm pose as the existing held bouquet. */
export class NellCutSprig {
  private readonly mount=new Group();
  private readonly inverse=new Quaternion();
  private color:NellFlower|null=null;
  private model?:Group;

  constructor(private readonly root:Group) {
    this.mount.name='nell-cut-sprig';
    this.mount.visible=false;
    root.add(this.mount);
  }

  frame(parcel:Object3D,color:NellFlower|null) {
    if(color!==this.color){
      this.clear();
      this.color=color;
      if(color){
        this.model=createNellCutSprig(color);
        this.mount.add(this.model);
      }
    }
    this.mount.visible=!!this.model;
    if(this.model)alignVisitorHandProp(this.mount,this.root,parcel,this.inverse);
  }

  clear() {
    if(this.model)disposeObject3D(this.model);
    this.model=undefined;
    this.color=null;
    this.mount.visible=false;
  }
}
