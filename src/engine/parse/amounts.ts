// Reads amounts, such as "the number of Elves you control".
import type { Amount, Reference, Who } from '../types.ts';
import { parseFilter } from './filters.ts';
import { NUMBER, pattern, readNumber } from './words.ts';

export interface Context {
  /** What "it" and "that creature" mean at this point in the text. */
  it: Reference;
  who: Who;
  text: string;
  trigger: boolean;
  /** Something new was made or chosen, so "it" no longer means what we were tracking. */
  lost?: boolean;
}

const A_NUMBER = pattern`^${NUMBER}$`;

export function readAmount(text: string, context: Context): Amount | null {
  text = text.trim();
  let match: RegExpMatchArray | null;
  if (A_NUMBER.test(text)) return readNumber(text);
  if (
    (match = text.match(
      /^(?:its|~'s|that creature's|that permanent's|the creature's|that card's|this creature's) (power|toughness|mana value)$/i,
    ))
  )
    return {
      kind: 'stat',
      stat: match[1].toLowerCase() === 'mana value' ? 'manaValue' : (match[1].toLowerCase() as 'power'),
      of: /~|this/.test(text) ? 'self' : context.it,
    };
  if ((match = text.match(/^(?:the number of|the total number of) cards in your (hand|graveyard)$/i)))
    return { kind: 'count', filter: {}, zone: match[1] as 'hand' };
  if ((match = text.match(/^the number of (.+?) cards in your graveyard$/i))) {
    const filter = parseFilter(match[1]);
    return filter && { kind: 'count', filter, zone: 'graveyard' };
  }
  if (/^the number of opponents you have$/i.test(text)) return { kind: 'opponentCount' };
  if ((match = text.match(/^the number of (.+)$/i))) {
    const filter = parseFilter(match[1]);
    return filter && { kind: 'count', filter };
  }
  if ((match = text.match(/^twice the number of (.+)$/i))) {
    const filter = parseFilter(match[1]);
    return filter && { kind: 'count', filter, times: 2 };
  }
  return null;
}
