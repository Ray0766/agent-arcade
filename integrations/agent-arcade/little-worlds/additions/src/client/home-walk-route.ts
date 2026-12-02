import { HOME_BODY_RADIUS, homeItemBounds, homePathAllowed, homePositionAllowed } from '../shared/home.ts';
import type { HomeDescriptor } from '../shared/home.ts';
import { homeDoorLeaves, homeIndoorDoorOrigin } from '../shared/home-door.ts';
import type { Vec3 } from '../shared/world.ts';

const clearance = HOME_BODY_RADIUS + .025;
const planarDistance = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[2] - b[2]);

/** Find short, walkable segments through the existing furniture and door collision geometry. */
export function planHomeWalk(home: HomeDescriptor, start: Vec3, goal: Vec3): Vec3[] | null {
  const { room, items, doorOpen } = home.interior;
  const door = home.door.partId;
  const valid = (p: Vec3) => homePositionAllowed(p, items, HOME_BODY_RADIUS, room, doorOpen, door);
  const clear = (a: Vec3, b: Vec3) => homePathAllowed(a, b, items, room, doorOpen, door);
  if (!valid(start) || !valid(goal)) return null;
  if (clear(start, goal)) return [goal];

  const nodes = [start, goal];
  // Padded corners give the walking body room to turn. The shared path check
  // is still the authority for each edge, including the real rotated door leaves.
  const corners = (x: number, z: number, halfX: number, halfZ: number, yaw = 0) => {
    const sin = Math.sin(yaw), cos = Math.cos(yaw);
    for (const u of [-halfX, halfX]) for (const v of [-halfZ, halfZ]) {
      const point: Vec3 = [x + u * cos + v * sin, 0, z - u * sin + v * cos];
      if (valid(point)) nodes.push(point);
    }
  };
  for (const item of items) {
    if (item.kind === 'rug') continue;
    const { minX, maxX, minZ, maxZ } = homeItemBounds(item);
    corners((minX + maxX) / 2, (minZ + maxZ) / 2, (maxX - minX) / 2 + clearance, (maxZ - minZ) / 2 + clearance);
  }
  const [doorX, , doorZ] = homeIndoorDoorOrigin(room, door);
  for (const leaf of homeDoorLeaves(doorOpen, door)) {
    corners(doorX + leaf.center[0], doorZ + leaf.center[2], leaf.half[0] + clearance, leaf.half[2] + clearance, leaf.yaw);
  }
  corners(0, 0, room.width / 2 - clearance, room.depth / 2 - clearance);

  const remaining = new Set(nodes.keys());
  const costs = nodes.map(() => Infinity);
  const previous = nodes.map(() => -1);
  const estimate = nodes.map(node => planarDistance(node, goal));
  costs[0] = 0;
  while (remaining.size) {
    let next = -1;
    for (const index of remaining) {
      if (next < 0 || costs[index] + estimate[index] < costs[next] + estimate[next]) next = index;
    }
    if (!Number.isFinite(costs[next])) return null;
    if (next === 1) {
      const path: Vec3[] = [];
      for (let index = next; index > 0; index = previous[index]) path.push(nodes[index]);
      return path.reverse();
    }
    remaining.delete(next);
    for (const index of remaining) {
      const cost = costs[next] + planarDistance(nodes[next], nodes[index]);
      if (cost >= costs[index] || !clear(nodes[next], nodes[index])) continue;
      costs[index] = cost;
      previous[index] = next;
    }
  }
  return null;
}
