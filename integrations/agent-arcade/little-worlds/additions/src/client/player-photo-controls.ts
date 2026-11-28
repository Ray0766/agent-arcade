import { setText } from './i18n.ts';
import type { PlayerPhotoCommand, PlayerPhotoSession } from '../shared/presence.ts';

/** The server's current invitation drives both ends of the prompt. */
export class PlayerPhotoControls {
  private readonly invite = document.createElement('button');
  private readonly prompt = document.createElement('section');
  private readonly status = document.createElement('p');
  private readonly proceed = document.createElement('button');
  private readonly cancel = document.createElement('button');
  private queued: PlayerPhotoCommand | undefined;
  private current: PlayerPhotoSession | undefined;
  private peerId: string | undefined;
  private seated = false;

  constructor(after: HTMLElement, private readonly canAct: () => boolean, private readonly openPhoto: (session: PlayerPhotoSession) => void) {
    this.invite.id = 'invite-player-photo';
    this.invite.type = this.proceed.type = this.cancel.type = 'button';
    this.invite.hidden = this.prompt.hidden = true;
    setText(this.invite, 'Invite host for a photo');
    after.after(this.invite);
    this.prompt.id = 'player-photo-prompt';
    this.status.setAttribute('role', 'status');
    this.proceed.id = 'player-photo-proceed';
    this.proceed.className = 'primary';
    this.cancel.id = 'player-photo-cancel';
    this.cancel.className = 'quiet';
    this.prompt.append(this.status, this.proceed, this.cancel);
    document.body.append(this.prompt);
    this.invite.onclick = () => {
      if (!this.canAct() || !this.peerId || this.current) return;
      this.queued = { action: 'invite', id: this.peerId, ...(this.seated ? { seated: true } : {}) };
      this.invite.closest('dialog')?.close();
    };
    this.proceed.onclick = () => {
      const session = this.current;
      if (!this.canAct() || !session) return;
      if (session.host && !session.accepted) this.queued = { action:'accept', id:session.id };
      else if (!session.host && session.accepted) this.openPhoto(session);
    };
    this.cancel.onclick = () => {
      if (this.canAct() && this.current) this.queued = { action:'cancel', id:this.current.id };
    };
  }
  takeCommand(allowed: boolean) {
    const command = this.queued;
    this.queued = undefined;
    return allowed ? command : undefined;
  }
  frame(session: PlayerPhotoSession | undefined, peerId: string | undefined, canAct: boolean, menuOpen: boolean, seated = false) {
    if (this.seated !== seated) setText(this.invite, seated ? 'Invite host for a seated photo' : 'Invite host for a photo');
    this.seated = seated;
    this.current = session;
    this.peerId = peerId;
    this.invite.hidden = !menuOpen || !canAct || !!session || !peerId;
    this.prompt.hidden = !session || !canAct || menuOpen;
    if (!session) return;
    this.prompt.dataset.photoState = session.accepted ? 'accepted' : 'pending';
    if (session.seated) this.prompt.dataset.photoPose = 'seated';
    else delete this.prompt.dataset.photoPose;
    const label = session.seated
      ? session.accepted ? (session.host ? 'Seated photo accepted · stay seated' : 'The host accepted your seated photo invitation')
        : session.host ? 'A visitor invited you for a seated photo' : 'Waiting for the host to accept'
      : session.accepted ? (session.host ? 'Photo accepted · stay nearby' : 'The host accepted your photo invitation')
      : session.host ? 'A visitor invited you for a photo' : 'Waiting for the host to accept';
    const action = session.host ? 'Accept photo invitation' : session.seated ? 'Take a seated photo with the host' : 'Take photo with the host';
    const cancel = session.accepted ? 'End photo session' : session.host ? 'Decline invitation' : 'Cancel invitation';
    this.proceed.hidden = session.host ? session.accepted : !session.accepted;
    for (const [element, text] of [[this.status,label],[this.proceed,action],[this.cancel,cancel]] as const) {
      if (element.dataset.photoText === text) continue;
      element.dataset.photoText = text;
      setText(element,text);
    }
  }
}
