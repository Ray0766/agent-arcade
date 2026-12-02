import { HOME_BODY_RADIUS, homeNearDoor, homePathAllowed, homePositionAllowed } from '../shared/home.ts';
import type { HomeDescriptor, HomeItem } from '../shared/home.ts';
import type { Vec3 } from '../shared/world.ts';

export interface HomeChairSeat {
  item: HomeItem;
  position: Vec3;
  yaw: number;
}

export function nearestHomeChair(home: HomeDescriptor, feet: Vec3): HomeChairSeat | null {
  const { room, items, doorOpen } = home.interior;
  const door = home.door.partId;
  if (homeNearDoor(feet, room, door) || !homePositionAllowed(feet, items, HOME_BODY_RADIUS, room, doorOpen, door)) return null;

  let nearest: HomeChairSeat | null = null;
  let reach = .9;
  for (const item of items) {
    if (item.kind !== 'chair') continue;
    const [x, , z] = item.position;
    const dx = feet[0] - x, dz = feet[2] - z;
    const distance = Math.hypot(dx, dz);
    if (distance >= reach) continue;

    const sin = Math.sin(item.yaw), cos = Math.cos(item.yaw);
    // The fitted Kenney chair has its back on +Z. Allow entry from the front or either side.
    if (dx * sin + dz * cos > .15) continue;
    const others = items.filter(other => other !== item);
    const cushion: Vec3 = [x + sin * .035, 0, z + cos * .035];
    const knees: Vec3 = [x - sin * .32, 0, z - cos * .32];
    if (!homePathAllowed(cushion, feet, others, room, doorOpen, door) ||
        !homePositionAllowed(knees, others, HOME_BODY_RADIUS, room, doorOpen, door)) continue;

    // Seat surface .24 of the original .46 m GLB, fitted to .78 m. Use the courier's existing seated hip height.
    nearest = { item, position: [cushion[0], .24 * .78 / .46 + .067 - .65, cushion[2]], yaw: item.yaw + Math.PI };
    reach = distance;
  }
  return nearest;
}
