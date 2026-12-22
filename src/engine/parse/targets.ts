// Reads who or what an effect applies to, such as "up to two target creatures".
import type { Filter, Selector, TargetSpec } from '../types.ts';
import type { Ctx } from './amounts.ts';
import { parseFilter } from './filters.ts';
import { N, NUMS } from './words.ts';

export function parseTarget(src: string): TargetSpec | null {
  let min = 1,
    max = 1,
    text = src.trim(),
    match: RegExpMatchArray | null;
  if ((match = text.match(new RegExp(`^(?:each of )?up to (${N}) (?:other )?(?:target )?(.*)$`, 'i')))) {
    min = 0;
    max = NUMS[match[1].toLowerCase()] ?? +match[1];
    text = match[2].startsWith('targets') ? 'any target' : 'target ' + match[2];
  } else if ((match = text.match(new RegExp(`^(two|three|four) target (.*)$`, 'i')))) {
    min = max = NUMS[match[1].toLowerCase()];
    text = 'target ' + match[2];
  }
  text = text.replace(/^another target /i, 'target other ').replace(/^any other target$/i, 'any target');
  if (/^any targets?$/i.test(text))
    return { filter: { types: ['Creature', 'Planeswalker'] }, players: 'any', min, max };
  if (!/^target /i.test(text)) return null;
  text = text.slice(7);
  if (/^players?$/i.test(text)) return { players: 'any', min, max };
  if (/^opponents?$/i.test(text)) return { players: 'opponent', min, max };
  if (/^player or planeswalker$/i.test(text))
    return { players: 'any', filter: { types: ['Planeswalker'] }, min, max };
  if (/^opponent or planeswalker$/i.test(text))
    return { players: 'opponent', filter: { types: ['Planeswalker'] }, min, max };
  if (/^creature or player$/i.test(text))
    return { players: 'any', filter: { types: ['Creature'] }, min, max };
  if (/graveyard|spell|ability|\bcards?\b/.test(text)) return null;
  const filter = parseFilter(text);
  return filter && { filter, min, max };
}

export function parseSel(src: string, context: Ctx): Selector | null {
  const text = src.trim();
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

export const wrapAll = (filter: Filter | null): Selector | null =>
  filter && (filter.types || filter.subtypes || filter.token !== undefined) ? { sel: 'all', filter } : null;
