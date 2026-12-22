// Reads costs and mana, such as "{2}, {T}, Sacrifice a creature".
import type { Cost } from '../types.ts';
import { parseFilter } from './filters.ts';
import { N, NUMS } from './words.ts';

export const TOKEN_TEXT: Record<string, string> = {
  Treasure: '{T}, Sacrifice this token: Add one mana of any color.',
  Gold: 'Sacrifice this token: Add one mana of any color.',
  Food: '{2}, {T}, Sacrifice this token: You gain 3 life.',
  Clue: '{2}, Sacrifice this token: Draw a card.',
  Blood: '{1}, {T}, Discard a card, Sacrifice this token: Draw a card.',
  Powerstone: '{T}: Add {C}.',
  Map: '{1}, {T}, Sacrifice this token: Target creature you control explores.',
  Junk: '{T}, Sacrifice this token: Exile the top card of your library. You may play that card this turn.',
};

export function symbols(cost: string): string[] {
  return [...cost.matchAll(/\{([^}]+)\}/g)].map((m) => m[1].toUpperCase());
}

export function manaUnits(text: string): string[][] | null {
  text = text.trim().replace(/\.$/, '');
  let match: RegExpMatchArray | null;
  if (/^(\{[WUBRGC]\})+$/.test(text)) return symbols(text).map((x) => [x]);
  if (/^\{[WUBRGC]\}(?:(?:, | or |, or )\{[WUBRGC]\})+$/.test(text)) return [symbols(text)];
  if (/^one mana of any (?:color|type) (?:in your commander's color identity)$/i.test(text)) return [['ID']];
  if (/^one mana of any (?:color|type) that a land an opponent controls could produce$/i.test(text))
    return [['OPP']];
  if (/^one mana of any (?:color|type) that a land you control could produce$/i.test(text)) return [['ID']];
  if (/^one mana of any color$/i.test(text)) return [['W', 'U', 'B', 'R', 'G']];
  if ((match = text.match(/^(two|three) mana (?:of any one color|in any combination of colors)$/i)))
    return Array.from({ length: NUMS[match[1].toLowerCase()] }, () => ['W', 'U', 'B', 'R', 'G']);
  if ((match = text.match(/^(two|three) mana in any combination of (.+)$/i))) {
    const u = symbols(match[2]);
    if (u.length) return Array.from({ length: NUMS[match[1].toLowerCase()] }, () => u);
  }
  return null;
}

export function parseCost(text: string): Cost | null {
  const cost: Cost = { mana: [] };
  for (const p of text.split(/, (?![^{]*\})/).map((x) => x.trim())) {
    let match: RegExpMatchArray | null;
    if (/^(\{[^}]+\})+$/.test(p)) {
      for (const x of symbols(p)) {
        if (x === 'T') cost.tap = true;
        else if (x === 'Q') return null;
        else cost.mana.push(x);
      }
    } else if (/^sacrifice ~$/i.test(p) || /^sacrifice this \w+$/i.test(p)) cost.sacrificeSelf = true;
    else if ((match = p.match(new RegExp(`^sacrifice (${N}|another) (.+)$`, 'i')))) {
      const filter = parseFilter(match[2]);
      if (!filter) return null;
      if (/another/i.test(match[1])) filter.other = true;
      cost.sacrifice = filter;
      cost.sacrificeCount = /another/i.test(match[1]) ? 1 : (NUMS[match[1].toLowerCase()] ?? +match[1]);
    } else if ((match = p.match(/^pay (\d+) life$/i))) cost.life = +match[1];
    else if ((match = p.match(new RegExp(`^discard (${N}) cards?$`, 'i'))))
      cost.discard = NUMS[match[1].toLowerCase()] ?? +match[1];
    else return null;
  }
  return cost;
}
