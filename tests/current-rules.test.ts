// Each test names the Comprehensive Rules paragraph it checks (November 6, 2026 edition).
import { describe, expect, it } from 'vitest';
import {
  answer,
  cast,
  declareAttack,
  declareBlocks,
  loseGame,
  createCard,
  changeByHand,
  move,
  endMainPhase,
  playLand,
  pump,
  tapMana,
  activate,
  newGame,
  waiting,
} from '../src/engine/game.ts';
import { autoAct } from '../src/engine/ai.ts';
import { statsOf } from '../src/engine/state.ts';
import { TOKEN_TEXT } from '../src/engine/parse.ts';
import {
  bear,
  card,
  cmd,
  filler,
  game,
  hand,
  island,
  lands,
  mountain,
  plains,
  put,
  settle,
  swing,
} from './helpers.ts';

const C = (id: number) => ({ kind: 'card' as const, id });
const creature = (n: string, pt: string, text = '') => card(n, 'Creature — Test', { pt, text });

describe('starting the game', () => {
  const start = (mode: 'duel' | 'pod') =>
    newGame({
      mode,
      seats: ['A', 'B'].map((name) => ({
        name,
        seat: 'human' as const,
        commanders: [cmd],
        cards: Array(60).fill(filler),
      })),
      seed: 1,
    });
  it('103.5: with two players the first mulligan costs a card', () => {
    const game = start('duel');
    answer(game, { yes: false });
    answer(game, { yes: true });
    expect(game.pending).toMatchObject({ kind: 'bottom', min: 1 });
  });
  it('103.5c: in multiplayer the first one is free, the second is not', () => {
    const game = start('pod');
    answer(game, { yes: false });
    answer(game, { yes: true });
    expect(game.pending).toMatchObject({ kind: 'mulligan', player: 1 });
    answer(game, { yes: false });
    answer(game, { yes: false });
    answer(game, { yes: true });
    expect(game.pending).toMatchObject({ kind: 'bottom', min: 1 });
  });
  it('103.8: only a two-player game skips the first draw', () => {
    for (const [m, n] of [
      ['duel', 7],
      ['pod', 8],
    ] as const) {
      const game = start(m);
      answer(game, { yes: true });
      answer(game, { yes: true });
      expect(game.players[0].hand).toHaveLength(n);
    }
  });
});

describe('commander', () => {
  it('903.9a: the owner may leave it in the graveyard', () => {
    const state = game();
    const id = state.players[0].command[0];
    move(state, id, 'battlefield', { controller: 0 });
    state.cards[id].damage = 9;
    pump(state);
    expect(state.pending?.op).toBe('commandZone');
    answer(state, { yes: false });
    expect(state.cards[id].zone).toBe('graveyard');
    expect(state.pending).toBeNull();
  });
  it('903.9b: also offered when it would go to hand', () => {
    const state = game();
    const id = state.players[0].command[0];
    move(state, id, 'battlefield', { controller: 0 });
    changeByHand(state, { change: 'move', id, to: 'hand' });
    expect(state.pending?.op).toBe('commandZone');
    answer(state, { yes: true });
    expect(state.cards[id].zone).toBe('command');
  });
  it('its death still triggers dies abilities', () => {
    const state = game('dummy');
    put(
      state,
      card('Mourner', 'Enchantment', { text: 'Whenever a creature you control dies, you gain 1 life.' }),
    );
    const id = state.players[0].command[0];
    move(state, id, 'battlefield', { controller: 0 });
    state.cards[id].damage = 9;
    pump(state);
    while (state.pending) answer(state, { yes: true });
    expect(state.players[0].life).toBe(41);
  });
  it('903.10a counts combat damage only', () => {
    const state = game('dummy');
    const id = state.players[0].command[0];
    move(state, id, 'battlefield', { controller: 0 });
    changeByHand(state, { change: 'damage', id, amount: 1 });
    expect(state.players[1].commanderDamage).toEqual({});
  });
});

