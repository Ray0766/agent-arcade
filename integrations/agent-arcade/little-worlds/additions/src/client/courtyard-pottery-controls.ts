import { Box3, DirectionalLight, HemisphereLight, OrthographicCamera, Scene, Vector3, WebGLRenderer } from 'three';
import { disposeObject3D } from '../assets/claude-geometry/core/dispose.ts';
import { buildHomePottery } from './home-furniture-models.ts';
import { isHomePottery, sameHomePottery, type HomePottery } from '../shared/home.ts';
import type { Universe } from '../shared/planets.ts';
import { setAttribute, setText, translate } from './i18n.ts';
import './courtyard-pottery-controls.css';

type Choice = { id: string; pottery: HomePottery };

function glaze(value: HomePottery['glaze']) {
  return value === 'terracotta' ? 'Terracotta' : value === 'celadon' ? 'Celadon' : 'Original glaze';
}

export function createCourtyardPotteryControls(anchor: HTMLElement, save: (body: Record<string, unknown>) => Promise<void>,
  offerSample: (body: Record<string, unknown>) => Promise<void>) {
  const details = document.createElement('details'), title = document.createElement('summary');
  details.id = 'courtyard-pottery-tools';
  details.hidden = true;
  setText(title, 'Courtyard pottery exhibit');
  const status = document.createElement('p');
  status.setAttribute('role', 'status');
  const list = document.createElement('select');
  list.id = 'courtyard-pottery-choice';
  setAttribute(list, 'aria-label', 'Choose saved pottery');
  const actions = document.createElement('div');
  actions.className = 'edit-row';
  const publish = document.createElement('button'), clear = document.createElement('button');
  publish.type = clear.type = 'button';
  publish.className = 'primary';
  clear.className = 'quiet';
  publish.id = 'courtyard-pottery-publish';
  clear.id = 'courtyard-pottery-clear';
  setText(clear, 'Remove exhibit');
  const sample = document.createElement('button');
  sample.id = 'courtyard-pottery-offer-sample';
  sample.type = 'button';
  sample.className = 'quiet';
  sample.dataset.i18nVerbatim = '';
  actions.append(publish, clear, sample);
  details.append(title, status, list, actions);
  anchor.after(details);

  let current: Universe | null = null, writable = false, signature = '', choices: Choice[] = [];
  function paint() {
    const displayed = current?.currentPlanet.courtyardPottery;
    const picked = choices.find(item => item.id === list.value)?.pottery;
    list.disabled = !writable || !choices.length;
    publish.disabled = !writable || !picked || !!(displayed && sameHomePottery(displayed, picked));
    clear.disabled = !writable || !displayed;
    clear.hidden = !displayed;
    const offering = !!current?.currentPlanet.courtyardPotterySample;
    sample.hidden = !displayed;
    sample.disabled = !writable || !displayed;
    const zh = document.documentElement.lang.startsWith('zh');
    const sampleLabel = offering ? (zh?'撤下样题':'Withdraw sample') : (zh?'用这只罐出样':'Offer as pottery sample');
    if(sample.textContent!==sampleLabel)sample.textContent=sampleLabel;
    setText(publish, displayed ? 'Replace exhibit' : 'Exhibit pottery');
    setText(status, !choices.length ? 'Save a pottery piece on a greenery shelf first.'
      : displayed ? 'One saved pottery piece is on display.' : 'No pottery on display.');
  }
  function commit(itemId: string | null) {
    if (!current || !writable || (itemId ? publish.disabled : clear.disabled)) return;
    const { currentPlanet, player } = current;
    void save({ planetId: currentPlanet.id, expectedRevision: currentPlanet.revision,
      expectedPottery: currentPlanet.courtyardPottery ?? null,
      expectedHomeVersion: player.home?.interior.version, visitEpoch: player.location?.visitEpoch ?? 0, itemId });
  }
  list.onchange = paint;
  publish.onclick = () => { if (list.value) commit(list.value); };
  clear.onclick = () => commit(null);
  sample.onclick = () => {
    const exhibit=current?.currentPlanet.courtyardPottery;
    if(!current || !writable || !exhibit)return;
    const version=current.currentPlanet.courtyardPotterySample ?? null;
    void offerSample({planetId:current.currentPlanet.id,visitEpoch:current.player.location?.visitEpoch ?? 0,
      expectedPottery:exhibit,expectedVersion:version,offer:version===null});
  };
  return {
    frame(universe: Universe | null, available: boolean, enabled: boolean) {
      const home = universe?.player.home;
      current = available && home?.canEdit && home.planetId === universe?.currentPlanet.id ? universe : null;
      details.hidden = !current;
      writable = !!current && enabled;
      if (!current) details.open = false;
      const next = current && home ? home.interior.items.flatMap(item => item.kind === 'shelf' && item.shelfStyle === 'greenery' && isHomePottery(item.pottery)
        ? [{ id: item.id, pottery: item.pottery }] : []) : [];
      const key = JSON.stringify([current?.currentPlanet.id, document.documentElement.lang, next]);
      if (key !== signature) {
        signature = key;
        choices = next;
        const selection = list.value;
        const option = new Option(translate('Choose saved pottery'), '');
        list.replaceChildren(option, ...next.map(({ id, pottery }, index) => {
          return new Option(`${index + 1}. ${describePottery(pottery)}`, id);
        }));
        if (next.some(item => item.id === selection)) list.value = selection;
      }
      paint();
    },
  };
}

const text = (zh:string,en:string) => document.documentElement.lang.startsWith('zh') ? zh : en;

export function describePottery(pottery:HomePottery) {
  const label=translate(glaze(pottery.glaze)), belly=Math.round(pottery.belly*100), mouth=Math.round(pottery.mouth*100);
  return `${label} · ${text('腹','Belly')} ${belly} · ${text('口','Mouth')} ${mouth}`;
}

export function mountPottery(canvas:HTMLCanvasElement,pottery:HomePottery) {
  let renderer:WebGLRenderer;
  try { renderer = new WebGLRenderer({canvas,antialias:true,alpha:true}); }
  catch { canvas.hidden=true; return; }
  const scene = new Scene(), camera = new OrthographicCamera();
  const key = new DirectionalLight('#fff1dc',2.1);
  key.position.set(1.2,2,1.4);
  const model = buildHomePottery(pottery);
  scene.add(new HemisphereLight('#fff5e8','#6b877c',2),key,model);
  const bounds = new Box3().setFromObject(model), centre = bounds.getCenter(new Vector3());
  const size = bounds.getSize(new Vector3()), span = Math.max(size.x,size.y,size.z)*.68;
  camera.position.copy(centre).add(new Vector3(.78,.94,1.84));
  camera.lookAt(centre);
  renderer.setPixelRatio(Math.min(devicePixelRatio,1.5));
  const draw = () => {
    const {width,height} = canvas.getBoundingClientRect();
    if (width<1 || height<1) return;
    const vertical = span*Math.max(1,height/width), horizontal = vertical*width/height;
    camera.left=-horizontal; camera.right=horizontal; camera.top=vertical; camera.bottom=-vertical;
    camera.updateProjectionMatrix();
    renderer.setSize(width,height,false);
    renderer.render(scene,camera);
  };
  const observer = new ResizeObserver(draw);
  observer.observe(canvas);
  draw();
  return () => {observer.disconnect(); disposeObject3D(model); renderer.dispose(); renderer.forceContextLoss();};
}
