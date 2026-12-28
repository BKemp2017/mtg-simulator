// The cards that used to need your help in the Doctor Doom deck, each doing its whole job.
import { describe, expect, it } from 'vitest';
import {
  activate,
  answer,
  canActivate,
  canCast,
  cast,
  declareAttack,
  endMainPhase,
  move,
  waiting,
} from '../src/engine/game.ts';
import { pickAnswer } from '../src/engine/ai/prompts.ts';
import { faceOf, nameOf, statsOf } from '../src/engine/state.ts';
import type { Card, Game } from '../src/engine/types.ts';
import { bear, card, filler, game, hand, island, lands, mountain, put, settle, swing } from './helpers.ts';

const swamp = card('Swamp', 'Basic Land — Swamp', { text: '({T}: Add {B}.)' });
const brute = card('Brute', 'Creature — Ogre', { cost: '{3}{R}', pt: '5/5' });
const captain = card('Captain', 'Legendary Creature — Villain', {
  cost: '{3}{B}',
  pt: '3/3',
  text: 'Flying',
});

const zones = (state: Game, ...cards: Card[]) => cards.map(({ id }) => state.cards[id].zone);
const life = (state: Game, id: number) => state.players[id].life;
const cardsIn = (state: Game, id = 0) => state.players[id].hand.length;
/** Answers the question on the table. */
const choose = (state: Game, ...cards: Card[]) => {
  expect(state.pending).not.toBeNull();
  answer(state, { yes: true, targets: cards.map(({ id }) => ({ kind: 'card', id })) });
};
/** Plays on, attacking with nothing and discarding what it must, until this player's main phase. */
function nextMain(state: Game, player: number) {
  const { turn } = state;
  for (let i = 0; i < 120; i++) {
    if (state.turn !== turn && state.active === player && state.phase === 'main1' && !state.pending) return;
    const decision = waiting(state);
    if (decision?.kind === 'attack') declareAttack(state, []);
    else if (decision?.kind === 'main') endMainPhase(state);
    else settle(state);
  }
  throw new Error('That turn never came.');
}

describe('Archnemesis', () => {
  const archnemesis = card('Archnemesis', 'Enchantment — Aura', {
    cost: '{1}{U}{B}',
    text: 'Enchant opponent\nWhenever you attack enchanted player, that player loses 2 life. You draw a card and gain 2 life.\nWhenever a player attacks you, you may attach this Aura to that player.',
  });
  it('goes on an opponent, and pays you for attacking them', () => {
    const state = game();
    lands(state, 2, island);
    lands(state, 1, swamp);
    const bearCard = put(state, bear);
    const aura = hand(state, archnemesis);
    expect(cast(state, 0, aura.id).ok).toBe(true);
    if (state.pending?.kind === 'target') answer(state, { targets: [{ kind: 'player', id: 1 }] });
    settle(state);
    expect([aura.zone, aura.attachedPlayer]).toEqual(['battlefield', 1]);
    const [mine, theirs, cards] = [life(state, 0), life(state, 1), cardsIn(state)];
    swing(state, [bearCard.id]);
    expect([life(state, 0), life(state, 1), cardsIn(state)]).toEqual([mine + 2, theirs - 4, cards + 1]); // the bear hits for 2 as well
  });
  it('is lost when the player it enchants is', () => {
    const state = game('ai', 'duel');
    const aura = put(state, archnemesis);
    aura.attachedPlayer = 1;
    state.players[1].life = 0;
    endMainPhase(state);
    expect(state.over).toBe(true);
  });
});

