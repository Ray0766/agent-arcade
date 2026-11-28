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
          const { belly, mouth } = pottery, label = translate(glaze(pottery.glaze));
          const desc = document.documentElement.lang.startsWith('zh')
            ? `${index + 1}. ${label} · 腹 ${Math.round(belly * 100)} · 口 ${Math.round(mouth * 100)}`
            : `${index + 1}. ${label} · Belly ${Math.round(belly * 100)} · Mouth ${Math.round(mouth * 100)}`;
          return new Option(desc, id);
        }));
        if (next.some(item => item.id === selection)) list.value = selection;
      }
      paint();
    },
  };
}
