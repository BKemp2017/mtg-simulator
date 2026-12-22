// Life, counters, commander damage and tokens are tallied by the game, never by the player.
import { describe, expect, it } from 'vitest';
import {
  activate,
  answer,
  canActivate,
  canCast,
  cast,
  declareAttack,
  declareBlocks,
  changeByHand,
  move,
  endMainPhase,
  tapMana,
} from '../src/engine/game.ts';
import { getDef } from '../src/engine/cards.ts';
import { statsOf } from '../src/engine/state.ts';
import { bear, card, cmd, game, hand, island, lands, plains, put, swing } from './helpers.ts';

const spell = (text: string, type = 'Sorcery') => card('Test Spell', type, { cost: '{R}', text });
const run = (text: string, pre?: (g: ReturnType<typeof game>) => void) => {
  const state = game('dummy');
  lands(state, 1);
  pre?.(state);
  cast(state, 0, hand(state, spell(text)).id);
  return state;
};
describe('life', () => {
  it('gains and losses from spells', () => {
    expect(run('You gain 5 life.').players[0].life).toBe(45);
    expect(
      run('Each opponent loses 3 life and you gain 3 life.').players.map((player) => player.life),
    ).toEqual([43, 37]);
  });
  it('combat damage and lifelink', () => {
    const state = game('dummy');
    const a = put(state, card('Vamp', 'Creature — Vampire', { pt: '3/3', text: 'Lifelink' }));
    swing(state, [a.id]);
    expect(state.players.map((player) => player.life)).toEqual([43, 37]);
  });
  it('commander damage, separately from life', () => {
    const state = game('dummy');
    const id = state.players[0].command[0];
    move(state, id, 'battlefield', { controller: 0 });
    state.cards[id].summoningSick = false;
    swing(state, [id]);
    const playerId = statsOf(state, state.cards[id]).power;
    expect(state.players[1].commanderDamage[id]).toBe(playerId);
    expect(state.players[1].life).toBe(40 - playerId);
  });
  it('21 commander damage wins', () => {
    const state = game('dummy');
    const id = state.players[0].command[0];
    move(state, id, 'battlefield', { controller: 0 });
    state.cards[id].summoningSick = false;
    state.players[1].commanderDamage[id] = 20;
    swing(state, [id]);
    expect(state.players[1].lost).toBe(true);
  });
});
describe('tokens', () => {
  it('makes Treasures, spends them for mana, and removes them', () => {
    const game = run('Create two Treasure tokens.');
    const T = () => game.players[0].battlefield.filter((i) => game.cards[i].token);
    expect(T()).toHaveLength(2);
    const verdict = cast(
      game,
      0,
      hand(game, card('Two Drop', 'Creature — Elf', { cost: '{1}{G}', pt: '2/2' })).id,
    );
    expect(verdict.ok).toBe(true);
    expect(T()).toHaveLength(0);
  });
  it('makes creature tokens with the right size', () => {
    const game = run('Create three 1/1 red Goblin creature tokens.');
    const cards = game.players[0].battlefield.map((i) => game.cards[i]).filter((card) => card.token);
    expect(cards).toHaveLength(3);
    expect(statsOf(game, cards[0])).toMatchObject({ power: 1, toughness: 1 });
  });
});
describe('counters', () => {
  it('+1/+1 counters change power and toughness', () => {
    const state = game();
    lands(state, 1);
    const b = put(state, bear);
    cast(state, 0, hand(state, spell('Put two +1/+1 counters on target creature.')).id);
    answer(state, { targets: [{ kind: 'card', id: b.id }] });
    expect(b.counters['+1/+1']).toBe(2);
    expect(statsOf(state, b)).toMatchObject({ power: 4, toughness: 4 });
  });
  it('counters are gone once the card leaves', () => {
    const state = game();
    const b = put(state, bear);
    b.counters['+1/+1'] = 2;
    changeByHand(state, { change: 'move', id: b.id, to: 'hand' });
    expect(b.counters).toEqual({});
  });
  it('loyalty goes up, down, and drops with damage', () => {
    const state = game('human');
    const other = put(
      state,
      card('Walker', 'Planeswalker — Test', {
        loyalty: '4',
        text: '+1: You gain 1 life.\n-2: You gain 2 life.',
      }),
    );
    activate(state, 0, other.id, 0);
    expect(other.counters.loyalty).toBe(5);
    expect(activate(state, 0, other.id, 1).ok).toBe(false);
    const a = put(state, bear, 1);
    state.active = 1;
    state.phase = 'main1';
    endMainPhase(state);
    declareAttack(state, [{ id: a.id, def: { kind: 'card', id: other.id } }]);
    declareBlocks(state, 0, []);
    expect(other.counters.loyalty).toBe(3);
  });
  it('commander tax climbs by two each cast', () => {
    const state = game('dummy');
    lands(state, 12);
    lands(state, 4, plains);
    lands(state, 4, island);
    const id = state.players[0].command[0];
    const used = () => state.players[0].battlefield.filter((i) => state.cards[i].tapped).length;
    expect(cast(state, 0, id).ok).toBe(true);
    const first = used();
    changeByHand(state, { change: 'destroy', id });
    if (state.pending) answer(state, { yes: true });
    cast(state, 0, id);
    expect(used() - first).toBe(first + 2);
  });
  it('a short card name inside another word is left alone', () => {
    const state = game('dummy');
    const a = put(state, card('Tox', 'Creature — Rat', { pt: '1/1', text: 'Toxic 2' }));
    swing(state, [a.id]);
    expect(state.players[1].counters.poison).toBe(2);
  });
});
describe('costs that eat your own permanents', () => {
  it('"sacrifice another creature" needs another creature, and takes it', () => {
    const state = game('dummy');
    const a = put(
      state,
      card('Eater', 'Creature — Imp', { pt: '1/1', text: 'Sacrifice another creature: You gain 2 life.' }),
    );
    expect(canActivate(state, 0, a.id, 0).ok).toBe(false);
    const b = put(state, bear),
      other = put(state, bear);
    expect(activate(state, 0, a.id, 0).ok).toBe(true);
    expect(state.pending).toMatchObject({ min: 1, max: 1 });
    expect(state.pending!.options).toHaveLength(2);
    answer(state, { targets: [{ kind: 'card', id: b.id }] });
    expect([b.zone, other.zone, a.zone, state.players[0].life]).toEqual([
      'graveyard',
      'battlefield',
      'battlefield',
      42,
    ]);
  });
  it('mana from a sacrifice asks what to give up first', () => {
    const state = game('dummy');
    const altar = put(
      state,
      card('Altar', 'Artifact', { text: 'Sacrifice a creature: Add one mana of any color.' }),
    );
    tapMana(state, altar.id, 0, 'R');
    expect(state.players[0].manaPool.R).toBe(0);
    const b = put(state, bear);
    tapMana(state, altar.id, 0, 'R');
    expect(state.pending?.op).toBe('manaCost');
    expect(state.players[0].manaPool.R).toBe(0);
    answer(state, { targets: [{ kind: 'card', id: b.id }] });
    expect([b.zone, state.players[0].manaPool.R]).toEqual(['graveyard', 1]);
  });
  it('"activate only if" switches a land on and off', () => {
    const state = game('dummy');
    put(
      state,
      card('Temple', 'Land', { text: '{T}: Add {C}{C}. Activate only if you control five or more lands.' }),
    );
    const other = hand(state, card('Two', 'Artifact', { cost: '{2}' }));
    expect(canCast(state, 0, other.id).ok).toBe(false);
    lands(state, 3);
    const temple = state.players[0].battlefield[0];
    const rest = () => {
      for (const i of state.players[0].battlefield) state.cards[i].tapped = i !== temple;
      state.version++;
    };
    rest();
    expect(canCast(state, 0, other.id).ok).toBe(false);
    lands(state, 1);
    rest();
    state.version++;
    expect(canCast(state, 0, other.id).ok).toBe(true);
  });
  it('702.177: exhaust works once while it stays in play', () => {
    const state = game('dummy');
    const a = put(
      state,
      card('Racer', 'Creature — Goat', {
        pt: '1/1',
        text: 'Exhaust — Pay 1 life: Put a +1/+1 counter on Racer.',
      }),
    );
    expect(activate(state, 0, a.id, 0).ok).toBe(true);
    a.usedAbilities = [];
    expect(activate(state, 0, a.id, 0).ok).toBe(false);
    changeByHand(state, { change: 'move', id: a.id, to: 'hand' });
    changeByHand(state, { change: 'move', id: a.id, to: 'battlefield' });
    expect(canActivate(state, 0, a.id, 0).ok).toBe(true);
  });
  it('you can only take "if you do" when you did', () => {
    const state = game('dummy');
    lands(state, 1);
    const card = hand(state, spell('You may sacrifice an artifact. If you do, you gain 9 life.'));
    cast(state, 0, card.id);
    expect(state.pending).toBeNull();
    expect(state.players[0].life).toBe(40);
  });
});

