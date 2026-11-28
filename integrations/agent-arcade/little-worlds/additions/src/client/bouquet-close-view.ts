import * as T from 'three';

type Probe = (start: T.Vector3, end: T.Vector3) => number;
export type BouquetClosePose = { position: T.Vector3; target: T.Vector3; fov: number };

/** Use the same solid camera probes and screen-space subject checks as the
 * courtyard portrait framing. The ordinary follow heading stays untouched. */
export function frameBouquetClose(head: T.Vector3, flowers: T.Vector3, up: T.Vector3, front: T.Vector3,
  aspect: number, probe: Probe, plaque?: T.Vector3): BouquetClosePose | null {
  const fov = aspect < 1 ? 54 : 45;
  const trial = new T.PerspectiveCamera(fov, aspect, .08, 200);
  trial.up.copy(up);
  const chest = head.clone().lerp(flowers, .66);
  const centre = chest.clone().addScaledVector(up, .07);
  let best: BouquetClosePose | null = null, bestScore = -Infinity;
  const clear = (a: T.Vector3, b: T.Vector3) => probe(a, b) + .045 >= a.distanceTo(b);
  for (const yaw of [0, .27, -.27, .5, -.5, .73, -.73]) {
    const direction = front.clone().applyAxisAngle(up, yaw);
    const right = new T.Vector3().crossVectors(up, direction).normalize();
    for (const distance of [2.02, 2.43, 2.86]) {
      trial.position.copy(centre).addScaledVector(direction, distance).addScaledVector(up, .28);
      if (!clear(head, trial.position) || !clear(flowers, trial.position)) continue;
      const side = plaque ? Math.sign(plaque.clone().sub(centre).dot(right)) : 0;
      const target = centre.clone().addScaledVector(right, side * (aspect < 1 ? .13 : .23));
      trial.lookAt(target); trial.updateMatrixWorld(true);
      const face = head.clone().project(trial), bunch = flowers.clone().project(trial);
      if ([face, bunch].some(p => Math.abs(p.x) > .66 || Math.abs(p.y) > .75 || p.z >= 1)) continue;
      const marker = plaque?.clone().project(trial);
      const sign = marker && marker.z < 1 && Math.abs(marker.x) < .86 && Math.abs(marker.y) < .8 &&
        Math.abs(marker.x - face.x) > .20 && clear(trial.position, plaque!);
      const depth = chest.clone().project(trial).z;
      let foreground = 0;
      for (const x of [-.88, -.52, .52, .88]) for (const y of [-.25, .35]) {
        const edge = new T.Vector3(x, y, depth).unproject(trial).lerp(trial.position, .1);
        if (!clear(trial.position, edge)) foreground++;
      }
      const score = (sign ? 8 : 0) - foreground * 3 - distance - Math.abs(yaw) * 1.3;
      if (score > bestScore) {
        bestScore = score;
        best = { position: trial.position.clone(), target, fov };
      }
    }
  }
  return best;
}
