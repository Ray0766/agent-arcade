import * as T from 'three';
import { handleFor } from '../assets/claude-geometry/core/dispose.ts';
import type { NellFlower } from '../shared/nell-seedlings.ts';
import type { NellSide, PairedNellView } from '../shared/paired-nell.ts';
import type { NellDoorRound } from './nell-door-pots.ts';
import { nellSeedlingPot, nellSeedlingShoot, nurseryTray, paintNellSeedlingSoil } from './nell-seedling-art.ts';
import { aimWaterStream, buildWateringCan, WATER_COLOR, wateringCanMouth } from './watering-tool.ts';

export type NellBenchActors = Partial<Record<NellSide, { root: T.Object3D; head: T.Object3D }>>;
const sides = ['left', 'right'] as const;
const colors = ['coral', 'gold'] as const;
const liftFrom = {
  coral: new T.Vector3(-.54, .17, .43),
  gold: new T.Vector3(.54, .17, .43),
};
const transplantMs = 520;
const pourMs = 960;

function pot(side: NellSide) {
  const {root, soilMaterial, surface} = nellSeedlingPot();
  root.name = 'paired-nell-' + side;
  root.position.set(side === 'left' ? -.31 : .31, .13, .81);
  const soil = root.position.clone().add(surface.position);
  const plants = { coral: nellSeedlingShoot('coral', .70), gold: nellSeedlingShoot('gold', .70) };
  const damp = new T.Group();
  const ripple = new T.MeshBasicMaterial({ color: '#8ea9a0' });
  const gleam = new T.CircleGeometry(.019, 8).rotateX(-Math.PI / 2);
  for (const [x,z] of [[-.064,.043],[.048,.074],[.078,-.032]]) {
    const drop = new T.Mesh(gleam,ripple);
    drop.scale.x = 1.3;
    drop.position.set(x, surface.position.y + .004, z);
    damp.add(drop);
  }
  root.add(damp);
  return {root, soil, soilMaterial, plants, damp};
}

function wateringTool() {
  const geometry = {
    box: new T.BoxGeometry(1, 1, 1),
    sphere: new T.SphereGeometry(.5, 10, 6),
    cylinder: new T.CylinderGeometry(.5, .5, 1, 8),
  };
  return buildWateringCan((parent, shape, color, position, size) => {
    const mesh = new T.Mesh(geometry[shape], new T.MeshStandardMaterial({ color }));
    mesh.position.set(...position);
    mesh.scale.set(...size);
    parent.add(mesh);
    return mesh;
  });
}

export class PairedNellBenchArt {
  readonly root = new T.Group();
  private readonly pots = { left: pot('left'), right: pot('right') };
  private readonly can = wateringTool();
  private readonly stream = new T.Mesh(
    new T.CylinderGeometry(.5, .5, 1, 8), new T.MeshBasicMaterial({ color: WATER_COLOR }),
  );
  private readonly art = handleFor(this.root);
  private round?: string;
  private lastVersion = 0;
  private effect?: { action: NonNullable<PairedNellView['last']>; began: number };
  private returnPose?: () => void;

  constructor(parent: T.Object3D) {
    this.root.name = 'paired-nell-bench';
    this.root.visible = false;
    const tray = nurseryTray(1.15, .57);
    tray.position.set(0, .13, .81);
    this.root.add(tray, this.can, this.stream);
    const mothers = nurseryTray(1.50, .34);
    mothers.position.set(0, .13, .41);
    this.root.add(mothers);
    for (const color of colors) {
      const plant = nellSeedlingShoot(color, .66);
      plant.position.copy(liftFrom[color]);
      this.root.add(plant);
    }
    for (const {root, plants} of Object.values(this.pots)) {
      this.root.add(root, plants.coral, plants.gold);
    }
    parent.add(this.root);
  }

  clear() {
    this.releaseTool();
    this.root.visible = false;
    this.round = undefined;
    this.lastVersion = 0;
    this.effect = undefined;
  }

  dispose() {
    this.clear();
    this.art.dispose();
  }

  focusPoints() {
    return sides.map(side => this.root.localToWorld(this.pots[side].soil.clone()));
  }

