import { isHomePottery, sameHomePottery, type HomePottery } from '../shared/home.ts';
import type { CourtyardStudyPottery } from '../shared/courtyard-study-pottery.ts';
import type { Universe } from '../shared/planets.ts';
import { Box3, DirectionalLight, HemisphereLight, OrthographicCamera, Scene, Vector3, WebGLRenderer } from 'three';
import { disposeObject3D } from '../assets/claude-geometry/core/dispose.ts';
import { buildHomePottery } from './home-furniture-models.ts';
import { setAttribute, setText, translate } from './i18n.ts';
import './courtyard-pottery-controls.css';

type Choice = { id: string; pottery: HomePottery };
const studySource = 'study';
const studyOption = 'study:kept';
const text = (zh:string,en:string) => document.documentElement.lang.startsWith('zh') ? zh : en;
const studyLabel = () => text('我留下的合捏陶罐','My saved shared pottery');
type StudyPreview = { work:CourtyardStudyPottery; revision:number; previous:HomePottery|null };

function glaze(value: HomePottery['glaze']) {
  return value === 'terracotta' ? 'Terracotta' : value === 'celadon' ? 'Celadon' : 'Original glaze';
}

export function createCourtyardPotteryControls(anchor: HTMLElement, save: (body: Record<string, unknown>) => Promise<boolean>,
  offerSample: (body: Record<string, unknown>) => Promise<void>, readStudy: () => Promise<CourtyardStudyPottery|null>) {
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
  const preview = document.createElement('section');
  let canvas = document.createElement('canvas');
  const caption = document.createElement('p'), previewActions = document.createElement('div');
  const cancel = document.createElement('button'), confirm = document.createElement('button');
  preview.id = 'courtyard-pottery-study-preview';
  preview.dataset.i18nVerbatim = '';
  preview.hidden = true;
  cancel.type = confirm.type = 'button';
  cancel.id = 'courtyard-pottery-study-cancel';
  confirm.id = 'courtyard-pottery-study-confirm';
  cancel.className = 'quiet';
  confirm.className = 'primary';
  previewActions.className = 'edit-row';
  previewActions.append(cancel,confirm);
  preview.append(canvas,caption,previewActions);
  details.append(title, status, list, preview, actions);
  anchor.after(details);

  let current: Universe | null = null, writable = false, signature = '', choices: Choice[] = [];
  let scope = '', generation = 0, study:CourtyardStudyPottery|null = null;
  let trial:StudyPreview|null = null, disposeModel:(()=>void)|undefined;
  let shelfPreview: Choice | undefined;
  let reading = false, saving = false, problem:'changed'|'unavailable'|null = null;
  const site = () => current ? `${current.currentPlanet.id}/${current.player.location?.visitEpoch ?? 0}` : '';

  function clearTrial() {
    trial = null;
    shelfPreview = undefined;
    disposeModel?.();
    disposeModel = undefined;
    preview.hidden = true;
  }

  async function loadStudy() {
    if (!scope || reading) return;
    const request = generation;
    reading = true;
    try {
      const result = await readStudy();
      if (generation === request && details.open && site() === scope) study = result;
    } catch {
      if (generation === request && details.open && site() === scope) problem ??= 'unavailable';
    } finally {
      if (generation === request) reading = false;
      paint();
    }
  }

  function syncOpen() {
    const next = details.open ? site() : '';
    if (next === scope) return;
    scope = next;
    generation++;
    study = null;
    reading = saving = false;
    problem = null;
    clearTrial();
    if (scope) void loadStudy();
  }

  function showModel(pottery: HomePottery) {
    const nextCanvas = document.createElement('canvas');
    nextCanvas.setAttribute('role','img');
    canvas.replaceWith(nextCanvas);
    canvas = nextCanvas;
    preview.hidden = false;
    disposeModel = mountPottery(canvas,pottery);
  }

  function openTrial() {
    if (!current || !writable || !study || saving || trial || !details.open) return;
    trial = { work:study, revision:current.currentPlanet.revision, previous:current.currentPlanet.courtyardPottery ?? null };
    problem = null;
    showModel(study.pottery);
    paint();
    cancel.focus({preventScroll:true});
  }

  async function publishStudy() {
    if (!trial || !current || !writable || saving || !details.open || trial.work.version !== study?.version || site() !== scope) return;
    const request = generation;
    const { work, revision, previous } = trial;
    const body = {source:studySource,expectedStudyVersion:work.version,planetId:current.currentPlanet.id,
      visitEpoch:current.player.location?.visitEpoch ?? 0,expectedRevision:revision,expectedPottery:previous};
    clearTrial();
    saving = true;
    paint();
    let saved = false;
    try { saved = await save(body); } catch { /* The ordinary command reports its error. */ }
    if (generation !== request || !details.open || site() !== scope) return;
    saving = false;
    if (!saved) {
      study = null;
      problem = 'changed';
      list.value = '';
      void loadStudy();
    }
    paint();
    if (!list.disabled) list.focus({preventScroll:true});
  }
  function paint() {
    const nextKey = JSON.stringify([current?.currentPlanet.id,document.documentElement.lang,choices,study?.version,study?.pottery]);
    if (nextKey !== signature) {
      signature = nextKey;
      const selection = list.value;
      const option = new Option(translate('Choose saved pottery'), '');
      const shelves = choices.map(({id,pottery},index)=>new Option(`${index+1}. ${describe(pottery)}`,id));
      const works = study ? [new Option(`${studyLabel()} · ${describe(study.pottery)}`,studyOption)] : [];
      list.replaceChildren(option,...shelves,...works);
      if (choices.some(item=>item.id===selection) || selection===studyOption && study) list.value=selection;
    }
    const displayed = current?.currentPlanet.courtyardPottery;
    const choosingStudy = list.value===studyOption;
    const shelf = choosingStudy ? undefined : choices.find(item => item.id === list.value);
    const picked = choosingStudy ? study?.pottery : shelf?.pottery;
    if (!trial && current && details.open && shelf) {
      if (shelfPreview?.id !== shelf.id || !sameHomePottery(shelfPreview.pottery, shelf.pottery)) {
        clearTrial();
        shelfPreview = shelf;
        showModel(shelf.pottery);
      }
      setText(caption, describe(shelf.pottery), true);
      canvas.setAttribute('aria-label', caption.textContent ?? '');
    } else if (shelfPreview) {
      clearTrial();
    }
    previewActions.hidden = !trial;
    list.disabled = !writable || saving || (!choices.length && !study);
    publish.disabled = !writable || saving || !!trial || !picked || (!choosingStudy && !!(displayed && sameHomePottery(displayed, picked)));
    clear.disabled = !writable || saving || !!trial || !displayed;
    clear.hidden = !displayed;
    const offering = !!current?.currentPlanet.courtyardPotterySample;
    sample.hidden = !displayed;
    sample.disabled = !writable || saving || !!trial || !displayed;
    const zh = document.documentElement.lang.startsWith('zh');
    const sampleLabel = offering ? (zh?'撤下样题':'Withdraw sample') : (zh?'用这只罐出样':'Offer as pottery sample');
    if(sample.textContent!==sampleLabel)sample.textContent=sampleLabel;
    if (choosingStudy) setText(publish,text('预览合捏陶罐','Preview shared pottery'),true);
    else setText(publish, displayed ? 'Replace exhibit' : 'Exhibit pottery');
    if (problem==='changed') setText(status,text('藏品或展位有变化，请重新选择并预览。','The saved work or exhibit changed. Choose it and preview again.'),true);
    else if (problem==='unavailable') setText(status,text('暂时读不到合捏陶罐，重新打开可再试。','The shared pottery could not load. Reopen the panel to try again.'),true);
    else if (reading && !choices.length && !study) setText(status,text('正在查看已留作品…','Checking your saved pottery…'),true);
    else setText(status, !choices.length && !study && !displayed ? 'In Arrange room, select a bookcase and change its style to Greenery. Shape a pot, confirm the display, then save the layout.'
      : displayed ? 'One saved pottery piece is on display.' : 'No pottery on display.');
    if (trial) {
      setText(caption,`${studyLabel()} · ${describe(trial.work.pottery)}`,true);
      canvas.setAttribute('aria-label',caption.textContent ?? '');
      setText(cancel,text('取消','Cancel'),true);
      setText(confirm,trial.previous ? text('确认换展','Confirm replacement') : text('确认展出','Confirm exhibit'),true);
      confirm.disabled = !writable;
    }
  }
  function commit(itemId: string | null) {
    if (!current || !writable || (itemId ? publish.disabled : clear.disabled)) return;
    const { currentPlanet, player } = current;
    void save({ planetId: currentPlanet.id, expectedRevision: currentPlanet.revision,
      expectedPottery: currentPlanet.courtyardPottery ?? null,
      expectedHomeVersion: player.home?.interior.version, visitEpoch: player.location?.visitEpoch ?? 0, itemId });
  }
  details.ontoggle = () => { syncOpen(); paint(); };
  list.onchange = () => { clearTrial(); if(list.value===studyOption) openTrial(); paint(); };
  publish.onclick = () => { if (list.value===studyOption) openTrial(); else if(list.value) commit(list.value); };
  cancel.onclick = () => { clearTrial(); paint(); if(!list.disabled) list.focus({preventScroll:true}); };
  confirm.onclick = () => void publishStudy();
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
      syncOpen();
      choices = current && home ? home.interior.items.flatMap(item => item.kind === 'shelf' && item.shelfStyle === 'greenery' && isHomePottery(item.pottery)
        ? [{ id: item.id, pottery: item.pottery }] : []) : [];
      paint();
    },
  };
}

function describe(pottery:HomePottery) {
  const label=translate(glaze(pottery.glaze)), belly=Math.round(pottery.belly*100), mouth=Math.round(pottery.mouth*100);
  return `${label} · ${text('腹','Belly')} ${belly} · ${text('口','Mouth')} ${mouth}`;
}

function mountPottery(canvas:HTMLCanvasElement,pottery:HomePottery) {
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
