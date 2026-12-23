// Taking control until end of turn, and abilities that look at what entered this turn.
import { describe, expect, it } from 'vitest';
import { answer, cast, changeByHand, endMainPhase, pump, waiting } from '../src/engine/game.ts';
import { canAttack, creatureTypesOf, faceOf } from '../src/engine/state.ts';
import type { Game } from '../src/engine/types.ts';
import { bear, card, game, hand, lands, put, settle, swing } from './helpers.ts';

const scepter = card("Loki's Scepter", 'Legendary Artifact', {
  cost: '{R}',
  text: "When Loki's Scepter enters, gain control of target creature until end of turn. Untap that creature. Until end of turn, it becomes a Villain in addition to its other types and gains haste.\n{T}: Add one mana of any color.",
});
const eowyn = card('Éowyn, Shieldmaiden', 'Legendary Creature — Human Knight', {
  cost: '{4}{R}',
  pt: '5/4',
  text: 'First strike\nAt the beginning of combat on your turn, if another Human entered the battlefield under your control this turn, create two 2/2 red Human Knight creature tokens with trample and haste. Then if you control six or more Humans, draw a card.',
});
const human = card('Squire', 'Creature — Human', { cost: '{R}', pt: '1/1' });
const knights = (state: Game) =>
  state.players[0].battlefield.filter((id) => faceOf(state.cards[id]).name === 'Human Knight').length;

describe("Loki's Scepter", () => {
  it('borrows a creature that can attack at once, and gives it back at end of turn', () => {
    const state = game('human');
    lands(state, 1);
    const prize = put(state, bear, 1);
    prize.tapped = true;
    cast(state, 0, hand(state, scepter).id);
    settle(state); // the Scepter arrives, and its trigger has one legal target
    expect([prize.controller, prize.tapped, canAttack(state, prize)]).toEqual([0, false, true]);
    expect(creatureTypesOf(prize)).toEqual(['Bear', 'Villain']);
    swing(state, [prize.id]);
    settle(state);
    expect(state.players[1].life).toBe(38);
    endMainPhase(state);
    settle(state);
    expect([state.active, prize.controller]).toEqual([1, 1]);
    expect(creatureTypesOf(prize)).toEqual(['Bear']);
    expect(state.players[1].battlefield).toContain(prize.id);
    expect(state.players[0].battlefield).not.toContain(prize.id);
  });
  it('can take everything an opponent has, and untap it', () => {
    const takeover = card('Takeover', 'Sorcery', {
      cost: '{R}',
      text: 'Gain control of all creatures your opponents control until end of turn. Untap them. They gain haste until end of turn.',
    });
    const state = game('dummy');
    lands(state, 1);
    const all = [put(state, bear, 1), put(state, bear, 1)];
    for (const each of all) each.tapped = true;
    cast(state, 0, hand(state, takeover).id);
    settle(state);
    expect(all.map((each) => [each.controller, canAttack(state, each)])).toEqual([
      [0, true],
      [0, true],
    ]);
  });
});

describe('Éowyn, Shieldmaiden', () => {
  it('does nothing if only she is new, or if the Human was already there', () => {
    const state = game('dummy');
    put(state, human);
    state.players[0].entered = [];
    put(state, eowyn);
    endMainPhase(state);
    expect([state.pending, knights(state)]).toEqual([null, 0]);
  });
  it('does nothing for a creature you take control of', () => {
    const state = game('dummy');
    put(state, eowyn);
    const taken = put(state, human, 1);
    changeByHand(state, { change: 'control', id: taken.id, player: 0 });
    endMainPhase(state);
    expect(knights(state)).toBe(0);
  });
  it('makes two Knights when another Human entered, and draws with six Humans', () => {
    for (const [others, cards] of [
      [1, 0],
      [3, 1],
    ]) {
      const state = game('dummy');
      put(state, eowyn);
      for (let i = 0; i < others; i++) put(state, human);
      endMainPhase(state);
      expect([knights(state), state.players[0].hand.length]).toEqual([2, cards]);
    }
  });
});

it('haste can be given by hand', () => {
  const state = game('dummy');
  const fresh = put(state, bear, 0, true);
  expect(canAttack(state, fresh)).toBe(false);
  changeByHand(state, { change: 'keyword', id: fresh.id, keyword: 'haste' });
  pump(state);
  expect(canAttack(state, fresh)).toBe(true);
  if (state.pending) answer(state, {});
  expect(waiting(state)?.kind).toBe('main');
});
