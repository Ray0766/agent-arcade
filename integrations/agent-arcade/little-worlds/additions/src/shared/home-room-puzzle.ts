import { homeItemBounds, homePathAllowed, type HomeInterior, type HomePuzzlePieces } from './home.ts';
import type { HomeDoorPartId } from './home-door.ts';
import type { Vec3 } from './world.ts';

export interface RoomPhotoPuzzleSave {
  buildingId: string;
  tableId: string;
  visitEpoch: number;
  expectedVersion: number;
  pieces: HomePuzzlePieces;
}

/** The same unobstructed reach used to open a low table in the study. */
export function reachablePuzzleTable(position: Vec3, interior: HomeInterior, door: HomeDoorPartId='wall.door.open', wanted?: string) {
  const [x,,z]=position;
  let closest=.7, id:string|null=null;
  for (const item of interior.items) {
    if(item.kind!=='table'||(wanted&&item.id!==wanted))continue;
    const box=homeItemBounds(item);
    const edge:Vec3=[Math.max(box.minX,Math.min(box.maxX,x)),0,Math.max(box.minZ,Math.min(box.maxZ,z))];
    const reach=Math.hypot(x-edge[0],z-edge[2]);
    if(reach>=closest || !homePathAllowed(position,edge,interior.items.filter(other=>other!==item),interior.room,interior.doorOpen,door))continue;
    id=item.id;closest=reach;
  }
  return id;
}
