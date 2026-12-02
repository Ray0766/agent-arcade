import type { BothouseResidents } from './bothouse-residents.ts';
import type { SeedDeliveryPrompt } from './resident-seed-delivery.ts';
import './seed-delivery-controls.css';

type Status = BothouseResidents['seedDelivery'];
type Actions = {
  interact: (prompt: SeedDeliveryPrompt) => boolean;
  route: (id: string) => (() => void) | null;
  cancel: () => void;
  notice: (message: string) => void;
};

export class SeedDeliveryControls {
  private readonly root = document.createElement('section');
  private readonly action = document.createElement('button');
  private readonly route = document.createElement('button');
  private readonly cancel = document.createElement('button');
  private prompt: SeedDeliveryPrompt | null = null;
  private status: Status = null;
  private clearRoute: (() => void) | null = null;
  private lastPaint = '';

  constructor(host: HTMLElement, private readonly actions: Actions) {
    this.root.className = 'seed-delivery-controls';
    this.root.dataset.i18nVerbatim = '';
    this.root.hidden = true;
    for (const [button, id] of [[this.action, 'seed-delivery-handoff'], [this.route, 'seed-delivery-route'],
      [this.cancel, 'seed-delivery-cancel']] as const) {
      button.type = 'button';
      button.id = id;
      button.className = 'primary';
      button.hidden = true;
      this.root.append(button);
    }
    host.append(this.root);
    this.action.onclick = () => {
      if (!this.prompt || this.action.hidden) return;
      if (!this.actions.interact(this.prompt)) {
        this.actions.notice(this.zh ? '先靠近居民再试。' : 'Move closer to the resident and try again.');
      }
    };
    this.route.onclick = () => {
      if (this.route.hidden || this.status?.phase !== 'carrying') return;
      this.clearRoute?.();
      this.clearRoute = this.actions.route(this.status.toId);
      if (!this.clearRoute) this.actions.notice(this.zh ? '暂时无法指路，请回石板路再试。' : 'No route right now. Try again from the path.');
    };
    this.cancel.onclick = () => {
      if (!this.cancel.hidden) this.actions.cancel();
    };
  }

  private get zh() { return document.documentElement.lang.startsWith('zh'); }

  frame(visible: boolean, status: Status, prompt: SeedDeliveryPrompt | null) {
    const previous = this.status;
    this.status = status;
    const active = status && status.phase !== 'ended' && status.phase !== 'delivered';
    if (!active) {
      this.clearRoute?.();
      this.clearRoute = null;
    }
    if (status && status.phase !== previous?.phase && previous &&
        previous.phase !== 'ended' && previous.phase !== 'delivered') {
      if (status.phase === 'delivered') {
        this.actions.notice(this.zh ? `已把花籽交给${status.toName}。` : `Seeds delivered to ${status.toName}.`);
      }
      if (status.phase === 'ended') {
        const messages = {
          cancelled: ['已取消送花籽。', 'Seed delivery cancelled.'],
          'visit-ended': ['本次拜访已结束。', 'This visit has ended.'],
          'resident-unavailable': [`${status.toName}现在无法收包裹。`, `${status.toName} cannot take the parcel right now.`],
          'no-safe-approach': ['暂时没有安全路线，已收起包裹。', 'No safe route right now. The parcel has been put away.'],
        };
        this.actions.notice(messages[status.reason][this.zh ? 0 : 1]);
      }
    }
    this.prompt = visible ? prompt : null;
    const canRoute = visible && status?.phase === 'carrying' && !prompt;
    const canCancel = visible && !!active;
    const key = JSON.stringify([this.zh, this.prompt?.action, this.prompt?.toName, canRoute, canCancel, status?.toName]);
    if (key === this.lastPaint) return;
    this.lastPaint = key;
    this.root.hidden = !this.prompt && !canRoute && !canCancel;
    this.root.parentElement?.toggleAttribute('data-seed-delivery', !this.root.hidden);
    this.action.hidden = !this.prompt;
    this.route.hidden = !canRoute;
    this.cancel.hidden = !canCancel;
    if (this.prompt) this.action.textContent = this.prompt.action === 'collect'
      ? (this.zh ? '领取花籽包裹' : 'Collect the seed parcel')
      : (this.zh ? `把花籽包裹递给${this.prompt.toName}` : `Give the seed parcel to ${this.prompt.toName}`);
    if (canRoute) this.route.textContent = this.zh ? `找${status.toName}` : `Find ${status.toName}`;
    if (canCancel) this.cancel.textContent = this.zh ? '取消送花籽' : 'Cancel seed delivery';
  }
}
