// The computer players and the hint button share one brain. Whatever it suggests has to be a legal play.
import { describe, expect, it } from 'vitest';
import { doAction, pickAnswer, planAttack, planBlocks, rankActions } from '../src/engine/ai.ts';
import {
  answer,
  canActivate,
  canCast,
  canPlayLand,
  declareAttack,
  declareBlocks,
  newGame,
  endMainPhase,
  waiting,
} from '../src/engine/game.ts';
import { canAttack, canBlock, cloneGame, hasKeyword, sameTarget } from '../src/engine/state.ts';
import { hintFor } from '../src/engine/coach/hints.ts';
import { rightNow } from '../src/engine/teach.ts';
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

function legal(game: Game) {
  const w = waiting(game)!;
  const playerId = w.player;
  if (w.kind === 'main')
    for (const { action: a, score } of rankActions(game, playerId)) {
      if (a.type === 'land') expect(canPlayLand(game, playerId, a.id, a.face).ok).toBe(true);
      if (a.type === 'cast') {
        expect(canCast(game, playerId, a.id, a.face, a.x).ok).toBe(true);
        expect(Number.isFinite(score)).toBe(true);
      }
      if (a.type === 'use') expect(canActivate(game, playerId, a.id, a.ability, a.x).ok).toBe(true);
    }
  if (w.kind === 'attack') {
    const plan = planAttack(game, playerId);
    for (const a of plan) {
      expect(canAttack(game, game.cards[a.id])).toBe(true);
      expect(game.cards[a.id].controller).toBe(playerId);
      if (a.def.kind === 'player') expect(game.players[a.def.id].lost).toBe(false);
      else expect(game.cards[a.def.id].zone).toBe('battlefield');
    }
    expect(new Set(plan.map((a) => a.id)).size).toBe(plan.length);
  }
  if (w.kind === 'block') {
    const plan = planBlocks(game, playerId);
    expect(new Set(plan.map((b) => b.blocker)).size).toBe(plan.length);
    for (const b of plan) {
      expect(canBlock(game, game.cards[b.blocker], game.cards[b.attacker])).toBe(true);
      expect(hasKeyword(game, game.cards[b.attacker], 'menace')).toBe(false);
    }
  }
  if (w.kind === 'prompt') {
    const prompt = game.pending!;
    const a = pickAnswer(game, prompt);
    if (prompt.options?.length && prompt.kind !== 'mulligan') {
      const targets = a.targets ?? [];
      expect(targets.length).toBeGreaterThanOrEqual(Math.min(prompt.min, prompt.options.length));
      expect(targets.length).toBeLessThanOrEqual(prompt.max);
      for (const target of targets)
        expect(prompt.options.some((option) => sameTarget(option, target))).toBe(true);
      expect(new Set(targets.map((target) => `${target.kind}${target.id}`)).size).toBe(targets.length);
    }
    if (prompt.kind === 'mode') expect(a.mode).toBeLessThan(prompt.modes!.length);
  }
}
function sound(game: Game) {
  for (const player of game.players)
    for (const z of ['library', 'hand', 'battlefield', 'graveyard', 'exile', 'command'] as const) {
      expect(new Set(player[z]).size).toBe(player[z].length);
      for (const id of player[z]) expect(game.cards[id].zone).toBe(z);
    }
  for (const player of game.players) {
    expect(Object.values(player.manaPool).every((n) => n >= 0)).toBe(true);
    expect(Object.values(player.counters).every((n) => n >= 0)).toBe(true);
    expect(player.landsPlayed).toBeLessThanOrEqual(1 + player.extraLands);
  }
}
describe('every suggestion is legal', () => {
  for (const [n, seeds] of [
    [2, 14],
    [4, 8],
  ] as const)
    it(`${n} players`, () => {
      for (let seed = 1; seed <= seeds; seed++) {
        const game = start(seed * 101, n, seed % 3 ? 'normal' : 'easy');
        for (let i = 0; i < 2500 && !game.over; i++) {
          const w = waiting(game);
          expect(w).not.toBeNull();
          legal(game);
          if (w!.player === 0) {
            const before = JSON.stringify(game);
            const h = hintFor(game, 0);
            expect(h?.answer.length).toBeGreaterThan(3);
            expect(rightNow(game, 0).title).not.toBe('');
            expect(JSON.stringify(game)).toBe(before);
          }
          if (w!.kind === 'prompt') answer(game, pickAnswer(game, game.pending!));
          else if (w!.kind === 'attack') declareAttack(game, planAttack(game, w!.player));
          else if (w!.kind === 'block') declareBlocks(game, w!.player, planBlocks(game, w!.player));
          else {
            const choice = rankActions(game, w!.player)[0];
            if (choice.action.type === 'pass' || choice.score < 1.5) endMainPhase(game);
            else expect(doAction(game, w!.player, choice.action).ok).toBe(true);
          }
          sound(game);
        }
        expect(game.over).toBe(true);
      }
    });
});
it('look-ahead compares attacks and blocks without touching the real game', () => {
  const seen = new Set<string>();
  for (let seed = 1; seed < 12 && seen.size < 3; seed++) {
    const game = start(seed * 7, 2);
    for (let i = 0; i < 700 && !game.over && seen.size < 3; i++) {
      const w = waiting(game)!;
      if (w.kind !== 'prompt' && !seen.has(w.kind) && game.turn > 6) {
        const b = JSON.stringify(game);
        let last;
        for (const r of simulate(game, w.player, { games: 3, turns: 1 })) last = r;
        if (last!.rows.length > 1) {
          seen.add(w.kind);
          expect(last!.rows.every((x) => x.games === 3)).toBe(true);
        }
        expect(JSON.stringify(game)).toBe(b);
      }
      if (w.kind === 'prompt') answer(game, pickAnswer(game, game.pending!));
      else if (w.kind === 'attack') declareAttack(game, planAttack(game, w.player));
      else if (w.kind === 'block') declareBlocks(game, w.player, planBlocks(game, w.player));
      else {
        const choice = rankActions(game, w.player)[0];
        if (choice.action.type === 'pass') endMainPhase(game);
        else doAction(game, w.player, choice.action);
      }
    }
  }
  expect([...seen].sort()).toEqual(['attack', 'block', 'main']);
});
it('undo copies share nothing with the original', () => {
  const game = start(5, 2);
  const state = cloneGame(game);
  state.players[0].life = 1;
  state.players[0].counters.poison = 3;
  state.players[0].hand.pop();
  Object.values(state.cards)[0].counters.x = 1;
  expect(game.players[0].life).toBe(40);
  expect(game.players[0].counters).toEqual({});
  expect(game.players[0].hand).toHaveLength(7);
  expect(Object.values(game.cards)[0].counters).toEqual({});
});
