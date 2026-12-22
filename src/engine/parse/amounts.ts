// Reads amounts, such as "the number of Elves you control".
import type { Amount, Reference, Who } from '../types.ts';
import { parseFilter } from './filters.ts';
import { N, toNum } from './words.ts';

export interface Ctx {
  it: Reference;
  who: Who;
  text: string;
  trigger: boolean;
  /** something new was made or chosen, so "it" no longer means what we were tracking */ lost?: boolean;
}

export function numExpr(text: string, context: Ctx): Amount | null {
  text = text.trim();
  let match: RegExpMatchArray | null;
  if (new RegExp(`^${N}$`, 'i').test(text)) return toNum(text);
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
