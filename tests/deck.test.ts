// Reading deck lists, and the rules for building a deck.
import { describe, expect, it } from 'vitest';
import { getDef } from '../src/engine/cards.ts';
import { checkDeck, guessCommander, parseList } from '../src/engine/deck.ts';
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

describe('a commander set apart from the list, like a Moxfield export', () => {
  const doom = getDef(card('Doom', 'Legendary Creature — Human Villain', { cost: '{B}', pt: '3/3' })).raw;
  const loki = getDef(card('Loki', 'Legendary Creature — God Villain', { cost: '{B}', pt: '3/3' })).raw;
  const rock = getDef(card('Rock', 'Artifact', { cost: '{1}' })).raw;
  const others = Array.from({ length: 20 }, (_, i) => `1 Card ${i}`).join('\n');
  const read = (text: string) => {
    const { entries } = parseList(text);
    const found = entries.flatMap((entry) => {
      const raw = [doom, loki, rock].find(({ name }) => name === entry.name);
      return raw ? [{ entry, card: raw }] : [];
    });
    return {
      total: entries.reduce((sum, { count }) => sum + count, 0),
      commanders: guessCommander(found, (raw) => getDef(raw.id)).map((id) => getDef(id).name),
    };
  };

  it('is found at the bottom or the top, and counted once', () => {
    const expected = { total: 22, commanders: ['Doom'] };
    expect(read(`${others}\n1 Loki\n1 Doom\n\n1 Doom\n`)).toEqual(expected);
    expect(read(`${others}\n1 Loki\r\n\r\n1 Doom`)).toEqual(expected);
    expect(read(`1 Doom\n\n${others}\n1 Doom\n1 Loki`)).toEqual(expected);
    expect(read(`Commander\n1 Doom\n\nDeck\n1 Loki\n1 Doom\n${others}`)).toEqual(expected);
  });

  it("isn't guessed from a card that can't be one", () => {
    expect(read(`1 Doom\n${others}\n\n1 Rock`).commanders).toEqual(['Doom']);
  });
});
