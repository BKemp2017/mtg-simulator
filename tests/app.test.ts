// Bracket estimates, the rules watcher, and what the browser remembers.
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
// @ts-expect-error plain JavaScript module
import { createRules, fingerprints } from '../server/rules.mjs';
import { define, getDef } from '../src/engine/cards.ts';
import { bracketOf, bracketRulesMayBeOld, howToLower } from '../src/engine/bracket.ts';
import { checkDeck } from '../src/engine/deck.ts';
import rules from '../src/data/rules.json' with { type: 'json' };
import type { RawCard } from '../src/engine/types.ts';
import { clearGame, saveGame, savedGame } from '../src/ui/resume.ts';
import { getCoaching, setPref } from '../src/ui/prefs.ts';
import {
  allDecks,
  buildGame,
  getHero,
  lastDeck,
  lastFoes,
  lastLevel,
  lastMode,
  setHero,
} from '../src/ui/start.ts';
import { newGame, endMainPhase, waiting } from '../src/engine/game.ts';
import { autoAct } from '../src/engine/ai.ts';
import { bear, card, cmd, game, mountain } from './helpers.ts';

const row = (def: string, extra: Partial<RawCard> = {}) => {
  const raw = { ...getDef(def).raw, ...extra };
  if (Object.keys(extra).length) {
    raw.id = `${def}-x`;
    define(raw);
  }
  return { count: 1, def: raw.id } as never;
};
const deck = (rows: never[]) => ({ name: 'T', commanders: [cmd], rows }) as never;
describe('brackets', () => {
  const gc = (n: string) => row(card(n, 'Artifact', { cost: '{1}' }));
  it('no Game Changers is 1 or 2', () => expect(bracketOf(deck([gc('Plain Rock')])).number).toBe(2));
  it('up to three is 3', () =>
    expect(bracketOf(deck(['Rhystic Study', 'Farewell', 'The One Ring'].map(gc)))).toMatchObject({
      number: 3,
      name: 'Clash',
    }));
  it('four, or any permanent fast mana, is 4', () => {
    expect(bracketOf(deck(['Rhystic Study', 'Farewell', 'The One Ring', 'Gamble'].map(gc))).number).toBe(4);
    expect(bracketOf(deck([gc('Mana Vault')])).number).toBe(4);
  });
  it('seven, four fast mana, or mass land denial is 5', () => {
    expect(
      bracketOf(
        deck(
          ['Rhystic Study', 'Farewell', 'The One Ring', 'Gamble', 'Intuition', 'Humility', 'Entomb'].map(gc),
        ),
      ).number,
    ).toBe(5);
    expect(bracketOf(deck(['Mana Vault', 'Chrome Mox', 'Mox Opal', 'Ancient Tomb'].map(gc))).number).toBe(5);
    expect(bracketOf(deck([gc('Armageddon')])).number).toBe(5);
  });
  const turn = (name: string, text: string) => row(card(name, 'Sorcery', { cost: '{4}{U}', text }));
  const warp = turn('Warp', 'Take an extra turn after this one.');
  it('one extra turn is fine, but planning on more is 4', () => {
    expect(bracketOf(deck([warp])).number).toBe(2);
    expect(
      bracketOf(deck([turn('Gift', 'Target opponent takes an extra turn after this one.'), warp])).number,
    ).toBe(2);
    expect(
      bracketOf(deck([warp, turn('Warp 2', 'Target player takes an extra turn after this one.')])).number,
    ).toBe(4);
    expect(
      bracketOf(deck([turn('Stretch', 'Target player takes two extra turns after this one.')])).number,
    ).toBe(4);
  });
  it('a two-card combo is 4, but half of one is nothing', () => {
    expect(bracketOf(deck([gc('Exquisite Blood')])).number).toBe(2);
    const { number, reasons } = bracketOf(deck(['Exquisite Blood', 'Sanguine Bond'].map(gc)));
    expect(number).toBe(4);
    expect(reasons[0].text).toContain('Exquisite Blood with Sanguine Bond');
  });
  it('says how to get lower', () => {
    expect(howToLower(bracketOf(deck([gc('Necropotence')])))).toBe(
      'To make it Bracket 1 or 2: take out Necropotence.',
    );
    const four = ['Rhystic Study', 'Farewell', 'The One Ring', 'Gamble'].map(gc);
    expect(howToLower(bracketOf(deck(four)))).toBe('To make it Bracket 3: take out 1 Game Changer.');
    expect(howToLower(bracketOf(deck([gc('Plain Rock')])))).toBe('');
  });
  it('knows when its own rules may be out of date', () => {
    expect(bracketRulesMayBeOld('2027-03-07')).toBe(false);
    expect(bracketRulesMayBeOld('2027-03-08')).toBe(true);
  });
  it("Scryfall's live flag beats the built-in list", () => {
    expect(
      bracketOf(deck([row(card('Brand New Bomb', 'Artifact', { cost: '{1}' }), { game_changer: true })]))
        .changers,
    ).toEqual(['Brand New Bomb']);
    expect(
      bracketOf(deck([row(card('Gamble', 'Sorcery', { cost: '{R}' }), { game_changer: false })])).changers,
    ).toEqual([]);
  });
  it('a banned card is an error', () => {
    expect(
      JSON.stringify(
        checkDeck(
          deck([row(card('Bad News', 'Artifact', { cost: '{1}' }), { legalities: { commander: 'banned' } })]),
        ),
      ),
    ).toMatch(/banned/i);
  });
});

