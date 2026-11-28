import type { Group } from 'three';
import type { NellFlower } from '../shared/nell-seedlings.ts';
import type { NellSprigVaseState } from '../shared/nell-cut-sprig.ts';
import { createHomeNellSprigDisplay } from './home-nell-sprig-display.ts';
import './home-nell-sprig-controls.css';

type Tray = { tray: Group; signal: AbortSignal };
type Preview = { state: NellSprigVaseState; color: NellFlower; sprigId: string };
const endpoint = '/api/home/nell-cut-sprig';
const text = (zh: string, en: string) => document.documentElement.lang.startsWith('zh') ? zh : en;
const colorName = (color: NellFlower) => color === 'gold' ? text('金色', 'Gold') : text('珊瑚色', 'Coral');

export class HomeNellSprigControls {
  private readonly offer = document.createElement('button');
  private readonly panel = document.createElement('section');
  private readonly caption = document.createElement('p');
  private readonly confirm = document.createElement('button');
  private readonly cancel = document.createElement('button');
  private readonly feedback = document.createElement('p');
  private site?: Tray;
  private display?: ReturnType<typeof createHomeNellSprigDisplay>;
  private state?: NellSprigVaseState;
  private preview?: Preview;
  private ready = false;
  private busy = false;
  private error = '';

  constructor(host: HTMLElement, private readonly clearInput: () => void) {
    this.offer.type = this.confirm.type = this.cancel.type = 'button';
    this.offer.id = 'home-nell-sprig-open';
    this.confirm.id = 'home-nell-sprig-confirm';
    this.cancel.id = 'home-nell-sprig-cancel';
    this.panel.id = 'home-nell-sprig-preview';
    this.caption.id = 'home-nell-sprig-caption';
    this.panel.setAttribute('aria-labelledby', this.caption.id);
    this.panel.setAttribute('role', 'group');
    this.offer.setAttribute('aria-controls', this.panel.id);
    this.feedback.id = 'home-nell-sprig-status';
    this.feedback.setAttribute('role', 'status');
    for (const element of [this.offer, this.panel, this.feedback]) element.dataset.i18nVerbatim = '';
    const actions = document.createElement('div');
    actions.append(this.cancel, this.confirm);
    this.panel.append(this.caption, actions);
    host.prepend(this.offer);
    host.append(this.panel, this.feedback);
    this.offer.onclick = () => this.open();
    this.cancel.onclick = () => this.closePreview(true);
    this.confirm.onclick = () => void this.place();
    this.paint();
  }

  attach(tray: Group, signal: AbortSignal) {
    this.reset();
    const site = this.site = {tray, signal};
    void this.read(site);
  }

  frame(ready: boolean) {
    this.ready = ready;
    if (!ready && this.preview) this.closePreview();
    this.paint();
  }

  reset() {
    this.site = undefined;
    this.state = this.preview = undefined;
    this.ready = this.busy = false;
    this.error = '';
    this.display?.dispose();
    this.display = undefined;
    this.paint();
  }

  private isCurrent(site: Tray) { return this.site === site && !site.signal.aborted; }

  private async read(site: Tray) {
    try {
      const response = await fetch(endpoint, {signal: AbortSignal.any([site.signal, AbortSignal.timeout(5000)]), cache: 'no-store'});
      if (!response.ok) throw new Error('Study sprig unavailable');
      const state: NellSprigVaseState = await response.json();
      if (!this.isCurrent(site)) return;
      this.state = state;
      this.render();
    } catch {
      if (this.isCurrent(site)) this.error = text('暂时读不到瓶枝，重新进屋可再试。', 'The vase could not load. Re-enter to try again.');
    }
    this.paint();
  }

  private open() {
    const held = this.state?.held;
    if (!this.ready || !this.state || !held || this.preview || this.busy) return;
    this.error = '';
    this.clearInput();
    this.preview = {state: this.state, color: held.color, sprigId: held.id};
    this.render();
    this.paint();
    this.cancel.focus({preventScroll:true});
  }

  private closePreview(refocus = false) {
    this.preview = undefined;
    this.render();
    this.paint();
    if (refocus && !this.offer.hidden) this.offer.focus({preventScroll:true});
  }

  private async place() {
    const site = this.site, preview = this.preview;
    if (!site || !preview || !this.ready || this.busy) return;
    this.busy = true;
    this.paint();
    try {
      const response = await fetch(endpoint, {method:'POST', signal:AbortSignal.any([site.signal, AbortSignal.timeout(5000)]),
        headers:{'Content-Type':'application/json'}, body:JSON.stringify({
          action:'place', sprigId:preview.sprigId, expectedVaseId:preview.state.vase?.id ?? null,
        })});
      if (!this.isCurrent(site)) return;
      if (!response.ok) {
        this.error = response.status === 409 ? text('枝条或花瓶变了，请重新查看再确认。', 'The sprig or vase changed. Preview it again.') :
          text('暂时无法插瓶，请再试一次。', 'Could not place the sprig. Try again.');
        this.state = undefined;
        await this.read(site);
        return;
      }
      const state: NellSprigVaseState = await response.json();
      if (this.isCurrent(site)) this.state = state;
    } catch {
      if (this.isCurrent(site)) {
        this.error = text('暂时无法确认插瓶结果，请再查看。', 'Could not confirm the result. Check the vase again.');
        this.state = undefined;
        await this.read(site);
      }
    } finally {
      if (this.isCurrent(site)) {
        this.busy = false;
        this.closePreview(true);
      }
    }
  }

  private render() {
    const color = this.preview?.color ?? this.state?.vase?.color;
    if (!color || !this.site) {
      this.display?.dispose();
      this.display = undefined;
      return;
    }
    this.display ??= createHomeNellSprigDisplay(this.site.tray);
    this.display.setColor(color);
  }

  private paint() {
    const offer = this.state?.vase ? text('替换瓶中枝', 'Replace vase sprig') : text('插入花瓶', 'Place in vase');
    if (this.offer.textContent !== offer) this.offer.textContent = offer;
    const preview = this.preview;
    this.offer.hidden = !this.ready || !this.state?.held || !!preview;
    this.offer.disabled = this.busy;
    this.panel.hidden = !this.ready || !preview;
    this.feedback.hidden = !this.ready || !this.error;
    if (this.feedback.textContent !== this.error) this.feedback.textContent = this.error;
    if (!preview) return;
    const next = colorName(preview.color);
    const previous = preview.state.vase && colorName(preview.state.vase.color);
    const caption = previous ? text(`用手中的${next}枝条，换下瓶里的${previous}枝条。`,
      `Replace the ${previous.toLowerCase()} sprig with the ${next.toLowerCase()} one you picked.`) :
      text(`把亲手剪下的${next}枝条留在书房。`, `Keep the ${next.toLowerCase()} sprig you picked in your study.`);
    const confirm = previous ? text('确认替换', 'Confirm replacement') : text('确认插瓶', 'Confirm placement');
    const cancel = text('取消', 'Cancel');
    if (this.caption.textContent !== caption) this.caption.textContent = caption;
    if (this.confirm.textContent !== confirm) this.confirm.textContent = confirm;
    if (this.cancel.textContent !== cancel) this.cancel.textContent = cancel;
    this.confirm.disabled = this.cancel.disabled = this.busy;
  }
}