describe('state-based actions', () => {
  it('704.5c: ten poison counters lose the game', () => {
    const state = game('dummy');
    const a = put(state, creature('Blight', '10/10', 'Infect'));
    swing(state, [a.id]);
    expect(state.players[1].life).toBe(40);
    expect(state.players[1].lostBecause).toBe('ten poison counters');
  });
  it('702.164c: toxic adds poison on top of damage', () => {
    const state = game('dummy');
    const a = put(state, creature('Tox', '2/2', 'Toxic 3'));
    swing(state, [a.id]);
    expect([state.players[1].life, state.players[1].counters.poison]).toEqual([38, 3]);
  });
  it('702.90c: infect shrinks creatures with -1/-1 counters', () => {
    const state = game('human');
    const a = put(state, creature('Blight', '1/1', 'Infect'));
    const b = put(state, creature('Wall', '0/4'), 1);
    swing(state, [a.id]);
    declareBlocks(state, 1, [{ blocker: b.id, attacker: a.id }]);
    expect(b.counters['-1/-1']).toBe(1);
    expect(statsOf(state, b).toughness).toBe(3);
  });
  it('704.5q: +1/+1 and -1/-1 counters cancel out', () => {
    const state = game();
    const b = put(state, bear);
    b.counters = { '+1/+1': 3, '-1/-1': 1 };
    state.version++;
    pump(state);
    expect([b.counters['+1/+1'], b.counters['-1/-1']]).toEqual([2, 0]);
  });
  it('704.5b: drawing from an empty library loses', () => {
    const state = game('human');
    state.players[0].library = [];
    changeByHand(state, { change: 'draw', player: 0, amount: 1 });
    expect(state.players[0].lost).toBe(true);
  });
  it('704.5m: an Aura goes away with its creature', () => {
    const state = game();
    lands(state, 1, plains);
    const b = put(state, bear);
    const a = hand(
      state,
      card('Halo', 'Enchantment — Aura', {
        cost: '{W}',
        text: 'Enchant creature\nEnchanted creature gets +1/+1.',
      }),
    );
    cast(state, 0, a.id);
    answer(state, { targets: [C(b.id)] });
    expect(statsOf(state, b).power).toBe(3);
    changeByHand(state, { change: 'destroy', id: b.id });
    expect(a.zone).toBe('graveyard');
  });
  it('704.5i: a planeswalker with no loyalty dies', () => {
    const state = game();
    const other = put(
      state,
      card('Walker', 'Planeswalker — Test', { loyalty: '2', text: '+1: You gain 1 life.\n-2: Draw a card.' }),
    );
    activate(state, 0, other.id, 1);
    expect(other.zone).toBe('graveyard');
    expect(state.players[0].hand).toHaveLength(1);
  });
  it('702.2b: deathtouch kills even through -1/-1 counters', () => {
    const state = game('human');
    const a = put(state, creature('Rot', '1/1', 'Infect, deathtouch'));
    const b = put(state, creature('Giant', '8/8'), 1);
    swing(state, [a.id]);
    declareBlocks(state, 1, [{ blocker: b.id, attacker: a.id }]);
    expect(b.zone).toBe('graveyard');
  });
});

describe('counters', () => {
  it('122.1c: a shield counter stops destruction once', () => {
    const state = game();
    const b = put(state, bear);
    b.counters.shield = 1;
    lands(state, 2);
    const kill = () => {
      const other = hand(state, card('Kill', 'Instant', { cost: '{R}', text: 'Destroy target creature.' }));
      cast(state, 0, other.id);
      answer(state, { targets: [C(b.id)] });
    };
    kill();
    expect(b.zone).toBe('battlefield');
    kill();
    expect(b.zone).toBe('graveyard');
  });
  it('122.1h: a finality counter exiles instead', () => {
    const state = game();
    const b = put(state, bear);
    b.counters.finality = 1;
    changeByHand(state, { change: 'destroy', id: b.id });
    expect(b.zone).toBe('exile');
  });
  it('122.1b: a flying counter grants flying', () => {
    const state = game();
    const b = put(state, bear);
    changeByHand(state, { change: 'counter', id: b.id, kind: 'flying', amount: 1 });
    expect(statsOf(state, b).keywords.has('flying')).toBe(true);
  });
  it('proliferate adds to every kind you want', () => {
    const state = game();
    lands(state, 1, island);
    const b = put(state, bear);
    b.counters['+1/+1'] = 1;
    state.players[1].counters.poison = 1;
    state.players[0].counters.energy = 2;
    const other = hand(state, card('Prolif', 'Sorcery', { cost: '{U}', text: 'Proliferate.' }));
    cast(state, 0, other.id);
    expect([b.counters['+1/+1'], state.players[1].counters.poison, state.players[0].counters.energy]).toEqual(
      [2, 2, 3],
    );
  });
  it('energy and experience are kept per player', () => {
    const state = game();
    lands(state, 1);
    const other = hand(
      state,
      card('Charge', 'Sorcery', {
        cost: '{R}',
        text: 'You get {E}{E}{E} and you get an experience counter.',
      }),
    );
    cast(state, 0, other.id);
    expect(state.players[0].counters).toEqual({ energy: 3, experience: 1 });
  });
});