describe('entering as a copy', () => {
  const chameleon = card('Chameleon, Master of Disguise', 'Legendary Creature — Human Shapeshifter Villain', {
    cost: '{3}{U}',
    pt: '2/3',
    text: 'You may have Chameleon enter as a copy of a creature you control, except his name is Chameleon, Master of Disguise.\nMayhem {2}{U}',
  });
  const sparkDouble = card('Spark Double', 'Creature — Illusion', {
    cost: '{3}{U}',
    pt: '0/0',
    text: "You may have this creature enter as a copy of a creature or planeswalker you control, except it enters with an additional +1/+1 counter on it if it's a creature, it enters with an additional loyalty counter on it if it's a planeswalker, and it isn't legendary if that permanent is legendary.",
  });
  const greeter = card('Greeter', 'Creature — Human', {
    cost: '{R}',
    pt: '1/1',
    text: 'When this creature enters, draw a card.',
  });
  const castWithLands = (def: string) => {
    const state = game();
    lands(state, 4, island);
    const mine = put(state, captain);
    const spell = hand(state, def);
    expect(cast(state, 0, spell.id).ok).toBe(true);
    return { state, mine, spell };
  };

  it('Chameleon becomes the creature but keeps his name, so both can stay', () => {
    const { state, mine, spell } = castWithLands(chameleon);
    choose(state, mine);
    expect([nameOf(state, spell.id), statsOf(state, spell).power]).toEqual([
      'Chameleon, Master of Disguise',
      3,
    ]);
    expect(statsOf(state, spell).keywords.has('flying')).toBe(true);
    expect(zones(state, mine, spell)).toEqual(['battlefield', 'battlefield']);
    // Off the battlefield he's himself again.
    move(state, spell.id, 'graveyard');
    expect(faceOf(spell).script.mayhem).toEqual(['2', 'U']);
  });
  it('Chameleon can also stay himself', () => {
    const { state, spell } = castWithLands(chameleon);
    choose(state);
    expect([spell.zone, statsOf(state, spell).toughness]).toEqual(['battlefield', 3]);
  });
  it("Spark Double gets a counter and isn't legendary", () => {
    const { state, mine, spell } = castWithLands(sparkDouble);
    choose(state, mine);
    expect(zones(state, mine, spell)).toEqual(['battlefield', 'battlefield']);
    expect([statsOf(state, spell).power, faceOf(spell).supertypes]).toEqual([4, []]);
  });
  it('Spark Double dies as a 0/0 with nothing to copy', () => {
    const state = game();
    lands(state, 4, island);
    const spell = hand(state, sparkDouble);
    cast(state, 0, spell.id);
    expect(spell.zone).toBe('graveyard');
  });
  it("sets off the copied card's own arrival", () => {
    const state = game();
    const other = put(state, greeter);
    const before = cardsIn(state);
    put(state, sparkDouble);
    choose(state, other);
    expect(cardsIn(state)).toBe(before + 1);
  });
});

it('Chaos Warp shuffles it away and puts the revealed permanent into play', () => {
  const chaosWarp = card('Chaos Warp', 'Instant', {
    cost: '{2}{R}',
    text: "The owner of target permanent shuffles it into their library, then reveals the top card of their library. If it's a permanent card, they put it onto the battlefield.",
  });
  const state = game();
  lands(state, 3);
  const threat = put(state, brute, 1);
  const before = state.players[1].battlefield.length;
  const warp = hand(state, chaosWarp);
  cast(state, 0, warp.id);
  choose(state, threat);
  settle(state);
  // Everything else in that library is a permanent too.
  expect(state.players[1].battlefield.length).toBe(before);
  expect(warp.zone).toBe('graveyard');
  expect(state.log.some(({ text }) => text.startsWith('reveals'))).toBe(true);
});

