import * as T from 'three';
import { disposeObject3D } from '../assets/claude-geometry/core/dispose.ts';
import type { HomePottery } from '../shared/home.ts';
import { sameHomePottery } from '../shared/home.ts';
import type { courtyardLandmark } from '../shared/courtyard-arrival.ts';
import { heading } from '../shared/planet-plan/sphere.ts';
import { applyArtMaterial, ART_PALETTE } from './art-profile.ts';
import { buildHomePottery } from './home-furniture-models.ts';

type Site = NonNullable<ReturnType<typeof courtyardLandmark>>;

export function createCourtyardPotteryDisplay(scene: T.Scene, surfacePoint: (up: T.Vector3) => T.Vector3) {
  const root = new T.Group();
  root.name = 'courtyard-pottery-display';
  root.visible = false;
  scene.add(root);
  const shelf = applyArtMaterial(new T.MeshStandardMaterial({ color: ART_PALETTE.boards, roughness: .92 }));
  const support = applyArtMaterial(new T.MeshStandardMaterial({ color: ART_PALETTE.wood, roughness: .91 }));
  const board = new T.Mesh(new T.BoxGeometry(.54, .075, .42), shelf);
  board.position.set(.22, .48, .24);
  const bracket = new T.Mesh(new T.BoxGeometry(.11, .21, .24), support);
  bracket.position.set(.035, .355, .126);
  board.receiveShadow = bracket.receiveShadow = true;
  root.add(board, bracket);
  let site: Site | null = null, shown: HomePottery | undefined, vessel: T.Object3D | undefined;
  return {
    frame(nextSite: Site | null, value?: HomePottery) {
      root.visible = !!nextSite;
      if (nextSite && nextSite !== site) {
        const up = new T.Vector3(...nextSite.position);
        const forward = new T.Vector3(...heading(nextSite.position, nextSite.toward));
        const right = new T.Vector3().crossVectors(up, forward).normalize();
        root.position.copy(surfacePoint(up));
        root.quaternion.setFromRotationMatrix(new T.Matrix4().makeBasis(right, up, forward));
      }
      if (nextSite !== site) site = nextSite;
      const next = site ? value : undefined;
      if ((!shown && !next) || (shown && next && sameHomePottery(shown, next))) return;
      if (vessel) { disposeObject3D(vessel); vessel = undefined; }
      shown = next;
      if (next) {
        vessel = buildHomePottery(next);
        vessel.name = 'courtyard-pottery-vessel';
        vessel.scale.setScalar(1.40);
        vessel.position.set(.22, .518, .25);
        root.add(vessel);
      }
    },
    vase() { return root.visible && vessel && shown ? { model: vessel, pottery: shown } : null; },
    snapshot() {
      return site ? { position: site.position, pottery: shown ?? null } : null;
    },
  };
}
