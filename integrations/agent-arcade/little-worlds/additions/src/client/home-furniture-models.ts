import type { HomePottery } from '../shared/home.ts';
import * as T from 'three';
import type { HomeItemKind, HomeShelfStyle } from '../shared/home.ts';
import table from '../assets/kenney-furniture/tableRound.glb?url';
import chair from '../assets/kenney-furniture/chairCushion.glb?url';
import shelf from '../assets/kenney-furniture/bookcaseOpen.glb?url';
import books from '../assets/kenney-furniture/books.glb?url';
import box from '../assets/kenney-furniture/cardboardBoxClosed.glb?url';
import shelfPlant from '../assets/kenney-furniture/plantSmall2.glb?url';
import radio from '../assets/kenney-furniture/radio.glb?url';
import plant from '../assets/kenney-furniture/pottedPlant.glb?url';

type FurnitureModel = { url: string; size: [number, number, number]; turn?: number };

const models: Record<HomeItemKind, FurnitureModel> = {
  table: { url: table, size: [.60, .75, .60] },
  chair: { url: chair, size: [.40, .78, .40], turn: Math.PI },
  shelf: { url: shelf, size: [.68, 1.815, .33], turn: Math.PI },
  plant: { url: plant, size: [.44, .66, .44] },
};

export async function fitFurnitureModel(model: FurnitureModel) {
  const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
  const response = await fetch(model.url, { signal: AbortSignal.timeout(4000) });
  if (!response.ok) throw new Error('Room model could not be loaded');
  const { scene } = await new GLTFLoader().parseAsync(await response.arrayBuffer(), '');
  const oriented = new T.Group();
  oriented.add(scene);
  scene.rotation.y = model.turn ?? 0;
  const bounds = new T.Box3().setFromObject(oriented);
  const center = bounds.getCenter(new T.Vector3());
  const extent = bounds.getSize(new T.Vector3());
  if (!extent.toArray().every(value => Number.isFinite(value) && value > 0)) {
    throw new Error('Invalid room model dimensions');
  }
  const [width, height, depth] = model.size;
  const root = new T.Group();
  root.add(oriented);
  // Preserve the saved floor anchor and fit inside the existing hitbox.
  oriented.scale.set(width / extent.x, height / extent.y, depth / extent.z);
  oriented.position.set(-center.x * oriented.scale.x, -bounds.min.y * oriented.scale.y, -center.z * oriented.scale.z);
  return root;
}

type ShelfContents = Record<'default' | HomeShelfStyle, T.Group>;
type FurnitureTemplate = { root: T.Group; shelf: ShelfContents | null };

const greeneryJar = 'greenery-pottery';
const originalJarColor = '#6e9c88';
const glazeColors = { original: originalJarColor, celadon: '#a8bea4', terracotta: '#ba7052' } as const;

export function buildHomePottery(pottery?: HomePottery): T.Object3D {
  if (!pottery) {
    const profile = [[.07, 0], [.095, .08], [.09, .17], [.06, .215], [.065, .24], [0, .24]];
    return new T.Mesh(new T.LatheGeometry(profile.map(([radius, y]) => new T.Vector2(radius, y)), 12),
      new T.MeshStandardMaterial({ color: originalJarColor, roughness: .85 }));
  }

  const slider = (value: number) => Number.isFinite(value) ? T.MathUtils.clamp(value, 0, 1) : .5;
  const belly = slider(pottery.belly), mouth = slider(pottery.mouth);
  const radius = T.MathUtils.lerp(.073, .132, belly);
  const height = T.MathUtils.lerp(.36, .21, belly);
  const lip = T.MathUtils.lerp(.024, .076, mouth);
  const neck = lip * .83;
  const profile = [
    [0, 0], [radius * .58, 0], [radius * .68, .012],
    [radius * .94, height * .20], [radius, height * .36], [radius * .94, height * .53],
    [radius * .72 + neck * .20, height * .68], [neck, height * .83],
    [neck, height - .018], [lip, height - .012], [lip, height - .004],
    [lip - .004, height], [lip - .011, height - .003],
    [neck - .008, height - .020], [neck - .008, height * .81],
    [radius * .65, height * .60], [radius * .82, height * .36],
    [radius * .52, .023], [0, .023],
  ];
  const material = new T.MeshStandardMaterial({ color: glazeColors[pottery.glaze] ?? originalJarColor, roughness: .85 });
  material.userData.ownedResource = true;
  const jar = new T.Mesh(new T.LatheGeometry(profile.map(([r, y]) => new T.Vector2(r, y)), 24), material);
  jar.castShadow = jar.receiveShadow = true;
  return jar;
}

