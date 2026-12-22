// Connive, choices made at random, and the cards that care about discarding.
import { describe, expect, it } from 'vitest';
import { answer, declareAttack, endMainPhase, waiting } from '../src/engine/game.ts';
import { permanents, statsOf } from '../src/engine/state.ts';
import type { Game } from '../src/engine/types.ts';
import { card, filler, game, hand, land, plains, put, settle, swing } from './helpers.ts';

const MARY =
  'Whenever Typhoid Mary attacks, choose one at random. If you discarded a card this turn, you choose one instead.\n• Mary — Create a Treasure token.\n• Typhoid Mary — Draw a card.\n• Bloody Mary — Each opponent loses 2 life and you gain 2 life.';
const mary = card('Typhoid Mary, Fractured', 'Legendary Creature — Mutant Villain', {
  pt: '3/3',
  text: MARY,
});
const doom = card('Doctor Doom, King of Latveria', 'Legendary Creature — Human Villain', {
  pt: '4/4',
  text: 'At the beginning of combat on your turn, target Villain you control gains menace until end of turn. It connives. (Draw a card, then discard a card.)\nWhenever you discard one or more land cards, each opponent loses 2 life.',
});
const sneak = card('Sneak', 'Creature — Human Villain', {
  pt: '2/2',
  text: 'Whenever Sneak attacks, he connives.',
});
const swamp = land('Swamp', 'B');

const lives = (state: Game) => state.players.map((player) => player.life);
const discard = (state: Game, id: number) => answer(state, { targets: [{ kind: 'card', id }] });

describe('701.50: connive', () => {
  it('draws, then asks what to discard, and rewards a nonland card', () => {
    const state = game('dummy');
    const creature = put(state, sneak);
    const spare = hand(state, filler);
    hand(state, plains);
    swing(state, [creature.id]);
    expect(state.pending).toMatchObject({ kind: 'cards', op: 'connive', min: 1, max: 1 });
    expect(state.players[0].hand).toHaveLength(3); // two, plus the card just drawn
    discard(state, spare.id);
    expect(state.players[0].hand).toHaveLength(2);
    expect(creature.counters['+1/+1']).toBe(1);
    expect(state.players[1].life).toBe(37); // the counter arrives before damage
  });
  it('gives no counter for a land', () => {
    const state = game('dummy');
    const creature = put(state, sneak);
    const spare = hand(state, plains);
    swing(state, [creature.id]);
    discard(state, spare.id);
    expect(creature.counters['+1/+1'] ?? 0).toBe(0);
  });
});

describe('Doctor Doom', () => {
  it('gives a Villain menace, connives, and drains when a land is discarded', () => {
    const state = game('dummy');
    const villain = put(state, doom);
    const spare = hand(state, swamp);
    endMainPhase(state);
    while (state.pending && state.pending.op !== 'connive') settleOne(state);
    discard(state, spare.id);
    expect(statsOf(state, villain).keywords.has('menace')).toBe(true);
    expect(lives(state)).toEqual([40, 38]);
  });
});
const settleOne = (state: Game) => answer(state, { targets: state.pending!.options!.slice(0, 1) });

describe('Typhoid Mary', () => {
  it('picks for you when you have not discarded', () => {
    const outcomes = new Set<string>();
    for (let seed = 1; seed <= 30; seed++) {
      const state = game('dummy');
      state.rng = seed * 7919;
      const attacker = put(state, mary);
      swing(state, [attacker.id]);
      expect(waiting(state)?.kind).toBe('main'); // never stopped to ask
      if (state.players[0].life === 42) outcomes.add('drain');
      else if (state.players[0].hand.length) outcomes.add('draw');
      else if (permanents(state).some((other) => other.token)) outcomes.add('treasure');
    }
    expect([...outcomes].sort()).toEqual(['drain', 'draw', 'treasure']);
  });
  it('lets you choose Bloody Mary after conniving with Doom', () => {
    const state = game('dummy');
    put(state, doom);
    const attacker = put(state, mary);
    const spare = hand(state, filler);
    endMainPhase(state);
    answer(state, { targets: [{ kind: 'card', id: attacker.id }] });
    discard(state, spare.id);
    declareAttack(state, [{ id: attacker.id, def: { kind: 'player', id: 1 } }]);
    expect(state.pending?.kind).toBe('mode');
    answer(state, { mode: state.pending!.modes!.findIndex((mode) => mode.startsWith('Bloody Mary')) });
    settle(state);
    expect(lives(state)).toEqual([42, 34]); // 2 from the drain, 4 from combat
  });
  it('goes back to random next turn', () => {
    const state = game('dummy');
    state.players[0].discarded = 1;
    endMainPhase(state);
    if (state.phase === 'main2') endMainPhase(state);
    expect(state.players[0].discarded).toBe(0);
  });
});
