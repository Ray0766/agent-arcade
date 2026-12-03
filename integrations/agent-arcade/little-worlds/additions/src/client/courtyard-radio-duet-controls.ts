import { COURTYARD_RADIO_TRACKS, courtyardRadioPosition, type CourtyardRadioAudio, type CourtyardRadioTrack, type SharedRadioSegment } from './ambient-music.ts';
import type { GroundPresence } from './presence.ts';
import { setText } from './i18n.ts';
import './courtyard-radio-duet.css';

export interface RadioDuetChoice { radioId: string; track: CourtyardRadioTrack; owner?: boolean }

type Action = () => boolean | void;

/** View of the already-authorized activity; the source owns networking and scope. */
export type RadioDuetView =
  | { kind: 'offer'; owner?: boolean; invite: Action }
  | { kind: 'outgoing'; name: string; track: CourtyardRadioTrack; cancel: Action }
  | { kind: 'incoming'; name: string; track: CourtyardRadioTrack; accept: Action; decline: Action }
  | { kind: 'shared'; id: string; segment: SharedRadioSegment; leave: Action }
  | { kind: 'ended'; dismiss: Action };

export class CourtyardRadioDuetControls {
  private readonly root = document.createElement('section');
  private readonly title = document.createElement('p');
  private readonly detail = document.createElement('p');
  private readonly primary = document.createElement('button');
  private readonly secondary = document.createElement('button');
  private readonly actions = document.createElement('div');
  private audioKey: string | null = null;
  private pending = false;
  private paintKey = '';
  private lastKind: 'outgoing' | 'incoming' | 'shared' | null = null;
  private ended = false;

  constructor(private readonly panel: HTMLElement, private readonly audio: CourtyardRadioAudio,
    private readonly setBusy: (busy: boolean) => void,
    private readonly presence: Pick<GroundPresence, 'radioInvitePeer' | 'radioSession' | 'queueRadioCommand'>) {
    this.root.id = 'courtyard-radio-duet';
    this.root.className = 'courtyard-radio-duet';
    this.root.hidden = true;
    this.detail.setAttribute('role', 'status');
    for (const button of [this.primary, this.secondary]) button.type = 'button';
    this.primary.className = 'primary';
    this.actions.append(this.primary, this.secondary);
    this.root.append(this.title, this.detail, this.actions);
    panel.append(this.root);
  }

  update(allowed: boolean, choice: RadioDuetChoice | null) {
    if (!allowed) {
      this.lastKind = null;
      this.ended = false;
      this.frame(null);
      return;
    }
    const session = this.presence.radioSession();
    if (session) {
      this.ended = false;
      const action = (kind: 'leave' | 'accept' | 'decline') =>
        () => this.presence.queueRadioCommand({ action: kind, id: session.id });
      if (session.phase === 'accepted') {
        this.lastKind = 'shared';
        this.frame({ kind: 'shared', id: session.id, leave: action('leave'),
          segment: { id: session.id, track: session.track, startsAt: session.startsAt, endsAt: session.expiresAt } });
      } else {
        const incoming = session.host !== !!session.invitedByOwner;
        const zh = document.documentElement.lang.startsWith('zh');
        const peerName = session.host ? (zh ? '访客' : 'your visitor') : (zh ? '房主' : 'the host');
        this.lastKind = incoming ? 'incoming' : 'outgoing';
        this.frame(incoming
          ? { kind: 'incoming', name: peerName,
            track: session.track, accept: action('accept'), decline: action('decline') }
          : { kind: 'outgoing', name: peerName,
            track: session.track, cancel: action('leave') });
      }
      return;
    }
    if (this.lastKind === 'outgoing') this.ended = true;
    this.lastKind = null;
    const peerId = choice && this.presence.radioInvitePeer();
    this.frame(this.ended && choice ? { kind: 'ended', dismiss: () => { this.ended = false; } } : peerId && choice
      ? { kind: 'offer', owner: choice.owner, invite: () => this.presence.queueRadioCommand({
        action: 'invite', peerId, radioId: choice.radioId, track: choice.track }) }
      : null);
  }

