// The coach: does it give good advice, and does it say why in terms of this game?
import { describe, expect, it } from 'vitest';
import { answer, cast, endMainPhase } from '../src/engine/game.ts';
import { hintFor } from '../src/engine/coach/hints.ts';
import { momentsToCheck, newRecord, noteMove, checkMoment } from '../src/engine/review.ts';
import { cloneGame } from '../src/engine/state.ts';
import type { Game } from '../src/engine/types.ts';
import { bear, card, filler, game, hand, land, lands, mountain, put } from './helpers.ts';

const ME = 0;
const swamp = land('Swamp', 'B');
const doom = card('Doom', 'Legendary Creature — Human Villain', {
  cost: '{1}{B}',
  pt: '3/3',
  text: 'Whenever you discard one or more land cards, each opponent loses 2 life.\nAt the beginning of combat on your turn, target creature you control connives.',
});
const necropotence = card('Necropotence', 'Enchantment', {
  cost: '{B}{B}{B}',
  text: 'Skip your draw step.\nPay 1 life: Exile the top card of your library face down. Put that card into your hand at the beginning of your next end step.',
  game_changer: true,
});
const solRing = card('Sol Ring', 'Artifact', { cost: '{1}', text: '{T}: Add {C}{C}.' });
const huge = card('Huge', 'Creature — Giant', { cost: '{9}{R}', pt: '10/10' });
const terminate = card('Terminate', 'Instant', { cost: '{B}{R}', text: 'Destroy target creature.' });

/** Doom connives with these cards in hand. */
function conniving(landCount: number, ...cards: string[]): Game {
  const state = game();
  lands(state, landCount, swamp);
  const boss = put(state, doom);
  // The connive draws a land.
  const top = hand(state, swamp);
  state.players[ME].hand.pop();
  state.players[ME].library.push(top.id);
  top.zone = 'library';
  cards.forEach((def) => hand(state, def));
  endMainPhase(state);
  if (state.pending?.kind === 'target') answer(state, { targets: [{ kind: 'card', id: boss.id }] });
  expect(state.pending?.op).toBe('connive');
  return state;
}
const keeps = (state: Game) => hintFor(state, ME)!.others.map(({ label }) => label);

describe('what to discard', () => {
  it('keeps Necropotence, and says what makes it special', () => {
    const state = conniving(5, necropotence, huge);
    const hint = hintFor(state, ME)!;
    expect(hint.answer).toBe('Discard Huge.');
    expect(hint.why).toContain('It costs 10 and you make 5 mana');
    const kept = hint.others.find(({ label }) => label === 'Keep Necropotence')!;
    expect(kept.why).toContain('turns life into cards');
    expect(kept.why).toContain('Game Changers');
  });
  it('keeps cheap mana early', () => {
    expect(keeps(conniving(3, solRing, filler))).toContain('Keep Sol Ring');
  });
  it('lets a spare land go, and notices what that sets off', () => {
    const { answer, why } = hintFor(conniving(9, necropotence, solRing), ME)!;
    expect(answer).toBe('Discard Swamp.');
    expect(why).toContain('Thanks to Doom, it costs each opponent 2 life');
    expect(why).toContain('You already have 9 lands');
  });
});

describe('what to play', () => {
  it('names what a land lets you cast', () => {
    const state = game();
    lands(state, 1);
    hand(state, mountain);
    hand(state, bear);
    const { answer, why } = hintFor(state, ME)!;
    expect(answer).toBe('Play Mountain.');
    expect(why).toContain('It lets you cast Bear or Test Captain this turn.');
  });
  it('says who to hit and what else you could do', () => {
    const state = game();
    lands(state, 1, swamp);
    lands(state, 1);
    put(state, huge, 1);
    hand(state, terminate);
    hand(state, bear);
    const hint = hintFor(state, ME)!;
    expect(hint.answer).toBe('Cast Terminate.');
    expect(hint.why).toContain("Them's Huge");
    const other = hint.others.find(({ label }) => label.includes('Bear'))!;
    expect(other.why).toContain("stopping Huge can't wait");
  });
  it('plans the next turn when your mana is gone', () => {
    const state = game();
    lands(state, 2);
    hand(state, card('Three', 'Creature — Ogre', { cost: '{2}{R}', pt: '3/3' }));
    state.players[ME].battlefield.forEach((id) => (state.cards[id].tapped = true));
    expect(hintFor(state, ME)!.why).toContain('about 3 mana, enough for Three');
  });
});

