import { randomUUID } from 'node:crypto';
import type { BouquetCommand, BouquetLoan, HeldBouquet } from '../shared/bouquet-handoff.ts';

interface Loan {
  guest: string;
  host: string;
  holder: string;
  flowers: HeldBouquet;
  offer?: { id: string; phase: 'offered' | 'releasing'; expires: number };
}

/** Public presence IDs already rotate on a change of account visit, tab or epoch. */
export class PresenceBouquets {
  private readonly byPlayer = new Map<string, Loan>();

  clear(id: string) {
    const loan = this.byPlayer.get(id);
    if (!loan) return;
    this.byPlayer.delete(loan.guest);
    this.byPlayer.delete(loan.host);
  }

  private withdraw(loan: Loan) {
    loan.offer = undefined;
    if (loan.holder === loan.guest) this.clear(loan.guest);
  }

  update(self: string, guest: string, host: string, flowers: HeldBouquet | undefined,
      near: boolean, command: BouquetCommand | undefined, now: number) {
    let loan = this.byPlayer.get(guest);
    if (loan && loan.host !== host) return;
    if (loan && (!flowers || loan.flowers.id !== flowers.id || loan.flowers.main !== flowers.main ||
        loan.flowers.accent !== flowers.accent || loan.flowers.goldenLeaf !== flowers.goldenLeaf)) {
      this.clear(guest);
      return;
    }
    if (loan?.offer && (!near || loan.offer.expires <= now)) {
      this.withdraw(loan);
      loan = this.byPlayer.get(guest);
    }
    if (!command || !near || !flowers) return;
    const other = self === guest ? host : guest;
    if (command.action === 'offer') {
      if (command.peerId !== other || command.bouquetId !== flowers.id ||
          (loan ? loan.holder !== self || !!loan.offer : self !== guest || this.byPlayer.has(host))) return;
      loan ??= { guest, host, holder: guest, flowers };
      loan.offer = { id: randomUUID(), phase: 'offered', expires: now + 18000 };
      this.byPlayer.set(guest, loan);
      this.byPlayer.set(host, loan);
      return;
    }
    if (!loan?.offer || loan.offer.id !== command.offerId) return;
    if (command.action === 'released') {
      if (loan.offer.phase !== 'releasing' || self !== loan.holder) return;
      loan.holder = other;
      this.withdraw(loan);
    } else if (loan.offer.phase === 'offered') {
      if (command.action === 'accept' && self !== loan.holder) loan.offer.phase = 'releasing';
      if ((command.action === 'cancel' && self === loan.holder) ||
          (command.action === 'decline' && self !== loan.holder)) this.withdraw(loan);
    }
  }

  snapshot(self: string): BouquetLoan | undefined {
    const loan = this.byPlayer.get(self);
    if (!loan) return;
    return { originalId: loan.guest, peerId: self === loan.guest ? loan.host : loan.guest,
      holderId: loan.holder, flowers: loan.flowers,
      ...(loan.offer ? { offer: { id: loan.offer.id, phase: loan.offer.phase } } : {}) };
  }
}