describe('spells and permanents', () => {
  it('608.2b: a target that gains hexproof is illegal on resolution', () => {
    const state = game('human');
    lands(state, 1);
    lands(state, 1, plains, 1);
    const b = put(state, bear, 1);
    const other = hand(
      state,
      card('Zap', 'Instant', { cost: '{R}', text: 'Zap deals 5 damage to target creature.' }),
    );
    const permanent = hand(
      state,
      card('Ward Off', 'Instant', { cost: '{W}', text: 'Target creature gains hexproof until end of turn.' }),
      1,
    );
    cast(state, 0, other.id);
    answer(state, { targets: [C(b.id)] });
    expect(state.pending?.kind).toBe('respond');
    cast(state, 1, permanent.id);
    answer(state, { targets: [C(b.id)] });
    if (state.pending) answer(state, {});
    expect(b.zone).toBe('battlefield');
    expect(other.zone).toBe('graveyard');
  });
  it('shock lands ask before charging life', () => {
    const state = game();
    const s = () =>
      hand(
        state,
        card('Shock', 'Land — Mountain', {
          text: "({T}: Add {R}.)\nAs Shock enters, you may pay 2 life. If you don't, it enters tapped.",
        }),
      );
    const a = s();
    playLand(state, 0, a.id);
    expect(state.pending?.op).toBe('shock');
    answer(state, { yes: true });
    expect([a.tapped, state.players[0].life]).toEqual([false, 38]);
    state.players[0].landsPlayed = 0;
    const b = s();
    playLand(state, 0, b.id);
    answer(state, { yes: false });
    expect([b.tapped, state.players[0].life]).toEqual([true, 38]);
  });
  it('lands that ask for 3 life charge 3, not 2', () => {
    const g = game();
    const land = hand(
      g,
      card('Undercrypt', 'Land', {
        text: "As Undercrypt enters, you may pay 3 life. If you don't, it enters tapped.\n{T}: Add {B}.",
      }),
    );
    playLand(g, 0, land.id);
    answer(g, { yes: true });
    expect([land.tapped, g.players[0].life]).toEqual([false, 37]);
  });
  it('111 and 701.21: sacrificing a Treasure for mana is a sacrifice', () => {
    const state = game();
    put(
      state,
      card('Collector', 'Enchantment', { text: 'Whenever you sacrifice a Treasure, you gain 1 life.' }),
    );
    changeByHand(state, {
      change: 'token',
      player: 0,
      token: {
        name: 'Treasure',
        colors: [],
        types: ['Artifact'],
        subtypes: ['Treasure'],
        keywords: [],
        text: TOKEN_TEXT.Treasure,
      },
    });
    const t = state.players[0].battlefield.at(-1)!;
    tapMana(state, t, 0, 'R');
    pump(state);
    expect([state.players[0].manaPool.R, state.players[0].life, state.cards[t].zone]).toEqual([
      1,
      41,
      'gone',
    ]);
  });
  it('702.21a: ward makes targeting cost more or fail', () => {
    const state = game();
    lands(state, 1);
    const b = put(state, creature('Warded', '2/2', 'Ward {2}'), 1);
    const other = hand(
      state,
      card('Zap', 'Instant', { cost: '{R}', text: 'Zap deals 5 damage to target creature.' }),
    );
    cast(state, 0, other.id);
    answer(state, { targets: [C(b.id)] });
    expect(b.zone).toBe('battlefield');
  });
  it('302.6: a creature that just arrived cannot tap for an ability', () => {
    const state = game();
    const a = put(state, creature('Tapper', '1/1', '{T}: You gain 1 life.'), 0, true);
    expect(activate(state, 0, a.id, 0).ok).toBe(false);
    a.summoningSick = false;
    expect(activate(state, 0, a.id, 0).ok).toBe(true);
  });
  it('702.16b and e: protection stops targeting and damage', () => {
    const state = game('human');
    lands(state, 1);
    const b = put(state, creature('Knight', '2/2', 'Protection from red'), 1);
    const other = hand(
      state,
      card('Zap', 'Instant', { cost: '{R}', text: 'Zap deals 5 damage to target creature.' }),
    );
    expect(cast(state, 0, other.id).ok).toBe(false);
    const permanent = put(state, bear);
    swing(state, [permanent.id]);
    if (state.pending?.kind === 'respond') answer(state, {});
    declareBlocks(state, 1, [{ blocker: b.id, attacker: permanent.id }]);
    if (state.pending) answer(state, {});
    expect(b.damage).toBe(0);
    expect(permanent.zone).toBe('graveyard');
  });
});

