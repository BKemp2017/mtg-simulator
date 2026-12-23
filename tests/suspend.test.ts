// Suspend and time counters: Kang Prime, Doom's Time Platform, and doing it by hand.
import { describe, expect, it } from 'vitest';
import {
  activate,
  answer,
  canCast,
  cast,
  changeByHand,
  declareAttack,
  endMainPhase,
  move,
  waiting,
} from '../src/engine/game.ts';
import { canAttack, canBlock } from '../src/engine/state.ts';
import type { Card, Game } from '../src/engine/types.ts';
import { bear, card, filler, game, hand, island, lands, mountain, put, settle, swing } from './helpers.ts';

const brute = card('Brute', 'Creature — Ogre', { cost: '{7}{R}', pt: '8/8' });

/** Plays on, attacking with nothing, until it's this player's main phase. */
function nextMain(state: Game, player: number) {
  const { turn } = state;
  for (let i = 0; i < 80; i++) {
    if (state.turn !== turn && state.active === player && state.phase === 'main1' && !state.pending) return;
    const decision = waiting(state);
    if (decision?.kind === 'attack') declareAttack(state, []);
    else if (decision?.kind === 'main') endMainPhase(state);
    else settle(state);
  }
  throw new Error('That turn never came.');
}
/** Puts cards on top of the library. The last one is on top. */
const stackLibrary = (state: Game, ...defs: string[]) =>
  defs.map((def) => {
    const each = hand(state, def);
    move(state, each.id, 'library');
    return each;
  });
const time = (each: Card) => each.counters.time ?? 0;

const kang = card('Kang Prime', 'Legendary Creature — Human Villain', {
  cost: '{R}',
  pt: '3/5',
  text: "Flying\nWhenever Kang Prime enters or attacks, exile cards from the top of your library until you exile a nonland card. Put two time counters on that card. If it doesn't have suspend, it gains suspend.",
});

describe('Kang Prime', () => {
  it('skips lands, suspends the first other card, and casts it free two of your turns later', () => {
    const state = game('human');
    const [prize, one, two] = stackLibrary(state, brute, mountain, mountain);
    put(state, kang);
    settle(state);
    expect([prize, one, two].map((each) => each.zone)).toEqual(['exile', 'exile', 'exile']);
    expect([prize, one, two].map(time)).toEqual([2, 0, 0]);
    expect(canCast(state, 0, prize.id).ok).toBe(false);
    nextMain(state, 1);
    expect(time(prize)).toBe(2); // only your own turns count
    nextMain(state, 0);
    expect(time(prize)).toBe(1);
    nextMain(state, 0);
    expect(prize.zone).toBe('battlefield');
    expect(canAttack(state, prize)).toBe(true); // suspended creatures have haste
  });
  it('lets you say no, and then the card stays in exile', () => {
    const state = game('human');
    const [prize] = stackLibrary(state, brute);
    put(state, kang);
    settle(state);
    prize.counters.time = 1;
    nextMain(state, 1);
    endMainPhase(state);
    for (let i = 0; i < 20 && state.pending?.op !== 'castNow'; i++) {
      const decision = waiting(state);
      if (decision?.kind === 'attack') declareAttack(state, []);
      else if (decision?.kind === 'main') endMainPhase(state);
      else settle(state);
    }
    expect(state.pending!.options).toEqual([{ kind: 'card', id: prize.id }]);
    answer(state, { targets: [] });
    settle(state);
    nextMain(state, 0);
    expect([prize.zone, prize.suspended]).toEqual(['exile', undefined]);
  });
});

it("Doom's Time Platform suspends a card from your graveyard", () => {
  const platform = card('Platform', 'Artifact', {
    text: "Whenever you attack, exile target nonland card from your graveyard with two time counters on it. If it doesn't have suspend, it gains suspend.",
  });
  const state = game('dummy');
  put(state, platform);
  const attacker = put(state, bear);
  const [land, prize] = [hand(state, mountain), hand(state, brute)];
  for (const each of [land, prize]) move(state, each.id, 'graveyard');
  swing(state, [attacker.id]);
  settle(state);
  expect([land.zone, prize.zone, time(prize)]).toEqual(['graveyard', 'exile', 2]);
});

it('a card with suspend and no mana cost can only be suspended', () => {
  const vision = card('Vision', 'Sorcery', { text: 'Suspend 1—{U}\nDraw three cards.' });
  const state = game('human');
  lands(state, 1, island);
  const spell = hand(state, vision);
  expect(canCast(state, 0, spell.id).ok).toBe(false);
  expect(activate(state, 0, spell.id, 0).ok).toBe(true);
  settle(state);
  expect([spell.zone, time(spell)]).toEqual(['exile', 1]);
  nextMain(state, 0);
  expect(spell.zone).toBe('graveyard');
  expect(state.players[0].hand).toHaveLength(4); // three, and the one for the turn
});

it('time counters added by hand tick down like the real thing', () => {
  const state = game('human');
  const [prize] = stackLibrary(state, brute);
  changeByHand(state, { change: 'exileTop', player: 0 });
  expect(prize.zone).toBe('exile');
  changeByHand(state, { change: 'timeCounter', id: prize.id, amount: 1 });
  expect(prize.suspended).toBe(true);
  nextMain(state, 0);
  expect(prize.zone).toBe('battlefield');
});

it('Taunt from the Rampart stops blocks until your next turn', () => {
  const taunt = card('Taunt', 'Sorcery', {
    cost: '{R}',
    text: "Goad all creatures your opponents control. Until your next turn, those creatures can't block.",
  });
  const state = game('human');
  lands(state, 1);
  const [mine, theirs] = [put(state, filler), put(state, bear, 1)];
  const attacker = put(state, bear);
  cast(state, 0, hand(state, taunt).id);
  settle(state);
  expect(mine.zone).toBe('battlefield');
  expect([canBlock(state, theirs, attacker), theirs.goadedBy]).toEqual([false, [0]]);
  nextMain(state, 0);
  theirs.tapped = false;
  expect(canBlock(state, theirs, attacker)).toBe(theirs.zone === 'battlefield');
});
