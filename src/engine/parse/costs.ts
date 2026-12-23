// Reads costs and mana, such as "{2}, {T}, Sacrifice a creature".
import type { Cost } from '../types.ts';
import { parseFilter } from './filters.ts';
import { NUMBER, pattern, toCount } from './words.ts';

export const TOKEN_TEXT: Record<string, string> = {
  Treasure: '{T}, Sacrifice this token: Add one mana of any color.',
  Gold: 'Sacrifice this token: Add one mana of any color.',
  Food: '{2}, {T}, Sacrifice this token: You gain 3 life.',
  Clue: '{2}, Sacrifice this token: Draw a card.',
  Blood: '{1}, {T}, Discard a card, Sacrifice this token: Draw a card.',
  Powerstone: '{T}: Add {C}.',
  Vibranium: '{T}: Add {C}.',
  Map: '{1}, {T}, Sacrifice this token: Target creature you control explores.',
  Junk: '{T}, Sacrifice this token: Exile the top card of your library. You may play that card this turn.',
};

/** "{2}{R}" -> ['2', 'R'] */
export function symbols(cost: string): string[] {
  return [...cost.matchAll(/\{([^}]+)\}/g)].map((match) => match[1].toUpperCase());
}

/**
 * What a mana ability makes, one entry per mana, each listing the colors it could be.
 * ID stands for your commander's colors, and OPP for the colors of an opponent's lands.
 */
export function manaUnits(text: string): string[][] | null {
  text = text.trim().replace(/\.$/, '');
  let match: RegExpMatchArray | null;
  if (/^(\{[WUBRGC]\})+$/.test(text)) return symbols(text).map((color) => [color]);
  if (/^\{[WUBRGC]\}(?:(?:, | or |, or )\{[WUBRGC]\})+$/.test(text)) return [symbols(text)];
  if (/^one mana of any (?:color|type) (?:in your commander's color identity)$/i.test(text)) return [['ID']];
  if (/^one mana of any (?:color|type) that a land an opponent controls could produce$/i.test(text))
    return [['OPP']];
  if (/^one mana of any (?:color|type) that a land you control could produce$/i.test(text)) return [['ID']];
  if (/^one mana of any color$/i.test(text)) return [['W', 'U', 'B', 'R', 'G']];
  if ((match = text.match(/^(two|three) mana (?:of any one color|in any combination of colors)$/i)))
    return Array.from({ length: toCount(match[1]) }, () => ['W', 'U', 'B', 'R', 'G']);
  if ((match = text.match(/^(two|three) mana in any combination of (.+)$/i))) {
    const colors = symbols(match[2]);
    if (colors.length) return Array.from({ length: toCount(match[1]) }, () => colors);
  }
  return null;
}

const SACRIFICE = pattern`^sacrifice (${NUMBER}|another) (.+)$`;
const DISCARD = pattern`^discard (${NUMBER}) (.*?)cards?$`;

/** Returns null if any part of the cost isn't understood. */
export function parseCost(text: string): Cost | null {
  const cost: Cost = { mana: [] };
  for (const part of text.split(/, (?![^{]*\})/).map((piece) => piece.trim())) {
    const sacrifice = part.match(SACRIFICE);
    const life = part.match(/^pay (\d+|X) life$/i);
    const discard = part.match(DISCARD);
    if (/^(\{[^}]+\})+$/.test(part)) {
      for (const symbol of symbols(part)) {
        if (symbol === 'T') cost.tap = true;
        else if (symbol === 'Q')
          return null; // the untap symbol
        else cost.mana.push(symbol);
      }
    } else if (/^sacrifice (?:~|this \w+)$/i.test(part)) cost.sacrificeSelf = true;
    else if (sacrifice) {
      const filter = parseFilter(sacrifice[2]);
      if (!filter) return null;
      const another = /another/i.test(sacrifice[1]);
      if (another) filter.other = true;
      cost.sacrifice = filter;
      cost.sacrificeCount = another ? 1 : toCount(sacrifice[1]);
    } else if (life) cost.life = /x/i.test(life[1]) ? 'X' : +life[1];
    else if (discard) {
      cost.discard = toCount(discard[1]);
      const kind = discard[2].trim();
      const filter = kind ? parseFilter(kind) : undefined;
      if (filter === null || Number.isNaN(cost.discard)) return null;
      if (filter) cost.discardFilter = filter;
    } else return null;
  }
  return cost;
}
