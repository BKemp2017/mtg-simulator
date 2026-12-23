// Choosing a creature type, mana with limits, Sagas and goad.
import { describe, expect, it } from 'vitest';
import {
  activate,
  answer,
  canCast,
  cast,
  declareAttack,
  endMainPhase,
  instantsReady,
  move,
  newGame,
  waiting,
} from '../src/engine/game.ts';
import { faceOf, isType, statsOf } from '../src/engine/state.ts';
import type { Card, Game } from '../src/engine/types.ts';
import { bear, card, cmd, filler, game, hand, lands, put, settle, swing } from './helpers.ts';

const villain = card('Thug', 'Creature — Human Villain', { cost: '{1}{R}', pt: '2/2' });
const elf = card('Elf', 'Creature — Elf', { cost: '{1}{R}', pt: '1/3' });

/** Answers "choose a creature type". */
function choose(state: Game, type: string) {
  const { op, modes } = state.pending!;
  expect(op).toBe('creatureType');
  expect(modes).toContain(type);
  answer(state, { mode: modes!.indexOf(type) });
}
function nextMain(state: Game, player: number) {
  const { turn } = state;
  for (let i = 0; i < 60; i++) {
    if (state.turn !== turn && state.active === player && state.phase === 'main1' && !state.pending) return;
    const decision = waiting(state);
    if (decision?.kind === 'attack') declareAttack(state, []);
    else if (decision?.kind === 'main') endMainPhase(state);
    else settle(state);
  }
  throw new Error('That turn never came.');
}
const power = (state: Game, each: Card) => statsOf(state, each).power;

describe('choosing a creature type', () => {
  const banner = card('Patchwork Banner', 'Artifact', {
    text: 'As Patchwork Banner enters, choose a creature type.\nCreatures you control of the chosen type get +1/+1.\n{T}: Add one mana of any color.',
  });
  it('asks as it enters, offers what you have most of first, and pumps only that type', () => {
    const state = game('dummy');
    const [first, , other] = [put(state, villain), put(state, villain), put(state, elf)];
    const theirs = put(state, villain, 1);
    put(state, banner);
    expect(state.pending!.modes!.slice(0, 2)).toEqual(['Human', 'Villain']);
    choose(state, 'Villain');
    expect([first, other, theirs].map((each) => power(state, each))).toEqual([3, 1, 2]);
  });
  it('is asked separately for each one, and forgotten when it leaves', () => {
    const state = game('dummy');
    const [thug, pointy] = [put(state, villain), put(state, elf)];
    const one = put(state, banner);
    choose(state, 'Villain');
    put(state, banner);
    choose(state, 'Elf');
    expect([thug, pointy].map((each) => power(state, each))).toEqual([3, 2]);
    move(state, one.id, 'hand');
    expect([power(state, thug), one.chosenType]).toEqual([2, undefined]);
  });
  it('Kindred Dominance spares only the chosen type', () => {
    const dominance = card('Kindred Dominance', 'Sorcery', {
      cost: '{R}',
      text: "Choose a creature type. Destroy all creatures that aren't of the chosen type.",
    });
    const state = game('dummy');
    lands(state, 1);
    const all = [put(state, villain), put(state, elf), put(state, villain, 1), put(state, bear, 1)];
    cast(state, 0, hand(state, dominance).id);
    choose(state, 'Villain');
    settle(state);
    expect(all.map((each) => each.zone)).toEqual(['battlefield', 'graveyard', 'battlefield', 'graveyard']);
  });
  it('Engineered Plague suggests what your opponents have', () => {
    const plague = card('Plague', 'Enchantment', {
      text: 'As Plague enters, choose a creature type.\nAll creatures of the chosen type get -1/-1.',
    });
    const state = game('dummy');
    put(state, villain);
    put(state, elf, 1);
    put(state, plague);
    expect(state.pending!.modes![0]).toBe('Elf');
  });
  it('Titan of Littjara becomes the type, and draws for each creature that shares one', () => {
    const titan = card('Titan of Littjara', 'Creature — Illusion', {
      pt: '4/4',
      text: 'As Titan of Littjara enters, choose a creature type.\nTitan of Littjara is the chosen type in addition to its other types.\nWhenever Titan of Littjara enters or attacks, you may draw a card for each other creature you control that shares a creature type with it. If you do, discard a card.',
    });
    const state = game('dummy');
    put(state, villain);
    put(state, villain);
    put(state, elf);
    put(state, titan);
    choose(state, 'Villain');
    settle(state);
    expect(state.players[0].hand).toHaveLength(1); // two drawn, one discarded
  });
  it('leaves cards alone that choose something else, like a card type', () => {
    const winding = card('Winding Way', 'Sorcery', {
      text: 'Choose creature or land. Destroy all permanents of the chosen type.',
    });
    const { spell } = faceOf(hand(game('dummy'), winding)).script;
    expect(JSON.stringify(spell)).not.toContain('chosenType');
  });
});

