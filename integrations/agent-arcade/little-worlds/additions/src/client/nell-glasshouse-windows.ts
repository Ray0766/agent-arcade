import { SphereGeometry, BoxGeometry, BufferGeometry, Group, Mesh, Uint16BufferAttribute } from 'three';
import type { Material } from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { libraryMaterials } from '../assets/claude-geometry/blueprint/parts/kit.ts';
import type { KitMaterial } from '../assets/claude-geometry/blueprint/parts/kit.ts';
import type { StyleLibrary } from '../assets/claude-geometry/style/materials.ts';
import type { PartPlacement } from '../shared/blueprint-model.ts';
import { CAMERA_PART_ATTRIBUTE } from './camera-blueprint-model.ts';
import { partTransform, pivotOf } from '../shared/blueprint-model.ts';

export function addNellGlasshouseWindows(parent: Group, parts: readonly PartPlacement[], lib: StyleLibrary, cameraSlots?: ReadonlyMap<number,number>) {
  const pivot = pivotOf(parts), palette = libraryMaterials(lib);
  const batches = new Map<Material, BufferGeometry[]>();
  function addPart(geometry: BufferGeometry, material: Material, host: PartPlacement) {
    const transform = partTransform(host, pivot);
    geometry.rotateY(transform.yaw).translate(...transform.position);
    if (cameraSlots) geometry.setAttribute(CAMERA_PART_ATTRIBUTE, new Uint16BufferAttribute(
      new Uint16Array(geometry.getAttribute('position').count).fill(cameraSlots.get(host.n) ?? 0), 1));
    const batch = batches.get(material) ?? [];
    batch.push(geometry);
    batches.set(material, batch);
  }
  // Only the public glasshouse gets planted glazing. Dress its existing
  // street-facing windows around the entrance without changing the doorway.
  const door = parts.find(p => p.part === 'wall.door.hooded');
  const frontWindows = parts.filter(p => door && p.part === 'wall.window' &&
    (p.rot === door.rot || p.rot % 2 !== door.rot % 2));
  for (const host of frontWindows) {
    const pane = (slot: KitMaterial, w: number, h: number, d: number, x: number, y: number, z: number) =>
      addPart(new BoxGeometry(w,h,d).translate(x,y,z),palette.get(slot),host);
    // Sage edging and a sloped glass light over the nursery shelf.
    pane('leaf',.96,.10,.19,0,.72,.14);
    pane('leaf',.96,.07,.14,0,1.76,.13);
    for (const x of [-.44,0,.44]) pane('leaf',.05,1.02,.07,x,1.24,.20);
    pane('skinInner',.86,.98,.025,0,1.24,.14);
    pane('glass',.84,.95,.025,0,1.24,.17);
    addPart(new BoxGeometry(.96,.045,.33).rotateX(.37).translate(0,1.82,.17),palette.get('leaf'),host);
    for (const x of [-.22,.22]) {
      pane('tread',.23,.13,.14,x,.84,.18);
      pane('membrane',.028,.43,.03,x,1.10,.215);
      for (const side of [-1,1]) {
        const leaf = new SphereGeometry(1,6,4).scale(.075,.16,.025).rotateZ(-side*.70);
        addPart(leaf.translate(x+side*.075,1.11+side*.07,.225),palette.get('membrane'),host);
      }
    }
  }
  for (const [material, batch] of batches) {
    const geometry = mergeGeometries(batch, false);
    for (const part of batch) part.dispose();
    if (!geometry) throw new Error('Unable to batch town exterior mesh.');
    const mesh = new Mesh(geometry, material);
    mesh.name = 'nell-glasshouse-windows';
    mesh.receiveShadow = true;
    parent.add(mesh);
  }
}
