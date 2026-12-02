import { isHomePottery, sameHomePottery, type HomePottery } from '../shared/home.ts';
import { PRESENCE_TTL, type PresenceSnapshot } from '../shared/presence.ts';

export interface PotteryPhotoWork {
  readonly workId: string;
  readonly planetId: string;
  readonly visitEpoch: number;
  readonly designRevision: number;
  readonly sampleVersion: string;
  readonly pottery: Readonly<HomePottery>;
}

export interface PotteryPhotoSession {
  readonly work: PotteryPhotoWork;
  allowed(): boolean;
  approve(): Promise<boolean>;
  close(): void;
}

interface Visit {
  planetId: string;
  epoch: number;
  selfId: string;
  allowed: boolean;
}

const uuid = (s: string) => /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(s);

/** The only work source is an accepted exterior presence response for this visitor. */
export class PotteryPhotoEligibility {
  openView?: (photo: PotteryPhotoSession) => void | Promise<void>;
  private pulse?: { snapshot: PresenceSnapshot; sentAt: number };
  private visitEpoch?: number;
  private departed = false;
  private session?: PotteryPhotoSession;
  private readonly listeners = new Set<() => void>();
  private readonly originPlanet: string | null;
  private readonly visit: () => Visit;
  private readonly authorize: (planetId: string) => Promise<boolean>;

  constructor(originPlanet: string | null, visit: () => Visit, authorize: (planetId: string) => Promise<boolean>) {
    this.originPlanet = originPlanet;
    this.visit = visit;
    this.authorize = authorize;
  }

  receive(snapshot: PresenceSnapshot, sentAt: number) {
    if (this.pulse && sentAt <= this.pulse.sentAt) return;
    this.pulse = { snapshot, sentAt };
    this.refresh();
    for (const notify of this.listeners) notify();
  }

  refresh() {
    const visit = this.visit();
    if (this.visitEpoch === undefined && visit.allowed && visit.planetId === this.originPlanet) this.visitEpoch = visit.epoch;
    if (this.visitEpoch !== undefined && (visit.planetId !== this.originPlanet || visit.epoch !== this.visitEpoch)) this.departed = true;
    if (this.session && !this.session.allowed()) this.session.close();
  }

  private current() {
    const visit = this.visit(), pulse = this.pulse;
    if (this.departed || !visit.allowed || visit.planetId !== this.originPlanet || visit.epoch !== this.visitEpoch ||
        !pulse || performance.now() - pulse.sentAt >= PRESENCE_TTL) return;
    const { snapshot } = pulse, pair = snapshot.pair;
    if (!visit.selfId || snapshot.selfId !== visit.selfId || snapshot.planetId !== visit.planetId ||
        snapshot.scope !== 'exterior' || snapshot.visitEpoch !== visit.epoch || pair?.site.kind !== 'pottery' ||
        pair.phase !== 'done' || pair.role !== 'guest' || pair.finished?.includes('guest') ||
        !pair.confirmed.includes('owner') || !pair.confirmed.includes('guest') ||
        !uuid(pair.id) || !uuid(pair.site.id) || !Number.isSafeInteger(pair.designRevision) ||
        pair.designRevision! < 0 || pair.designRevision! >= pair.revision || !isHomePottery(pair.pottery)) return;
    return pair;
  }

  close() { this.session?.close(); }
  get keepingRound() { return !!this.session?.allowed(); }
  available(id: string) { return !!this.openView && !this.session && this.current()?.id === id; }

  private nextPulse(after: number, valid: () => boolean) {
    return new Promise<boolean>(resolve => {
      const finish = (result: boolean) => { clearTimeout(timer); this.listeners.delete(check); resolve(result); };
      const check = () => {
        if (!valid()) finish(false);
        else if (this.pulse && this.pulse.sentAt >= after) finish(true);
      };
      const timer = setTimeout(() => finish(false), PRESENCE_TTL);
      this.listeners.add(check);
      check();
    });
  }

  async open(id: string) {
    const view = this.openView, pair = this.current(), visit = this.visit();
    if (!view || this.session || !pair?.pottery || pair.id !== id) return false;
    const work: PotteryPhotoWork = Object.freeze({
      workId: pair.id, planetId: visit.planetId, visitEpoch: visit.epoch,
      sampleVersion: pair.site.id, designRevision: pair.designRevision!, pottery: Object.freeze({ ...pair.pottery }),
    });
    const session: PotteryPhotoSession = {
      work,
      allowed: () => {
        const live = this.current();
        return this.session === session && this.visit().selfId === visit.selfId && live?.id === work.workId &&
          live.site.id === work.sampleVersion && live.designRevision === work.designRevision &&
          !!live.pottery && sameHomePottery(live.pottery, work.pottery);
      },
      approve: async () => {
        if (!session.allowed()) return false;
        try {
          // A newly sent presence pulse proves the round still exists. The original Friends
          // lookup separately checks the current cookie's authority on this exact planet.
          const fresh = await this.nextPulse(performance.now(), session.allowed);
          if (fresh && session.allowed() && await this.authorize(work.planetId) && session.allowed()) return true;
        } catch { /* Offline, expired and revoked visits all close the capture. */ }
        session.close();
        return false;
      },
      close: () => {
        if (this.session !== session) return;
        this.session = undefined;
        for (const notify of this.listeners) notify();
      },
    };
    this.session = session;
    if (!await session.approve() || !session.allowed()) return false;
    try { await view(session); return true; }
    catch { session.close(); return false; }
  }
}
