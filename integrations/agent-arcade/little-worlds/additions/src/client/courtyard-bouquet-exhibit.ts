import * as T from 'three';
import { disposeObject3D } from '../assets/claude-geometry/core/dispose.ts';
import type { HeldBouquet } from '../shared/bouquet-handoff.ts';
import type { BouquetColours, CourtyardBouquet, CourtyardBouquetUpdate } from '../shared/courtyard-bouquet.ts';
import type { courtyardLandmark } from '../shared/courtyard-arrival.ts';
import { heading } from '../shared/planet-plan/sphere.ts';
import { buildStudyBouquetVase } from './home-bouquet-display.ts';
import { potteryClosePreview } from './pottery-close-preview.ts';
import './courtyard-bouquet-exhibit.css';

type Landmark = NonNullable<ReturnType<typeof courtyardLandmark>>;
interface Site {
  planetId: string;
  visitEpoch: number;
  landmark: Landmark;
  owner: boolean;
  near: boolean;
  interactive: boolean;
  displayed?: CourtyardBouquet;
}

export function createCourtyardBouquetExhibit(scene: T.Scene, surfacePoint: (up: T.Vector3) => T.Vector3,
    host: HTMLElement, read: () => Promise<HeldBouquet | null>, save: (body: CourtyardBouquetUpdate) => Promise<void>,
    prepareCloseView: () => void) {
  const root = new T.Group();
  root.name = 'courtyard-bouquet-exhibit';
  scene.add(root);
  const support = new T.MeshStandardMaterial({ color: '#8f7050', roughness: .92 });
  const shelf = new T.Mesh(new T.BoxGeometry(.45, .07, .36), support);
  const brace = new T.Mesh(new T.BoxGeometry(.095, .24, .12), support);
  shelf.position.set(-.43, .37, .21);
  brace.position.set(-.24, .25, .13);
  root.add(shelf, brace);
  root.visible = false;
  let model: T.Object3D | undefined, modelKey = '';
  const panel = document.createElement('section');
  panel.id = 'courtyard-bouquet-tools';
  panel.dataset.i18nVerbatim = '';
  panel.hidden = true;
  const note = document.createElement('p');
  note.setAttribute('role','status');
  const add = (action: string) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.exhibit = action;
    panel.append(button);
    return button;
  };
  panel.append(note);
  const arrange = add('arrange'), confirm = add('confirm'), cancel = add('cancel'),
    remove = add('remove'), inspect = add('inspect');
  host.append(panel);
  let site: Site | null = null, scope = '', publicVersion: string | null = null;
  let trial: HeldBouquet | undefined, pending = 0, sequence = 0, problem = '', message = '', previewScope = '';
  let painted = '';
  const colour = (flowers: BouquetColours) => {
    const name = (key: BouquetColours['main']) => key === 'gold' ? tr('金色','Gold') : tr('珊瑚色','Coral');
    return tr('主花 ','Main ') + name(flowers.main) + ' · ' + tr('配花 ','Accent ') + name(flowers.accent);
  };
  function tr(chinese: string, english: string) { return document.documentElement.lang.startsWith('zh') ? chinese : english; }

  function paint() {
    const current = site;
    const writable = !!current?.owner && current.interactive;
    const shown = !!current?.near && (current.interactive || pending > 0 || !!previewScope);
    panel.hidden = !shown || !(current?.owner || current?.displayed);
    const key = JSON.stringify([shown, writable, current?.owner, current?.displayed, trial, pending, problem, message, previewScope, document.documentElement.lang]);
    if (painted === key) return;
    painted = key;
    arrange.hidden = !writable || !!trial;
    confirm.hidden = !writable || !trial;
    cancel.hidden = !writable || !trial;
    remove.hidden = !writable || !current?.displayed || !!trial;
    inspect.hidden = !current?.displayed || !!trial;
    for (const button of [arrange,confirm,cancel,remove,inspect]) button.disabled = !!pending;
    arrange.textContent = current?.displayed ? tr('预览换展','Preview replacement') : tr('展出书房花束','Exhibit study bouquet');
    confirm.textContent = tr('确认展出','Confirm exhibit');
    cancel.textContent = tr('取消预览','Cancel preview');
    remove.textContent = tr('撤下花束','Remove bouquet');
    inspect.textContent = tr('近看展出花束','Inspect exhibited bouquet');
    note.textContent = problem || message || (trial ? colour(trial) + '。' +
      tr('预览在牌旁，确认后获准访客可见。','Preview by the sign. Approved visitors can see it after confirmation.') :
      current?.displayed ? colour(current.displayed) : '');
    note.hidden = !note.textContent;
  }

  arrange.onclick = async () => {
    if (!site?.owner || !site.near || !site.interactive || pending) return;
    const ticket = pending = ++sequence;
    problem = message = '';
    paint();
    try {
      const bouquet = await read();
      if (pending !== ticket) return;
      if (bouquet) trial = bouquet;
      else message = tr('请先在书房留一束合搭花。','Keep a jointly arranged bouquet in your study first.');
    } catch {
      if (pending === ticket) problem = tr('暂时读不到书房花束。','The study bouquet could not be read.');
    } finally {
      if (pending === ticket) pending = 0;
      paint();
    }
  };

  async function commit(studyVersion: string | null) {
    if (!site?.owner || !site.near || !site.interactive || pending) return;
    const ticket = pending = ++sequence;
    const { planetId, visitEpoch } = site;
    problem = message = '';
    paint();
    try {
      await save({ planetId, visitEpoch, expectedVersion: publicVersion, studyVersion });
      if (pending === ticket) trial = undefined;
    } catch {
      if (pending === ticket) {
        trial = undefined;
        problem = tr('展位或书房花束有变化，请重新预览。','The exhibit or study bouquet changed. Preview again.');
      }
    } finally {
      if (pending === ticket) pending = 0;
      paint();
    }
  }

  confirm.onclick = () => { if (trial) void commit(trial.id); };
  cancel.onclick = () => { trial = undefined; problem = message = ''; paint(); arrange.focus({ preventScroll: true }); };
  remove.onclick = () => { if (site?.displayed) void commit(null); };
  inspect.onclick = () => {
    const colours = site?.displayed;
    if (!colours || !site?.near || !site.interactive || pending) return;
    prepareCloseView();
    const preview = potteryClosePreview();
    const handle = scope + '/' + colours.version;
    if (preview.open({
      title: tr('院落花束','Courtyard bouquet') + ' · ' + colour(colours),
      closeLabel: tr('回到院落','Back to the courtyard'),
      model: () => buildStudyBouquetVase(colours),
      onClose: () => { previewScope = ''; if (!panel.hidden) inspect.focus({ preventScroll: true }); },
    })) previewScope = handle;
  };

  return {
    frame(next: Site | null) {
      const nextScope = next ? [next.planetId, next.visitEpoch, ...next.landmark.position].join('/') : '';
      const nextVersion = next?.displayed?.version ?? null;
      if (scope !== nextScope || publicVersion !== nextVersion || !next?.near) {
        trial = undefined;
        pending = 0;
        problem = message = '';
      }
      scope = nextScope;
      publicVersion = nextVersion;
      site = next;
      if (previewScope && (!next?.near || previewScope !== scope + '/' + publicVersion)) {
        panel.hidden = true;
        potteryClosePreview().close();
      }
      const flowers = trial ?? next?.displayed;
      const key = flowers ? scope + '/' + flowers.main + '/' + flowers.accent : '';
      if (modelKey !== key) {
        if (model) disposeObject3D(model);
        model = undefined;
        modelKey = key;
        if (next && flowers) {
          const up = new T.Vector3(...next.landmark.position);
          const forward = new T.Vector3(...heading(next.landmark.position, next.landmark.toward));
          root.position.copy(surfacePoint(up));
          root.quaternion.setFromRotationMatrix(new T.Matrix4().makeBasis(new T.Vector3().crossVectors(up,forward),up,forward));
          model = buildStudyBouquetVase(flowers);
          model.scale.setScalar(1.27);
          model.position.set(-.43,.406,.21);
          root.add(model);
        }
      }
      root.visible = !!model;
      paint();
    },
  };
}