describe('Cool but Rude', () => {
  const cool = card('Cool but Rude', 'Enchantment — Class', {
    cost: '{1}{R}',
    text: '(Gain the next level as a sorcery to add its ability.)\nWhenever you attack, you may discard a card. If you do, draw a card.\n{1}{R}: Level 2\nWhenever you discard a card, this Class deals 2 damage to each opponent.\n{1}{R}: Level 3\nWhen this Class becomes level 3, search your library for a card, put it into your hand, shuffle, then discard a card at random.',
  });
  it('gains its levels in order, and each ability waits for its level', () => {
    const state = game();
    lands(state, 4);
    const bearCard = put(state, bear);
    const klass = put(state, cool);
    expect(canActivate(state, 0, klass.id, 1).ok).toBe(false); // not level 3 yet
    hand(state, filler);
    hand(state, filler);
    expect(activate(state, 0, klass.id, 0).ok).toBe(true);
    expect([klass.level, canActivate(state, 0, klass.id, 0).ok]).toEqual([2, false]);
    const theirs = life(state, 1);
    activate(state, 0, klass.id, 1);
    choose(state, state.cards[state.players[0].library[0]]); // search
    settle(state);
    expect([klass.level, cardsIn(state), life(state, 1)]).toEqual([3, 2, theirs - 2]);
    swing(state, [bearCard.id]);
    settle(state);
    expect(life(state, 1)).toBeLessThanOrEqual(theirs - 4);
  });
  it("doesn't hurt anyone at level 1", () => {
    const state = game();
    const bearCard = put(state, bear);
    put(state, cool);
    hand(state, filler);
    hand(state, filler);
    const theirs = life(state, 1);
    swing(state, [bearCard.id]);
    answer(state, { yes: true });
    settle(state);
    expect(life(state, 1)).toBeGreaterThanOrEqual(theirs - 2); // only the attack
  });
});

describe('the monarch', () => {
  const court = card('Court of Ambition', 'Enchantment', {
    cost: '{2}{B}{B}',
    text: "When this enchantment enters, you become the monarch.\nAt the beginning of your upkeep, each opponent loses 3 life unless they discard a card. If you're the monarch, instead each opponent loses 6 life unless they discard two cards.",
  });
  it('draws at the end of their turn, and loses the crown to a creature that connects', () => {
    const state = game('human');
    put(state, court);
    expect(state.monarch).toBe(0);
    const attacker = put(state, bear, 1);
    const before = cardsIn(state);
    endMainPhase(state);
    while (state.active === 0) {
      if (waiting(state)?.kind === 'main') endMainPhase(state);
      else settle(state);
    }
    expect(cardsIn(state)).toBe(before + 1);
    while (state.phase !== 'main1') settle(state);
    endMainPhase(state);
    declareAttack(state, [{ id: attacker.id, def: { kind: 'player', id: 0 } }]);
    settle(state);
    expect(state.monarch).toBe(1);
  });
  it('makes opponents pay more: discard two, or lose 6', () => {
    for (const discards of [true, false]) {
      const state = game('human');
      put(state, court);
      nextMain(state, 1);
      const cards = [hand(state, filler, 1), hand(state, filler, 1)];
      const before = life(state, 1);
      while (state.pending?.op !== 'discardOrLose') {
        const kind = waiting(state)?.kind;
        if (kind === 'main') endMainPhase(state);
        else if (kind === 'attack') declareAttack(state, []);
        else answer(state, pickAnswer(state, state.pending!));
      }
      choose(state, ...(discards ? cards : []));
      expect(life(state, 1)).toBe(discards ? before : before - 6);
      expect(zones(state, ...cards)).toEqual(Array(2).fill(discards ? 'graveyard' : 'hand'));
    }
  });
});

it('Curiosity draws when the creature hits, however it does it', () => {
  const curiosity = card('Curiosity', 'Enchantment — Aura', {
    cost: '{U}',
    text: 'Enchant creature\nWhenever enchanted creature deals damage to an opponent, you may draw a card.',
  });
  const state = game('dummy', 'goldfish');
  const bearCard = put(state, bear);
  const aura = put(state, curiosity);
  aura.attached = bearCard.id;
  const before = cardsIn(state);
  swing(state, [bearCard.id]);
  answer(state, { yes: true });
  expect(cardsIn(state)).toBe(before + 1);
});

