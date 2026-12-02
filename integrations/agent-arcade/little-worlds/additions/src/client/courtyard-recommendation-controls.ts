import './courtyard-recommendation.css';
import type { Universe } from '../shared/planets.ts';
import { recommendationKind, type RecommendationKind } from '../shared/courtyard-recommendation.ts';

export function recommendationName(kind: RecommendationKind, zh: boolean) {
  if (kind === 'radio') return zh ? '到收音机接奏' : 'Play a phrase at the radio';
  return kind === 'bed' ? (zh ? '到白石花圃搭花' : 'Arrange flowers at the stone bed') : (zh ? '到金叶树下拾叶' : 'Pick up a leaf by the golden tree');
}

export function createCourtyardRecommendationControls(parent: HTMLElement, save: (body: Record<string, unknown>) => Promise<void>) {
  const panel = document.createElement('details');
  panel.id = 'courtyard-recommendation-controls';
  panel.dataset.i18nVerbatim = '';
  panel.innerHTML = '<summary></summary><label><span></span><select id="courtyard-recommendation-choice"></select></label><div class="edit-row"><button type="button" class="primary" id="courtyard-recommendation-publish"></button><button type="button" class="quiet" id="courtyard-recommendation-remove"></button></div>';
  parent.after(panel);
  const select = panel.querySelector('select')!;
  const [publish, remove] = panel.querySelectorAll('button');
  let current: Universe | null = null, writable = false, key = '';
  function paint() {
    const zh = document.documentElement.lang.startsWith('zh');
    const active = current?.currentPlanet.courtyardRecommendation?.objectId;
    publish.textContent = zh ? '写到院落牌' : 'Write to courtyard sign';
    remove.textContent = zh ? '撤下推荐' : 'Remove recommendation';
    publish.disabled = !writable || !select.value || select.value === active;
    remove.disabled = !writable || !active;
    select.disabled = !writable;
  }
  async function commit(objectId: string | null) {
    if (!current || (objectId ? publish.disabled : remove.disabled)) return;
    const { currentPlanet: planet, player } = current;
    writable = false;
    paint();
    await save({ planetId: planet.id, objectId, expectedObjectId: planet.courtyardRecommendation?.objectId ?? null,
      expectedRevision: planet.revision, visitEpoch: player.location?.visitEpoch ?? 0 });
  }
  select.onchange = paint;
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
      const next = JSON.stringify([current?.currentPlanet.id, zh, choices, active]);
      if (next !== key) {
        key = next;
        panel.querySelector('summary')!.textContent = zh ? '院落推荐' : 'Courtyard recommendation';
        panel.querySelector('label span')!.textContent = zh ? '推荐地点' : 'Destination';
        const totals = new Map<RecommendationKind, number>();
        const counts = new Map<RecommendationKind, number>();
        for (const { kind } of choices) totals.set(kind, (totals.get(kind) ?? 0) + 1);
        select.replaceChildren(new Option(zh ? '选择已摆放的花圃、树或收音机' : 'Choose a placed bed, tree or radio', ''),
          ...choices.map(({id, kind}) => {
            const index = (counts.get(kind) ?? 0) + 1;
            counts.set(kind, index);
            const suffix = (totals.get(kind) ?? 0) > 1 ? ' · ' + index : '';
            return new Option(recommendationName(kind, zh) + suffix, id);
          }));
        select.value = active ?? '';
      }
      paint();
    },
  };
}
