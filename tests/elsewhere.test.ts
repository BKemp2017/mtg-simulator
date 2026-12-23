// Playing cards from the graveyard and from exile: mayhem, flashback, Moonstone, Klaw, Necropotence and friends.
import { describe, expect, it } from 'vitest';
import {
  activate,
  answer,
  canCast,
  canPlayLand,
  cast,
  declareAttack,
  discard,
  endMainPhase,
  move,
  playLand,
  pump,
  usableElsewhere,
  waiting,
  wayToPlay,
} from '../src/engine/game.ts';
import { rankActions } from '../src/engine/ai.ts';
import { faceOf } from '../src/engine/state.ts';
import type { Card, Game } from '../src/engine/types.ts';
import { bear, card, filler, game, hand, lands, mountain, put, settle, swing } from './helpers.ts';

const abomination = card('Abomination', 'Creature — Villain', {
  cost: '{7}{R}',
  pt: '8/8',
  text: 'Mayhem {4}{R} (You may cast this card from your graveyard for {4}{R} if you discarded it this turn.)',
});
const throwAway = (state: Game, def: string): Card => {
  const thrown = hand(state, def);
  discard(state, 0, thrown.id);
  pump(state);
  return thrown;
};
/** Ends turns, without attacking, until it's this player's main phase. */
function nextMain(state: Game, player: number) {
  const { turn } = state;
  for (let i = 0; i < 60; i++) {
    if (state.turn !== turn && state.active === player && state.phase === 'main1') return;
    const decision = waiting(state);
    if (decision?.kind === 'attack') declareAttack(state, []);
    else if (decision?.kind === 'main') endMainPhase(state);
    else settle(state);
  }
  throw new Error('That turn never came.');
}

describe('mayhem', () => {
  it('casts a card you discarded this turn for less', () => {
    const state = game('dummy');
    lands(state, 5);
    const thrown = throwAway(state, abomination);
    expect(usableElsewhere(state, 0)).toEqual([thrown.id]);
    expect(rankActions(state, 0)[0].action).toMatchObject({ type: 'cast', id: thrown.id });
    expect(cast(state, 0, thrown.id).ok).toBe(true);
    settle(state);
    expect([thrown.zone, state.players[0].graveyard.length]).toEqual(['battlefield', 0]);
  });
  it('is over once the turn ends', () => {
    const state = game('human');
    lands(state, 5);
    const thrown = throwAway(state, abomination);
    nextMain(state, 0);
    expect(canCast(state, 0, thrown.id)).toEqual({
      ok: false,
      why: 'Mayhem only works on the turn you discarded it.',
    });
  });
  it("doesn't work on a card that got there some other way", () => {
    const state = game('dummy');
    lands(state, 5);
    const milled = hand(state, abomination);
    move(state, milled.id, 'graveyard');
    expect(canCast(state, 0, milled.id).ok).toBe(false);
  });
  it('works for a land, which hurts if it came from the graveyard', () => {
    const oscorp = card('Oscorp Industries', 'Land', {
      text: 'This land enters tapped.\nWhen this land enters from a graveyard, you lose 2 life.\n{T}: Add {R}.\nMayhem',
    });
    const state = game('dummy');
    const thrown = throwAway(state, oscorp);
    expect(playLand(state, 0, thrown.id).ok).toBe(true);
    settle(state);
    expect([thrown.zone, state.players[0].life]).toEqual(['battlefield', 38]);
    const second = hand(state, oscorp);
    expect(canPlayLand(state, 0, second.id).ok).toBe(false); // it used up the land for the turn
  });
  it('Norman Osborn turns into Green Goblin, who gives it to everything for {2} less', () => {
    const norman = card('Norman Osborn // Green Goblin', 'Legendary Creature — Human', {
      layout: 'modal_dfc',
      card_faces: [
        {
          name: 'Norman Osborn',
          type_line: 'Legendary Creature — Human Villain',
          mana_cost: '{1}{U}',
          power: '1',
          toughness: '1',
          oracle_text: '{0}: Transform Norman Osborn. Activate only as a sorcery.',
        },
        {
          name: 'Green Goblin',
          type_line: 'Legendary Creature — Goblin Villain',
          mana_cost: '{1}{U}{B}{R}',
          power: '3',
          toughness: '3',
          oracle_text:
            'Flying, menace\nSpells you cast from your graveyard cost {2} less to cast.\nGoblin Formula — Each nonland card in your graveyard has mayhem. The mayhem cost is equal to its mana cost.',
        },
      ],
    });
    const brute = card('Brute', 'Creature — Ogre', { cost: '{3}{R}', pt: '4/4' });
    const state = game('dummy');
    const boss = put(state, norman);
    lands(state, 2);
    const thrown = throwAway(state, brute);
    expect(canCast(state, 0, thrown.id).ok).toBe(false);
    activate(state, 0, boss.id, 0);
    settle(state);
    expect(faceOf(boss).name).toBe('Green Goblin');
    expect(cast(state, 0, thrown.id).ok).toBe(true);
    settle(state);
    expect(thrown.zone).toBe('battlefield');
  });
});

