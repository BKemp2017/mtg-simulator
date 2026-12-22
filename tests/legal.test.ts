// The computer players and the hint button share one brain. Whatever it suggests has to be a legal play.
import { describe, expect, it } from 'vitest';
import { doAction, pickAnswer, planAttack, planBlocks, rank } from '../src/engine/ai.ts';
import {
  answer,
  canActivate,
  canCast,
  canPlayLand,
  declareAttack,
  declareBlocks,
  newGame,
  next,
  waiting,
} from '../src/engine/game.ts';
import { canAttack, canBlock, cloneGame, has, sameTarget } from '../src/engine/state.ts';
import { hintFor, rightNow } from '../src/engine/teach.ts';
import { simulate } from '../src/engine/sim.ts';
import type { Game } from '../src/engine/types.ts';
import { card, land } from './helpers.ts';

const L = { W: land('Plains', 'W'), B: land('Swamp', 'B'), R: land('Mountain', 'R') };
const pool = [
  card('Knight', 'Creature — Knight', { cost: '{1}{W}', pt: '2/2', text: 'First strike' }),
  card('Bat', 'Creature — Bat', { cost: '{1}{B}', pt: '1/1', text: 'Flying, lifelink' }),
  card('Ogre', 'Creature — Ogre', { cost: '{2}{R}', pt: '3/3', text: 'Menace' }),
  card('Wurm', 'Creature — Wurm', { cost: '{4}{R}', pt: '6/5', text: 'Trample' }),
  card('Rager', 'Creature — Orc', {
    cost: '{1}{R}',
    pt: '3/1',
    text: 'Haste\nRager attacks each combat if able.',
  }),
  card('Asp', 'Creature — Snake', { cost: '{B}', pt: '1/1', text: 'Deathtouch' }),
  card('Maker', 'Creature — Goblin', {
    cost: '{3}{R}',
    pt: '2/2',
    text: 'When this creature enters, create two 1/1 red Goblin creature tokens.\nWhenever a creature you control dies, each opponent loses 1 life and you gain 1 life.',
  }),
  card('Priest', 'Creature — Cleric', {
    cost: '{2}{W}',
    pt: '1/4',
    text: '{T}: Add one mana of any color.\n{2}, {T}, Sacrifice another creature: Draw a card.',
  }),
  card('Bolt', 'Instant', { cost: '{R}', text: 'Bolt deals 3 damage to any target.' }),
  card('Wrath', 'Sorcery', { cost: '{2}{W}{W}', text: 'Destroy all creatures.' }),
  card('Edict', 'Sorcery', { cost: '{1}{B}', text: 'Each opponent sacrifices a creature.' }),
  card('Tutor', 'Sorcery', {
    cost: '{2}{B}',
    text: 'Search your library for a card, put it into your hand, then shuffle.',
  }),
  card('Blast', 'Sorcery', { cost: '{X}{R}', text: 'Blast deals X damage to any target.' }),
  card('Charm', 'Instant', {
    cost: '{W}{R}',
    text: 'Choose one —\n• Target creature gets +2/+2 until end of turn.\n• Destroy target artifact.\n• You gain 4 life.',
  }),
  card('Blade', 'Artifact — Equipment', {
    cost: '{2}',
    text: 'Equipped creature gets +2/+1 and has trample.\nEquip {1}',
  }),
  card('Banner', 'Enchantment', { cost: '{2}{W}', text: 'Creatures you control get +1/+1.' }),
  card('Rock', 'Artifact', { cost: '{2}', text: '{T}: Add {R} or {W}.' }),
  card('Chains', 'Enchantment — Aura', {
    cost: '{1}{W}',
    text: "Enchant creature\nEnchanted creature can't attack or block.",
  }),
  card('Walker', 'Planeswalker — Test', {
    cost: '{3}{B}',
    loyalty: '3',
    text: '+1: Each opponent loses 1 life.\n-2: Destroy target creature.',
  }),
  card('Raise', 'Sorcery', {
    cost: '{3}{B}',
    text: 'Return target creature card from your graveyard to the battlefield.',
  }),
  card('Odd', 'Sorcery', { cost: '{1}{R}', text: 'Each player votes for time or money.' }),
];
const boss = card('Boss', 'Legendary Creature — Demon', {
  cost: '{1}{R}{W}{B}',
  pt: '4/4',
  text: 'Flying\nWhenever Boss attacks, draw a card.',
});
const start = (seed: number, n: number, skill: 'easy' | 'normal' = 'normal'): Game =>
  newGame({
    mode: n > 2 ? 'pod' : 'duel',
    seed,
    skill,
    seats: Array.from({ length: n }, (_, i) => ({
      name: `P${i}`,
      seat: i ? ('ai' as const) : ('human' as const),
      commanders: [boss],
      cards: [...pool, ...pool, ...Object.values(L).flatMap((l) => Array(9).fill(l))],
    })),
  });

