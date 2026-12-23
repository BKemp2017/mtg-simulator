// Reads descriptions of cards, such as "nontoken creature you control with power 4 or greater".
import type { Filter } from '../types.ts';
import { COLORS_BY_NAME, KEYWORDS, TYPES, capitalize, pattern, singular } from './words.ts';

type ListKey = 'types' | 'subtypes' | 'supertypes' | 'colors';
type NotListKey = 'notTypes' | 'notSubtypes' | 'notSupertypes' | 'notColors';

/** Phrases taken out of the text first, because their words mean something else on their own. */
const PHRASES: [RegExp, (filter: Filter, match: RegExpMatchArray) => void][] = [
  [/,? ?\b(?:that )?you (?:don't|do not) control\b/i, (filter) => (filter.controller = 'notYou')],
  [
    /\b(?:an opponent controls|your opponents control|each opponent controls|opponents control|controlled by an opponent)\b/i,
    (filter) => (filter.controller = 'opponent'),
  ],
  [/\b(?:that )?you control\b/i, (filter) => (filter.controller = 'you')],
  // triggers.ts writes this in place of "defending player" when it's clear who that is.
  [/\bthe attacked player controls\b/i, (filter) => (filter.controller = 'defender')],
  // script.ts writes "creature type" when the card really has you choose one.
  [/\bthat aren't of the chosen creature type\b/i, (filter) => (filter.chosenType = 'not')],
  [/\bof the chosen creature type\b/i, (filter) => (filter.chosenType = 'is')],
  [
    /\bthat shares? a creature type with (~|your commander)(?!\w)/i,
    (filter, [, what]) => (filter.sharesTypeWith = /commander/i.test(what) ? 'commander' : 'source'),
  ],
  [/\bon the battlefield\b/i, () => {}],
  [
    /\bwith (?:mana value|converted mana cost) (\d+) or less\b/i,
    (filter, [, number]) => (filter.maxManaValue = +number),
  ],
  [
    /\bwith (?:mana value|converted mana cost) (\d+) or greater\b/i,
    (filter, [, number]) => (filter.minManaValue = +number),
  ],
  [
    /\bwith mana value (\d+)\b/i,
    (filter, [, number]) => (filter.minManaValue = filter.maxManaValue = +number),
  ],
  [/\bwith power (\d+) or less\b/i, (filter, [, number]) => (filter.maxPower = +number)],
  [/\bwith power (\d+) or greater\b/i, (filter, [, number]) => (filter.minPower = +number)],
  [/\bwith toughness (\d+) or less\b/i, (filter, [, number]) => (filter.maxToughness = +number)],
  [
    pattern`\bwith (${KEYWORDS.join('|')})\b`,
    (filter, [, keyword]) => (filter.keyword = keyword.toLowerCase()),
  ],
  [
    pattern`\bwithout (${KEYWORDS.join('|')})\b`,
    (filter, [, keyword]) => (filter.notKeyword = keyword.toLowerCase()),
  ],
  [/\b(?:another|other)\b/i, (filter) => (filter.other = true)],
];

/** Single words that describe a state. */
const STATES: Record<string, Filter> = {
  permanent: {},
  token: { token: true },
  nontoken: { token: false },
  tapped: { tapped: true },
  untapped: { untapped: true },
  attacking: { attacking: true },
  blocking: { blocking: true },
  commander: { commander: true },
  commanders: { commander: true },
  colorless: { colorless: true },
};
const SUPERTYPES = ['legendary', 'basic', 'snow'];

const TYPE_WORD = '(?:creature|artifact|enchantment|land|planeswalker|instant|sorcery)s?';
/** "artifact or Goblin" mixes a card type with a subtype, which a Filter can't express. */
const MIXED_CHOICE = [
  new RegExp(`\\b${TYPE_WORD},? (?:or|and|and/or) (?:an? )?[A-Z]`),
  new RegExp(`\\b[A-Z][a-z]+,? (?:or|and|and/or) (?:an? )?${TYPE_WORD}\\b`),
];

/** Finds which list a word belongs in, such as "red" in colors or "Elves" in subtypes. */
function classify(word: string): { list: ListKey; value: string } | null {
  const lower = word.toLowerCase();
  const type = lower === 'sorceries' ? 'sorcery' : lower.replace(/s$/, '');
  if (TYPES.includes(type)) return { list: 'types', value: capitalize(type) };
  if (SUPERTYPES.includes(lower)) return { list: 'supertypes', value: capitalize(lower) };
  if (COLORS_BY_NAME[lower]) return { list: 'colors', value: COLORS_BY_NAME[lower] };
  // Anything else with a capital letter is a subtype, such as "Goblin" or "Equipment".
  if (/^[A-Z][A-Za-z'-]*$/.test(word)) return { list: 'subtypes', value: singular(word) };
  return null;
}

/** "nonblack creature with power 3 or less you control" -> a Filter, or null if any word is unknown. */
export function parseFilter(source: string): Filter | null {
  const filter: Filter = {};
  let text = source
    .trim()
    .replace(/\bcards?\b/gi, ' ')
    .replace(/\bpermanents?\b/gi, ' permanent ')
    .replace(/\btokens?\b/gi, ' token ');
  for (const [phrase, apply] of PHRASES) {
    const match = text.match(phrase);
    if (!match) continue;
    apply(filter, match);
    text = text.replace(phrase, ' ');
  }
  text = text.replace(/\s+/g, ' ');
  if (MIXED_CHOICE.some((mixed) => mixed.test(text))) return null;
  // "artifact creature" means both. "artifact or creature" means either.
  const isChoice = /\b(or|and|and\/or)\b|,/.test(text);
  if (!isChoice) filter.allTypes = true;

  for (const word of text.split(/[\s,]+/).filter(Boolean)) {
    if (/^(or|and|and\/or|a|an|the)$/i.test(word)) continue;
    const state = STATES[word.toLowerCase()];
    if (state) {
      Object.assign(filter, state);
      continue;
    }
    const not = word.match(/^non-?(.+)$/i);
    const found = classify(not ? not[1] : word);
    if (!found) return null;
    const list = not ? (`not${capitalize(found.list)}` as NotListKey) : found.list;
    (filter[list] ??= []).push(found.value);
  }
  if (!filter.types || filter.types.length < 2) delete filter.allTypes;
  return filter;
}
