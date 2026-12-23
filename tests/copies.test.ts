// Token copies, "for each opponent", counting draws, casts and discards, and paying for triggers.
import { describe, expect, it } from 'vitest';
import {
  activate,
  answer,
  canCast,
  cast,
  declareAttack,
  drawCards,
  endMainPhase,
  newGame,
  playLand,
  pump,
  waiting,
} from '../src/engine/game.ts';
import { getDef } from '../src/engine/cards.ts';
import { faceOf, nameOf, statsOf } from '../src/engine/state.ts';
import type { Game } from '../src/engine/types.ts';
import {
  bear,
  card,
  cmd,
  filler,
  game,
  hand,
  island,
  land,
  lands,
  mountain,
  put,
  settle,
  swing,
} from './helpers.ts';

const swamp = land('Swamp', 'B');
const onTable = (state: Game, name: string, player = 0) =>
  state.players[player].battlefield.map((id) => state.cards[id]).filter((each) => faceOf(each).name === name);
/** Answers the question on the table by picking these cards or players. */
const pick = (state: Game, ...ids: number[]) =>
  answer(state, { targets: state.pending!.options!.filter((option) => ids.includes(option.id)) });

const laser = card('Living Laser', 'Legendary Creature — Elemental Villain', {
  cost: '{4}{R}',
  pt: '4/4',
  text: "Haste\nWhenever Living Laser attacks, for each card you've discarded this turn, create a token that's a copy of Living Laser, except the token isn't legendary. The tokens enter tapped and attacking. Exile the tokens at the beginning of the next end step.",
});
const looter = card('Looter', 'Artifact', { text: '{0}: Draw a card, then discard a card.' });

describe('Living Laser', () => {
  it('makes one attacking copy for each card discarded this turn, and they leave at the end step', () => {
    const state = game('dummy');
    const [original, tool] = [put(state, laser), put(state, looter)];
    for (let i = 0; i < 2; i++) {
      expect(activate(state, 0, tool.id, 0).ok).toBe(true);
      settle(state);
    }
    expect(state.players[0].discarded).toBe(2);
    const { life } = state.players[1];
    swing(state, [original.id]);
    settle(state);
    expect(state.players[1].life).toBe(life - 12);
    const copies = onTable(state, 'Living Laser').filter((each) => each.token);
    expect(copies).toHaveLength(2); // still here, so the legend rule left them alone
    expect(copies.every((each) => each.tapped && !faceOf(each).supertypes.includes('Legendary'))).toBe(true);
    endMainPhase(state);
    settle(state);
    expect(onTable(state, 'Living Laser').map((each) => each.id)).toEqual([original.id]);
  });
  it('makes none if you discarded nothing', () => {
    const state = game('dummy');
    const original = put(state, laser);
    swing(state, [original.id]);
    settle(state);
    expect(onTable(state, 'Living Laser')).toHaveLength(1);
  });
});

describe('other token copies', () => {
  it('Loki copies another Villain, as a nonlegendary Illusion, and sacrifices it', () => {
    const loki = card('Loki, the Deceiver', 'Legendary Creature — God Villain', {
      pt: '3/3',
      text: "Whenever Loki attacks, create a tapped and attacking token that's a copy of another target Villain you control, except it isn't legendary and it's an Illusion in addition to its other types. Sacrifice that token at the beginning of the next end step.\nWhenever one or more Villains you control deal combat damage to a player, draw a card.",
    });
    const brute = card('Brute', 'Legendary Creature — Human Villain', { pt: '5/5' });
    const state = game('dummy');
    const [leader, friend] = [put(state, loki), put(state, brute)];
    swing(state, [leader.id]);
    if (state.pending) pick(state, friend.id);
    settle(state);
    const copy = onTable(state, 'Brute').find((each) => each.token)!;
    expect(faceOf(copy).subtypes).toEqual(['Human', 'Villain', 'Illusion']);
    expect(faceOf(friend).subtypes).toEqual(['Human', 'Villain']); // the real one is unchanged
    expect(state.players[1].life).toBe(40 - 8);
    expect(state.players[0].hand).toHaveLength(1); // two Villains hit, one card
    endMainPhase(state);
    settle(state);
    expect(onTable(state, 'Brute')).toHaveLength(1);
  });
  it('Helm of the Host copies what it is attached to, with haste, and nothing while unattached', () => {
    const helm = card('Helm', 'Legendary Artifact — Equipment', {
      text: "At the beginning of combat on your turn, create a token that's a copy of equipped creature, except the token isn't legendary if equipped creature is legendary. That token gains haste.\nEquip {5}",
    });
    const alone = game('dummy');
    put(alone, helm);
    put(alone, laser);
    endMainPhase(alone);
    expect(onTable(alone, 'Living Laser')).toHaveLength(1);

    const state = game('dummy');
    const [tool, creature] = [put(state, helm), put(state, bear)];
    tool.attached = creature.id;
    creature.counters['+1/+1'] = 3;
    endMainPhase(state);
    const copy = onTable(state, 'Bear').find((each) => each.token)!;
    const { power, keywords } = statsOf(state, copy);
    expect([power, keywords.has('haste')]).toEqual([2, true]); // counters aren't copied
    expect(getDef(copy.def).raw.copyOf?.id).toBe(bear); // so it shows the real card's picture
  });
});

