import * as T from 'three';
import { disposeObject3D } from '../assets/claude-geometry/core/dispose.ts';
import { COURTYARD_PLANTINGS, courtyardBedFlowers } from '../shared/courtyard-plantings.ts';
import type { GroundPose, GroundWorld } from '../shared/physics/world.ts';
import type { PlanetView, PlacedObject } from '../shared/planets.ts';
import { makeBouquet } from './bouquet-model.ts';
import type { HeldBouquet } from '../shared/bouquet-handoff.ts';
import { alignVisitorHandProp, type VisitorHandSlot } from './visitor-hand-slot.ts';
import { type HomePottery } from '../shared/home.ts';
import { buildHomePottery } from './home-furniture-models.ts';
import { potteryClosePreview } from './pottery-close-preview.ts';
import './visitor-flower-bouquet.css';

type Flower = 'coral' | 'gold';
type Arrangement = { main: Flower; accent: Flower };
type Vase = { model: T.Object3D; pottery: HomePottery };
type Bed = { object: PlacedObject; model: T.Object3D; arrangement: Arrangement };
type Site = {
  world: GroundWorld;
  pose: GroundPose;
  objects: readonly PlacedObject[];
  bedPalettes?: PlanetView['courtyardBedPalettes'];
  getModel(id: string): T.Object3D | undefined;
};
const defaultFlowers: Arrangement = { main: 'coral', accent: 'gold' };
const flowers = {
  coral: ['珊瑚花', 'Coral flowers'],
  gold: ['金色花', 'Golden flowers'],
} satisfies Record<Flower, [string, string]>;

function nearbyBed({ world, pose, objects, getModel, bedPalettes }: Site): Bed | null {
  if (!pose.grounded || world.blocked(pose)) return null;
  const up = new T.Vector3(...pose.position), eye = up.clone().multiplyScalar(pose.radius + .9);
  let closest = 1.75;
  let bed: Bed | null = null;
  for (const object of objects) {
    if (object.kind !== 'structure' || object.blueprintHash !== COURTYARD_PLANTINGS.bed.hash ||
        up.angleTo(new T.Vector3(...object.position)) * world.baseRadius > 2.55) continue;
    const model = getModel(object.id);
    if (!model?.visible || !model.parent) continue;
    for (const part of COURTYARD_PLANTINGS.bed.parts) {
      if (part.part !== 'garden.bed') continue;
      const anchor = model.getObjectByName(`part:${part.n}`);
      if (anchor?.userData.part !== part.part) continue;
      const point = anchor.localToWorld(new T.Vector3(0, .58, 0));
      const metres = up.angleTo(point) * world.baseRadius;
      if (metres >= .65 && metres <= closest && world.cameraDistance(eye, point, .04) + .06 >= eye.distanceTo(point)) {
        closest = metres;
        bed = { object, model, arrangement: courtyardBedFlowers(bedPalettes?.[object.id]) };
      }
    }
  }
  return bed;
}

function vaseFlowers(vessel: T.Object3D, arrangement: Arrangement, goldenLeaf: boolean) {
  // The clay model's own bounding box gives the lip height for both shapes.
  vessel.updateWorldMatrix(true, false);
  const mesh = vessel as T.Mesh<T.BufferGeometry>;
  mesh.geometry.computeBoundingBox();
  const lip = mesh.geometry.boundingBox!.max.y;
  const flowers = makeBouquet(arrangement, false, goldenLeaf);
  flowers.scale.setScalar(.69);
  flowers.position.y = lip + .025;
  const stemMaterial = new T.MeshStandardMaterial({ color: '#557548', roughness: .9 });
  const tie = new T.Vector3(0, -.09, 0);
  const vertical = new T.Vector3(0, 1, 0);
  for (const tip of [[0, .16, .035], [-.075, .12, -.035], [.145, .105, .035], [-.15, .10, .09]]) {
    const end = new T.Vector3(...tip);
    const direction = end.clone().sub(tie);
    const stem = new T.Mesh(new T.CylinderGeometry(.0035, .0055, direction.length(), 6), stemMaterial);
    stem.position.copy(tie).lerp(end, .5);
    stem.quaternion.setFromUnitVectors(vertical, direction.normalize());
    flowers.add(stem);
  }
  vessel.add(flowers);
  return flowers;
}