describe('other cards that work from the graveyard', () => {
  it('flashback casts a spell once more, then exiles it', () => {
    const bolt = card('Echo Bolt', 'Sorcery', {
      cost: '{9}',
      text: 'Echo Bolt deals 3 damage to each opponent.\nFlashback {R}',
    });
    const state = game('dummy');
    lands(state, 1);
    const spell = hand(state, bolt);
    move(state, spell.id, 'graveyard');
    expect(cast(state, 0, spell.id).ok).toBe(true);
    settle(state);
    expect([state.players[1].life, spell.zone]).toEqual([37, 'exile']);
  });
  it('unearth brings it back for one turn', () => {
    const sentinel = card('Sentinel', 'Artifact Creature — Robot', { pt: '7/7', text: 'Unearth {0}' });
    const state = game('dummy');
    const robot = hand(state, sentinel);
    move(state, robot.id, 'graveyard');
    expect(activate(state, 0, robot.id, 0).ok).toBe(true);
    settle(state);
    swing(state, [robot.id]); // it has haste
    settle(state);
    expect(state.players[1].life).toBe(33);
    endMainPhase(state);
    settle(state);
    expect(robot.zone).toBe('exile');
  });
  it('is exiled even if it dies first', () => {
    const sentinel = card('Sentinel', 'Artifact Creature — Robot', { pt: '7/7', text: 'Unearth {0}' });
    const state = game('dummy');
    const robot = hand(state, sentinel);
    move(state, robot.id, 'graveyard');
    activate(state, 0, robot.id, 0);
    settle(state);
    move(state, robot.id, 'graveyard');
    expect(robot.zone).toBe('exile');
  });
  it('Crucible of Worlds lets you replay lands', () => {
    const crucible = card('Crucible', 'Artifact', { text: 'You may play lands from your graveyard.' });
    const state = game('dummy');
    const land = throwAway(state, mountain);
    expect(canPlayLand(state, 0, land.id).ok).toBe(false);
    put(state, crucible);
    expect(playLand(state, 0, land.id).ok).toBe(true);
    expect(land.zone).toBe('battlefield');
  });
  it('Endless Ranks comes back when your commander attacks, but only from the graveyard', () => {
    const ranks = card('Endless Ranks', 'Sorcery', {
      text: 'Draw a card.\nWhenever your commander enters or attacks, you may pay {1}{R}. If you do, return this card from your graveyard to your hand.',
    });
    const state = game('dummy');
    lands(state, 2);
    const boss = put(state, bear);
    boss.commander = true;
    const spell = hand(state, ranks);
    move(state, spell.id, 'graveyard');
    swing(state, [boss.id]);
    settle(state);
    expect(spell.zone).toBe('hand');
  });
  it('Helmut Zemo casts something small enough, exiles it, and grows', () => {
    const zemo = card('Helmut Zemo', 'Creature — Human Villain', {
      pt: '2/3',
      text: 'Whenever Helmut Zemo attacks, you may cast target instant or sorcery card with mana value less than or equal to his power from your graveyard. If that spell would be put into your graveyard, exile it instead. If you cast a spell this way, put a +1/+1 counter on Helmut Zemo.',
    });
    const jab = (cost: string) =>
      card(`Jab ${cost}`, 'Sorcery', {
        cost,
        text: '~ deals 3 damage to each opponent.'.replace('~', `Jab ${cost}`),
      });
    const state = game('dummy');
    lands(state, 5);
    const villain = put(state, zemo);
    const [small, big] = [jab('{1}{R}'), jab('{4}{R}')].map((def) => {
      const spell = hand(state, def);
      move(state, spell.id, 'graveyard');
      return spell;
    });
    swing(state, [villain.id]);
    expect(state.pending!.options!.map(({ id }) => id)).toEqual([small.id]);
    settle(state);
    expect([small.zone, big.zone, villain.counters['+1/+1']]).toEqual(['exile', 'graveyard', 1]);
    expect(state.players[1].life).toBe(40 - 3 - 3);
  });
});

