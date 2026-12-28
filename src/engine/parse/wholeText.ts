// Texts whose sentences only make sense together, read in one go.
import type { Effect } from '../types.ts';
import { NUMBER, pattern, toCount } from './words.ts';

const RULES: [RegExp, (match: RegExpMatchArray) => Effect[]][] = [
  [
    /^The owner of target permanent shuffles it into their library, then reveals the top card of their library\. If it's a permanent card, they put it onto the battlefield$/i,
    () => [{ op: 'shuffleAway', to: { sel: 'target', spec: { filter: {}, min: 1, max: 1 } } }],
  ],
  [
    pattern`^Each opponent loses (\d+) life unless they discard (${NUMBER}) cards?\. If you're the monarch, instead each opponent loses (\d+) life unless they discard (${NUMBER}) cards?$`,
    ([, life, cards, royalLife, royalCards]) => [
      {
        op: 'loseUnlessDiscard',
        life: +life,
        cards: toCount(cards),
        asMonarch: { life: +royalLife, cards: toCount(royalCards) },
        who: 'eachOpponent',
      },
    ],
  ],
  [
    /^Put a card exiled with ~ into your graveyard\. If it's a land card, create a Treasure token\. If it's a nonland card, create a 2\/2 black Rogue creature token$/i,
    () => [{ op: 'cashIn' }],
  ],
  [
    pattern`^if you have fewer than (${NUMBER}) cards in hand, draw cards equal to the difference$`,
    ([, count]) => [{ op: 'drawUpTo', cards: toCount(count) }],
  ],
  [
    pattern`^Target player takes (${NUMBER}) extra turns? after this one$`,
    ([, count]) => [{ op: 'extraTurn', count: toCount(count), who: 'target' }],
  ],
];

/** Null if this isn't one of them. */
export function readWholeText(text: string): Effect[] | null {
  const whole = text.replace(/\s+/g, ' ').trim().replace(/\.$/, '');
  for (const [words, read] of RULES) {
    const match = whole.match(words);
    if (match) return read(match);
  }
  return null;
}