function legal(g: Game) {
  const w = waiting(g)!;
  const p = w.player;
  if (w.kind === 'main')
    for (const { action: a, score } of rank(g, p)) {
      if (a.a === 'land') expect(canPlayLand(g, p, a.id, a.face).ok).toBe(true);
      if (a.a === 'cast') {
        expect(canCast(g, p, a.id, a.face, a.x).ok).toBe(true);
        expect(Number.isFinite(score)).toBe(true);
      }
      if (a.a === 'use') expect(canActivate(g, p, a.id, a.i, a.x).ok).toBe(true);
    }
  if (w.kind === 'attack') {
    const plan = planAttack(g, p);
    for (const a of plan) {
      expect(canAttack(g, g.cards[a.id])).toBe(true);
      expect(g.cards[a.id].ctrl).toBe(p);
      if (a.def.t === 'player') expect(g.players[a.def.id].lost).toBe(false);
      else expect(g.cards[a.def.id].zone).toBe('battlefield');
    }
    expect(new Set(plan.map((a) => a.id)).size).toBe(plan.length);
  }
  if (w.kind === 'block') {
    const plan = planBlocks(g, p);
    expect(new Set(plan.map((b) => b.blocker)).size).toBe(plan.length);
    for (const b of plan) {
      expect(canBlock(g, g.cards[b.blocker], g.cards[b.attacker])).toBe(true);
      expect(has(g, g.cards[b.attacker], 'menace')).toBe(false);
    }
  }
  if (w.kind === 'prompt') {
    const q = g.pending!;
    const a = pickAnswer(g, q);
    if (q.options?.length && q.kind !== 'mulligan') {
      const ts = a.targets ?? [];
      expect(ts.length).toBeGreaterThanOrEqual(Math.min(q.min, q.options.length));
      expect(ts.length).toBeLessThanOrEqual(q.max);
      for (const t of ts) expect(q.options.some((o) => sameTarget(o, t))).toBe(true);
      expect(new Set(ts.map((t) => `${t.t}${t.id}`)).size).toBe(ts.length);
    }
    if (q.kind === 'mode') expect(a.mode).toBeLessThan(q.modes!.length);
  }
}
function sound(g: Game) {
  for (const p of g.players)
    for (const z of ['library', 'hand', 'battlefield', 'graveyard', 'exile', 'command'] as const) {
      expect(new Set(p[z]).size).toBe(p[z].length);
      for (const id of p[z]) expect(g.cards[id].zone).toBe(z);
    }
  for (const p of g.players) {
    expect(Object.values(p.pool).every((n) => n >= 0)).toBe(true);
    expect(Object.values(p.counters).every((n) => n >= 0)).toBe(true);
    expect(p.lands).toBeLessThanOrEqual(1 + p.extraLands);
  }
}
describe('every suggestion is legal', () => {
  for (const [n, seeds] of [
    [2, 14],
    [4, 8],
  ] as const)
    it(`${n} players`, () => {
      for (let seed = 1; seed <= seeds; seed++) {
        const g = start(seed * 101, n, seed % 3 ? 'normal' : 'easy');
        for (let i = 0; i < 2500 && !g.over; i++) {
          const w = waiting(g);
          expect(w).not.toBeNull();
          legal(g);
          if (w!.player === 0) {
            const before = JSON.stringify(g);
            const h = hintFor(g, 0);
            expect(h?.answer.length).toBeGreaterThan(3);
            expect(rightNow(g, 0).title).not.toBe('');
            expect(JSON.stringify(g)).toBe(before);
          }
          if (w!.kind === 'prompt') answer(g, pickAnswer(g, g.pending!));
          else if (w!.kind === 'attack') declareAttack(g, planAttack(g, w!.player));
          else if (w!.kind === 'block') declareBlocks(g, w!.player, planBlocks(g, w!.player));
          else {
            const r = rank(g, w!.player)[0];
            if (r.action.a === 'pass' || r.score < 1.5) next(g);
            else expect(doAction(g, w!.player, r.action).ok).toBe(true);
          }
          sound(g);
        }
        expect(g.over).toBe(true);
      }
    });
});
it('look-ahead compares attacks and blocks without touching the real game', () => {
  const seen = new Set<string>();
  for (let seed = 1; seed < 12 && seen.size < 3; seed++) {
    const g = start(seed * 7, 2);
    for (let i = 0; i < 700 && !g.over && seen.size < 3; i++) {
      const w = waiting(g)!;
      if (w.kind !== 'prompt' && !seen.has(w.kind) && g.turn > 6) {
        const b = JSON.stringify(g);
        let last;
        for (const r of simulate(g, w.player, { games: 3, turns: 1 })) last = r;
        if (last!.rows.length > 1) {
          seen.add(w.kind);
          expect(last!.rows.every((x) => x.n === 3)).toBe(true);
        }
        expect(JSON.stringify(g)).toBe(b);
      }
      if (w.kind === 'prompt') answer(g, pickAnswer(g, g.pending!));
      else if (w.kind === 'attack') declareAttack(g, planAttack(g, w.player));
      else if (w.kind === 'block') declareBlocks(g, w.player, planBlocks(g, w.player));
      else {
        const r = rank(g, w.player)[0];
        if (r.action.a === 'pass') next(g);
        else doAction(g, w.player, r.action);
      }
    }
  }
  expect([...seen].sort()).toEqual(['attack', 'block', 'main']);
});
it('undo copies share nothing with the original', () => {
  const g = start(5, 2);
  const c = cloneGame(g);
  c.players[0].life = 1;
  c.players[0].counters.poison = 3;
  c.players[0].hand.pop();
  Object.values(c.cards)[0].counters.x = 1;
  expect(g.players[0].life).toBe(40);
  expect(g.players[0].counters).toEqual({});
  expect(g.players[0].hand).toHaveLength(7);
  expect(Object.values(g.cards)[0].counters).toEqual({});
});
