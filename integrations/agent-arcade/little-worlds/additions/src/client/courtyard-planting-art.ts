import { BufferGeometry, Color, Float32BufferAttribute, Mesh, MeshStandardMaterial, type Object3D } from 'three';
import { applyArtMaterial, ART_PALETTE } from './art-profile.ts';
import { partTransform, pivotOf, type PartPlacement } from '../shared/blueprint-model.ts';
import type { CourtyardPlanting } from '../shared/courtyard-plantings.ts';
import { courtyardFoliage } from './nature-art.ts';

const ROOT_SKIRT_DEPTH = .10;

// The stock deck still seats the object. Only camouflage it when its small
// grade difference can be tucked into the ground without hiding a visible step.
export function courtyardTreeFooting(parts: readonly PartPlacement[], foundationDepth: number) {
  if (parts.length !== 2 || foundationDepth > ROOT_SKIRT_DEPTH - .02) return;
  const tree = parts.find(part => part.part === 'garden.tree' && part.level === 0);
  return tree && parts.find(part => part.part === 'floor.deck' && part.level === 0 && part.x === tree.x && part.z === tree.z);
}

function addTreeFooting(root: Object3D, [x, y, z]: readonly number[]) {
  const edges = [.46, .43, .47, .40, .44, .46, .42, .47, .45, .40, .47, .44];
  const earth = new Color(ART_PALETTE.boards).lerp(new Color(ART_PALETTE.leafDark), .21);
  const moss = new Color(ART_PALETTE.leaf).lerp(new Color(ART_PALETTE.sage), .32);
  const vertices = [0, 0, 0], colours = earth.toArray(), faces: number[] = [];
  edges.forEach((radius, index) => {
    const angle = index * Math.PI * 2 / edges.length;
    const dx = Math.cos(angle) * radius, dz = Math.sin(angle) * radius;
    const patch = earth.clone().lerp(moss, index % 3 === 0 ? .34 : .14);
    vertices.push(dx * .73, 0, dz * .73, dx, -ROOT_SKIRT_DEPTH, dz);
    colours.push(...patch.toArray(), ...moss.toArray());
    const inner = 1 + 2 * index, outer = inner + 1;
    const next = 1 + 2 * ((index + 1) % edges.length);
    faces.push(0, next, inner, inner, next, outer, outer, next, next + 1);
  });
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(vertices, 3));
  geometry.setAttribute('color', new Float32BufferAttribute(colours, 3));
  geometry.setIndex(faces);
  geometry.computeVertexNormals();
  const ground = new Mesh(geometry, applyArtMaterial(new MeshStandardMaterial({ vertexColors: true, roughness: 1 })));
  ground.name = 'golden-tree-footing';
  ground.position.set(x, y, z);
  ground.receiveShadow = true;
  root.add(ground);

  for (const [dx, dz, scale, angle] of [[-.20, -.14, .19, .18], [.17, .16, .15, 2.05]]) {
    const tuft = courtyardFoliage('bush', false);
    tuft.position.set(x + dx, y - .015, z + dz);
    tuft.scale.set(scale, scale * .66, scale);
    tuft.rotation.y = angle;
    root.add(tuft);
  }
}

export function addCourtyardPlantingArt(
  root: Object3D, kind: CourtyardPlanting, parts: readonly PartPlacement[], footing?: PartPlacement,
) {
  const pivot = pivotOf(parts);
  if (footing) addTreeFooting(root, partTransform(footing, pivot).position);
  for (const part of parts) {
    const { position: [x, y, z] } = partTransform(part, pivot);
    if (kind === 'golden-tree' && part.part === 'garden.tree') {
      const tree = courtyardFoliage('tree', true);
      tree.position.set(x, y, z);
      tree.scale.set(1.07, 2.12, 1);
      const crown = courtyardFoliage('bush', true);
      crown.position.set(x, y + 1.15, z);
      // Fit the wider shrub within the original crown's height and footprint.
      crown.scale.set(.50, .93, .41);
      root.add(tree, crown);
    }
    if (kind !== 'bed' || part.part !== 'garden.bed') continue;
    const clusters = [[-.19,.03,.13], [.17,.13,.34], [.18,-.17,.21], [-.13,-.18,.42], [.01,.15,.51]];
    clusters.forEach(([dx, dz, turn], index) => {
      const group = courtyardFoliage('flowers', (part.n + index) % 3 !== 0);
      group.position.set(x + dx, y + .26, z + dz);
      group.rotation.y = turn * Math.PI * 2;
      group.scale.set(.33, .25, .32);
      root.add(group);
    });
  }
}
