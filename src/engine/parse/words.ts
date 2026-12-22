// Small vocabulary: numbers, colors, card types, keywords and plurals.
import type { Amount } from '../types.ts';
import { parseFilter } from './filters.ts';

export const NUMS: Record<string, number> = {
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

export const N =
  '(?:an?|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|twenty|\\d+|x)';

export const n1 = (v: number): Amount => ({ kind: 'number', value: v });

export const toNum = (text: string): Amount =>
  text.toLowerCase() === 'x' ? { kind: 'x' } : n1(NUMS[text.toLowerCase()] ?? parseInt(text, 10));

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

export const COLOR: Record<string, string> = { white: 'W', blue: 'U', black: 'B', red: 'R', green: 'G' };

export const cap = (text: string) => text[0].toUpperCase() + text.slice(1);

const IRREGULAR: Record<string, string> = {
  Elves: 'Elf',
  Dwarves: 'Dwarf',
  Wolves: 'Wolf',
  Werewolves: 'Werewolf',
  Plains: 'Plains',
  Allies: 'Ally',
  Faeries: 'Faerie',
  Zombies: 'Zombie',
  Harpies: 'Harpy',
  Mercenaries: 'Mercenary',
  Oxen: 'Ox',
  Mice: 'Mouse',
  Thieves: 'Thief',
  Pegasus: 'Pegasus',
  Cyclops: 'Cyclops',
  Octopus: 'Octopus',
  Fungus: 'Fungus',
  Homunculus: 'Homunculus',
};

const ENDS_IN_S =
  /^(?:Astartes|Aurochs|Custodes|Cyclops|Fungus|Homunculus|Nautilus|Octopus|Pegasus|Platypus|Thalakos|Walrus|Plains|Urzas?|Locus)$/;

export const singular = (w: string) =>
  IRREGULAR[w] ??
  (ENDS_IN_S.test(w) ? w : w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w);

export function kwList(text: string): string[] | null {
  const out: string[] = [];
  for (const p of text
    .toLowerCase()
    .split(/,? and |, /)
    .map((x) => x.trim())
    .filter(Boolean)) {
    if (KEYWORDS.includes(p)) out.push(p);
    else if (/^protection from (white|blue|black|red|green)$/.test(p)) out.push('pro' + COLOR[p.slice(16)]);
    else return null;
  }
  return out.length ? out : null;
}

export const plural = (text: string) => {
  const filter = /^(other )?[a-zA-Z' -]+s\b.*(you control|opponents? controls?)?$/.test(text)
    ? parseFilter(text)
    : null;
  return filter;
};

export const esc = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