export class VisitorFlowerBouquet {
  private readonly button = document.createElement('button');
  private readonly inspect = document.createElement('button');
  private readonly tryVase = document.createElement('button');
  private vaseOffer: Vase | null = null;
  private vaseTrial: { vase: Vase; flowers: T.Group } | null = null;
  private readonly dialog = document.createElement('dialog');
  private readonly main: HTMLSelectElement;
  private readonly accent: HTMLSelectElement;
  private readonly leafChoice: HTMLInputElement;
  private sourceLeaf: T.Object3D | null = null;
  private goldenLeaf = false;
  private readonly mount = new T.Group();
  private readonly rootRotation = new T.Quaternion();
  private scope: string | null = null;
  private offer: Bed | null = null;
  private source: Bed | null = null;
  private shared?: HeldBouquet;
  get flowers() { return this.tryingVase ? undefined : this.shared; }
  private committed = false;
  private inspecting = false;
  private model: T.Group | null = null;
  private language = '';

  constructor(private readonly host: HTMLElement, root: T.Group, releaseView: () => void,
    private readonly hands: () => VisitorHandSlot) {
    this.mount.name = 'visitor-flower-bouquet';
    this.mount.visible = false;
    root.add(this.mount);
    this.button.id = 'visitor-flower-bouquet';
    this.button.type = 'button';
    this.button.className = 'primary';
    this.button.dataset.i18nVerbatim = '';
    this.button.hidden = true;
    this.inspect.id = 'visitor-bouquet-inspect';
    this.inspect.type = 'button';
    this.inspect.className = 'primary';
    this.inspect.dataset.i18nVerbatim = '';
    this.inspect.hidden = true;
    this.inspect.onclick = () => {
      if (this.inspect.hidden || !this.committed) return;
      releaseView();
      this.inspecting = !this.inspecting;
      this.paintInspect();
    };
    this.tryVase.id = 'visitor-bouquet-try-vase';
    this.tryVase.type = 'button';
    this.tryVase.className = 'primary';
    this.tryVase.dataset.i18nVerbatim = '';
    this.tryVase.hidden = true;
    this.tryVase.onclick = () => {
      const vase = this.vaseOffer;
      if (!vase || !this.committed || this.tryVase.hidden || this.vaseTrial) return;
      this.resumeWalking();
      releaseView();
      const arrangement = this.arrangement();
      const goldenLeaf = this.goldenLeaf;
      const preview = potteryClosePreview();
      const chinese = this.language === 'zh';
      if (!preview.open({
        title: chinese ? '花束与陶罐' : 'Bouquet in the clay pot',
        closeLabel: chinese ? '取回花束' : 'Take back bouquet',
        model: () => {
          const vessel = buildHomePottery(vase.pottery);
          vaseFlowers(vessel, arrangement, goldenLeaf);
          return vessel;
        },
        onClose: () => this.removeVaseFlowers(),
      })) return;
      this.vaseTrial = { vase, flowers: vaseFlowers(vase.model, arrangement, goldenLeaf) };
      this.mount.visible = false;
    };
    host.append(this.tryVase, this.inspect, this.button);
    this.dialog.id = 'visitor-bouquet-dialog';
    this.dialog.setAttribute('aria-labelledby', 'visitor-bouquet-title');
    this.dialog.dataset.i18nVerbatim = '';
    this.dialog.innerHTML = `
      <h2 id="visitor-bouquet-title"></h2>
      <label><span></span><select id="visitor-bouquet-main"></select></label>
      <label><span></span><select id="visitor-bouquet-accent"></select></label>
      <label class="visitor-bouquet-leaf" hidden><input type="checkbox" id="visitor-bouquet-golden-leaf"><span></span></label>
      <div class="visitor-bouquet-actions">
        <button id="visitor-bouquet-cancel" type="button"></button>
        <button id="visitor-bouquet-confirm" class="primary" type="button"></button>
      </div>`;
    document.body.append(this.dialog);
    const get = <E extends HTMLElement>(id: string) => this.dialog.querySelector<E>('#visitor-bouquet-' + id)!;
    this.main = get('main');
    this.accent = get('accent');
    this.leafChoice = get('golden-leaf');
    this.main.onchange = this.accent.onchange = () => this.preview();
    this.leafChoice.onchange = () => {
      if (!this.refreshLeaf()) return;
      this.goldenLeaf = this.leafChoice.checked;
      this.preview();
    };
    get('cancel').onclick = () => this.clear();
    get('confirm').onclick = () => {
      if (!this.dialog.open || !this.scope || !this.source || !this.model) return;
      this.refreshLeaf();
      this.hands().clear();
      this.committed = true;
      this.shared = {
        id: crypto.randomUUID(), ...this.arrangement(),
        ...(this.goldenLeaf ? { goldenLeaf: true } : {}),
      };
      this.source = null;
      this.sourceLeaf = null;
      this.dialog.close();
    };
    this.dialog.addEventListener('cancel', event => { event.preventDefault(); this.clear(); });
    // The scene catches Escape to release mouse look before native dialog cancellation.
    window.addEventListener('keydown', event => {
      if (event.key !== 'Escape' || !this.dialog.open) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      this.clear();
    }, true);
    this.dialog.addEventListener('close', () => {
      if (this.source && !this.dialog.open) this.clear();
    });
    this.button.onclick = () => {
      if (this.button.hidden || !this.scope) return;
      if (this.committed) { this.clear(); return; }
      if (!this.offer) return;
      releaseView();
      this.source = this.offer;
      this.sourceLeaf = this.hands().leafForBouquet(this.scope);
      this.leafChoice.parentElement!.hidden = !this.sourceLeaf;
      this.leafChoice.checked = false;
      this.main.value = this.source.arrangement.main;
      this.accent.value = this.source.arrangement.accent;
      this.dialog.showModal();
      this.preview();
    };
  }