describe('Currency Converter', () => {
  const converter = card('Currency Converter', 'Artifact', {
    cost: '{1}',
    text: "Whenever you discard a card, you may exile that card from your graveyard.\n{2}, {T}: Draw a card, then discard a card.\n{T}: Put a card exiled with this artifact into your graveyard. If it's a land card, create a Treasure token. If it's a nonland card, create a 2/2 black Rogue creature token.",
  });
  it('turns what you discard into a Treasure or a Rogue', () => {
    for (const [def, token] of [
      [mountain, 'Treasure'],
      [filler, 'Rogue'],
    ]) {
      const state = game();
      lands(state, 2);
      const coin = put(state, converter);
      expect(canActivate(state, 0, coin.id, 1).ok).toBe(false); // nothing exiled yet
      const spare = hand(state, def);
      activate(state, 0, coin.id, 0);
      choose(state, spare);
      answer(state, { yes: true });
      expect(spare.zone).toBe('exile');
      coin.tapped = false;
      expect(activate(state, 0, coin.id, 1).ok).toBe(true);
      expect(spare.zone).toBe('graveyard');
      expect(state.players[0].battlefield.map((id) => nameOf(state, id))).toContain(token);
    }
  });
});

it('Doctor Octopus fills your hand to eight and lets you keep it', () => {
  const octopus = card('Doctor Octopus, Master Planner', 'Legendary Creature — Human Scientist Villain', {
    cost: '{5}{U}{B}',
    pt: '4/8',
    text: 'Other Villains you control get +2/+2.\nYour maximum hand size is eight.\nAt the beginning of your end step, if you have fewer than eight cards in hand, draw cards equal to the difference.',
  });
  const state = game('human');
  put(state, octopus);
  hand(state, filler);
  nextMain(state, 1);
  expect(cardsIn(state)).toBe(8);
});

it('Glint-Horn Buccaneer trades a card only while it attacks, and the game stops for it', () => {
  const buccaneer = card('Glint-Horn Buccaneer', 'Creature — Minotaur Pirate', {
    cost: '{1}{R}{R}',
    pt: '2/4',
    text: 'Haste\nWhenever you discard a card, this creature deals 1 damage to each opponent.\n{1}{R}, Discard a card: Draw a card. Activate only if this creature is attacking.',
  });
  const state = game('dummy', 'goldfish');
  lands(state, 2);
  const pirate = put(state, buccaneer);
  hand(state, filler);
  hand(state, mountain);
  expect(canActivate(state, 0, pirate.id, 0).ok).toBe(false);
  const theirs = life(state, 1);
  swing(state, [pirate.id]);
  expect(state.pending).toMatchObject({ kind: 'respond' });
  expect(state.pending!.text).toContain('Glint-Horn Buccaneer');
  expect(activate(state, 0, pirate.id, 0).ok).toBe(true);
  settle(state);
  expect([cardsIn(state), life(state, 1)]).toEqual([2, theirs - 3]);
});

it('Leader, Super-Genius draws an extra card for every connive', () => {
  const leader = card('Leader, Super-Genius', 'Legendary Creature — Gamma Scientist Villain', {
    cost: '{2}{U}{U}',
    pt: '3/3',
    text: 'If a creature you control would connive, instead you draw a card, then that creature connives.\nAt the beginning of combat on your turn, target creature you control connives.',
  });
  const state = game();
  const boss = put(state, leader);
  const junk = hand(state, filler);
  endMainPhase(state);
  if (state.pending?.kind === 'target') choose(state, boss);
  expect(cardsIn(state)).toBe(3); // one held and two drawn
  choose(state, junk);
  expect([cardsIn(state), statsOf(state, boss).power]).toEqual([2, 4]);
});