describe('combat', () => {
  it('508.1b: a planeswalker can be attacked', () => {
    const state = game('human');
    const other = put(state, card('Walker', 'Planeswalker — Test', { loyalty: '4' }), 1);
    const a = put(state, bear);
    endMainPhase(state);
    declareAttack(state, [{ id: a.id, def: C(other.id) }]);
    expect([other.counters.loyalty, state.players[1].life]).toEqual([2, 40]);
  });
  it('508.1d: a creature that must attack does', () => {
    const state = game('dummy');
    const a = put(state, creature('Rager', '3/3', 'Rager attacks each combat if able.'));
    endMainPhase(state);
    declareAttack(state, []);
    expect([a.tapped, state.players[1].life]).toEqual([true, 37]);
  });
  it('510.1c: a blocked attacker deals nothing if its blocker is gone, unless it tramples', () => {
    for (const [text, life] of [
      ['', 40],
      ['Trample', 37],
    ] as const) {
      const state = game('human');
      lands(state, 1);
      const a = put(state, creature('Ogre', '3/3', text));
      const b = put(state, bear, 1);
      const other = hand(state, card('Kill', 'Instant', { cost: '{R}', text: 'Destroy target creature.' }));
      swing(state, [a.id]);
      if (state.pending?.kind === 'respond') answer(state, {});
      declareBlocks(state, 1, [{ blocker: b.id, attacker: a.id }]);
      expect(state.pending?.kind).toBe('respond');
      cast(state, 0, other.id);
      answer(state, { targets: [C(b.id)] });
      expect(state.players[1].life).toBe(life);
    }
  });
  it('702.4b: double strike hits twice', () => {
    const state = game('dummy');
    const a = put(state, creature('Duelist', '3/3', 'Double strike'));
    swing(state, [a.id]);
    expect(state.players[1].life).toBe(34);
  });
  it('514.2: damage and until-end-of-turn effects wear off', () => {
    const state = game('dummy');
    const a = put(state, creature('Ox', '2/5'));
    a.damage = 3;
    a.tempPower = 4;
    state.version++;
    const t = state.turn;
    for (let i = 0; i < 40 && state.turn === t; i++) autoAct(state);
    expect([a.damage, statsOf(state, a).power]).toEqual([0, 2]);
  });
});

it('800.4a: when a player leaves, their cards go and borrowed ones return', () => {
  const state = game('human', 'pod');
  const mine = put(state, bear);
  const theirs = put(state, bear, 1);
  changeByHand(state, { change: 'control', id: mine.id, player: 1 });
  changeByHand(state, { change: 'control', id: theirs.id, player: 0 });
  loseGame(state, state.players[1], 'test');
  expect([mine.zone, mine.controller]).toEqual(['battlefield', 0]);
  expect(theirs.zone).toBe('gone');
  expect(state.players[0].battlefield).toEqual([mine.id]);
});
it('603.3b: your own triggers go on the stack first when it is your turn', () => {
  const state = game();
  const t = (n: string) => card(n, 'Enchantment', { text: 'Whenever a creature dies, you gain 1 life.' });
  put(state, t('Mine'));
  put(state, t('Theirs'), 1);
  const b = put(state, bear);
  const n = state.log.length;
  changeByHand(state, { change: 'destroy', id: b.id });
  expect(
    state.log
      .slice(n)
      .filter((line) => /gains 1 life/.test(line.text))
      .map((line) => line.player),
  ).toEqual([1, 0]);
});
void [createCard, mountain, waiting, settle];
