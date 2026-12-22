// Reading deck lists, and the rules for building a deck.
import { expect, it } from 'vitest';
import { checkDeck, parseList } from '../src/engine/deck.ts';
import { card, land } from './helpers.ts';

it('reads TCGplayer, Moxfield and Arena lines', () => {
  const { entries } = parseList(
    'Commander\n1 Kaalia of the Vast (MH3) 290 *F*\n\nDeck\n1 Sol Ring [CMM]\n2x Mountain\nLightning Bolt\n1 Esika, God of the Tree // The Prismatic Bridge (KHM) 168\n1 Command Tower (Extended Art)\nSideboard\n1 Pyroblast',
  );
  expect(entries.map((entry) => [entry.count, entry.name, entry.set, entry.commander])).toEqual([
    [1, 'Kaalia of the Vast', 'mh3', true],
    [1, 'Sol Ring', 'cmm', undefined],
    [2, 'Mountain', undefined, undefined],
    [1, 'Lightning Bolt', undefined, undefined],
    [1, 'Esika, God of the Tree // The Prismatic Bridge', 'khm', undefined],
    [1, 'Command Tower', undefined, undefined],
  ]);
});
it('checks size, singleton, colors and bans', () => {
  const c = card('Boss', 'Legendary Creature — Orc', { cost: '{R}', pt: '2/2' });
  const deck = (rows: { def: string; count: number }[]) =>
    checkDeck({ id: 'x', name: 'x', commanders: [c], rows, text: '', missing: [] })
      .map((i) => i.text)
      .join('\n');
  expect(deck([{ def: land('Mountain', 'R'), count: 99 }])).toBe('');
  const bad = deck([
    { def: card('Dup', 'Artifact'), count: 2 },
    { def: card('Blue', 'Instant', { cost: '{U}' }), count: 1 },
    { def: card('Nope', 'Artifact', { legalities: { commander: 'banned' } }), count: 1 },
  ]);
  expect(bad).toContain('5 cards');
  expect(bad).toContain('2 copies of Dup');
  expect(bad).toContain('Blue is outside');
  expect(bad).toContain('Nope is banned');
});
