import * as T from 'three';
import type { CourtyardRecommendation } from '../shared/courtyard-recommendation.ts';
import { distance } from '../shared/world.ts';
import { isCourtyardRadio, RADIO_REACH, RADIO_EYE_HEIGHT, RADIO_AIM_HEIGHT } from '../shared/courtyard-radio.ts';
import type { PlacedObject } from '../shared/planets.ts';
import type { GroundWorld, GroundPose } from '../shared/physics/world.ts';
import { COURTYARD_RADIO_TRACKS, type CourtyardRadioAudio, type CourtyardRadioTrack, type RadioAudioStatus } from './ambient-music.ts';
import { setCourtyardRadioIndicator } from './courtyard-radio-art.ts';
import { RadioPhrase } from './radio-phrase.ts';

type Radio = { object: PlacedObject; model: T.Group };
type RadioScene = {
  world: GroundWorld;
  pose: GroundPose;
  objects: readonly PlacedObject[];
  getModel(id: string): T.Group | undefined;
};

export class VisitorCourtyardRadio {
  private readonly button = document.createElement('button');
  private readonly recommendedButton = document.createElement('button');
  private recommendation?: CourtyardRecommendation;
  private pendingSong?: object;
  private readonly trackLabel = document.createElement('label');
  private readonly trackCaption = document.createElement('span');
  private readonly trackSelect = document.createElement('select');
  private readonly tracks = new Map<string, CourtyardRadioTrack>();
  private scope: string | null = null;
  private guestActivities = true;
  private nearby: Radio | null = null;
  private active: Radio | null = null;
  private readonly phrase: RadioPhrase;
  private phraseRadio: Radio | null = null;
  private indicator: RadioAudioStatus = 'off';