describe('mana with limits', () => {
  const territory = card('Unclaimed Territory', 'Land', {
    text: 'As Unclaimed Territory enters, choose a creature type.\n{T}: Add {C}.\n{T}: Add one mana of any color. Spend this mana only to cast a creature spell of the chosen type.',
  });
  const redVillain = card('Red Thug', 'Creature — Villain', { cost: '{R}', pt: '1/1' });
  const redElf = card('Red Elf', 'Creature — Elf', { cost: '{R}', pt: '1/1' });
  const rock = card('Rock', 'Artifact', { cost: '{1}' });
  it('makes colored mana for the chosen type only, but colorless for anything', () => {
    const state = game('dummy');
    const [yes, no, any] = [redVillain, redElf, rock].map((def) => hand(state, def));
    put(state, territory);
    choose(state, 'Villain');
    expect([yes, no, any].map(({ id }) => canCast(state, 0, id).ok)).toEqual([true, false, true]);
    cast(state, 0, yes.id);
    settle(state);
    expect(yes.zone).toBe('battlefield');
  });
  it('pays for abilities only where the card says so', () => {
    const hideout = card('Hideout', 'Land', {
      text: '{T}: Add {R}. Spend this mana only to cast a Villain spell or to activate an ability of a Villain source.',
    });
    const pinger = (type: string) =>
      card(`Pinger ${type}`, `Creature — ${type}`, { pt: '1/1', text: '{R}: Draw a card.' });
    const state = game('dummy');
    put(state, hideout);
    const [bad, good] = [put(state, pinger('Elf')), put(state, pinger('Villain'))];
    expect(activate(state, 0, bad.id, 0).ok).toBe(false);
    expect(activate(state, 0, good.id, 0).ok).toBe(true);
  });
  it("Path of Ancestry scries when it helps cast your commander's kind", () => {
    const path = card('Path', 'Land', {
      text: '{T}: Add {R}. When that mana is spent to cast a creature spell that shares a creature type with your commander, scry 1.',
    });
    for (const [type, scries] of [
      ['Human', true],
      ['Elf', false],
    ] as const) {
      const state = game('dummy');
      put(state, path);
      cast(state, 0, hand(state, card(`A ${type}`, `Creature — ${type}`, { cost: '{R}', pt: '1/1' })).id);
      expect(state.pending?.kind === 'scry').toBe(scries);
    }
  });
  it("Progenitor's Icon lets you cast one at the end of someone else's turn", () => {
    const icon = card('Icon', 'Artifact', {
      text: 'As Icon enters, choose a creature type.\n{T}: The next spell of the chosen type you cast this turn can be cast as though it had flash.',
    });
    const state = game('human');
    hand(state, elf);
    const source = put(state, icon);
    choose(state, 'Elf');
    lands(state, 4);
    const [first, second] = [state.cards[state.players[0].hand[0]], hand(state, elf)];
    endMainPhase(state);
    for (let i = 0; i < 40 && !(state.active === 1 && state.pending?.kind === 'respond'); i++) {
      const decision = waiting(state);
      if (decision?.kind === 'attack') declareAttack(state, []);
      else if (decision?.kind === 'main') endMainPhase(state);
      else settle(state);
    }
    expect([state.active, state.phase]).toEqual([1, 'end']);
    expect(canCast(state, 0, first.id).ok).toBe(false);
    expect(activate(state, 0, source.id, 0).ok).toBe(true);
    expect(instantsReady(state, 0)).toBe(true);
    expect(cast(state, 0, first.id).ok).toBe(true);
    expect(state.players[0].flashFor).toBeUndefined(); // only the next one
    settle(state);
    expect([first.zone, second.zone]).toEqual(['battlefield', 'hand']);
  });
});