const tyrant = card('Kang', 'Creature — Human Villain', {
  pt: '3/4',
  text: 'Whenever you draw your second card each turn, each opponent loses 1 life and you gain 1 life.',
});

describe('counting what happened this turn', () => {
  it('notices the second card drawn, and only that one', () => {
    const state = game('dummy');
    put(state, tyrant);
    const drawn = state.players[0].drawn ?? 0;
    drawCards(state, 0, 4);
    pump(state);
    settle(state);
    expect(drawn).toBeLessThan(2);
    expect([state.players[0].life, state.players[1].life]).toEqual([41, 39]);
  });
  it("The Frightful Four punish each opponent's first noncreature spell", () => {
    const four = card('The Frightful Four', 'Legendary Creature — Villain', {
      pt: '4/4',
      text: "Whenever an opponent casts their first noncreature spell each turn, that player loses life equal to that spell's mana value.",
    });
    const relic = card('Relic', 'Artifact', { cost: '{3}' });
    const state = game('human');
    put(state, four, 1);
    lands(state, 8);
    const spells = [hand(state, bear), hand(state, relic), hand(state, relic)];
    for (const { id } of spells) {
      expect(cast(state, 0, id).ok).toBe(true);
      settle(state);
    }
    expect(state.players[0].life).toBe(37);
  });
  it('Green Goblin draws for every discard this turn', () => {
    const goblin = card('Green Goblin', 'Creature — Goblin', {
      pt: '3/3',
      text: "Whenever Green Goblin attacks, discard a card. Then draw a card for each card you've discarded this turn.",
    });
    const state = game('dummy');
    const [attacker, tool] = [put(state, goblin), put(state, looter)];
    hand(state, mountain);
    activate(state, 0, tool.id, 0);
    settle(state);
    swing(state, [attacker.id]);
    settle(state);
    expect(state.players[0].hand).toHaveLength(2);
  });
});

/** Three opponents, everyone past their mulligans. */
function pod(): Game {
  const seat = (name: string, kind: 'human' | 'ai') => ({
    name,
    seat: kind,
    commanders: [cmd],
    cards: Array(40).fill(filler),
  });
  const state = newGame({
    mode: 'pod',
    seats: [seat('Me', 'human'), seat('A', 'ai'), seat('B', 'ai'), seat('C', 'ai')],
    seed: 3,
  });
  while (state.pending?.kind === 'mulligan') answer(state, { yes: true });
  state.active = 0;
  return state;
}

describe('for each opponent', () => {
  it('Tri-Sentinel asks for one creature of each opponent that has any', () => {
    const sentinel = card('Tri-Sentinel', 'Artifact Creature — Robot', {
      pt: '7/7',
      text: 'When Tri-Sentinel enters, for each opponent, Tri-Sentinel deals 3 damage to up to one target creature that player controls.',
    });
    const state = pod();
    const [a, spared, c] = [put(state, bear, 1), put(state, bear, 1), put(state, bear, 3)];
    put(state, sentinel);
    expect(state.pending!.options!.map(({ id }) => id).sort()).toEqual([a.id, spared.id].sort());
    pick(state, a.id);
    expect(state.pending!.options!.map(({ id }) => id)).toEqual([c.id]);
    pick(state, c.id);
    settle(state);
    expect([a, spared, c].map((each) => each.zone)).toEqual(['graveyard', 'battlefield', 'graveyard']);
  });
  it('counts opponents for tokens', () => {
    const ranks = card('Ranks', 'Enchantment', {
      text: 'When Ranks enters, for each opponent, you create a 2/1 black Villain creature token with menace.',
    });
    const state = pod();
    put(state, ranks);
    settle(state);
    expect(onTable(state, 'Villain')).toHaveLength(3);
  });
});

