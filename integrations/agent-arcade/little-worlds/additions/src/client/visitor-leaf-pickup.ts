import * as T from 'three';
import { COURTYARD_PLANTINGS } from '../shared/courtyard-plantings.ts';
import { canBoard } from '../shared/ports.ts';
import { canWalkTutorialConnector } from '../shared/tutorial-navigation.ts';
import type { Vec3 } from '../shared/world.ts';
import type { PlacedObject } from '../shared/planets.ts';
import { GoldenLeafRubbing } from './golden-leaf-rubbing.ts';
import { goldenTreeLeaf } from './nature-art.ts';
import { setText } from './i18n.ts';
import type { VisitorLeafPickup, VisitorLeafPickupFrame, VisitorLeafPickupOptions } from './visitor-leaf-pickup-contract.ts';
import './visitor-leaf-pickup.css';

const SHAKE_MS = 670;
const FALL_MS = 1230;
const FLOOR_LIFT = .05;
const PICKUP_REACH = 1.02;
const DROP_TETHER = 4.2;

type Tree = { object: PlacedObject; model: T.Object3D; crown: T.Object3D; up: T.Vector3; reach: number };
type GroundLeaf = ReturnType<typeof goldenTreeLeaf>;
type LeafState = {
  tree: Tree;
  asset: GroundLeaf;
  rotation: T.Quaternion;
  from: T.Vector3;
  to: T.Vector3;
  rest: T.Quaternion;
  crosswind: T.Vector3;
  start: number;
  phase: 'falling' | 'ground' | 'held';
};

function nearbyTree(site: VisitorLeafPickupFrame, treeId?: string): Tree | null {
  const { world, pose, objects, getModel } = site;
  if (!pose.grounded || world.blocked(pose)) return null;
  const viewer = new T.Vector3(...pose.position);
  const eye = viewer.clone().multiplyScalar(pose.radius + 1);
  let nearest: Tree | null = null;
  for (const object of objects) {
    if ((treeId && object.id !== treeId) || object.kind !== 'structure' || object.blueprintHash !== COURTYARD_PLANTINGS['golden-tree'].hash) continue;
    const model = getModel(object.id), crown = model?.getObjectByName('golden-tree-crown');
    if (!model?.parent || !model.visible || !crown?.visible) continue;
    const point = crown.getWorldPosition(new T.Vector3());
    const up = point.clone().normalize();
    const reach = viewer.angleTo(up) * world.baseRadius;
    if (reach < .68 || reach > 1.9 || (nearest && reach >= nearest.reach)) continue;
    const side = viewer.clone().projectOnPlane(up).normalize();
    const contact = point.addScaledVector(side, .56);
    if (world.cameraDistance(eye, contact, .04) + .05 < eye.distanceTo(contact)) continue;
    nearest = { object, model, crown, up, reach };
  }
  return nearest;
}

function landingPoint(tree: Tree, site: VisitorLeafPickupFrame) {
  const { world, pose } = site;
  const bearing = new T.Vector3(...pose.position).projectOnPlane(tree.up).normalize();
  for (const radius of [1.15, 1.45, 1.75]) {
    for (const angle of [-.60, .60, 0, -1.05, 1.05]) {
      const side = bearing.clone().applyAxisAngle(tree.up, angle);
      const normal = tree.up.clone().addScaledVector(side, radius / world.baseRadius).normalize();
      const position = normal.toArray() as Vec3;
      if (canBoard(world.planetId, position, world.baseRadius)) continue;
      const ground = world.pose(position);
      const support = world.support(position, ground.radius + .32);
      if (support.radius > ground.radius + .24) continue;
      if (world.blocked({ ...ground, radius: support.radius }) ||
          !canWalkTutorialConnector(world, pose.position, position)) continue;
      return normal.multiplyScalar(support.radius + FLOOR_LIFT);
    }
  }
  return null;
}

