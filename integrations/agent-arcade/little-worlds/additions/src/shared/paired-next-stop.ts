export type PairedNextStopMove = 'offer' | 'accept' | 'decline' | 'withdraw';
export interface PairedNextStopView {
  revision: number;
  destination: 'repair' | 'nell';
  state: 'available' | 'outgoing' | 'incoming';
}
export interface PairedNextStopCommand {
  action: 'nextStop';
  id: string;
  version: number;
  revision: number;
  move: PairedNextStopMove;
}
