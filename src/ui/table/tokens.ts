// Ready-made tokens for the by-hand controls.
import { TOKEN_TEXT } from '../../engine/parse.ts';
import type { TokenSpec } from '../../engine/types.ts';

export const artifactToken = (name: string): TokenSpec => ({
  name,
  colors: [],
  types: ['Artifact'],
  subtypes: [name],
  keywords: [],
  text: TOKEN_TEXT[name],
});

const creatureToken = (name: string, size: number, color: string, keywords: string[] = []): TokenSpec => ({
  name,
  power: size,
  toughness: size,
  colors: [color],
  types: ['Creature'],
  subtypes: [name],
  keywords,
});

export const TOKEN_PRESETS: TokenSpec[] = [
  artifactToken('Treasure'),
  artifactToken('Food'),
  artifactToken('Clue'),
  artifactToken('Blood'),
  creatureToken('Zombie', 2, 'B'),
  creatureToken('Goblin', 1, 'R'),
  creatureToken('Soldier', 1, 'W'),
  creatureToken('Angel', 4, 'W', ['flying']),
  creatureToken('Dragon', 5, 'R', ['flying']),
  creatureToken('Demon', 5, 'B', ['flying']),
];

export const COLOR_NAMES: Record<string, string> = {
  W: 'white',
  U: 'blue',
  B: 'black',
  R: 'red',
  G: 'green',
  C: 'colorless',
};