it('gives options with the same reason one line', () => {
  const state = game();
  lands(state, 4);
  hand(state, mountain);
  hand(state, bear);
  const same = hintFor(state, ME)!.others.filter(({ why }) => why.includes('play the land first'));
  expect(same).toHaveLength(1);
  expect(same[0].label).toMatch(/^Cast .* or /);
});

describe('fighting', () => {
  it('gives the numbers behind an attack', () => {
    const state = game();
    const attacker = put(state, huge);
    endMainPhase(state);
    const { why, ids } = hintFor(state, ME)!;
    expect(ids).toEqual([attacker.id]);
    expect(why).toContain('Them has no untapped creatures to block with');
    expect(why).toContain('goes from 40 to 30');
  });
  it('explains who stays home', () => {
    const state = game();
    put(state, bear);
    put(state, huge, 1);
    endMainPhase(state);
    const hint = hintFor(state, ME)!;
    expect(hint.answer).toBe('Stay home this turn.');
    expect(hint.others[0]).toMatchObject({ label: 'Bear stays home' });
    expect(hint.others[0].why).toContain('Huge (a 10/10) could block it and kill it for free');
  });
});

it('puts a bad discard in the review, with a tested alternative', () => {
  const state = conniving(5, necropotence, huge);
  const before = cloneGame(state);
  const lost = before.players[ME].hand.find((id) => before.cards[id].def === necropotence)!;
  answer(state, { targets: [{ kind: 'card', id: lost }] });
  const record = noteMove(newRecord(), { before, after: state, me: ME });
  const [moment] = momentsToCheck(record, 3);
  expect(moment).toMatchObject({ kind: 'discard', instead: 'Discard Huge.' });
  expect(moment.happened).toContain('You discarded Necropotence');
  expect(moment.why).toContain('turns life into cards');
  // Either card would have given the counter, so that's no reason to prefer one.
  expect(moment.why).not.toContain('+1/+1 counter');
  const { position, yours, better } = moment.test!;
  expect(checkMoment(position, ME, yours, better, 1)).not.toBeNull();
});

it('leaves a sensible discard out of the review', () => {
  const state = conniving(5, necropotence, huge);
  const before = cloneGame(state);
  const spare = before.players[ME].hand.find((id) => before.cards[id].def === huge)!;
  answer(state, { targets: [{ kind: 'card', id: spare }] });
  expect(noteMove(newRecord(), { before, after: state, me: ME }).moments).toEqual([]);
});

it('compares both spells when you cast the weaker one', () => {
  const state = game('dummy');
  lands(state, 4);
  const weak = hand(state, card('Weakling', 'Creature — Goblin', { cost: '{3}{R}', pt: '1/1' }));
  hand(state, card('Titan', 'Creature — Giant', { cost: '{3}{R}', pt: '7/7' }));
  const first = cloneGame(state);
  cast(state, ME, weak.id);
  let record = noteMove(newRecord(), { before: first, after: state, me: ME });
  const second = cloneGame(state);
  endMainPhase(state);
  if (state.phase === 'main2') endMainPhase(state);
  record = noteMove(record, { before: second, after: state, me: ME });
  const choice = record.moments.find(({ kind }) => kind === 'choice');
  expect(choice?.instead).toBe('Cast Titan first.');
  expect(choice?.why).toContain('Weakling could wait');
});
