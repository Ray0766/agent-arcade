import type { PairedNextStopMove, PairedNextStopView } from '../shared/paired-next-stop.ts';

const moveByAction = {
  'next-offer': 'offer',
  'next-accept': 'accept',
  'next-decline': 'decline',
  'next-withdraw': 'withdraw',
} as const satisfies Record<string, PairedNextStopMove>;

export type NextStopAction = keyof typeof moveByAction;
export const nextStopActions = Object.keys(moveByAction) as NextStopAction[];

export function isNextStopAction(action:string): action is NextStopAction {
  return Object.hasOwn(moveByAction,action);
}

export function nextStopMove(action:NextStopAction): PairedNextStopMove {
  return moveByAction[action];
}

export function nextStopCopy(view:PairedNextStopView|undefined, zh:boolean): {
  status:string;
  actions:[NextStopAction,string][];
} {
  if (!view) return {status:'',actions:[]};
  const stop = view.destination==='repair' ? (zh?'伊沃':'Ivo') : (zh?'奈尔':'Nell');
  switch (view.state) {
    case 'available':
      return {status:'',actions:[['next-offer',zh?`接着去帮${stop}`:`Help ${stop} next`]]};
    case 'outgoing':
      return {
        status:zh?`已邀同伴接着去帮${stop}，等对方答复。`:`Waiting for your companion to join you at ${stop}’s bench.`,
        actions:[['next-withdraw',zh?'撤回邀请':'Withdraw invitation']],
      };
    case 'incoming':
      return {
        status:zh?`同伴邀你接着去帮${stop}。`:`Your companion invited you to help ${stop} next.`,
        actions:[['next-accept',zh?'同意去下一站':'Agree to go'],['next-decline',zh?'谢绝':'Decline']],
      };
  }
}
