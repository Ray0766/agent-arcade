import { homeItemBounds, homePathAllowed, isHomePuzzlePieces } from '../shared/home.ts';
import type { HomeDescriptor, HomeItem } from '../shared/home.ts';
import type { Vec3 } from '../shared/world.ts';
import type { HomeChairSeat } from './home-chair-seat.ts';

// Find the actual edge of the tabletop, including on a rotated table where
// the corner of its axis-aligned collision box can be empty space.
function tabletopEdge(table: HomeItem, from: Vec3): Vec3 {
  const [x, , z] = table.position;
  const sin = Math.sin(table.yaw), cos = Math.cos(table.yaw);
  const dx = from[0] - x, dz = from[2] - z;
  const bounds = homeItemBounds({ ...table, position: [0, 0, 0], yaw: 0 });
  const localX = Math.max(bounds.minX, Math.min(bounds.maxX, dx * cos - dz * sin));
  const localZ = Math.max(bounds.minZ, Math.min(bounds.maxZ, dx * sin + dz * cos));
  return [x + localX * cos + localZ * sin, 0, z - localX * sin + localZ * cos];
}

/** Read-only reach from the currently occupied seat to an table in front of the chair. */
export function seatedPuzzleTable(home: HomeDescriptor, seat: HomeChairSeat, preferred?: string): string | null {
  if (!home.canEdit) return null;
  const { items, room, doorOpen } = home.interior;
  const chair = items.find(item => item.id === seat.item.id);
  if (chair?.kind !== 'chair' || seat.item.kind !== 'chair' || chair.yaw !== seat.item.yaw ||
      !chair.position.every((value, axis) => value === seat.item.position[axis])) return null;

  const from: Vec3 = [seat.position[0], 0, seat.position[2]];
  const forwardX = Math.sin(seat.yaw), forwardZ = Math.cos(seat.yaw);
  let nearest: string | null = null;
  let reach = .7; // Same table-edge reach as reachablePuzzleTable for a standing player.
  for (const table of items) {
    if (table.kind !== 'table' || (preferred !== undefined && preferred !== table.id) ||
        (table.puzzle !== undefined && !isHomePuzzlePieces(table.puzzle)) ||
        (table.puzzlePhoto !== undefined && (!table.puzzle || !(typeof table.puzzlePhoto==='string' && /^[a-f0-9]{64}$/.test(table.puzzlePhoto))))) continue;
    const edge = tabletopEdge(table, from);
    const dx = edge[0] - from[0], dz = edge[2] - from[2], distance = Math.hypot(dx, dz);
    if (distance >= reach || dx * forwardX + dz * forwardZ <= 0) continue;
    const obstacles = items.filter(item => item !== chair && item !== table);
    if (!homePathAllowed(from, edge, obstacles, room, doorOpen, home.door.partId)) continue;
    nearest = table.id;
    reach = distance;
  }
  return nearest;
}