export function createVisitorLeafPickup({ host, scene, releaseView, hands }: VisitorLeafPickupOptions): VisitorLeafPickup {
  const controls = document.createElement('div');
  controls.className = 'visitor-leaf-controls';
  controls.hidden = true;
  const status = document.createElement('p');
  status.setAttribute('role', 'status');
  const action = document.createElement('button'), cancel = document.createElement('button');
  const rub = document.createElement('button');
  const rubbing = new GoldenLeafRubbing();
  rub.id = 'visitor-leaf-rub';
  rub.type = 'button';
  rub.className = 'primary';
  rub.dataset.i18nVerbatim = '';
  rub.hidden = true;
  action.id = 'visitor-leaf-action';
  cancel.id = 'visitor-leaf-cancel';
  action.type = cancel.type = 'button';
  action.className = 'primary';
  controls.append(status, action, rub, cancel);
  host.append(controls);

  let current: VisitorLeafPickupFrame | null = null;
  let state: LeafState | null = null;
  let offer: Tree | null = null;
  let blockedDrop = false;
  let textKey = '';
  const upAxis = new T.Vector3(0, 1, 0);
  const shakeAxis = new T.Vector3(0, 0, 1);

  function clear() {
    if (!state) return;
    rubbing.stop();
    state.tree.crown.quaternion.copy(state.rotation);
    if (state.phase === 'held') hands.releaseLeaf(state.asset.leaf);
    state.asset.dispose();
    state = null;
  }

  function mayPick(site: VisitorLeafPickupFrame, leaf: LeafState) {
    if (!site.ready || !site.pose.grounded || !hands.canHoldLeaf()) return false;
    const up = new T.Vector3(...site.pose.position);
    if (up.angleTo(leaf.to) * site.world.baseRadius > PICKUP_REACH) return false;
    const eye = up.multiplyScalar(site.pose.radius + .82);
    // Sight probes keep a terrain clearance even when their padding is small.
    const target = leaf.to.clone().addScaledVector(leaf.to.clone().normalize(), .16);
    return site.world.cameraDistance(eye, target, .03) + .05 >= eye.distanceTo(target);
  }

  function land(leaf: LeafState) {
    leaf.tree.crown.quaternion.copy(leaf.rotation);
    leaf.asset.leaf.position.copy(leaf.to);
    leaf.asset.leaf.quaternion.copy(leaf.rest);
    leaf.phase = 'ground';
  }

  function animate(leaf: LeafState, site: VisitorLeafPickupFrame) {
    const elapsed = site.now - leaf.start;
    if (site.reduced || elapsed >= FALL_MS) { land(leaf); return; }
    const shake = T.MathUtils.clamp(elapsed / SHAKE_MS, 0, 1);
    leaf.tree.crown.quaternion.copy(leaf.rotation);
    leaf.tree.crown.rotateOnAxis(shakeAxis, Math.sin(shake * Math.PI * 6) * (1 - shake) * .13);
    const fall = T.MathUtils.clamp(elapsed / FALL_MS, 0, 1);
    leaf.asset.leaf.position.copy(leaf.from).lerp(leaf.to, fall * (.5 + .5 * fall));
    leaf.asset.leaf.position.addScaledVector(leaf.crosswind, Math.sin(fall * Math.PI * 4) * .14 * (1 - fall));
    leaf.asset.leaf.quaternion.copy(leaf.rest);
    leaf.asset.leaf.rotateX(Math.sin(fall * Math.PI * 5) * (1 - fall) * 1.3);
  }

  function paint() {
    const ready = !!current?.ready;
    controls.hidden = !ready || !(offer || state);
    host.toggleAttribute('data-visitor-leaf', !controls.hidden);
    const phase = state?.phase ?? 'idle';
    const pickable = current && state?.phase === 'ground' && mayPick(current, state);
    action.hidden = state !== null && !pickable;
    cancel.hidden = !state;
    rub.hidden = !mayRub();
    const label = document.documentElement.lang.startsWith('zh') ? '拓一张金叶印' : 'Make a leaf rubbing';
    if (rub.textContent !== label) rub.textContent = label;
    const note = phase === 'falling' ? 'A leaf is falling.'
      : phase === 'ground' && !hands.canHoldLeaf() ? 'Free your hands to pick up the leaf.'
      : phase === 'ground' ? 'Walk to the fallen leaf.'
      : phase === 'held' ? 'You are holding a golden leaf.'
      : blockedDrop ? 'No clear ground here. Try another side of the tree.' : '';
    const key = phase + note;
    if (key === textKey) return;
    textKey = key;
    status.hidden = !note;
    setText(status, note);
    setText(action, phase === 'ground' ? 'Pick up the golden leaf' : 'Gently shake the tree');
    setText(cancel, phase === 'held' ? 'Put away the golden leaf' : 'Stop looking for the leaf');
  }

  function mayRub() {
    return !!current?.ready && state?.phase === 'held' && hands.holdsLeaf(state.asset.leaf) &&
      nearbyTree(current,state.tree.object.id)?.model === state.tree.model;
  }

  rub.onclick = () => {
    if (!mayRub() || !state || !current) return;
    const leaf = state.asset.leaf;
    releaseView();
    if (rubbing.start(current.scope, () => {
      if (!hands.holdsLeaf(leaf)) return;
      leaf.visible = true;
      requestAnimationFrame(() => { if (mayRub() && !rub.hidden && !rubbing.open) rub.focus({preventScroll:true}); });
    })) leaf.visible = false;
  };

  action.onclick = () => {
    const site = current;
    if (!site?.ready) return;
    if (state?.phase === 'ground') {
      if (!mayPick(site, state)) return;
      const leaf = state.asset.leaf;
      const oldPosition = leaf.position.clone(), oldRotation = leaf.quaternion.clone();
      leaf.position.set(.26, .075, .04);
      leaf.rotation.set(.08, -.35, -.45);
      if (hands.tryHoldLeaf(leaf)) state.phase = 'held';
      else { leaf.position.copy(oldPosition); leaf.quaternion.copy(oldRotation); }
      paint();
      return;
    }
    if (!offer || state) return;
    const to = landingPoint(offer, site);
    blockedDrop = !to;
    if (!to) { paint(); return; }
    releaseView();
    const asset = goldenTreeLeaf();
    const from = offer.crown.localToWorld(new T.Vector3(0, .78, 0));
    const rest = new T.Quaternion().setFromUnitVectors(upAxis, to.clone().normalize())
      .multiply(new T.Quaternion().setFromAxisAngle(new T.Vector3(1, 0, 0), -Math.PI / 2));
    state = { tree: offer, asset, rotation: offer.crown.quaternion.clone(), from, to, rest,
      crosswind: new T.Vector3().crossVectors(offer.up, to.clone().sub(from)).normalize(),
      start: site.now, phase: 'falling' };
    scene.add(asset.leaf);
    if (site.reduced) land(state);
    else animate(state, site);
    paint();
  };
  cancel.onclick = () => { clear(); paint(); };
  return {
    frame(site) {
      if (site?.scope !== current?.scope) { clear(); blockedDrop = false; }
      current = site;
      if (site && state) {
        const { tree, asset, phase } = state;
        if (site.getModel(tree.object.id) !== tree.model || !tree.model.parent ||
            !site.objects.some(object => object.id === tree.object.id && object.version === tree.object.version) ||
            (phase === 'held' ? !hands.holdsLeaf(asset.leaf)
              : new T.Vector3(...site.pose.position).angleTo(state.to) * site.world.baseRadius > DROP_TETHER)) clear();
        else if (phase === 'falling') animate(state, site);
      }
      if (rubbing.open && (!site || !state || !site.pose.grounded ||
          nearbyTree(site,state.tree.object.id)?.model !== state.tree.model)) rubbing.stop();
      const former = offer?.object.id;
      offer = site?.ready && !state ? nearbyTree(site) : null;
      if (former !== offer?.object.id) blockedDrop = false;
      paint();
    },
    snapshot() {
      return { phase: state?.phase ?? 'idle', tree: state?.tree.object.id ?? offer?.object.id ?? null,
        rubbing: rubbing.open,
        heldLeafId: state?.phase === 'held' ? state.asset.leaf.uuid : null,
        drop: state && state.phase !== 'held' ? state.to.toArray() : null,
        leaf: state?.asset.leaf.getWorldPosition(new T.Vector3()).toArray() ?? null };
    },
  };
}
