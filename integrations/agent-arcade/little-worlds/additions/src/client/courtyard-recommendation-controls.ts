import './courtyard-recommendation.css';
import type { Universe } from '../shared/planets.ts';
import { recommendationKind, type RecommendationKind } from '../shared/courtyard-recommendation.ts';

import { COURTYARD_RADIO_TRACKS, type CourtyardRadioTrack } from './ambient-music.ts';

export function recommendationName(kind: RecommendationKind, zh: boolean, track?: CourtyardRadioTrack) {
  if (kind === 'radio' && track) {
    const song = COURTYARD_RADIO_TRACKS[track][zh ? 'zh' : 'en'];
    return zh ? '到收音机听《' + song + '》' : 'Visit the radio for ' + song;
  }
  if (kind === 'radio') return zh ? '到收音机接奏' : 'Play a phrase at the radio';
  return kind === 'bed' ? (zh ? '到白石花圃搭花' : 'Arrange flowers at the stone bed') : (zh ? '到金叶树下拾叶' : 'Pick up a leaf by the golden tree');
}

export function createCourtyardRecommendationControls(parent: HTMLElement, save: (body: Record<string, unknown>) => Promise<void>) {
  const panel = document.createElement('details');
  panel.id = 'courtyard-recommendation-controls';
  panel.dataset.i18nVerbatim = '';
  panel.innerHTML = '<summary></summary><label><span></span><select id="courtyard-recommendation-choice"></select></label><label hidden><span></span><select id="courtyard-recommendation-track"></select></label><div class="edit-row"><button type="button" class="primary" id="courtyard-recommendation-publish"></button><button type="button" class="quiet" id="courtyard-recommendation-remove"></button></div>';
  parent.after(panel);
  const select = panel.querySelector('select')!;
  const song = panel.querySelector<HTMLSelectElement>('#courtyard-recommendation-track')!;
  const songLabel = song.parentElement!;
  const isRadio = () => select.selectedOptions[0]?.dataset.kind === 'radio';
  const [publish, remove] = panel.querySelectorAll('button');
  let current: Universe | null = null, writable = false, key = '';
  function paint() {
    const zh = document.documentElement.lang.startsWith('zh');
    const active = current?.currentPlanet.courtyardRecommendation?.objectId;
    publish.textContent = zh ? '写到院落牌' : 'Write to courtyard sign';
    remove.textContent = zh ? '撤下推荐' : 'Remove recommendation';
    songLabel.hidden = !isRadio();
    song.disabled = !writable || !isRadio();
    const sameSong = (isRadio() ? song.value : '') === (current?.currentPlanet.courtyardRecommendation?.track ?? '');
    publish.disabled = !writable || !select.value || (select.value === active && sameSong);
    remove.disabled = !writable || !active;
    select.disabled = !writable;
  }
  async function commit(objectId: string | null) {
    if (!current || (objectId ? publish.disabled : remove.disabled)) return;
    const { currentPlanet: planet, player } = current;
    writable = false;
    paint();
    await save({ planetId: planet.id, objectId, expectedObjectId: planet.courtyardRecommendation?.objectId ?? null,
      track: objectId && isRadio() ? song.value || null : null,
      expectedVersion: planet.courtyardRecommendation?.version ?? null, expectedRevision: planet.revision, visitEpoch: player.location?.visitEpoch ?? 0 });
  }
  function restoreSong() {
    const active = current?.currentPlanet.courtyardRecommendation;
    song.value = active?.objectId === select.value ? active.track ?? '' : '';
  }
  select.onchange = () => { restoreSong(); paint(); };
  song.onchange = paint;
  publish.onclick = () => void commit(select.value);
  remove.onclick = () => void commit(null);
  return {
    frame(universe: Universe | null, visible: boolean, enabled: boolean) {
      current = visible && universe?.currentPlanet.mine ? universe : null;
      writable = !!current && enabled;
      panel.hidden = !current;
      if (!current) panel.open = false;
      const zh = document.documentElement.lang.startsWith('zh');
      const choices = current?.currentPlanet.objects.flatMap(object => {
        const kind = recommendationKind(object);
        return kind ? [{ id: object.id, kind }] : [];
      }) ?? [];
      const active = current?.currentPlanet.courtyardRecommendation?.objectId;
      const next = JSON.stringify([current?.currentPlanet.id, zh, choices, active, current?.currentPlanet.courtyardRecommendation?.version]);
      if (next !== key) {
        key = next;
        panel.querySelector('summary')!.textContent = zh ? '院落推荐' : 'Courtyard recommendation';
        panel.querySelector('label span')!.textContent = zh ? '推荐地点' : 'Destination';
        songLabel.querySelector('span')!.textContent = zh ? '推荐曲目' : 'Recommended track';
        song.replaceChildren(new Option(zh ? '只推荐地点' : 'Destination only', ''),
          ...Object.entries(COURTYARD_RADIO_TRACKS).map(([id, names]) => new Option(names[zh ? 'zh' : 'en'], id)));
        const totals = new Map<RecommendationKind, number>();
        const counts = new Map<RecommendationKind, number>();
        for (const { kind } of choices) totals.set(kind, (totals.get(kind) ?? 0) + 1);
        select.replaceChildren(new Option(zh ? '选择已摆放的花圃、树或收音机' : 'Choose a placed bed, tree or radio', ''),
          ...choices.map(({id, kind}) => {
            const index = (counts.get(kind) ?? 0) + 1;
            counts.set(kind, index);
            const suffix = (totals.get(kind) ?? 0) > 1 ? ' · ' + index : '';
            const option = new Option(recommendationName(kind, zh) + suffix, id);
            option.dataset.kind = kind;
            return option;
          }));
        select.value = active ?? '';
        restoreSong();
      }
      paint();
    },
  };
}
