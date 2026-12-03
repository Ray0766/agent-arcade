import type { DatabaseSync } from 'node:sqlite';
import type { NellDoorDisplay } from '../shared/paired-nell.ts';

export function nellDoorDisplays(db:DatabaseSync) {
  db.exec(`CREATE TABLE IF NOT EXISTS nell_door_displays (
    first_player TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    second_player TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    left_color TEXT NOT NULL CHECK(left_color IN ('gold','coral')),
    right_color TEXT NOT NULL CHECK(right_color IN ('gold','coral') AND right_color<>left_color),
    PRIMARY KEY(first_player,second_player), CHECK(first_player<second_player)
  )`);
  const select=db.prepare('SELECT left_color AS "left",right_color AS "right" FROM nell_door_displays WHERE first_player=? AND second_player=?');
  const replace=db.prepare(`INSERT INTO nell_door_displays VALUES(?,?,?,?)
    ON CONFLICT(first_player,second_player) DO UPDATE SET left_color=excluded.left_color,right_color=excluded.right_color`);
  // Order private identities for lookup, but keep the pots in their original physical positions.
  const key=(a:string,b:string):[string,string]=>a<b?[a,b]:[b,a];
  return {
    read(a:string,b:string) { return select.get(...key(a,b)) as unknown as NellDoorDisplay|undefined; },
    save(a:string,b:string,pots:NellDoorDisplay) { replace.run(...key(a,b),pots.left,pots.right); },
  };
}
