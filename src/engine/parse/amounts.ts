// Reads amounts, such as "the number of Elves you control".
import type { Amount, Reference, Selector, Who } from '../types.ts';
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
  /** The clause before was about the card itself, so "it gains flying" is too. */
  aboutSelf?: boolean;
  /** The clause before was about a group, or about several targets, so "those creatures" are too. */
  group?: Selector;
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
  if (/^that spell's mana value$/i.test(text)) {
    // In a trigger it's the spell that was cast. Anywhere else, or after "target spell", it's another one.
    const isTheCastSpell = context.trigger && !/target [^.]*spell/i.test(context.text);
    return isTheCastSpell ? { kind: 'stat', stat: 'manaValue', of: 'cause' } : null;
  }
  if (/^the number of cards you've discarded this turn$/i.test(text)) return { kind: 'discarded' };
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

/** The end of "for each …", worth `times` apiece: "Elf you control", "card you've discarded this turn". */
export function readEach(things: string, times = 1): Amount | null {
  const more = times === 1 ? {} : { times };
  if (/^card you've discarded this turn$/i.test(things)) return { kind: 'discarded', ...more };
  if (/^(?:card discarded|(?:creature|permanent|artifact) destroyed) this way$/i.test(things))
    return { kind: 'previous', ...more };
  const zone = things.match(/^card in your (hand|graveyard)$/i)?.[1].toLowerCase();
  if (zone) return { kind: 'count', filter: {}, zone: zone as 'hand', ...more };
  const filter = parseFilter(things);
  return filter && { kind: 'count', filter, ...more };
}