  constructor(private readonly panel: HTMLElement, private readonly audio: CourtyardRadioAudio,
    private readonly canInteract: (trackSelect?: HTMLSelectElement) => boolean,
    private readonly readRecommendation?: () => Promise<CourtyardRecommendation | undefined>) {
    this.button.id = 'visitor-courtyard-radio';
    this.button.className = 'primary';
    this.button.type = 'button';
    this.button.hidden = true;
    this.button.dataset.i18nVerbatim = '';
    this.button.onclick = () => this.toggle();
    this.trackLabel.className = 'courtyard-radio-track';
    this.trackLabel.hidden = true;
    this.trackLabel.dataset.i18nVerbatim = '';
    this.trackSelect.id = 'visitor-courtyard-radio-track';
    for (const track of Object.keys(COURTYARD_RADIO_TRACKS)) this.trackSelect.add(new Option('', track));
    this.trackSelect.onchange = () => this.selectTrack();
    this.trackLabel.append(this.trackCaption, this.trackSelect);
    this.recommendedButton.type = 'button';
    this.recommendedButton.id = 'courtyard-recommendation-listen';
    this.recommendedButton.dataset.i18nVerbatim = '';
    this.recommendedButton.hidden = true;
    this.recommendedButton.onclick = () => void this.listenToRecommendation();
    panel.append(this.button, this.trackLabel, this.recommendedButton);
    this.phrase = new RadioPhrase(panel, audio, () => this.canContinuePhrase(), on => {
      if (this.phraseRadio) setCourtyardRadioIndicator(this.phraseRadio.model, on ? 'playing' : 'quiet');
    }, () => this.stopPhrase(true));
    this.phrase.startButton.onclick = () => {
      if (!this.guestActivities || !this.scope || !this.nearby || !this.canInteract() || this.phrase.active) return;
      this.stop();
      this.phraseRadio = this.nearby;
      this.phrase.begin(this.track(this.nearby));
      this.paint();
    };
    window.addEventListener('pagehide', () => this.setVisit(null, false));
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.setVisit(null, false);
    });
  }

  get trackControl() { return this.trackSelect; }

  setVisit(scope: string | null, canOffer: boolean, guestActivities = true) {
    if (scope !== this.scope) {
      this.stopPhrase();
      this.stop();
      this.nearby = null;
      this.tracks.clear();
      this.recommendation = undefined;
      this.pendingSong = undefined;
      this.scope = scope;
    }
    this.guestActivities = guestActivities;
    if (!canOffer) { this.nearby = null; this.stopPhrase(); }
    this.paint();
  }

  frame({ world, pose, objects, getModel }: RadioScene, canOffer: boolean) {
    if (!this.scope) return;
    const active = this.active;
    if (active && (getModel(active.object.id) !== active.model ||
      !objects.some(object => object.id === active.object.id && object.version === active.object.version))) this.stop();

    this.nearby = null;
    if (canOffer && !world.blocked(pose)) {
      const up = new T.Vector3(...pose.position);
      const eye = up.multiplyScalar(pose.radius + RADIO_EYE_HEIGHT);
      let reach = RADIO_REACH;
      for (const object of objects) {
        if (!isCourtyardRadio(object)) continue;
        const gap = distance(pose.position, object.position, world.baseRadius);
        if (gap > RADIO_REACH || (gap > reach && active?.object.id !== object.id)) continue;
        const model = getModel(object.id);
        const body = model?.getObjectByName('courtyard-radio');
        if (!model?.visible || !model.parent || !body) continue;
        const point = body.localToWorld(new T.Vector3(0, RADIO_AIM_HEIGHT, 0));
        if (world.cameraDistance(eye, point, .02) + .05 < eye.distanceTo(point)) continue;
        this.nearby = { object, model };
        if (this.active?.object.id === object.id) break;
        reach = gap;
      }
    }
    if (this.phrase.active && !this.canContinuePhrase()) this.stopPhrase();
    this.paint();
  }

  setRecommendation(value?: CourtyardRecommendation) {
    const last = this.recommendation;
    if (last?.version !== value?.version || last?.objectId !== value?.objectId) this.pendingSong = undefined;
    this.recommendation = value;
  }

  private nearbySong() {
    const value = this.recommendation;
    if (this.scope && this.guestActivities && value?.kind === 'radio' && value.version &&
      value.track && value.objectId === this.nearby?.object.id && !(this.phrase.active)) return value.track;
  }

  private async listenToRecommendation() {
    const track = this.nearbySong(), sign = this.recommendation, radio = this.nearby, scope = this.scope;
    if (!track || !sign || !radio || !this.readRecommendation || this.pendingSong || !this.canInteract(this.trackSelect)) return;
    const attempt = this.pendingSong = {};
    this.paint();
    try {
      const fresh = await this.readRecommendation();
      if (this.pendingSong !== attempt || !fresh || fresh.version !== sign.version || fresh.track !== track ||
        fresh.objectId !== radio.object.id || fresh.kind !== 'radio' || this.scope !== scope ||
        this.nearbySong() !== track || this.nearby?.model !== radio.model ||
        this.nearby.object.version !== radio.object.version || !this.canInteract(this.trackSelect)) return;
      this.tracks.set(radio.object.id, track);
      if (this.active?.model !== radio.model) this.stop();
      this.active = radio;
      this.audio.setRadioTrack(track);
    } catch {
      // The player can retry once the authorized read is available again.
    } finally {
      if (this.pendingSong === attempt) this.pendingSong = undefined;
      this.paint();
    }
  }

  toggle() {
    this.pendingSong = undefined;
    if (!this.scope || !this.nearby || !this.canInteract()) return false;
    if (this.phrase.active) return true;
    const next = this.nearby;
    const wasPlaying = next.object.id === this.active?.object.id;
    this.stop();
    if (!wasPlaying) {
      this.active = next;
      this.audio.setRadioTrack(this.track(next));
    }
    this.paint();
    return true;
  }

  snapshot() {
    return { nearby: this.nearby?.object.id ?? null, active: this.active?.object.id ?? null,
      state: this.indicator, track: this.nearby && this.track(this.nearby) };
  }

  private canContinuePhrase() {
    const radio = this.phraseRadio, near = this.nearby;
    return !!this.scope && !!radio && !!near && near.model === radio.model &&
      near.object.id === radio.object.id && near.object.version === radio.object.version && this.canInteract();
  }

  private stopPhrase(restoreFocus = false) {
    if (!this.phrase.active) return;
    this.phrase.stop();
    if (this.phraseRadio) setCourtyardRadioIndicator(this.phraseRadio.model, 'off');
    this.phraseRadio = null;
    if (restoreFocus) {
      this.paint();
      if (!this.phrase.startButton.hidden) this.phrase.startButton.focus();
    }
  }

  private track(radio: Radio): CourtyardRadioTrack {
    return this.tracks.get(radio.object.id) ?? 'evening-bells';
  }

  private selectTrack() {
    this.pendingSong = undefined;
    const next = this.nearby;
    const track = this.trackSelect.value as CourtyardRadioTrack;
    if (this.scope && next && !this.phrase.active && this.canInteract(this.trackSelect) && Object.hasOwn(COURTYARD_RADIO_TRACKS, track)) {
      this.tracks.set(next.object.id, track);
      if (next.object.id === this.active?.object.id) this.audio.setRadioTrack(track);
    }
    this.paint();
  }

  private stop() {
    if (!this.active) return;
    setCourtyardRadioIndicator(this.active.model, 'off');
    this.active = null;
    this.indicator = 'off';
    this.audio.setRadioTrack(null);
  }

  private paint() {
    const status = this.audio.radioStatus();
    if (this.active && this.indicator !== status) {
      this.indicator = status;
      setCourtyardRadioIndicator(this.active.model, status === 'playing' ? 'playing' : 'quiet');
    }
    const offer = !!this.scope && !!this.nearby;
    this.phrase.startButton.hidden = !this.guestActivities || !offer || this.phrase.active;
    this.button.disabled = this.trackSelect.disabled = this.phrase.active;
    this.button.hidden = !offer;
    this.trackLabel.hidden = !offer;
    this.panel.toggleAttribute('data-courtyard-radio', offer);
    const selected = !!this.nearby && this.nearby.object.id === this.active?.object.id;
    const zh = document.documentElement.lang.startsWith('zh');
    const song = this.nearbySong();
    if (!song) this.pendingSong = undefined;
    this.recommendedButton.hidden = !song;
    this.recommendedButton.disabled = !!this.pendingSong;
    if (song) {
      const name = COURTYARD_RADIO_TRACKS[song][zh ? 'zh' : 'en'];
      const text = zh ? '听房主推荐的《' + name + '》' : 'Play host recommendation: ' + name;
      if (this.recommendedButton.textContent !== text) this.recommendedButton.textContent = text;
    }
    const caption = zh ? '曲目' : 'Track';
    if (this.trackCaption.textContent !== caption) {
      this.trackCaption.textContent = caption;
      for (const option of this.trackSelect.options) {
        option.textContent = COURTYARD_RADIO_TRACKS[option.value as CourtyardRadioTrack][zh ? 'zh' : 'en'];
      }
    }
    const track = this.nearby ? this.track(this.nearby) : 'evening-bells';
    if (this.trackSelect.value !== track) this.trackSelect.value = track;
    const label = !selected ? (zh ? '播放收音机' : 'Play radio')
      : status === 'muted' ? (zh ? '停止收音机（静音）' : 'Stop radio (muted)')
      : status === 'unavailable' ? (zh ? '停止收音机（声音不可用）' : 'Stop radio (audio unavailable)')
      : zh ? '停止收音机' : 'Stop radio';
    if (this.button.getAttribute('aria-pressed') !== String(selected)) this.button.setAttribute('aria-pressed', String(selected));
    if (this.button.dataset.label !== label) {
      this.button.dataset.label = label;
      this.button.textContent = label;
      const key = document.createElement('kbd');
      key.textContent = 'E';
      this.button.append(' ', key);
    }
  }
}
