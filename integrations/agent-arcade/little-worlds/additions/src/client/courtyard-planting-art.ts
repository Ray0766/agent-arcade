import { disposeObject3D } from '../assets/claude-geometry/core/dispose.ts';
import { libraryMaterials } from '../assets/claude-geometry/blueprint/parts/kit.ts';
import { STONE_BED } from '../assets/claude-geometry/blueprint/parts/home/bed.ts';
import { buildBlueprintModel } from '../shared/blueprint-model3d.ts';
import { createNellBedGrowth, type NellBedGrowth } from './nell-home-garden-art.ts';
import { worldMaterials } from './shared-assets.ts';
import { Mesh, MeshStandardMaterial, type Object3D } from 'three';
import { partTransform, pivotOf, type PartPlacement } from '../shared/blueprint-model.ts';
import { courtyardBedFlowers, type CourtyardBedPalette, type CourtyardPlanting } from '../shared/courtyard-plantings.ts';
import { courtyardFoliage, flowerFoliage } from './nature-art.ts';

import type { TownCameraCutaway } from './camera-cutaway.ts';
import { courtyardPetalMaterial } from './courtyard-petal-material.ts';

type BedPetal = { mesh: Mesh; original: MeshStandardMaterial; stock: MeshStandardMaterial; accent: boolean; petal: boolean };
const bedPetals = new WeakMap<Object3D, BedPetal[]>();

type BedCellArt = {stock:Object3D[]; anchor:Object3D; growth?:Object3D; key?:string};
const bedCells = new WeakMap<Object3D, Map<number,BedCellArt>>();

export function setNellBedGrowth(root:Object3D, cell:number, state:NellBedGrowth|null) {
  const art=bedCells.get(root)?.get(cell);
  if(!art)return;
  const key=state?state.color+':'+state.stage:undefined;
  if(key===art.key)return;
  if(art.growth)disposeObject3D(art.growth);
  art.key=key;
  art.growth=state?createNellBedGrowth(state):undefined;
  for(const stock of art.stock)stock.visible=!state;
  if(art.growth){
    art.growth.position.y=STONE_BED.soil;
    art.anchor.add(art.growth);
  }
}

export function setCourtyardBedPalette(
  root: Object3D, palette: CourtyardBedPalette = 'original', cutaway?: TownCameraCutaway,
) {
  const flowers = courtyardBedFlowers(palette);
  for (const { mesh, original, stock, accent, petal } of bedPetals.get(root) ?? []) {
    cutaway?.unregisterMesh(mesh);
    mesh.material = palette === 'original' ? original :
      petal ? courtyardPetalMaterial(accent ? flowers.accent : flowers.main, stock) : stock;
    cutaway?.registerMesh(mesh, { staticGeometry: true });
  }
}
export function addCourtyardPlantingArt(root: Object3D, kind: CourtyardPlanting, parts: readonly PartPlacement[], palette?: CourtyardBedPalette) {
  const leaves: BedPetal[] = [];
  const stock=kind==='bed'?flowerFoliage():[];
  const pivot = pivotOf(parts);
  const cells=new Map<number,BedCellArt>();
  for (const part of parts) {
    const { position: [x, y, z] } = partTransform(part, pivot);
    if (kind === 'golden-tree' && part.part === 'garden.tree') {
      const tree = courtyardFoliage('tree', true);
      tree.position.set(x, y, z);
      tree.scale.set(1.07, 2.12, 1);
      const crown = courtyardFoliage('bush', true);
      crown.position.set(x, y + 1.15, z);
      crown.scale.set(.60, .91, .46);
      root.add(tree, crown);
    }
    if (kind !== 'bed' || part.part !== 'garden.bed') continue;
    // Keep each cell's original stone and soil separate from its stock plants.
    // A planted cell can then change live without rebuilding the saved bed.
    const lib=worldMaterials(), base=buildBlueprintModel([part],lib,'medium',{pivot});
    const anchor=base.object.getObjectByName('part:'+part.n)!;
    const paletteMaterials=libraryMaterials(lib);
    const stockMaterials=new Set((['membrane','hazard','marking'] as const).map(key=>{
      const material=paletteMaterials.get(key);
      return lib.daylightIndoors?lib.indoor(material):material;
    }));
    const cell:BedCellArt={anchor,stock:base.object.children.filter(node=>node instanceof Mesh && stockMaterials.has(node.material as MeshStandardMaterial))};
    cells.set(part.n,cell);
    root.add(base.object);
    const clusters = [[-.19,.03,.13], [.17,.13,.34], [.18,-.17,.21], [-.13,-.18,.42], [.01,.15,.51]];
    clusters.forEach(([dx, dz, turn], index) => {
      const group = courtyardFoliage('flowers', (part.n + index) % 3 !== 0);
      group.children.forEach((mesh, i) => {
        if (mesh instanceof Mesh && mesh.material instanceof MeshStandardMaterial && stock[i]) {
          leaves.push({ mesh, original: mesh.material, stock: stock[i].material,
            accent: (index + part.n) % 3 === 0, petal: stock[i].texture === 'flowers' });
        }
      });
      group.position.set(x + dx, y + .26, z + dz);
      group.rotation.y = turn * Math.PI * 2;
      group.scale.set(.33, .25, .32);
      root.add(group);
      cell.stock.push(group);
    });
  }
  if(kind==='bed'){
    bedCells.set(root,cells);
    bedPetals.set(root,leaves);
    setCourtyardBedPalette(root,palette);
  }
}
