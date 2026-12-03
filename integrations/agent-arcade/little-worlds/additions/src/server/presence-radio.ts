import { randomUUID } from 'node:crypto';
import { RADIO_DUET_INVITE_MS, RADIO_DUET_LEASE_MS, RADIO_DUET_READY_MS } from '../shared/radio-duet.ts';
import type { RadioDuetCommand, RadioDuetSnapshot, RadioDuetTrack } from '../shared/radio-duet.ts';

interface Duet {
  id: string;
  invitedByOwner:boolean;
  guest: string;
  owner: string;
  radioId: string;
  radioVersion: number;
  track: RadioDuetTrack;
  startsAt: number | null;
  expiresAt: number;
}

/** Short-lived grants keyed by the two server-generated outdoor presence identities. */
export function presenceRadioDuets() {
  const duets = new Map<string, Duet>();
  function clear(actor: string) {
    const duet = duets.get(actor);
    if (!duet) return;
    duets.delete(duet.guest);
    duets.delete(duet.owner);
  }
  function read(actor: string, now: number) {
    const duet = duets.get(actor);
    if (duet && duet.expiresAt <= now) {
      clear(actor);
      return undefined;
    }
    return duet;
  }
  function session(actor: string, now: number): RadioDuetSnapshot | undefined {
    const duet = read(actor, now);
    if (!duet) return;
    const host = actor === duet.owner;
    const info = {...(duet.invitedByOwner?{invitedByOwner:true as const}:{}),id:duet.id,peerId:host ? duet.guest : duet.owner,host,radioId:duet.radioId,
      track:duet.track,expiresAt:duet.expiresAt,serverNow:now};
    return duet.startsAt === null
      ? {...info,phase:'invited',startsAt:null}
      : {...info,phase:'accepted',startsAt:duet.startsAt};
  }
  return {
    clear,session,
    binding(actor: string, now: number) {
      const duet = read(actor, now);
      return duet && {invitedByOwner:duet.invitedByOwner,radioId:duet.radioId,version:duet.radioVersion};
    },
    invite(guest: string, owner: string, command: Extract<RadioDuetCommand,{action:'invite'}>, version: number, now: number, invitedByOwner=false) {
      if (read(guest, now) || read(owner, now)) return;
      const duet: Duet = {id:randomUUID(),guest,owner,invitedByOwner,radioId:command.radioId,radioVersion:version,
        track:command.track,startsAt:null,expiresAt:now+RADIO_DUET_INVITE_MS};
      duets.set(guest, duet);
      duets.set(owner, duet);
    },
    renew(actor: string, now: number) {
      const duet = read(actor, now);
      if (duet && duet.startsAt !== null) duet.expiresAt = now + RADIO_DUET_LEASE_MS;
    },
    respond(actor: string, command: Exclude<RadioDuetCommand,{action:'invite'}>, now: number) {
      const duet = read(actor, now);
      if (!duet || duet.id !== command.id) return;
      const recipient=duet.invitedByOwner?duet.guest:duet.owner;
      if (command.action === 'leave' || (command.action === 'decline' && actor === recipient && duet.startsAt === null)) {
        clear(actor);
      } else if (command.action === 'accept' && actor === recipient && duet.startsAt === null) {
        duet.startsAt = now + RADIO_DUET_READY_MS;
        duet.expiresAt = now + RADIO_DUET_LEASE_MS;
      }
    },
  };
}
