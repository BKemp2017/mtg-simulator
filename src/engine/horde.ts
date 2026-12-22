import type { RawCard, TokenSpec } from './types.ts';
import { define, defineToken } from './cards.ts';

export const ZOMBIE: TokenSpec = {
  name: 'Zombie',
  power: 2,
  toughness: 2,
  colors: ['B'],
  types: ['Creature'],
  subtypes: ['Zombie'],
  keywords: [],
};
/** Real cards the horde mixes in with its tokens. */
export const HORDE_CARDS: [string, number][] = [
  ['Undead Warchief', 1],
  ['Lord of the Accursed', 1],
  ['Infectious Horror', 2],
  ['Vengeful Dead', 1],
  ['Maalfeld Twins', 2],
  ['Severed Legion', 2],
  ['Bad Moon', 1],
  ["Liliana's Mastery", 1],
  ['Cruel Edict', 2],
  ['Skinrender', 1],
  ['Delirium Skeins', 1],
  ['Rotting Fensnake', 2],
  ['Hollow Dogs', 2],
  ['Zombie Goliath', 2],
  ['Diregraf Captain', 1],
  ['Grave Titan', 1],
  ['Barter in Blood', 1],
  ['Noxious Ghoul', 1],
];
export type Difficulty = 'easy' | 'normal' | 'hard';
export const HORDE = {
  easy: { size: 40, setup: 5 },
  normal: { size: 60, setup: 4 },
  hard: { size: 80, setup: 3 },
} as const;
export function hordeDeck(cards: RawCard[], diff: Difficulty): string[] {
  const { size } = HORDE[diff];
  const tok = defineToken(ZOMBIE).id;
  const pool: string[] = [];
  for (const [n, k] of HORDE_CARDS) {
    const raw = cards.find((rawCard) => rawCard.name === n);
    if (raw) for (let i = 0; i < k; i++) pool.push(define(raw).id);
  }
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  const spells = pool.slice(0, Math.round(size * 0.35));
  return [...spells, ...Array.from({ length: size - spells.length }, () => tok)];
}
