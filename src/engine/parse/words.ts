// Small vocabulary: numbers, colors, card types, keywords and plurals.
import type { Amount } from '../types.ts';

const NUMBER_WORDS: Record<string, number> = {
  a: 1,
  an: 1,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  thirteen: 13,
  twenty: 20,
};

/** Matches any number a card can use, as a word, digits or X. */
export const NUMBER =
  '(?:an?|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|twenty|\\d+|x)';

export const fixed = (value: number): Amount => ({ kind: 'number', value });

/** "two" or "2" -> 2 */
export const toCount = (word: string): number => NUMBER_WORDS[word.toLowerCase()] ?? +word;

/** Like toCount, but understands X too. */
export const readNumber = (word: string): Amount =>
  word.toLowerCase() === 'x' ? { kind: 'x' } : fixed(toCount(word));

/** Writes a pattern without doubling every backslash. Upper and lower case both match. */
export const pattern = (strings: TemplateStringsArray, ...values: string[]) =>
  new RegExp(String.raw(strings, ...values), 'i');

export const KEYWORDS = [
  'flying',
  'first strike',
  'double strike',
  'deathtouch',
  'lifelink',
  'vigilance',
  'haste',
  'trample',
  'reach',
  'menace',
  'defender',
  'hexproof',
  'shroud',
  'indestructible',
  'flash',
  'fear',
  'intimidate',
  'prowess',
  'dethrone',
  'melee',
  'changeling',
  'infect',
  'wither',
  'plainswalk',
  'islandwalk',
  'swampwalk',
  'mountainwalk',
  'forestwalk',
];

export const TYPES = [
  'creature',
  'artifact',
  'enchantment',
  'land',
  'planeswalker',
  'battle',
  'instant',
  'sorcery',
];

export const COLORS_BY_NAME: Record<string, string> = {
  white: 'W',
  blue: 'U',
  black: 'B',
  red: 'R',
  green: 'G',
};

export const capitalize = (text: string) => text[0].toUpperCase() + text.slice(1);

const IRREGULAR: Record<string, string> = {
  Elves: 'Elf',
  Dwarves: 'Dwarf',
  Wolves: 'Wolf',
  Werewolves: 'Werewolf',
  Allies: 'Ally',
  Faeries: 'Faerie',
  Harpies: 'Harpy',
  Mercenaries: 'Mercenary',
  Oxen: 'Ox',
  Mice: 'Mouse',
  Thieves: 'Thief',
};

/** Creature types that already end in "s" when there's only one. */
const ENDS_IN_S =
  /^(?:Astartes|Aurochs|Custodes|Cyclops|Fungus|Homunculus|Nautilus|Octopus|Pegasus|Platypus|Thalakos|Walrus|Plains|Urzas?|Locus)$/;

export function singular(word: string): string {
  if (IRREGULAR[word]) return IRREGULAR[word];
  const isPlural = word.length > 3 && word.endsWith('s') && !word.endsWith('ss') && !ENDS_IN_S.test(word);
  return isPlural ? word.slice(0, -1) : word;
}

/** "flying, trample and haste" -> a list, or null if any word isn't a keyword the engine knows. */
export function readKeywords(text: string): string[] | null {
  const keywords: string[] = [];
  const words = text
    .toLowerCase()
    .split(/,? and |, /)
    .map((word) => word.trim())
    .filter(Boolean);
  for (const word of words) {
    const protection = word.match(/^protection from (white|blue|black|red|green)$/);
    if (KEYWORDS.includes(word)) keywords.push(word);
    else if (protection) keywords.push('pro' + COLORS_BY_NAME[protection[1]]);
    else return null;
  }
  return keywords.length ? keywords : null;
}

export const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
