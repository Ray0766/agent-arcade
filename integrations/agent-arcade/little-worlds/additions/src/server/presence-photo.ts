import { randomUUID } from 'node:crypto';
import { PLAYER_PHOTO_ACCEPTED_MS, PLAYER_PHOTO_INVITE_MS } from '../shared/presence.ts';
import type { PlayerBenchPose, PlayerPhotoCommand, PlayerPhotoSession } from '../shared/presence.ts';

export interface PhotoSeats {
  guest: PlayerBenchPose;
  owner: PlayerBenchPose;
}
const samePose = (a:PlayerBenchPose,b:PlayerBenchPose)=>a.benchId===b.benchId && a.version===b.version;
interface Invitation {
  seats?: PhotoSeats;
  id: string;
  guest: string;
  owner: string;
  accepted: boolean;
  expires: number;
}

/** Each key is a presence ID scoped to an outdoor visit and browser instance. */
export function presencePhotos() {
  const invitations = new Map<string, Invitation>();
  function clear(participant: string) {
    const invitation = invitations.get(participant);
    if (!invitation) return;
    invitations.delete(invitation.guest);
    invitations.delete(invitation.owner);
  }
  function read(participant: string, now: number): Invitation | undefined {
    const invitation = invitations.get(participant);
    if (invitation && invitation.expires <= now) {
      clear(participant);
      return;
    }
    return invitation;
  }
  function session(participant: string, now: number): PlayerPhotoSession | undefined {
    const current = read(participant, now);
    if (!current) return;
    const host = participant === current.owner;
    return { id: current.id, peerId: host ? current.guest : current.owner, host, accepted: current.accepted,
      remainingMs: current.expires - now, ...(current.seats ? {seated:true} : {}) };
  }
  return {
    clear, session,
    seatPeer(participant:string,now:number) {
      const current=read(participant,now);
      if(current?.seats)return current.guest===participant ? current.owner : current.guest;
    },
    validateSeats(participant:string,now:number,seats:PhotoSeats|undefined) {
      const current=read(participant,now);
      if(current?.seats && (!seats || !samePose(current.seats.guest,seats.guest) || !samePose(current.seats.owner,seats.owner)))clear(participant);
    },
    command(actor: string, peer: string, isGuest: boolean, command: PlayerPhotoCommand, now: number, seats?:PhotoSeats) {
      const current = read(actor, now);
      if (command.action === 'invite') {
        if ((command.seated && !seats) || !isGuest || command.id !== peer || current || read(peer, now)) return;
        const invitation: Invitation = { id: randomUUID(), guest: actor, owner: peer, ...(command.seated && seats ? {seats:{guest:{...seats.guest},owner:{...seats.owner}}} : {}), accepted: false, expires: now + PLAYER_PHOTO_INVITE_MS };
        invitations.set(actor, invitation);
        invitations.set(peer, invitation);
        return;
      }
      if (!current || current.id !== command.id || (current.guest !== peer && current.owner !== peer)) return;
      if (command.action === 'cancel') clear(actor);
      if (command.action === 'accept' && actor === current.owner && !current.accepted) {
        current.accepted = true;
        current.expires = now + PLAYER_PHOTO_ACCEPTED_MS;
      }
    },
  };
}