describe('text it is not sure about is left to you, not guessed', () => {
  const read = (text = '', type = 'Sorcery') => {
    const script = getDef(card('Odd Card', type, { cost: '{1}', text })).faces[0].script;
    return script.unread.length > 0 || JSON.stringify(script).includes('"manual"');
  };
  it.each<(string | undefined)[]>([
    ['Create a 1/1 red Goblin creature token. It gains haste until end of turn.'],
    ["Target player sacrifices an attacking creature. You gain life equal to that creature's toughness."],
    ['Cast this spell only during combat.\nDraw a card.', 'Instant'],
    ['{T}: Add {G}. If you control a Nissa planeswalker, you gain 2 life.', 'Artifact'],
    ['{T}: Add {G}. Activate only if an opponent lost life this turn.', 'Artifact'],
    ['Destroy target creature unless its controller pays 3 life.'],
    ['Draw a card if you control a Dragon.'],
    ['Destroy target creature. If it was blue, draw a card.'],
    ['Max speed — Creatures you control get +1/+0.', 'Enchantment'],
    ['Choose one at random —\n• Draw a card.\n• You gain 2 life.'],
  ])('%s', (text, type?) => expect(read(text, type)).toBe(true));
  it.each<(string | undefined)[]>([
    ['Destroy target creature. Its controller loses 1 life.'],
    [
      'Target creature you control gets +2/+2 until end of turn. It fights target creature an opponent controls.',
    ],
    ['Create two Treasure tokens. You gain 2 life.'],
    ['When this creature dies, create two 1/1 black Rat creature tokens.', 'Creature — Rat'],
    ['{T}: Add {G}. Activate only if you control a Forest or an Island.', 'Land'],
  ])('reads: %s', (text, type?) => expect(read(text, type)).toBe(false));
});
void cmd;
