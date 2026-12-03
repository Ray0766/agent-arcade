export const RADIO_DUET_INVITE_MS = 18_000;
export const RADIO_DUET_READY_MS = 1_500;
export const RADIO_DUET_LEASE_MS = 3_000;
export const RADIO_DUET_PRESENCE_MS = 1_750;
export const RADIO_DUET_REACH = 2.15;

export type RadioDuetTrack = 'evening-bells' | 'garden-steps';
export type RadioDuetCommand =
  | { action: 'invite'; peerId: string; radioId: string; track: RadioDuetTrack }
  | { action: 'accept' | 'decline' | 'leave'; id: string };

interface RadioDuetIdentity {
  id: string;
  peerId: string;
  host: boolean;
  invitedByOwner?:true;
  radioId: string;
  track: RadioDuetTrack;
  expiresAt: number;
}
export type RadioDuetSession = RadioDuetIdentity & (
  | { phase: 'invited'; startsAt: null }
  | { phase: 'accepted'; startsAt: number }
);
/** Wire timestamps are server Unix milliseconds. GroundPresence exposes local monotonic times. */
export type RadioDuetSnapshot = RadioDuetSession & { serverNow: number };

const uuid = (value: unknown) => typeof value === 'string' &&
  /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value);

export function isRadioDuetCommand(value: unknown): value is RadioDuetCommand {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const command = value as Record<string, unknown>;
  if (command.action === 'invite') {
    return Object.keys(command).length === 4 && uuid(command.peerId) && uuid(command.radioId) &&
      (command.track === 'evening-bells' || command.track === 'garden-steps');
  }
  return Object.keys(command).length === 2 && uuid(command.id) &&
    (command.action === 'accept' || command.action === 'decline' || command.action === 'leave');
}
