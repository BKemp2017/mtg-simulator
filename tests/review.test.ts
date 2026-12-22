// The review after a game: what it notices, and what it leaves alone.
import { describe, expect, it } from 'vitest';
import type { Action } from '../src/engine/ai.ts';
import { cast, declareAttack, declareBlocks, endMainPhase, playLand, waiting } from '../src/engine/game.ts';
import {
  checkMoment,
  momentsToCheck,
  newRecord,
  noteMove,
  summarize,
  withoutPositions,
} from '../src/engine/review.ts';
import type { GameRecord } from '../src/engine/review.ts';
import { cloneGame } from '../src/engine/state.ts';
import type { Game } from '../src/engine/types.ts';
import { bear, card, game, hand, lands, mountain, put, settle } from './helpers.ts';

const ME = 0;
/** Makes a move the way the app does, and notes it. */
function play(record: GameRecord, state: Game, move: (game: Game) => unknown, combat?: Action) {
  const before = cloneGame(state);
  move(state);
  return noteMove(record, { before, after: state, me: ME, combat });
}
const kinds = (record: GameRecord) => record.moments.map((moment) => moment.kind);
const endTurn = (state: Game) => {
  endMainPhase(state);
  if (waiting(state)?.kind === 'attack') declareAttack(state, []);
  if (waiting(state)?.kind === 'main') endMainPhase(state);
};
const giant = card('Giant', 'Creature — Giant', { cost: '{3}{R}', pt: '6/6' });
const wall = card('Wall', 'Creature — Wall', { cost: '{1}', pt: '5/5' });
const attack = (id: number): Extract<Action, { type: 'attack' }> => ({
  type: 'attack',
  label: 'Your attack',
  attacks: [{ id, def: { kind: 'player', id: 1 } }],
});

describe('what it notices', () => {
  it('a missed land and unspent mana', () => {
    const state = game('dummy');
    lands(state, 4);
    hand(state, mountain);
    hand(state, giant);
    const record = play(newRecord(), state, endTurn);
    expect(kinds(record)).toEqual(['land', 'mana']);
    expect(record.moments[1]).toMatchObject({
      happened: 'You ended your turn with 4 mana unspent.',
      instead: 'Cast Giant.',
    });
    expect(summarize(record, state, ME)).toMatchObject({ turns: 1, unspent: 4, missedLands: [1] });
  });
  it('a creature left out of an open attack, even when you skip combat', () => {
    const state = game('dummy');
    put(state, giant);
    expect(kinds(play(newRecord(), state, endTurn))).toContain('attack');
  });
  it('a knockout you did not take', () => {
    const state = game();
    put(state, giant);
    state.players[1].life = 6;
    const record = play(newRecord(), state, endTurn);
    expect(record.moments[0]).toMatchObject({ kind: 'lethal', weight: 100 });
  });
  it('an attack that throws a creature away', () => {
    const state = game();
    const attacker = put(state, bear);
    put(state, wall, 1);
    endMainPhase(state);
    const move = attack(attacker.id);
    const record = play(newRecord(), state, (now) => declareAttack(now, move.attacks), move);
    expect(kinds(record)).toEqual(['risky']);
  });
  it('damage a free block would have stopped', () => {
    const state = game();
    const attacker = put(state, bear, 1);
    put(state, wall);
    state.active = 1;
    state.phase = 'attackers';
    declareAttack(state, [{ id: attacker.id, def: { kind: 'player', id: ME } }]);
    expect(waiting(state)?.kind).toBe('block');
    const move: Action = { type: 'block', label: 'Your blocks', blocks: [] };
    const record = play(newRecord(), state, (now) => declareBlocks(now, ME, []), move);
    expect(record.moments[0]).toMatchObject({ kind: 'block', instead: 'Block Bear with Wall.' });
  });
});

describe('what it leaves alone', () => {
  it('a turn where you did everything', () => {
    const state = game('dummy');
    lands(state, 3);
    const nextLand = hand(state, mountain);
    const creature = hand(state, giant);
    let record = play(newRecord(), state, (now) => playLand(now, ME, nextLand.id));
    record = play(record, state, (now) => cast(now, ME, creature.id));
    settle(state);
    record = play(record, state, endTurn);
    expect(record.moments).toEqual([]);
    expect(record.turns).toHaveLength(1);
  });
  it('mana held up for an instant', () => {
    const state = game('dummy');
    lands(state, 1);
    hand(state, card('Insight', 'Instant', { cost: '{R}', text: 'Draw two cards.' }));
    expect(play(newRecord(), state, endTurn).moments).toEqual([]);
  });
  it('the old record, so undo can go back to it', () => {
    const state = game('dummy');
    hand(state, mountain);
    const before = newRecord();
    play(before, state, endTurn);
    expect(before).toEqual(newRecord());
  });
});

describe('checking a moment', () => {
  it('confirms real advice, without changing the position', () => {
    const state = game('dummy');
    put(state, giant);
    const record = play(newRecord(), state, endTurn);
    const [{ test }] = momentsToCheck(record, 3);
    const before = JSON.stringify(test!.position);
    const check = checkMoment(test!.position, ME, test!.yours, test!.better, 99)!;
    expect(check.verdict).toBe('better');
    expect(check.damage).toBeGreaterThan(3);
    expect(JSON.stringify(test!.position)).toBe(before);
  });
  it('drops positions from saved games but keeps the notes', () => {
    const state = game('dummy');
    hand(state, mountain);
    const saved = withoutPositions(play(newRecord(), state, endTurn));
    expect(saved.moments).toHaveLength(1);
    expect(saved.moments[0].test).toBeUndefined();
  });
});
