import { Mesh, MeshStandardMaterial, type Object3D } from 'three';
import { applyCel } from '../assets/claude-geometry/style/cel.ts';
import { VILLAGE } from '../assets/claude-geometry/style/look.ts';
import { applyMottle } from '../assets/claude-geometry/style/surface.ts';

const skinVariants = new WeakMap<MeshStandardMaterial, MeshStandardMaterial>();

function portraitSkin(source: MeshStandardMaterial) {
  let clone = skinVariants.get(source);
  if (clone) return clone;
  clone = source.clone();
  // Material.clone copies metadata, but not the installed shader hooks.
  delete clone.userData.cel;
  delete clone.userData.mottle;
  clone.customProgramCacheKey = () => 'close-courier-skin-v1';
  applyCel(clone, { shade:.25, mid:.58, midAt:.34, litAt:.64, soft:.21 });
  applyMottle(clone, VILLAGE.mottle!, 'object');
  skinVariants.set(source, clone);
  return clone;
}

/** Broaden the sun transition on the existing skin meshes, leaving lighting,
 * cast shadows, geometry and every shared exploration material intact. */
export function preparePortraitSkin(roots: readonly Object3D[]) {
  const swaps: {mesh: Mesh; material: MeshStandardMaterial}[] = [];
  for (const root of roots) {
    const head = root.getObjectByName('courier-head');
    const surface = head?.children[0];
    // The sample builds its main head sphere first. Its shared skin material
    // also identifies the jaw, nose and ears without recolouring hair or eyes.
    if (!(surface instanceof Mesh) || !(surface.material instanceof MeshStandardMaterial)) continue;
    const skin = surface.material, replacement = portraitSkin(skin);
    for (const child of head!.children) {
      if (child instanceof Mesh && child.material === skin) {
        swaps.push({mesh:child,material:skin});
        child.material = replacement;
      }
    }
  }
  return () => {
    for (const {mesh,material} of swaps) mesh.material = material;
  };
}
