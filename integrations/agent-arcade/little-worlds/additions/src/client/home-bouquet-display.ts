import * as T from 'three';
import { handleFor } from '../assets/claude-geometry/core/dispose.ts';
import type { HeldBouquet } from '../shared/bouquet-handoff.ts';
import { homeItemBounds, type HomeInterior } from '../shared/home.ts';
import { makeBouquet } from './bouquet-model.ts';
import { buildHomePottery } from './home-furniture-models.ts';

type Flowers = Pick<HeldBouquet, 'main' | 'accent'>;
type Layout = Pick<HomeInterior, 'room' | 'items'>;

const LEDGE_WIDTH = .66;
const LEDGE_DEPTH = .32;

function mountPoint({ room, items }: Layout) {
  const left = -room.width / 2, right = room.width / 2, rear = -room.depth / 2;
  const clearance = LEDGE_WIDTH / 2 + .12;
  // The rear window in home-room-art leaves two strips of solid wall.
  const windowHalf = Math.min(2.65, room.width * .37) / 2;
  const windowLeft = .65 - windowHalf, windowRight = .65 + windowHalf;
  const shelves = items.filter(item => item.kind === 'shelf');
  const tallFurniture = shelves.map(homeItemBounds).filter(bounds => bounds.minZ < rear + LEDGE_DEPTH + .12);
  const free = (x: number) => !tallFurniture.some(bounds => bounds.minX < x + clearance && bounds.maxX > x - clearance);
  // Use the room's existing sill whenever it has a clear view, between the mullions.
  for (const x of [.65 - windowHalf * .36, .65 + windowHalf * .36]) {
    if (free(x)) return { x, y: 1.01, z: rear + .07, ledge: false };
  }
  const strips = [[left + clearance, windowLeft - clearance], [windowRight + clearance, right - clearance]];
  for (const [start, end] of strips) {
    for (const fraction of [.8, .5, .2, 1, 0]) {
      if (start > end) break;
      const x = T.MathUtils.lerp(start, end, fraction);
      if (!free(x)) continue;
      return { x, y: 1.06, z: rear + .20, ledge: true };
    }
  }
  // A densely furnished back wall still has a usable surface on an existing bookcase.
  const [shelf] = shelves.sort((a, b) => a.position[2] - b.position[2]);
  return shelf ? { x: shelf.position[0], y: 1.82, z: shelf.position[2], ledge: false } : null;
}

function addLedge(root: T.Group) {
  const wood = new T.MeshStandardMaterial({ color: '#9a7655', roughness: .9 });
  const ledge = new T.Mesh(new T.BoxGeometry(LEDGE_WIDTH, .055, LEDGE_DEPTH), wood);
  ledge.position.set(0, -.0275, -.05);
  ledge.castShadow = ledge.receiveShadow = true;
  root.add(ledge);
  const bracket = new T.BoxGeometry(.040, .14, .080);
  for (const x of [-.21, .21]) {
    const support = new T.Mesh(bracket, wood);
    support.position.set(x, -.095, -.135);
    root.add(support);
  }
}

export function createHomeBouquetDisplay(choice: Flowers | null | undefined, layout: Layout) {
  if (!choice) return null;
  const mount = mountPoint(layout);
  if (!mount) return null;

  const root = new T.Group();
  root.name = 'home-bouquet-display';
  root.position.set(mount.x, mount.y, mount.z);
  if (mount.ledge) addLedge(root);

  root.add(buildStudyBouquetVase(choice));
  return handleFor(root);
}

export function buildStudyBouquetVase(choice: Flowers) {
  const vase = buildHomePottery({ belly: .60, mouth: .72, glaze: 'celadon' });
  const lip = new T.Box3().setFromObject(vase).max.y;
  const flowers = makeBouquet(choice, false);
  // As in the courtyard trial, measure the actual lip and let the stems enter the mouth.
  flowers.position.y = lip + .025;
  flowers.rotation.y = .28;
  const stemMaterial = new T.MeshStandardMaterial({ color: '#557548', roughness: .9 });
  const mouth = new T.Vector3(0, -.09, 0);
  const vertical = new T.Vector3(0, 1, 0);
  for (const tip of [[0, .16, .035], [-.075, .12, -.035], [.145, .105, .035], [-.15, .10, .09]]) {
    const end = new T.Vector3(...tip);
    const direction = end.clone().sub(mouth);
    const stem = new T.Mesh(new T.CylinderGeometry(.0035, .0055, direction.length(), 6), stemMaterial);
    stem.position.copy(mouth).lerp(end, .5);
    stem.quaternion.setFromUnitVectors(vertical, direction.normalize());
    flowers.add(stem);
  }
  vase.add(flowers);
  return vase;
}
