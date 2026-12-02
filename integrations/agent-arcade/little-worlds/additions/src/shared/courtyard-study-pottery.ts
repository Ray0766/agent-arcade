import type { HomePottery } from './home.ts';

/** Private source token for confirming the owner's saved work. */
export interface CourtyardStudyPottery {
  version: string;
  pottery: HomePottery;
}
