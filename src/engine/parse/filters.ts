// Reads descriptions of cards, such as "nontoken creature you control with power 4 or greater".
import type { Filter } from '../types.ts';
import { COLOR, KEYWORDS, TYPES, cap, singular } from './words.ts';

/** "nonblack creature with power 3 or less you control" -> Filter, or null if any word is unknown. */
export function parseFilter(src: string): Filter | null {
  const filter: Filter = {};
  let text = src
    .trim()
    .replace(/\bcards?\b/gi, ' ')
    .replace(/\bpermanents?\b/gi, ' permanent ')
    .replace(/\btokens?\b/gi, ' token ');
  const take = (re: RegExp, fn: (m: RegExpMatchArray) => void) => {
    const match = text.match(re);
    if (match) {
      fn(match);
      text = text.replace(re, ' ');
    }
  };
  take(/,? ?\b(?:that )?you (?:don't|do not) control\b/i, () => (filter.controller = 'notYou'));
  take(
    /\b(?:an opponent controls|your opponents control|each opponent controls|opponents control|controlled by an opponent)\b/i,
    () => (filter.controller = 'opponent'),
  );
  take(/\b(?:that )?you control\b/i, () => (filter.controller = 'you'));
  take(/\bon the battlefield\b/i, () => {});
  take(
    /\bwith (?:mana value|converted mana cost) (\d+) or less\b/i,
    (match) => (filter.maxManaValue = +match[1]),
  );
  take(
    /\bwith (?:mana value|converted mana cost) (\d+) or greater\b/i,
    (match) => (filter.minManaValue = +match[1]),
  );
  take(/\bwith mana value (\d+)\b/i, (match) => (filter.minManaValue = filter.maxManaValue = +match[1]));
  take(/\bwith power (\d+) or less\b/i, (match) => (filter.maxPower = +match[1]));
  take(/\bwith power (\d+) or greater\b/i, (match) => (filter.minPower = +match[1]));
  take(/\bwith toughness (\d+) or less\b/i, (match) => (filter.maxToughness = +match[1]));
  take(
    new RegExp(`\\bwith (${KEYWORDS.join('|')})\\b`, 'i'),
    (match) => (filter.keyword = match[1].toLowerCase()),
  );
  take(
    new RegExp(`\\bwithout (${KEYWORDS.join('|')})\\b`, 'i'),
    (match) => (filter.notKeyword = match[1].toLowerCase()),
  );
  take(/\b(?:another|other)\b/i, () => (filter.other = true));
  // "artifact creature" means both; "artifact or creature" means either. Mixed type/subtype unions aren't modelled.
  const T = '(?:creature|artifact|enchantment|land|planeswalker|instant|sorcery)s?';
  if (
    new RegExp(`\\b${T},? (?:or|and|and/or) (?:an? )?[A-Z]`).test(text) ||
    new RegExp(`\\b[A-Z][a-z]+,? (?:or|and|and/or) (?:an? )?${T}\\b`).test(text)
  )
    return null;
  if (!/\b(or|and|and\/or)\b|,/.test(text)) filter.allTypes = true;
  const push = (
    k:
      | 'types'
      | 'notTypes'
      | 'subtypes'
      | 'notSubtypes'
      | 'supertypes'
      | 'notSupertypes'
      | 'colors'
      | 'notColors',
    v: string,
  ) => (filter[k] ??= []).push(v);
  for (const raw of text.split(/[\s,]+/).filter(Boolean)) {
    if (/^(or|and|and\/or|a|an|the)$/i.test(raw)) continue;
    const w = raw.toLowerCase();
    if (w === 'permanent') continue;
    if (w === 'token') {
      filter.token = true;
      continue;
    }
    if (w === 'nontoken') {
      filter.token = false;
      continue;
    }
    if (w === 'tapped') {
      filter.tapped = true;
      continue;
    }
    if (w === 'untapped') {
      filter.untapped = true;
      continue;
    }
    if (w === 'attacking') {
      filter.attacking = true;
      continue;
    }
    if (w === 'blocking') {
      filter.blocking = true;
      continue;
    }
    if (w === 'commander' || w === 'commanders') {
      filter.commander = true;
      continue;
    }
    if (w === 'colorless') {
      filter.colorless = true;
      continue;
    }
    const ty = w === 'sorceries' ? 'sorcery' : w.replace(/s$/, '');
    if (TYPES.includes(ty)) {
      push('types', cap(ty));
      continue;
    }
    if (['legendary', 'basic', 'snow'].includes(w)) {
      push('supertypes', cap(w));
      continue;
    }
    if (COLOR[w]) {
      push('colors', COLOR[w]);
      continue;
    }
    const non = raw.match(/^non-?(.+)$/i);
    if (non) {
      const x = non[1].toLowerCase();
      if (TYPES.includes(x)) push('notTypes', cap(x));
      else if (COLOR[x]) push('notColors', COLOR[x]);
      else if (['legendary', 'basic', 'snow'].includes(x)) push('notSupertypes', cap(x));
      else if (/^[A-Z]/.test(non[1])) push('notSubtypes', singular(non[1]));
      else return null;
      continue;
    }
    if (/^[A-Z][A-Za-z'-]+$/.test(raw)) {
      push('subtypes', singular(raw));
      continue;
    }
    return null;
  }
  if (!filter.types || filter.types.length < 2) delete filter.allTypes;
  return filter;
}
