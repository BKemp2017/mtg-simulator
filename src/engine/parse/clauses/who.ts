// Works out who a sentence is about: you, a target player, each opponent and so on.
import type { Who } from '../../types.ts';

/** The words a clause can start with to say who does something. */
export const SUBJECT =
  /^(you|target player|target opponent|each opponent|each player|each other player|that player|its controller|that creature's controller|that permanent's controller|they|their controller|defending player) (may )?(?=\w)/i;

export function whoOf(text: string): Who {
  switch (text.toLowerCase()) {
    case 'you':
      return 'you';
    case 'target player':
      return 'target';
    case 'target opponent':
      return 'targetOpponent';
    case 'each opponent':
    case 'each other player':
      return 'eachOpponent';
    case 'each player':
      return 'each';
  }
  return /controller/i.test(text) ? 'controller' : 'that';
}