describe('rules watcher', () => {
  const doc = (x: string) =>
    [
      '100.1. Rule one says a thing.',
      `704.5a If a player has 0 or less life, that player ${x}.`,
      ...Array.from({ length: 1100 }, (_, i) => `800.${i + 1} Filler number word${i} here.`),
    ].join('\r\n');
  const f = fingerprints(Buffer.from(doc('loses the game')));
  const oldRules = {
    checkedAgainst: '2026-11-06',
    used: { '704.5a': f.byNumber['704.5a'].hash },
    commander: { date: '2026-12-14' },
  };
  const ask = async (file: string, text: string, ok = true, dir?: string, now = () => 0) => {
    const calls: string[] = [];
    const fetchFn = async (u: string) => {
      calls.push(u);
      if (!ok) throw new Error('offline');
      return u.includes('.txt')
        ? new Response(text)
        : new Response(`<a href="https://media.wizards.com/2027/downloads/${file}">TXT</a>`);
    };
    const h = createRules({
      dir: dir ?? (await mkdtemp(path.join(tmpdir(), 'r-'))),
      rules: oldRules,
      fetchFn: fetchFn as never,
      now,
    });
    let body = '';
    await h(
      { url: '/api/rules' } as never,
      {
        writeHead() {},
        end(b: string) {
          body = b;
        },
      } as never,
    );
    return { v: JSON.parse(body), calls };
  };
  it('says so when the rules are current, without downloading them', async () => {
    const { v, calls } = await ask('MagicCompRules%2020261106.txt', '');
    expect(v).toMatchObject({ latest: '2026-11-06', changed: [] });
    expect(calls).toHaveLength(1);
  });
  it('ignores a new edition that only renumbers', async () => {
    expect(
      (await ask('MagicCompRules 20270205.txt', doc('loses the game').replace('704.5a', '704.5b'))).v,
    ).toMatchObject({ latest: '2027-02-05', changed: [] });
  });
  it('names a rule whose wording changed', async () => {
    expect((await ask('MagicCompRules 20270205.txt', doc('wins the game'))).v.changed).toEqual([
      { rule: '704.5a', now: expect.stringContaining('wins') },
    ]);
  });
  it('falls back quietly offline, and refuses a broken file', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect((await ask('', '', false)).v).toMatchObject({ latest: null, offline: true });
    expect((await ask('MagicCompRules 20270205.txt', '<html>oops')).v).toMatchObject({
      latest: null,
      offline: true,
    });
  });
  it('checks at most once a day', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'r-'));
    await ask('MagicCompRules 20261106.txt', '', true, dir);
    expect((await ask('MagicCompRules 20261106.txt', '', true, dir, () => 3600e3)).calls).toHaveLength(0);
    expect((await ask('MagicCompRules 20261106.txt', '', true, dir, () => 90000e3)).calls).toHaveLength(1);
  });
  it('ships with a real fingerprint for every rule it relies on', () => {
    expect(Object.keys(rules.used).length).toBeGreaterThan(120);
    expect(Object.values(rules.used).every((h) => /^[0-9a-f]{12}$/.test(h))).toBe(true);
  });
});

