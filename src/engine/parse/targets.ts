// Reads who or what an effect applies to, such as "up to two target creatures".
import type { Filter, Selector, TargetSpec } from '../types.ts';
import type { Context } from './amounts.ts';
import { parseFilter } from './filters.ts';
import { NUMBER, pattern, toCount } from './words.ts';

export function parseTarget(source: string): TargetSpec | null {
  let text = source.trim();
  let min = 1;
  let max = 1;
  const upTo = text.match(pattern`^(?:each of )?up to (${NUMBER}) (?:other )?(?:target )?(.*)$`);
  const several = text.match(/^(two|three|four) target (.*)$/i);
  if (upTo) {
    min = 0;
    max = toCount(upTo[1]);
    text = upTo[2].startsWith('targets') ? 'any target' : `target ${upTo[2]}`;
  } else if (several) {
    min = max = toCount(several[1]);
    text = `target ${several[2]}`;
  }
  text = text.replace(/^another target /i, 'target other ').replace(/^any other target$/i, 'any target');
  if (/^any targets?$/i.test(text))
    return { filter: { types: ['Creature', 'Planeswalker'] }, players: 'any', min, max };

  const what = text.match(/^target (.*)$/is)?.[1];
  if (what === undefined) return null;
  const withPlayers = what.match(/^(player|opponent)s?(?: or (planeswalker))?$/i);
  if (withPlayers) {
    const players = /^player/i.test(withPlayers[1]) ? 'any' : 'opponent';
    return withPlayers[2]
      ? { players, filter: { types: ['Planeswalker'] }, min, max }
      : { players, min, max };
  }
  if (/^creature or player$/i.test(what))
    return { players: 'any', filter: { types: ['Creature'] }, min, max };
  if (/graveyard|spell|ability|\bcards?\b/.test(what)) return null;
  const filter = parseFilter(what);
  return filter && { filter, min, max };
}

export function parseSelector(source: string, context: Context): Selector | null {
  const text = source.trim();
  if (context.group && /^(?:each of )?(?:them|they|those creatures|those permanents)$/i.test(text))
    return context.group;
  if (/^(~|itself)$/i.test(text)) return { sel: 'ref', ref: 'self' };
  if (
    /^(it|that creature|that permanent|that artifact|that token|them|they|those creatures|that land|this token)$/i.test(
      text,
    )
  )
    return { sel: 'ref', ref: context.it };
  if (/^(equipped|enchanted) (creature|permanent|land|artifact)$/i.test(text))
    return { sel: 'ref', ref: 'attached' };
  const spec = parseTarget(text);
  if (spec) return { sel: 'target', spec };
  const match = text.match(/^(?:all|each) (.+)$/i);
  if (match) {
    const filter = parseFilter(match[1]);
    return filter && { sel: 'all', filter };
  }
  return null;
}

export const allOf = (filter: Filter | null): Selector | null =>
  filter && (filter.types || filter.subtypes || filter.token !== undefined) ? { sel: 'all', filter } : null;

/** "Goblins you control" -> a filter. A single "Goblin" doesn't count. */
export const pluralFilter = (text: string): Filter | null =>
  /^(other )?[a-zA-Z' -]+s\b/.test(text) ? parseFilter(text) : null;

/** Once a clause targets something, a later "it" means that target. */
export function remember(selector: Selector | null, context: Context): Selector | null {
  if (selector?.sel === 'target') context.it = 'target';
  return selector;
}
