// Compares two versions of a deck list.
import { parseList } from './deck.ts';

/** Lists may name only the front of a two-sided card. */
const keyOf = (name: string) => name.split(' // ')[0].toLowerCase();

function countCards(text: string) {
  const cards = new Map<string, { name: string; count: number }>();
  for (const { name, count } of parseList(text).entries) {
    const key = keyOf(name);
    cards.set(key, { name, count: count + (cards.get(key)?.count ?? 0) });
  }
  return cards;
}

/** Cards in one list and not the other, such as "Sol Ring" or "3 Swamp". */
export function changesBetween(from: string, to: string) {
  const before = countCards(from);
  const after = countCards(to);
  const moreIn = (list: typeof before, other: typeof before) =>
    [...list].flatMap(([key, { name, count }]) => {
      const extra = count - (other.get(key)?.count ?? 0);
      if (extra <= 0) return [];
      return extra === 1 ? name : `${extra} ${name}`;
    });
  return {
    added: moreIn(after, before),
    removed: moreIn(before, after),
    total: [...after.values()].reduce((sum, { count }) => sum + count, 0),
  };
}

/** Your commander stays chosen when you edit the list, unless the card is gone or the list marks another. */
export function keepsCommanders(text: string, commanders: string[] = []): boolean {
  const { entries } = parseList(text);
  const marked = entries.filter((entry) => entry.commander);
  const candidates = new Set((marked.length ? marked : entries).map(({ name }) => keyOf(name)));
  return commanders.length > 0 && commanders.every((name) => candidates.has(keyOf(name)));
}
