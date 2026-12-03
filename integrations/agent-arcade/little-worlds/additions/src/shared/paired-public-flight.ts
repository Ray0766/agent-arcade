import type { Vec3 } from './world.ts';

export interface PublicFlightPeer { id: string; role: 'owner' | 'guest' }
export type PublicFlightStage = 'dock' | 'flying' | 'arrived';
export interface PublicFlightShip {
  tripId: string; journey: number; sequence: number;
  position: Vec3; yaw: number; pitch: number;
}
export interface PublicFlightRound {
  id: string; peer: PublicFlightPeer; incoming: boolean;
  phase: 'invited' | 'agreed'; mine: PublicFlightStage; theirs: PublicFlightStage;
  ship: PublicFlightShip | null;
  meetingPeerId?: string;
}
export interface NellPhotoView {
  id:string;
  phase:'available'|'incoming'|'outgoing'|'accepted';
  peerId:string;
}
export type NellPhotoCommand = {action:'nellPhoto';id:string;move:'invite'|'accept'|'decline'|'close'|'confirm'};
export interface PublicFlightView { nellPhoto?:NellPhotoView; nellDisplay?: import('./paired-nell.ts').NellDoorDisplay; nell?: import('./paired-nell.ts').PairedNellView; repair?: import('./paired-quay-repair.ts').PairedQuayView; peers: PublicFlightPeer[]; round: PublicFlightRound | null }
export type PublicFlightCommand =
  | { action: 'invite'; peerId: string; requestId: string }
  | import('./paired-quay-repair.ts').PairedQuayCommand
  | NellPhotoCommand
  | import('./paired-next-stop.ts').PairedNextStopCommand
  | import('./paired-nell.ts').PairedNellCommand
  | { action: 'accept' | 'decline' | 'cancel' | 'meet'; id: string };
