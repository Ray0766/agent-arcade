import type { BouquetCommand, BouquetLoan, HeldBouquet } from '../shared/bouquet-handoff.ts';

export class BouquetHandoffControls {
  private root = document.createElement('div');
  private status = document.createElement('span');
  private primary = document.createElement('button');
  private secondary = document.createElement('button');
  private sequence = 0;
  private queued?: BouquetCommand;
  private first?: () => BouquetCommand;
  private second?: () => BouquetCommand;
  private view = '';

  constructor(host: HTMLElement) {
    this.root.id = 'bouquet-handoff';
    this.root.dataset.i18nVerbatim = '';
    this.root.hidden = true;
    this.status.setAttribute('role', 'status');
    for (const button of [this.primary, this.secondary]) {
      button.type = 'button';
      button.className = 'primary';
      button.onclick = () => {
        const action = button === this.primary ? this.first : this.second;
        if (!this.queued && action && !this.root.hidden) this.queued = action();
      };
    }
    this.root.append(this.status, this.primary, this.secondary);
    host.append(this.root);
  }

  takeCommand() {
    const command = this.queued;
    this.queued = undefined;
    return command;
  }

  frame(self: string, peer: string | undefined, flowers: HeldBouquet | undefined, loan?: BouquetLoan) {
    const zh = document.documentElement.lang.startsWith('zh');
    const text = (cn: string, en: string) => zh ? cn : en;
    const held = loan ? loan.holderId === self : !!flowers;
    const returning = !!loan && loan.holderId !== loan.originalId;
    const offer = loan?.offer;
    const phase = offer?.phase === 'releasing' ? 'release' : offer ? held ? 'sent' : 'received' :
      held && peer && (loan?.flowers || flowers) ? 'ready' : loan && !held ? 'lent' : '';
    const key = [self, peer, flowers?.id, loan?.flowers.id, offer?.id, phase, returning, zh].join('|');
    if (key === this.view) return;
    this.view = key;
    this.root.hidden = !phase;
    this.root.parentElement!.toggleAttribute('data-bouquet-handoff', !!phase);
    this.first = this.second = undefined;
    this.primary.hidden = !phase || phase === 'release' || phase === 'lent';
    this.secondary.hidden = phase !== 'received';
    this.status.textContent = phase === 'lent' ? text('房主正捧着你的花', 'The host is holding your bouquet') : phase === 'release' ? text('正在交接花束…', 'Passing the bouquet…') :
      phase === 'sent' ? text('等待对方接花', 'Waiting for your friend') :
      phase === 'received' ? (returning ? text('房主想把花束还给你', 'The host wants to return your bouquet') :
        text('来访的好友想递给你一束花', 'Your visitor would like to lend you a bouquet')) : '';
    if (phase === 'ready' && peer) {
      const bouquetId = (loan?.flowers ?? flowers)!.id;
      this.primary.textContent = returning ? text('归还花束', 'Return bouquet') : text('递给房主', 'Offer bouquet to host');
      this.first = () => ({ action: 'offer', peerId: peer, bouquetId, sequence: ++this.sequence });
    } else if (offer && phase === 'sent') {
      this.primary.textContent = text('取消递花', 'Cancel offer');
      this.first = () => ({ action: 'cancel', offerId: offer.id });
    } else if (offer && phase === 'received') {
      this.primary.textContent = returning ? text('接回花束', 'Take bouquet back') : text('接过花束', 'Accept bouquet');
      this.secondary.textContent = text('暂不接花', 'Decline');
      this.first = () => ({ action: 'accept', offerId: offer.id });
      this.second = () => ({ action: 'decline', offerId: offer.id });
    }
  }
}
