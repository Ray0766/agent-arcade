import * as T from 'three';

export const explorationActivity = {
  companionWaiting: ['Waiting for you', '等你同行'],
  viewingFlowers: ['Looking at flowers', '正在赏花'],
  wateringFlowers: ['Watering flowers', '正在浇花'],
  seated: ['Resting on the bench', '坐着休息'],
} as const;
export type ExplorationActivity = keyof typeof explorationActivity;

export type ExplorationLabel = { id: string; sprite: T.Sprite; leader: T.Line };
type Box = { x: number; y: number; halfWidth: number; halfHeight: number };
const GAP = 4;

export function explorationLabelBox(sprite: T.Sprite, camera: T.Camera, width: number, height: number) {
  const view = sprite.position.clone().applyMatrix4(camera.matrixWorldInverse);
  const centre = view.clone().applyMatrix4(camera.projectionMatrix);
  const corner = view.add(new T.Vector3(sprite.scale.x / 2, sprite.scale.y / 2, 0)).applyMatrix4(camera.projectionMatrix);
  return {
    x: (centre.x + 1) * width / 2, y: (1 - centre.y) * height / 2, z: centre.z,
    halfWidth: (corner.x - centre.x) * width / 2, halfHeight: (corner.y - centre.y) * height / 2,
  };
}

function collides(a: Box, b: Box) {
  return Math.abs(a.x - b.x) < a.halfWidth + b.halfWidth + GAP
    && Math.abs(a.y - b.y) < a.halfHeight + b.halfHeight + GAP;
}

/** Lay out overlapping billboards at their original depth, with a line
 * from each displaced card back toward its resident. */
export function layOutExplorationLabels(labels: ExplorationLabel[], camera: T.Camera, width: number, height: number) {
  const entries = labels.map(label => ({ label, box: explorationLabelBox(label.sprite, camera, width, height) }))
    .filter(({ box }) => box.z > -1 && box.z < 1);
  entries.sort((a, b) => a.box.x - b.box.x || a.label.id.localeCompare(b.label.id));
  const placed: Box[] = [];
  for (const { label, box } of entries) {
    if (!placed.some(previous => collides(box, previous))) {
      placed.push(box);
      continue;
    }
    const options: Box[] = [];
    for (const previous of placed) {
      options.push({ ...box, x: previous.x + previous.halfWidth + box.halfWidth + GAP + .5 });
      options.push({ ...box, y: previous.y - previous.halfHeight - box.halfHeight - GAP - .5 });
    }
    const position = options.filter(option =>
      option.x + option.halfWidth <= width - 8 && option.x - option.halfWidth >= 8
      && option.y - option.halfHeight >= 56 && option.y + option.halfHeight < height
      && !placed.some(previous => collides(previous, option)))
      .sort((a, b) => Math.hypot(a.x - box.x, a.y - box.y) - Math.hypot(b.x - box.x, b.y - box.y))[0];
    if (!position) {
      label.sprite.visible = false;
      continue;
    }
    placed.push(position);
    const world = (x: number, y: number) => new T.Vector3(x / width * 2 - 1, 1 - y / height * 2, box.z).unproject(camera);
    label.sprite.position.copy(world(position.x, position.y));
    const start = world(box.x, box.y + box.halfHeight + 3);
    const edge = T.MathUtils.clamp(box.x, position.x - box.halfWidth + 5, position.x + box.halfWidth - 5);
    const end = world(edge, position.y + box.halfHeight);
    const points = label.leader.geometry.getAttribute('position') as T.BufferAttribute;
    points.setXYZ(0, start.x, start.y, start.z);
    points.setXYZ(1, end.x, end.y, end.z);
    points.needsUpdate = true;
    label.leader.visible = true;
  }
}