  frame(view: NellDoorRound, anchor: T.Object3D, actors: NellBenchActors, reduced: boolean, now: number) {
    this.releaseTool();
    this.root.visible = true;
    anchor.getWorldPosition(this.root.position);
    this.root.parent?.worldToLocal(this.root.position);
    anchor.getWorldQuaternion(this.root.quaternion);
    if (this.root.parent) {
      const parentRotation = this.root.parent.getWorldQuaternion(new T.Quaternion());
      this.root.quaternion.premultiply(parentRotation.invert());
    }
    const last = view.last;
    if (this.round !== view.id) {
      this.round = view.id;
      this.effect = undefined;
      this.lastVersion = view.version;
    } else if (last && last.version > this.lastVersion) {
      this.lastVersion = last.version;
      this.effect = reduced ? undefined : { action: last, began: now };
    }
    const elapsed = this.effect ? now - this.effect.began : Infinity;
    if (reduced || elapsed >= (this.effect?.action.kind === 'plant' ? transplantMs : pourMs)) this.effect = undefined;
    const effect = this.effect?.action;
    this.root.userData = {
      phase: view.phase, left: view.left, right: view.right,
      effect: effect ? { ...effect } : null,
    };

    for (const side of sides) {
      const state = view[side], pot = this.pots[side];
      pot.root.visible = !(view.phase === 'done' && view.placement?.[side]);
      pot.root.userData = { color: state.color, wet: state.wet };
      paintNellSeedlingSoil(pot.soilMaterial, state.wet);
      pot.soilMaterial.roughness = state.wet ? .49 : .96;
      pot.damp.visible = state.wet;
      for (const color of colors) {
        const plant = pot.plants[color];
        plant.visible = pot.root.visible && color === state.color;
        if (!plant.visible) continue;
        plant.position.copy(pot.soil);
        if (effect?.kind === 'plant' && effect.target === side) {
          const step = Math.min(1, elapsed / transplantMs);
          plant.position.lerpVectors(liftFrom[color], pot.soil, step);
          plant.position.y += Math.sin(step * Math.PI) * .46;
        }
      }
    }
    if (effect?.kind === 'water') {
      const actor = actors[effect.actor];
      const end = this.root.localToWorld(this.pots[effect.target].soil.clone());
      if (actor && actor.root.getWorldPosition(new T.Vector3()).distanceTo(end) <= 3.1) {
        this.pour(actor.head, end, elapsed);
      }
    }
  }

  private pour(head: T.Object3D, end: T.Vector3, elapsed: number) {
    // Use the same real shoulder and forearm nodes as VisitorWatering.
    const arm = head.parent?.children.find(node => node instanceof T.Group && node.position.x === -.225 && node.position.y === .16);
    const forearm = arm?.children.find(node => node instanceof T.Group && node.position.y === -.22);
    if (!arm || !forearm) return;
    const lift = Math.min(1, elapsed / 150);
    const originalArm = arm.rotation.clone(), originalForearm = forearm.rotation.clone();
    arm.rotation.set(-.88 * lift, 0, -.09);
    forearm.rotation.x = -.62 * lift;
    const appliedArm = arm.rotation.clone(), appliedForearm = forearm.rotation.clone();
    this.returnPose = () => {
      if (arm.rotation.equals(appliedArm)) arm.rotation.copy(originalArm);
      if (forearm.rotation.equals(appliedForearm)) forearm.rotation.copy(originalForearm);
    };
    forearm.add(this.can);
    this.can.visible = true;
    this.can.position.set(0, -.226, .014);
    this.can.rotation.x = .53 - arm.rotation.x - forearm.rotation.x;
    const mouth = this.root.worldToLocal(wateringCanMouth(this.can));
    this.stream.visible = lift >= .95;
    aimWaterStream(this.stream, mouth, this.root.worldToLocal(end), .026);
  }

  private releaseTool() {
    this.returnPose?.();
    this.returnPose = undefined;
    this.can.visible = this.stream.visible = false;
    if (this.can.parent !== this.root) this.root.add(this.can);
  }
}