  private frame(view: RadioDuetView | null) {
    const shared = view?.kind === 'shared' && performance.now() < view.segment.endsAt ? view : null;
    const next = shared?.id ?? null;
    this.setBusy(view?.kind === 'outgoing' || view?.kind === 'incoming' || !!shared);
    if (next || this.audioKey) this.audio.setSharedRadioSegment(shared?.segment ?? null);
    this.audioKey = next;
    if (view?.kind === 'shared' && !shared) view = null;
    this.root.hidden = !view;
    this.panel.toggleAttribute('data-courtyard-radio-duet', !!view);
    if (!view) {
      this.paintKey = '';
      delete this.root.dataset.state;
      delete this.root.dataset.seconds;
      return;
    }

    const zh = document.documentElement.lang.startsWith('zh');
    const track = view.kind === 'shared' ? view.segment.track : 'track' in view ? view.track : undefined;
    const tune = track && COURTYARD_RADIO_TRACKS[track][zh ? 'zh' : 'en'];
    const label = (en: string, cn: string) => zh ? cn : en;
    let action: Action, alternate: Action | undefined;
    let position = '';
    let button: string, second = '', title = '', detail = '';
    switch (view.kind) {
      case 'offer':
        button = view.owner ? label('Invite your visitor to listen', '邀请来客同听') : label('Invite to listen', '邀请同听');
        action = view.invite;
        break;
      case 'outgoing':
        title = label('Shared listening', '收音机同听');
        detail = label(`Waiting for ${view.name} · ${tune}`, `等待${view.name}回应 · ${tune}`);
        button = label('Cancel invitation', '撤回邀请'); action = view.cancel;
        break;
      case 'incoming':
        title = label(`${view.name} invited you to listen`, `${view.name}邀请你一起听`);
        detail = label(`${tune} · Full track`, `${tune} · 完整曲目`);
        button = label('Listen together', '同意同听'); action = view.accept;
        second = label('Decline', '拒绝'); alternate = view.decline;
        break;
      case 'shared': {
        const status = this.audio.sharedRadioStatus();
        const elapsed = performance.now() - view.segment.startsAt;
        const remaining = Math.ceil(-elapsed / 1000);
        title = label(`${tune} · Full track`, `${tune} · 完整曲目`);
        detail = remaining > 0 ? label(`Starts in ${remaining}s`, `${remaining} 秒后一起播放`)
          : status === 'muted' ? label('Listening together · Muted here', '正在同听 · 本机静音')
          : status === 'unavailable' || status === 'starting'
            ? label('Listening together · Audio unavailable here', '正在同听 · 本机声音暂不可用')
            : label('Listening together', '正在同听');
        if (elapsed >= 0) {
          const current = courtyardRadioPosition(view.segment.track, elapsed);
          position = String(Math.floor(current.seconds));
          detail += label(` · ${position}/${current.duration}s · Section ${current.bar}/${current.bars}`,
            ` · ${position}/${current.duration} 秒 · 第 ${current.bar}/${current.bars} 段`);
        }
        button = label('Leave listening', '退出同听'); action = view.leave;
        break;
      }
      default:
        title = label('Shared listening', '收音机同听');
        detail = label('The listening invitation closed.', '同听邀请已关闭。');
        button = label('Close', '关闭'); action = view.dismiss;
    }
    this.primary.onclick = () => void this.run(action);
    this.secondary.onclick = alternate ? () => void this.run(alternate!) : null;
    const key = JSON.stringify([view.kind, title, detail, button, second]);
    if (this.paintKey === key) return;
    this.paintKey = key;
    this.root.dataset.state = view.kind;
    this.root.dataset.seconds = position;
    this.title.hidden = !title;
    this.detail.hidden = !detail;
    this.secondary.hidden = !second;
    setText(this.title, title, true);
    setText(this.detail, detail, true);
    setText(this.primary, button, true);
    setText(this.secondary, second, true);
  }

  private showFailedAction() {
    if (this.root.hidden) return;
    this.detail.hidden = false;
    setText(this.detail, document.documentElement.lang.startsWith('zh')
      ? '同听操作未完成，可以重试。' : 'Could not update shared listening. Try again.', true);
  }

  private async run(action: Action) {
    if (this.pending) return;
    this.pending = this.primary.disabled = this.secondary.disabled = true;
    try {
      if (await action() === false) this.showFailedAction();
    } catch {
      this.showFailedAction();
    }
    finally { this.pending = this.primary.disabled = this.secondary.disabled = false; }
  }
}