describe('Lethal Scheme', () => {
  const scheme = card('Lethal Scheme', 'Instant', {
    cost: '{2}{B}{B}',
    text: 'Convoke (Reminder.)\nDestroy target creature or planeswalker. Each creature that convoked Lethal Scheme connives.',
  });
  const setUp = (count: number) => {
    const state = game();
    lands(state, count, swamp);
    const helpers = [put(state, captain, 0, true), put(state, bear, 0, true)];
    const victim = put(state, brute, 1);
    return { state, helpers, victim, spell: hand(state, scheme) };
  };
  it('lets you pick who helps, and each of them connives', () => {
    const { state, helpers, victim, spell } = setUp(4);
    cast(state, 0, spell.id);
    expect(state.pending).toMatchObject({ op: 'convoke', min: 0, max: 2 });
    choose(state, ...helpers);
    expect(helpers.every(({ tapped }) => tapped)).toBe(true);
    choose(state, victim);
    settle(state);
    expect(victim.zone).toBe('graveyard');
    expect(state.log.filter(({ text }) => /connives and gets/.test(text)).length).toBe(2);
    const untapped = state.players[0].battlefield.filter((id) => !state.cards[id].tapped);
    expect(untapped.length).toBe(2); // two creatures paid for half of it
  });
  it('can be cast with too few lands if creatures make up the difference', () => {
    const { state, victim, spell } = setUp(2);
    expect(canCast(state, 0, spell.id).ok).toBe(true);
    cast(state, 0, spell.id);
    choose(state); // choosing nobody still taps enough to pay
    choose(state, victim);
    settle(state);
    expect(victim.zone).toBe('graveyard');
    const short = setUp(1);
    expect(canCast(short.state, 0, short.spell.id).ok).toBe(false);
  });
});

describe('Propaganda', () => {
  const propaganda = card('Propaganda', 'Enchantment', {
    cost: '{2}{U}',
    text: "Creatures can't attack you unless their controller pays {2} for each creature they control that's attacking you.",
  });
  it('makes attackers pay, and keeps the rest at home', () => {
    const state = game();
    put(state, propaganda, 1);
    lands(state, 3);
    const [small, big] = [put(state, bear), put(state, brute)];
    swing(state, [small.id, big.id]);
    expect([!!small.attacking || small.tapped, big.tapped]).toEqual([false, true]);
    const tapped = state.players[0].battlefield.filter((id) => state.cards[id].tapped);
    expect(tapped.length).toBe(3); // two lands and the attacker
  });
  it('stops them all without mana', () => {
    const state = game();
    put(state, propaganda, 1);
    const attacker = put(state, bear);
    const theirs = life(state, 1);
    swing(state, [attacker.id]);
    expect([life(state, 1), attacker.tapped]).toEqual([theirs, false]);
  });
});

it('Time Stretch gives the chosen player two turns in a row, then the order goes on', () => {
  const stretch = card('Time Stretch', 'Sorcery', {
    cost: '{8}{U}{U}',
    text: 'Target player takes two extra turns after this one.',
  });
  for (const [target, expected] of [
    [0, [0, 0, 1, 0]],
    [1, [1, 1, 1, 0]],
  ] as const) {
    const state = game('human');
    lands(state, 10, island);
    cast(state, 0, hand(state, stretch).id);
    answer(state, { targets: [{ kind: 'player', id: target }] });
    const order: number[] = [];
    for (let { turn } = state; order.length < 4;) {
      const kind = waiting(state)?.kind;
      if (kind === 'main') endMainPhase(state);
      else if (kind === 'attack') declareAttack(state, []);
      else settle(state);
      if (state.turn !== turn) order.push(state.active);
      ({ turn } = state);
    }
    expect(order).toEqual(expected);
  }
});

it('Vandalblast hits one artifact, or all of theirs with overload', () => {
  const vandalblast = card('Vandalblast', 'Sorcery', {
    cost: '{R}',
    text: "Destroy target artifact you don't control.\nOverload {4}{R} (Reminder.)",
  });
  for (const overload of [false, true]) {
    const state = game();
    lands(state, 5);
    const mine = put(state, filler);
    const theirs = [put(state, filler, 1), put(state, filler, 1)];
    const blast = hand(state, vandalblast);
    expect(cast(state, 0, blast.id, { overload }).ok).toBe(true);
    if (state.pending?.kind === 'target') choose(state, theirs[0]);
    settle(state);
    expect(zones(state, mine, ...theirs)).toEqual([
      'battlefield',
      'graveyard',
      overload ? 'graveyard' : 'battlefield',
    ]);
  }
});