describe('Sagas', () => {
  const age = card('Age of Ultron', 'Enchantment — Saga', {
    cost: '{R}',
    text: '(As this Saga enters and after your draw step, add a lore counter. Sacrifice after III.)\nI — For each opponent, destroy up to one target nonartifact creature that player controls.\nII — For each opponent, you create a 2/2 colorless Robot Villain artifact creature token.\nIII — Artifact creatures you control gain deathtouch until end of turn. Put a +1/+1 counter on each of them.',
  });
  it('tells one chapter a turn, then goes to the graveyard', () => {
    const state = game('human');
    lands(state, 1);
    const victim = put(state, bear, 1);
    const saga = hand(state, age);
    cast(state, 0, saga.id);
    if (state.pending?.kind === 'target') answer(state, { targets: [{ kind: 'card', id: victim.id }] });
    settle(state);
    expect([victim.zone, saga.counters.lore, saga.zone]).toEqual(['graveyard', 1, 'battlefield']);
    nextMain(state, 1);
    expect(saga.counters.lore).toBe(1); // only on your own turns
    nextMain(state, 0);
    settle(state);
    const robot = state.players[0].battlefield.map((id) => state.cards[id]).find((each) => each.token)!;
    expect([saga.counters.lore, faceOf(robot).name]).toEqual([2, 'Robot Villain']);
    nextMain(state, 0);
    settle(state);
    expect([saga.zone, robot.counters['+1/+1']]).toEqual(['graveyard', 1]);
    expect(statsOf(state, robot).keywords.has('deathtouch')).toBe(true);
  });
  it('can come back as its other side', () => {
    const kirin = card('Teachings // Orochi', 'Enchantment — Saga', {
      layout: 'transform',
      card_faces: [
        {
          name: 'Teachings',
          type_line: 'Enchantment — Saga',
          oracle_text:
            'I — Exile this Saga, then return it to the battlefield transformed under your control.',
        },
        { name: 'Orochi', type_line: 'Enchantment Creature — Snake', power: '1', toughness: '1' },
      ],
    });
    const state = game('dummy');
    const saga = put(state, kirin);
    settle(state);
    expect([saga.zone, faceOf(saga).name, isType(saga, 'Creature')]).toEqual(['battlefield', 'Orochi', true]);
  });

  const kang = card('Kang Dynasty', 'Enchantment — Saga', {
    text: "I, II — For each opponent, tap up to one target creature that player controls. Goad those creatures. Until your next turn, whenever any of those creatures deals combat damage to a player, draw a card.\nIII — Target creature you control gets +1/+1 until end of turn for each card in your hand and can't be blocked this turn.",
  });
  it('Kang Dynasty taps and goads, and pays you when they connect', () => {
    const state = game('human');
    const pawn = put(state, bear, 1);
    put(state, kang);
    if (state.pending?.kind === 'target') answer(state, { targets: [{ kind: 'card', id: pawn.id }] });
    settle(state);
    expect([pawn.tapped, pawn.goadedBy]).toEqual([true, [0]]);
    const { life } = state.players[0];
    nextMain(state, 1);
    const held = state.players[0].hand.length;
    endMainPhase(state);
    declareAttack(state, []); // it has to attack anyway, and you're the only one there
    settle(state);
    expect(state.players[0].life).toBe(life - 2);
    expect(state.players[0].hand).toHaveLength(held + 1);
    nextMain(state, 0);
    expect(pawn.goadedBy).toEqual([]); // it wore off as your turn began
  });
  it('chapter III makes one creature big and unblockable', () => {
    const state = game('dummy');
    const hero = put(state, bear);
    hand(state, filler);
    hand(state, filler);
    const saga = put(state, kang);
    settle(state);
    saga.counters.lore = 2;
    nextMain(state, 0);
    settle(state);
    const stats = statsOf(state, hero);
    expect(stats.power).toBe(2 + state.players[0].hand.length);
    expect([stats.keywords.has('unblockable'), saga.zone]).toEqual([true, 'graveyard']);
  });
});

describe('goad', () => {
  it('sends the attack at somebody else when there is one', () => {
    const state = game('dummy');
    const bully = put(state, bear);
    bully.goadedBy = [1];
    swing(state, [bully.id]);
    expect(state.players[1].life).toBe(38); // nobody else to attack in a duel
  });
  it('leaves the player who goaded it alone in a bigger game', () => {
    const seat = (name: string, kind: 'human' | 'ai') => ({
      name,
      seat: kind,
      commanders: [cmd],
      cards: Array(40).fill(filler),
    });
    const state = newGame({
      mode: 'pod',
      seats: [seat('Me', 'human'), seat('A', 'ai'), seat('B', 'ai')],
      seed: 3,
    });
    while (state.pending?.kind === 'mulligan') answer(state, { yes: true });
    Object.assign(state, { active: 0, phase: 'main1' });
    const bully = put(state, bear);
    bully.goadedBy = [1];
    endMainPhase(state);
    declareAttack(state, [{ id: bully.id, def: { kind: 'player', id: 1 } }]);
    expect([state.players[1].life, state.players[2].life]).toEqual([40, 38]);
  });
});