  get holding() { return this.model !== null; }
  get faceViewer() { return this.dialog.open || this.inspecting; }
  get tryingVase() { return !!this.vaseTrial; }
  get previewing() { return this.dialog.open && !this.committed && !!this.model; }
  get closeView() { return (this.previewing || this.inspecting) && this.mount.visible; }
  flowerCentre() { return this.mount.localToWorld(new T.Vector3(0, .30, 0)); }
  resumeWalking() { this.inspecting = false; }

  frame(scope: string | null, site: Site | null, available: boolean, mayCarry: boolean) {
    if (scope !== this.scope) {
      this.clear();
      this.scope = scope;
    }
    this.offer = scope && site && (available || this.dialog.open) ? nearbyBed(site) : null;
    if (this.source && (!this.offer || this.offer.model !== this.source.model ||
        this.offer.object.version !== this.source.object.version)) this.clear();
    this.copy();
    if (this.sourceLeaf) this.refreshLeaf();
    if (!mayCarry) this.resumeWalking();
    const hidden = !scope || !mayCarry || this.dialog.open || !(this.committed || this.offer);
    this.button.hidden = hidden;
    this.inspect.hidden = hidden || !this.committed;
    this.paintInspect();
    this.host.toggleAttribute('data-visitor-bouquet', !hidden);
    const text = this.committed ? (this.language === 'zh' ? '收起花束' : 'Put away bouquet')
      : this.language === 'zh' ? '搭一束花' : 'Arrange a bouquet';
    if (this.button.textContent !== text) this.button.textContent = text;
  }

  frameVase(vase: Vase | null, site: Site | null, ready: boolean) {
    if (this.vaseTrial && (!site || !vase || vase.model !== this.vaseTrial.vase.model || !this.committed)) {
      if (this.vaseTrial) potteryClosePreview().close();
      this.removeVaseFlowers();
    }
    this.vaseOffer = null;
    if (ready && this.committed && !this.vaseTrial && site?.pose.grounded && vase) {
      const { world, pose } = site;
      const up = new T.Vector3(...pose.position);
      const point = vase.model.getWorldPosition(new T.Vector3());
      const eye = up.clone().multiplyScalar(pose.radius + .92);
      point.addScaledVector(point.clone().normalize(), .24);
      const metres = up.angleTo(point) * world.baseRadius;
      if (metres <= 1.85 && world.cameraDistance(eye, point, .035) + .07 >= eye.distanceTo(point)) this.vaseOffer = vase;
    }
    this.tryVase.hidden = !this.vaseOffer;
  }