const moonstone = card('Moonstone', 'Creature — Villain', {
  pt: '3/3',
  text: 'Whenever you discard a card, you may exile that card from your graveyard. If you do, until the end of your next turn, you may play that card.',
});
const construct = card('Containment Construct', 'Artifact Creature — Construct', {
  pt: '2/1',
  text: 'Whenever you discard a card, you may exile that card from your graveyard. If you do, you may play that card this turn.',
});

describe('playing cards from exile', () => {
  it('Moonstone keeps the card playable through your next turn, and no longer', () => {
    const state = game('human');
    lands(state, 2);
    put(state, moonstone);
    const thrown = throwAway(state, bear);
    settle(state);
    expect(thrown.zone).toBe('exile');
    expect(canCast(state, 0, thrown.id).ok).toBe(true);
    nextMain(state, 1);
    expect(wayToPlay(state, 0, thrown)).not.toBeNull();
    nextMain(state, 0);
    expect(canCast(state, 0, thrown.id).ok).toBe(true);
    nextMain(state, 1);
    expect(wayToPlay(state, 0, thrown)).toBeNull();
  });
  it('Containment Construct only gives you this turn', () => {
    const state = game('human');
    put(state, construct);
    const thrown = throwAway(state, mountain);
    settle(state);
    expect(canPlayLand(state, 0, thrown.id).ok).toBe(true);
    nextMain(state, 1);
    expect(wayToPlay(state, 0, thrown)).toBeNull();
  });
  it('says no: the card stays in the graveyard', () => {
    const state = game('dummy');
    put(state, construct);
    const thrown = throwAway(state, bear);
    expect(state.pending?.kind).toBe('yesno');
    answer(state, { yes: false });
    expect(thrown.zone).toBe('graveyard');
  });
  it("Klaw takes an opponent's card face down, and any mana pays for it", () => {
    const klaw = card('Klaw', 'Creature — Villain', {
      pt: '2/2',
      text: "Whenever you play a card from exile, Klaw gains indestructible until end of turn.\nWhenever Klaw deals combat damage to a player, look at the top card of that player's library, then exile it face down. You may play it for as long as it remains exiled. Mana of any type can be spent to cast a spell this way.",
    });
    const blue = card('Blue Thing', 'Creature — Bird', { cost: '{U}{U}', pt: '2/2' });
    const state = game('ai');
    lands(state, 2);
    const thief = put(state, klaw);
    const prize = hand(state, blue, 1);
    move(state, prize.id, 'library');
    swing(state, [thief.id]);
    settle(state);
    expect([prize.zone, prize.faceDown]).toEqual(['exile', true]);
    expect(wayToPlay(state, 1, prize)).toBeNull(); // not even its owner may play it
    expect(cast(state, 0, prize.id).ok).toBe(true);
    settle(state);
    expect([prize.controller, prize.owner]).toEqual([0, 1]);
    expect(thief.tempKeywords).toContain('indestructible');
    move(state, prize.id, 'graveyard');
    expect(state.players[1].graveyard).toContain(prize.id);
  });
  it('Superior Foes swaps the last card for the new one', () => {
    const foes = card('Foes', 'Creature — Villain', {
      pt: '3/2',
      text: 'Whenever you cast a spell with mana value 4 or greater, you may exile the top card of your library. If you do, you may play that card until you exile another card with this creature.',
    });
    const big = card('Big', 'Creature — Ogre', { cost: '{3}{R}', pt: '4/4' });
    const state = game('dummy');
    put(state, foes);
    lands(state, 8);
    const found: number[] = [];
    for (let i = 0; i < 2; i++) {
      found.push(state.players[0].library.at(-1)!);
      cast(state, 0, hand(state, big).id);
      settle(state);
    }
    expect(found.map((id) => !!wayToPlay(state, 0, state.cards[id]))).toEqual([false, true]);
  });
  it('Necropotence skips your draw and hands you the cards at your end step', () => {
    const necro = card('Necropotence', 'Enchantment', {
      text: 'Skip your draw step.\nWhenever you discard a card, exile that card from your graveyard.\nPay 1 life: Exile the top card of your library face down. Put that card into your hand at the beginning of your next end step.',
    });
    const state = game('human');
    const enchantment = put(state, necro);
    for (let i = 0; i < 3; i++) {
      expect(activate(state, 0, enchantment.id, 0).ok).toBe(true);
      settle(state);
    }
    expect([state.players[0].life, state.players[0].hand.length, state.players[0].exile.length]).toEqual([
      37, 0, 3,
    ]);
    expect(usableElsewhere(state, 0)).toEqual([]);
    nextMain(state, 1);
    expect(state.players[0].hand).toHaveLength(3);
    nextMain(state, 0);
    expect(state.players[0].hand).toHaveLength(3);
    expect(throwAway(state, bear).zone).toBe('exile');
  });
  it("Praetor's Grasp takes any card from an opponent's library", () => {
    const grasp = card('Grasp', 'Sorcery', {
      cost: '{R}',
      text: "Search target opponent's library for a card and exile it face down. Then that player shuffles. You may look at and play that card for as long as it remains exiled.",
    });
    const state = game('ai');
    lands(state, 1);
    const prize = hand(state, bear, 1);
    move(state, prize.id, 'library');
    cast(state, 0, hand(state, grasp).id);
    if (state.pending?.kind === 'target') answer(state, { targets: [{ kind: 'player', id: 1 }] });
    answer(state, { targets: [{ kind: 'card', id: prize.id }] });
    settle(state);
    expect(prize.zone).toBe('exile');
    expect(wayToPlay(state, 0, prize)).not.toBeNull();
  });
});