describe('costs', () => {
  it('Toxic Deluge takes X life and shrinks everything by X', () => {
    const deluge = card('Toxic Deluge', 'Sorcery', {
      cost: '{R}',
      text: 'As an additional cost to cast this spell, pay X life.\nAll creatures get -X/-X until end of turn.',
    });
    const state = game('dummy');
    lands(state, 1);
    const [small, big] = [put(state, bear, 1), put(state, laser, 1)];
    const spell = hand(state, deluge);
    expect(canCast(state, 0, spell.id, 0, 40).ok).toBe(false);
    expect(cast(state, 0, spell.id, { x: 3 }).ok).toBe(true);
    settle(state);
    expect([state.players[0].life, small.zone, statsOf(state, big).toughness]).toEqual([37, 'graveyard', 1]);
  });
  it('Seismic Assault only takes lands', () => {
    const assault = card('Seismic Assault', 'Enchantment', {
      text: 'Discard a land card: Seismic Assault deals 2 damage to any target.',
    });
    const state = game('dummy');
    const enchantment = put(state, assault);
    hand(state, bear);
    expect(activate(state, 0, enchantment.id, 0).ok).toBe(false);
    const fuel = hand(state, mountain);
    expect(activate(state, 0, enchantment.id, 0).ok).toBe(true);
    if (state.pending) pick(state, 1);
    settle(state);
    expect([fuel.zone, state.players[1].life]).toEqual(['graveyard', 38]);
  });
  const ultron = card('Ultron', 'Artifact Creature — Robot', {
    pt: '4/4',
    text: 'Whenever Ultron attacks, you may pay {1}. If you do, create a 2/2 colorless Robot Villain artifact creature token.',
  });
  it('"You may pay {1}" taps a land and pays off, or does nothing if you say no', () => {
    for (const yes of [true, false]) {
      const state = game('dummy');
      const attacker = put(state, ultron);
      lands(state, 1);
      swing(state, [attacker.id]);
      expect(state.pending?.kind).toBe('yesno');
      answer(state, { yes });
      settle(state);
      expect(onTable(state, 'Robot Villain')).toHaveLength(yes ? 1 : 0);
      expect(onTable(state, 'Mountain')[0].tapped).toBe(yes);
    }
  });
  it("doesn't ask when you can't pay", () => {
    const state = game('dummy');
    const attacker = put(state, ultron);
    swing(state, [attacker.id]);
    settle(state);
    expect(onTable(state, 'Robot Villain')).toHaveLength(0);
  });
});

describe('smaller things the Doom deck needs', () => {
  it('a reveal land enters untapped only with the right card in hand', () => {
    const estuary = card('Choked Estuary', 'Land', {
      text: "As Choked Estuary enters, you may reveal an Island or Swamp card from your hand. If you don't, Choked Estuary enters tapped.\n{T}: Add {U} or {B}.",
    });
    for (const [other, tapped] of [
      [mountain, true],
      [swamp, false],
      [island, false],
    ] as const) {
      const state = game('dummy');
      const played = hand(state, estuary);
      hand(state, other);
      expect(playLand(state, 0, played.id).ok).toBe(true);
      expect(played.tapped).toBe(tapped);
    }
  });
  it('cycling sets off "when you cycle" and "cycle or discard another card", once each', () => {
    const decree = card('Decree of Pain', 'Sorcery', {
      cost: '{8}',
      text: 'Destroy all creatures. Draw a card for each creature destroyed this way.\nCycling {0}\nWhen you cycle Decree of Pain, all creatures get -2/-2 until end of turn.',
    });
    const fiend = card('Archfiend of Ifnir', 'Creature — Demon', {
      pt: '5/4',
      text: 'Whenever you cycle or discard another card, put a -1/-1 counter on each creature your opponents control.',
    });
    const state = game('dummy');
    const [mine, theirs] = [put(state, fiend), put(state, laser, 1)];
    activate(state, 0, hand(state, decree).id, 0);
    settle(state);
    expect([statsOf(state, mine).toughness, statsOf(state, theirs).toughness]).toEqual([2, 1]);
    expect(state.players[0].hand).toHaveLength(1);

    lands(state, 8);
    cast(state, 0, hand(state, decree).id);
    settle(state);
    expect(state.players[0].hand).toHaveLength(3); // one for each of the two creatures
  });
  it('melee counts the opponents you attack', () => {
    const titania = card('Titania', 'Creature — Human Villain', {
      pt: '3/3',
      text: 'Melee\nOther creatures you control have melee.',
    });
    const state = pod();
    state.players[0].hand = [];
    const [boss, ally] = [put(state, titania), put(state, bear)];
    state.phase = 'main1';
    endMainPhase(state);
    expect(waiting(state)?.kind).toBe('attack');
    declareAttack(state, [
      { id: boss.id, def: { kind: 'player', id: 1 } },
      { id: ally.id, def: { kind: 'player', id: 2 } },
    ]);
    expect([state.players[1].life, state.players[2].life]).toEqual([35, 36]);
  });
  it('a changeling is a Villain too, but not an Equipment', () => {
    const lord = card('Lord', 'Creature — Human', { pt: '1/1', text: 'Villains you control get +1/+1.' });
    const smith = card('Smith', 'Creature — Human', { pt: '1/1', text: 'Equipment you control have haste.' });
    const shifter = card('Shifter', 'Creature — Shapeshifter', { pt: '3/2', text: 'Changeling' });
    const state = game('dummy');
    put(state, lord);
    put(state, smith);
    const { power, keywords } = statsOf(state, put(state, shifter));
    expect([power, keywords.has('haste')]).toEqual([4, false]);
    expect(nameOf(state, state.players[0].battlefield[2])).toBe('Shifter');
  });
});
