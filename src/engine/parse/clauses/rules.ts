// How a clause rule is written, and what it gets to work with.
import type { Effect } from '../../types.ts';
import type { Who } from '../../types.ts';
import type { Context } from '../amounts.ts';

export interface Clause {
  /** The whole clause: "each opponent loses 2 life". */
  text: string;
  /** The same clause without its subject: "lose 2 life". */
  action: string;
  /** The subject. "You" when the clause doesn't name one. */
  who: Who;
  hasSubject: boolean;
  context: Context;
  /** Turns "you may draw a card" into a choice. Anything else is left as it is. */
  asChoice: (effect: Effect) => Effect[];
}

export interface ClauseRule {
  part: 'text' | 'action';
  pattern: RegExp;
  /** Returns null if the pattern fits but some word inside it isn't understood. */
  read: (match: RegExpMatchArray, clause: Clause) => Effect[] | null;
}

/** A rule about what happens, whoever it happens to. */
export const action = (pattern: RegExp, read: ClauseRule['read']): ClauseRule => ({
  part: 'action',
  pattern,
  read,
});

/** A rule about the whole clause, subject included. */
export const whole = (pattern: RegExp, read: ClauseRule['read']): ClauseRule => ({
  part: 'text',
  pattern,
  read,
});