describe('saved game', () => {
  beforeEach(() => {
    const m = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => m.get(k) ?? null,
      setItem: (k: string, v: string) => void m.set(k, v),
      removeItem: (k: string) => void m.delete(k),
      clear: () => m.clear(),
    });
  });
  it('comes back exactly as it was', () => {
    const state = game('dummy');
    state.players[0].counters.energy = 2;
    state.players[0].life = 33;
    saveGame({ setup: { mode: 'goldfish' } as never, game: state });
    const s = savedGame()!;
    expect(s.game.players).toEqual(state.players);
    expect(waiting(s.game)).toEqual(waiting(state));
    endMainPhase(s.game);
    endMainPhase(state);
    expect(s.game.phase).toBe(state.phase);
  });
  it('forgets finished, cleared and damaged games', () => {
    const state = game('dummy');
    saveGame({ setup: {} as never, game: state });
    clearGame();
    expect(savedGame()).toBeNull();
    state.over = true;
    saveGame({ setup: {} as never, game: state });
    expect(savedGame()).toBeNull();
    localStorage.setItem('commander-trainer.game.v3', '{oops');
    expect(savedGame()).toBeNull();
  });
  it('remembers choices, and ignores bad ones', () => {
    expect([lastMode(), lastLevel(), getCoaching(), getHero()]).toEqual(['goldfish', 'easy', 'full', null]);
    setPref('mode', 'pod');
    setPref('difficulty', 'nonsense');
    setPref('foes', 'red');
    expect([lastMode(), lastLevel(), lastFoes()]).toEqual(['pod', 'easy', ['red', 'red', 'white']]);
    setPref('deck', 'red');
    expect(lastDeck(allDecks()).id).toBe('red');
    setHero({ commanders: [cmd] } as never);
    expect(getHero()?.id).toBe(cmd);
  });
  for (const mode of ['goldfish', 'horde', 'duel', 'pod'] as const)
    it(`deals a ${mode} game that plays to the end`, async () => {
      vi.stubGlobal('fetch', async (_u: string, o: { body: string }) => {
        const ids = JSON.parse(o.body).entries;
        const like = (n: string) => ({
          ...getDef(
            /^(Plains|Island|Swamp|Mountain|Forest)$/.test(n)
              ? mountain
              : /Goreclaw|Krenko|Kaalia|Captain|Darien/.test(n)
                ? cmd
                : bear,
          ).raw,
          id: `s-${n}`,
          name: n,
        });
        return new Response(JSON.stringify({ cards: ids.map((c: { name: string }) => like(c.name)) }));
      });
      const deck = {
        name: 'Mine',
        commanders: [cmd],
        rows: [
          { count: 59, def: bear },
          { count: 40, def: mountain },
        ],
      } as never;
      const setup = await buildGame({
        deck,
        mode,
        level: 'easy',
        decks: allDecks(),
        foes: ['green', 'red', 'white'],
      });
      const seats = (setup as unknown as { seats: never[] }).seats;
      expect(seats).toHaveLength({ goldfish: 2, horde: 2, duel: 2, pod: 4 }[mode]);
      const game = newGame({ mode, seats, seed: 9 });
      for (let i = 0; i < 6000 && !game.over; i++) autoAct(game);
      expect(game.over).toBe(true);
      vi.unstubAllGlobals();
    });
});