  private removeVaseFlowers() {
    if (!this.vaseTrial) return;
    disposeObject3D(this.vaseTrial.flowers);
    this.vaseTrial = null;
  }

  attach(parcel: T.Object3D, visible: boolean) {
    this.mount.visible = visible && this.holding && !this.vaseTrial;
    if (!this.mount.visible) return;
    alignVisitorHandProp(this.mount, this.mount.parent!, parcel, this.rootRotation);
  }

  get renderedGoldenLeaf() {
    return this.mount.visible && !!this.model?.getObjectByName('bouquet-golden-leaf');
  }

  snapshot() {
    return { vase: !!this.vaseTrial, mode: this.committed ? 'carrying' : this.dialog.open ? 'preview' : 'idle',
      goldenLeaf: this.goldenLeaf, sourceLeafId: this.sourceLeaf?.uuid ?? null,
      main: this.holding ? this.main.value : null, accent: this.holding ? this.accent.value : null,
      centre: this.mount.visible ? this.mount.localToWorld(new T.Vector3(0, .27, 0)).toArray() : null,
      facing: this.mount.visible ? new T.Vector3(0, 0, 1).applyQuaternion(this.mount.getWorldQuaternion(new T.Quaternion())).toArray() : null };
  }

  private arrangement(): Arrangement {
    return { main: this.main.value as Flower, accent: this.accent.value as Flower };
  }

  private preview() {
    if (this.model) disposeObject3D(this.model);
    this.model = makeBouquet(this.arrangement(), true, this.goldenLeaf);
    this.mount.add(this.model);
  }

  private refreshLeaf() {
    if (this.sourceLeaf && this.scope && this.hands().leafForBouquet(this.scope) === this.sourceLeaf) return true;
    if (!this.sourceLeaf) return false;
    this.sourceLeaf = null;
    this.leafChoice.checked = false;
    this.leafChoice.parentElement!.hidden = true;
    if (this.goldenLeaf) {
      this.goldenLeaf = false;
      this.preview();
    }
    return false;
  }

  private clear() {
    if (this.vaseTrial) potteryClosePreview().close();
    this.removeVaseFlowers();
    if (this.model) disposeObject3D(this.model);
    this.model = null;
    this.mount.visible = false;
    this.source = null;
    this.sourceLeaf = null;
    this.goldenLeaf = false;
    this.shared = undefined;
    this.committed = this.inspecting = false;
    if (this.dialog.open) this.dialog.close();
  }

  private paintInspect() {
    const pressed = String(this.inspecting);
    if (this.inspect.getAttribute('aria-pressed') !== pressed) this.inspect.setAttribute('aria-pressed', pressed);
    const text = this.inspecting ? (this.language === 'zh' ? '退出近看' : 'Exit close view')
      : (this.language === 'zh' ? '看看花束' : 'Look at bouquet');
    if (this.inspect.textContent !== text) this.inspect.textContent = text;
  }

  private copy() {
    const lang = document.documentElement.lang.startsWith('zh') ? 'zh' : 'en';
    if (this.language === lang) return;
    this.language = lang;
    const zh = lang === 'zh';
    this.tryVase.textContent = zh ? '试插花束' : 'Try bouquet in pot';
    this.dialog.querySelector('h2')!.textContent = zh ? '搭一束花' : 'Arrange a bouquet';
    this.dialog.querySelector('#visitor-bouquet-cancel')!.textContent = zh ? '取消' : 'Cancel';
    this.dialog.querySelector('#visitor-bouquet-confirm')!.textContent = zh ? '确认花束' : 'Keep bouquet';
    this.leafChoice.parentElement!.querySelector('span')!.textContent = zh ? '配上手中金叶' : 'Add the golden leaf you picked up';
    for (const [select, label, initial] of [
      [this.main, zh ? '主花' : 'Main flowers', defaultFlowers.main],
      [this.accent, zh ? '配花' : 'Accent flowers', defaultFlowers.accent],
    ] as const) {
      const selected = select.value || initial;
      select.parentElement!.querySelector('span')!.textContent = label;
      select.replaceChildren(...Object.entries(flowers).map(([value, names]) => new Option(names[zh ? 0 : 1], value)));
      select.value = selected;
    }
  }
}