export function buildHomeGreeneryShelf(template: T.Group, pottery?: HomePottery): T.Group {
  const contents = template.clone(true);
  const oldJar = contents.getObjectByName(greeneryJar);
  if (pottery && oldJar?.parent) {
    const jar = buildHomePottery(pottery);
    jar.name = oldJar.name;
    jar.position.copy(oldJar.position);
    // Leave the mouth visible beside the front upright in the regular room view.
    jar.position.x += .072;
    jar.position.z -= .016;
    jar.quaternion.copy(oldJar.quaternion);
    jar.scale.copy(oldJar.scale);
    oldJar.parent.add(jar);
    oldJar.removeFromParent();
  }
  return contents;
}

async function makeShelfContents(): Promise<ShelfContents> {
  // The original GLB's three shelf surfaces are at y=.13, .37 and .61 of .88.
  const [lower, middle, upper] = [.13, .37, .61].map(y => y * models.shelf.size[1] / .88);
  const [bookStack, storageBox, pottedHerb, tabletopRadio, leafModel] = await Promise.all([
    fitFurnitureModel({ url: books, size: [.24, .17, .15], turn: Math.PI }),
    fitFurnitureModel({ url: box, size: [.21, .17, .17] }),
    fitFurnitureModel({ url: shelfPlant, size: [.14, .26, .14] }),
    fitFurnitureModel({ url: radio, size: [.23, .17, .12], turn: Math.PI }),
    fitFurnitureModel({ url: plant, size: [.28, .37, .2] }).catch(() => null),
  ]);
  const jar = buildHomePottery();
  jar.name = greeneryJar;
  const lowerBooks = bookStack.clone(true);
  storageBox.position.set(-.13, lower, -.035);
  lowerBooks.position.set(.10, lower, -.042);
  jar.position.set(-.15, middle, -.035);
  tabletopRadio.position.set(.10, middle, -.043);
  bookStack.position.set(-.125, upper, -.042);
  pottedHerb.position.set(.14, upper, -.035);
  const classic = new T.Group();
  classic.add(storageBox, lowerBooks, jar, tabletopRadio, bookStack, pottedHerb);

  const reading = new T.Group(), greenery = new T.Group();
  const put = (row: T.Group, model: T.Object3D, x: number, y: number, scale = 1, yaw = 0) => {
    const prop = model.clone(true);
    prop.position.set(x, y, -.036);
    prop.scale.multiplyScalar(scale);
    prop.rotation.y = yaw;
    row.add(prop);
  };

  // Turn the horizontal volumes into a row of spines, above two rows of stacks.
  const upright = new T.Group();
  const spines = bookStack.clone(true);
  spines.rotation.z = -Math.PI / 2;
  spines.position.set(-.085, .12, 0);
  upright.add(spines);
  for (const x of [-.19, 0, .19]) put(reading, upright, x, middle, .95);
  put(reading, bookStack, -.145, lower, 1.12);
  put(reading, bookStack, .145, lower, 1.05, Math.PI);
  put(reading, bookStack, -.14, upper, 1.1);
  put(reading, tabletopRadio, .14, upper, .92);

  // Let the leaves fill the mid and upper openings while small pots sit below.
  const broadLeaves = leafModel ?? pottedHerb;
  put(greenery, storageBox, -.135, lower);
  put(greenery, pottedHerb, .13, lower, 1.15);
  put(greenery, broadLeaves, -.135, middle);
  put(greenery, pottedHerb, .135, middle, 1.4, .45);
  put(greenery, broadLeaves, .125, upper, 1.05, -.75);
  put(greenery, jar, -.155, upper, .86);
  return { default: classic, reading, greenery };
}

const templates = new Map<HomeItemKind, Promise<FurnitureTemplate | null>>();

function loadModel(kind: HomeItemKind) {
  const cached = templates.get(kind);
  if (cached) return cached;
  const loading = (async () => {
    const root = await fitFurnitureModel(models[kind]);
    const shelf = kind === 'shelf' ? await makeShelfContents() : null;
    for (const group of [root, ...Object.values(shelf ?? {})]) group.traverse(node => {
      if (!(node instanceof T.Mesh)) return;
      node.castShadow = node.receiveShadow = true;
      node.geometry.userData.sharedResource = true;
      for (const material of Array.isArray(node.material) ? node.material : [node.material]) {
        material.userData.sharedResource = true;
      }
    });
    return { root, shelf };
  })().catch(() => {
    // A damaged or unavailable asset must not trap the player outside.
    templates.delete(kind);
    return null;
  });
  templates.set(kind, loading);
  return loading;
}

export async function loadHomeFurniture(kinds: Iterable<HomeItemKind>) {
  const entries = await Promise.all([...new Set(kinds)].map(async kind => [kind, await loadModel(kind)] as const));
  return new Map(entries);
}