describe('plans', () => {
  it('Glorious Purpose casts what it can for free and hands you the rest', () => {
    const plan = card('Glorious Purpose', 'Enchantment — Plan', {
      text: 'Whenever a creature you control connives, put a +1/+1 counter on that creature and a plan counter on this enchantment.\nWhen the second plan counter is put on this enchantment, sacrifice it. If you do, exile the top two cards of your library. You may cast any number of spells from among them without paying their mana costs. Put the rest into your hand.',
    });
    const spy = card('Spy', 'Creature — Rogue', { pt: '1/1', text: '{0}: Spy connives.' });
    const state = game('dummy');
    const [enchantment, sneak] = [put(state, plan), put(state, spy)];
    for (let i = 0; i < 2; i++) {
      if (i) for (const def of [filler, mountain]) move(state, hand(state, def).id, 'library');
      // The connive itself draws one of these, so leave a spare on top.
      if (i) move(state, hand(state, bear).id, 'library');
      activate(state, 0, sneak.id, 0);
      settle(state);
    }
    expect(enchantment.zone).toBe('graveyard');
    const { battlefield, hand: held } = state.players[0];
    expect(battlefield.map((id) => faceOf(state.cards[id]).name)).toContain('Filler');
    expect(held.map((id) => faceOf(state.cards[id]).name)).toContain('Mountain');
  });
  it('a second trigger gets nothing once the first has sacrificed it', () => {
    const promise = card('Promise', 'Enchantment', {
      text: 'When a creature you control dies, sacrifice Promise. If you do, create four 1/1 colorless Spirit creature tokens.',
    });
    const wrath = card('Wrath', 'Sorcery', { cost: '{R}', text: 'Destroy all creatures.' });
    const state = game('dummy');
    lands(state, 1);
    put(state, promise);
    put(state, bear);
    put(state, bear);
    cast(state, 0, hand(state, wrath).id);
    settle(state);
    const spirits = state.players[0].battlefield.filter((id) => faceOf(state.cards[id]).name === 'Spirit');
    expect(spirits).toHaveLength(4);
  });
});
