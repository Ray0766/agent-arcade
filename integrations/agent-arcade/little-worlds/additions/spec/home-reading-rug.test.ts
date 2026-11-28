import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { openStore } from '../src/server/store.ts';
import { homePositionAllowed, type HomeItem } from '../src/shared/home.ts';

it('keeps the same furniture and reading rug across a save, restart and removal', () => {
  const dir = mkdtempSync(join(tmpdir(), 'home-rug-'));
  const file = join(dir, 'world.sqlite');
  let store = openStore(file, { homeSample: true });
  try {
    store.create('owner');
    const owner = store.state('owner'), home = owner.home!;
    const read = store.db.prepare('SELECT document FROM home_interiors WHERE building_id=?');
    const doc = JSON.parse(String(read.get(home.buildingId)!.document));
    doc.room = { width: 5, depth: 4, height: 2.6 };
    doc.items = [
      { id: 'old-table', kind: 'table', position: [1.6, 0, -1.1], yaw: 0 },
      { id: 'old-chair', kind: 'chair', position: [.8, 0, -1.1], yaw: 0 },
    ];
    delete doc.doorOpen;
    delete doc.doorVersion;
    const legacy = JSON.stringify(doc);
    store.db.prepare('UPDATE home_interiors SET document=? WHERE building_id=?').run(legacy, home.buildingId);
    const room = store.state('owner').home!.interior;
    expect(room.room.width).toBe(8.6);
    expect(read.get(home.buildingId)!.document).toBe(legacy);
    store.enterHome('owner', { planetId: owner.planetId, buildingId: home.buildingId, visitEpoch: owner.location!.visitEpoch });
    const save = (items: HomeItem[], expectedVersion = room.version) =>
      store.saveHome('owner', { buildingId: home.buildingId, expectedVersion, material: room.material, items });
    const rug: HomeItem = { id: 'reading-rug', kind: 'rug', position: [1.2, 0, -1.1], yaw: 0 };
    const laid = [...room.items, rug];
    expect(() => save([...laid, { ...rug, id: 'second' }])).toThrow();
    expect(() => save([...room.items, { ...rug, position: [0, 0, 1.5] }])).toThrow();
    expect(store.state('owner').home!.interior.version).toBe(room.version);
    save(laid);
    store.close();
    store = openStore(file, { homeSample: true });
    const reopened = store.state('owner').home!.interior;
    expect(reopened.items).toEqual(laid);
    // The front edge of the rug is walkable, while the chair on top remains solid.
    expect(homePositionAllowed([1.2, 0, -.4], reopened.items)).toBe(true);
    expect(homePositionAllowed([.8, 0, -1.1], reopened.items)).toBe(false);
    save(room.items, reopened.version);
    expect(store.state('owner').home!.interior.items).toEqual(room.items);
  } finally {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
}, 20000);
