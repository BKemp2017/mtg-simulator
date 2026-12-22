// Each test names the Comprehensive Rules paragraph it checks (November 6, 2026 edition).
import { describe, expect, it } from 'vitest';
import {
  answer,
  cast,
  declareAttack,
  declareBlocks,
  lose,
  make,
  manual,
  move,
  next,
  playLand,
  pump,
  tapMana,
  activate,
  newGame,
  waiting,
} from '../src/engine/game.ts';
import { autoAct } from '../src/engine/ai.ts';
import { stats } from '../src/engine/state.ts';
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

const C = (id: number) => ({ t: 'card' as const, id });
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
    const g = start('duel');
    answer(g, { yes: false });
    answer(g, { yes: true });
    expect(g.pending).toMatchObject({ kind: 'bottom', min: 1 });
  });
  it('103.5c: in multiplayer the first one is free, the second is not', () => {
    const g = start('pod');
    answer(g, { yes: false });
    answer(g, { yes: true });
    expect(g.pending).toMatchObject({ kind: 'mulligan', player: 1 });
    answer(g, { yes: false });
    answer(g, { yes: false });
    answer(g, { yes: true });
    expect(g.pending).toMatchObject({ kind: 'bottom', min: 1 });
  });
  it('103.8: only a two-player game skips the first draw', () => {
    for (const [m, n] of [
      ['duel', 7],
      ['pod', 8],
    ] as const) {
      const g = start(m);
      answer(g, { yes: true });
      answer(g, { yes: true });
      expect(g.players[0].hand).toHaveLength(n);
    }
  });
});

describe('commander', () => {
  it('903.9a: the owner may leave it in the graveyard', () => {
    const g = game();
    const id = g.players[0].command[0];
    move(g, id, 'battlefield', { ctrl: 0 });
    g.cards[id].dmg = 9;
    pump(g);
    expect(g.pending?.op).toBe('cz');
    answer(g, { yes: false });
    expect(g.cards[id].zone).toBe('graveyard');
    expect(g.pending).toBeNull();
  });
  it('903.9b: also offered when it would go to hand', () => {
    const g = game();
    const id = g.players[0].command[0];
    move(g, id, 'battlefield', { ctrl: 0 });
    manual(g, { m: 'move', id, to: 'hand' });
    expect(g.pending?.op).toBe('cz');
    answer(g, { yes: true });
    expect(g.cards[id].zone).toBe('command');
  });
  it('its death still triggers dies abilities', () => {
    const g = game('dummy');
    put(
      g,
      card('Mourner', 'Enchantment', { text: 'Whenever a creature you control dies, you gain 1 life.' }),
    );
    const id = g.players[0].command[0];
    move(g, id, 'battlefield', { ctrl: 0 });
    g.cards[id].dmg = 9;
    pump(g);
    while (g.pending) answer(g, { yes: true });
    expect(g.players[0].life).toBe(41);
  });
  it('903.10a counts combat damage only', () => {
    const g = game('dummy');
    const id = g.players[0].command[0];
    move(g, id, 'battlefield', { ctrl: 0 });
    manual(g, { m: 'damage', id, n: 1 });
    expect(g.players[1].cmdDmg).toEqual({});
  });
});

describe('state-based actions', () => {
  it('704.5c: ten poison counters lose the game', () => {
    const g = game('dummy');
    const a = put(g, creature('Blight', '10/10', 'Infect'));
    swing(g, [a.id]);
    expect(g.players[1].life).toBe(40);
    expect(g.players[1].why).toBe('ten poison counters');
  });
  it('702.164c: toxic adds poison on top of damage', () => {
    const g = game('dummy');
    const a = put(g, creature('Tox', '2/2', 'Toxic 3'));
    swing(g, [a.id]);
    expect([g.players[1].life, g.players[1].counters.poison]).toEqual([38, 3]);
  });
  it('702.90c: infect shrinks creatures with -1/-1 counters', () => {
    const g = game('human');
    const a = put(g, creature('Blight', '1/1', 'Infect'));
    const b = put(g, creature('Wall', '0/4'), 1);
    swing(g, [a.id]);
    declareBlocks(g, 1, [{ blocker: b.id, attacker: a.id }]);
    expect(b.counters['-1/-1']).toBe(1);
    expect(stats(g, b).t).toBe(3);
  });
  it('704.5q: +1/+1 and -1/-1 counters cancel out', () => {
    const g = game();
    const b = put(g, bear);
    b.counters = { '+1/+1': 3, '-1/-1': 1 };
    g.v++;
    pump(g);
    expect([b.counters['+1/+1'], b.counters['-1/-1']]).toEqual([2, 0]);
  });
  it('704.5b: drawing from an empty library loses', () => {
    const g = game('human');
    g.players[0].library = [];
    manual(g, { m: 'draw', p: 0, n: 1 });
    expect(g.players[0].lost).toBe(true);
  });
  it('704.5m: an Aura goes away with its creature', () => {
    const g = game();
    lands(g, 1, plains);
    const b = put(g, bear);
    const a = hand(
      g,
      card('Halo', 'Enchantment — Aura', {
        cost: '{W}',
        text: 'Enchant creature\nEnchanted creature gets +1/+1.',
      }),
    );
    cast(g, 0, a.id);
    answer(g, { targets: [C(b.id)] });
    expect(stats(g, b).p).toBe(3);
    manual(g, { m: 'destroy', id: b.id });
    expect(a.zone).toBe('graveyard');
  });
  it('704.5i: a planeswalker with no loyalty dies', () => {
    const g = game();
    const w = put(
      g,
      card('Walker', 'Planeswalker — Test', { loyalty: '2', text: '+1: You gain 1 life.\n-2: Draw a card.' }),
    );
    activate(g, 0, w.id, 1);
    expect(w.zone).toBe('graveyard');
    expect(g.players[0].hand).toHaveLength(1);
  });
  it('702.2b: deathtouch kills even through -1/-1 counters', () => {
    const g = game('human');
    const a = put(g, creature('Rot', '1/1', 'Infect, deathtouch'));
    const b = put(g, creature('Giant', '8/8'), 1);
    swing(g, [a.id]);
    declareBlocks(g, 1, [{ blocker: b.id, attacker: a.id }]);
    expect(b.zone).toBe('graveyard');
  });
});

describe('counters', () => {
  it('122.1c: a shield counter stops destruction once', () => {
    const g = game();
    const b = put(g, bear);
    b.counters.shield = 1;
    lands(g, 2);
    const kill = () => {
      const k = hand(g, card('Kill', 'Instant', { cost: '{R}', text: 'Destroy target creature.' }));
      cast(g, 0, k.id);
      answer(g, { targets: [C(b.id)] });
    };
    kill();
    expect(b.zone).toBe('battlefield');
    kill();
    expect(b.zone).toBe('graveyard');
  });
  it('122.1h: a finality counter exiles instead', () => {
    const g = game();
    const b = put(g, bear);
    b.counters.finality = 1;
    manual(g, { m: 'destroy', id: b.id });
    expect(b.zone).toBe('exile');
  });
  it('122.1b: a flying counter grants flying', () => {
    const g = game();
    const b = put(g, bear);
    manual(g, { m: 'counter', id: b.id, kind: 'flying', n: 1 });
    expect(stats(g, b).kw.has('flying')).toBe(true);
  });
  it('proliferate adds to every kind you want', () => {
    const g = game();
    lands(g, 1, island);
    const b = put(g, bear);
    b.counters['+1/+1'] = 1;
    g.players[1].counters.poison = 1;
    g.players[0].counters.energy = 2;
    const s = hand(g, card('Prolif', 'Sorcery', { cost: '{U}', text: 'Proliferate.' }));
    cast(g, 0, s.id);
    expect([b.counters['+1/+1'], g.players[1].counters.poison, g.players[0].counters.energy]).toEqual([
      2, 2, 3,
    ]);
  });
  it('energy and experience are kept per player', () => {
    const g = game();
    lands(g, 1);
    const s = hand(
      g,
      card('Charge', 'Sorcery', {
        cost: '{R}',
        text: 'You get {E}{E}{E} and you get an experience counter.',
      }),
    );
    cast(g, 0, s.id);
    expect(g.players[0].counters).toEqual({ energy: 3, experience: 1 });
  });
});

describe('spells and permanents', () => {
  it('608.2b: a target that gains hexproof is illegal on resolution', () => {
    const g = game('human');
    lands(g, 1);
    lands(g, 1, plains, 1);
    const b = put(g, bear, 1);
    const z = hand(
      g,
      card('Zap', 'Instant', { cost: '{R}', text: 'Zap deals 5 damage to target creature.' }),
    );
    const p = hand(
      g,
      card('Ward Off', 'Instant', { cost: '{W}', text: 'Target creature gains hexproof until end of turn.' }),
      1,
    );
    cast(g, 0, z.id);
    answer(g, { targets: [C(b.id)] });
    expect(g.pending?.kind).toBe('respond');
    cast(g, 1, p.id);
    answer(g, { targets: [C(b.id)] });
    if (g.pending) answer(g, {});
    expect(b.zone).toBe('battlefield');
    expect(z.zone).toBe('graveyard');
  });
  it('shock lands ask before charging life', () => {
    const g = game();
    const s = () =>
      hand(
        g,
        card('Shock', 'Land — Mountain', {
          text: "({T}: Add {R}.)\nAs Shock enters, you may pay 2 life. If you don't, it enters tapped.",
        }),
      );
    const a = s();
    playLand(g, 0, a.id);
    expect(g.pending?.op).toBe('shock');
    answer(g, { yes: true });
    expect([a.tapped, g.players[0].life]).toEqual([false, 38]);
    g.players[0].lands = 0;
    const b = s();
    playLand(g, 0, b.id);
    answer(g, { yes: false });
    expect([b.tapped, g.players[0].life]).toEqual([true, 38]);
  });
  it('111 and 701.21: sacrificing a Treasure for mana is a sacrifice', () => {
    const g = game();
    put(g, card('Collector', 'Enchantment', { text: 'Whenever you sacrifice a Treasure, you gain 1 life.' }));
    manual(g, {
      m: 'token',
      p: 0,
      tok: {
        name: 'Treasure',
        colors: [],
        types: ['Artifact'],
        subs: ['Treasure'],
        kw: [],
        text: TOKEN_TEXT.Treasure,
      },
    });
    const t = g.players[0].battlefield.at(-1)!;
    tapMana(g, t, 0, 'R');
    pump(g);
    expect([g.players[0].pool.R, g.players[0].life, g.cards[t].zone]).toEqual([1, 41, 'gone']);
  });
  it('702.21a: ward makes targeting cost more or fail', () => {
    const g = game();
    lands(g, 1);
    const b = put(g, creature('Warded', '2/2', 'Ward {2}'), 1);
    const z = hand(
      g,
      card('Zap', 'Instant', { cost: '{R}', text: 'Zap deals 5 damage to target creature.' }),
    );
    cast(g, 0, z.id);
    answer(g, { targets: [C(b.id)] });
    expect(b.zone).toBe('battlefield');
  });
  it('302.6: a creature that just arrived cannot tap for an ability', () => {
    const g = game();
    const a = put(g, creature('Tapper', '1/1', '{T}: You gain 1 life.'), 0, true);
    expect(activate(g, 0, a.id, 0).ok).toBe(false);
    a.sick = false;
    expect(activate(g, 0, a.id, 0).ok).toBe(true);
  });
  it('702.16b and e: protection stops targeting and damage', () => {
    const g = game('human');
    lands(g, 1);
    const b = put(g, creature('Knight', '2/2', 'Protection from red'), 1);
    const z = hand(
      g,
      card('Zap', 'Instant', { cost: '{R}', text: 'Zap deals 5 damage to target creature.' }),
    );
    expect(cast(g, 0, z.id).ok).toBe(false);
    const r = put(g, bear);
    swing(g, [r.id]);
    if (g.pending?.kind === 'respond') answer(g, {});
    declareBlocks(g, 1, [{ blocker: b.id, attacker: r.id }]);
    if (g.pending) answer(g, {});
    expect(b.dmg).toBe(0);
    expect(r.zone).toBe('graveyard');
  });
});

describe('combat', () => {
  it('508.1b: a planeswalker can be attacked', () => {
    const g = game('human');
    const w = put(g, card('Walker', 'Planeswalker — Test', { loyalty: '4' }), 1);
    const a = put(g, bear);
    next(g);
    declareAttack(g, [{ id: a.id, def: C(w.id) }]);
    expect([w.counters.loyalty, g.players[1].life]).toEqual([2, 40]);
  });
  it('508.1d: a creature that must attack does', () => {
    const g = game('dummy');
    const a = put(g, creature('Rager', '3/3', 'Rager attacks each combat if able.'));
    next(g);
    declareAttack(g, []);
    expect([a.tapped, g.players[1].life]).toEqual([true, 37]);
  });
  it('510.1c: a blocked attacker deals nothing if its blocker is gone, unless it tramples', () => {
    for (const [text, life] of [
      ['', 40],
      ['Trample', 37],
    ] as const) {
      const g = game('human');
      lands(g, 1);
      const a = put(g, creature('Ogre', '3/3', text));
      const b = put(g, bear, 1);
      const z = hand(g, card('Kill', 'Instant', { cost: '{R}', text: 'Destroy target creature.' }));
      swing(g, [a.id]);
      if (g.pending?.kind === 'respond') answer(g, {});
      declareBlocks(g, 1, [{ blocker: b.id, attacker: a.id }]);
      expect(g.pending?.kind).toBe('respond');
      cast(g, 0, z.id);
      answer(g, { targets: [C(b.id)] });
      expect(g.players[1].life).toBe(life);
    }
  });
  it('702.4b: double strike hits twice', () => {
    const g = game('dummy');
    const a = put(g, creature('Duelist', '3/3', 'Double strike'));
    swing(g, [a.id]);
    expect(g.players[1].life).toBe(34);
  });
  it('514.2: damage and until-end-of-turn effects wear off', () => {
    const g = game('dummy');
    const a = put(g, creature('Ox', '2/5'));
    a.dmg = 3;
    a.tp = 4;
    g.v++;
    const t = g.turn;
    for (let i = 0; i < 40 && g.turn === t; i++) autoAct(g);
    expect([a.dmg, stats(g, a).p]).toEqual([0, 2]);
  });
});

it('800.4a: when a player leaves, their cards go and borrowed ones return', () => {
  const g = game('human', 'pod');
  const mine = put(g, bear);
  const theirs = put(g, bear, 1);
  manual(g, { m: 'control', id: mine.id, p: 1 });
  manual(g, { m: 'control', id: theirs.id, p: 0 });
  lose(g, g.players[1], 'test');
  expect([mine.zone, mine.ctrl]).toEqual(['battlefield', 0]);
  expect(theirs.zone).toBe('gone');
  expect(g.players[0].battlefield).toEqual([mine.id]);
});
it('603.3b: your own triggers go on the stack first when it is your turn', () => {
  const g = game();
  const t = (n: string) => card(n, 'Enchantment', { text: 'Whenever a creature dies, you gain 1 life.' });
  put(g, t('Mine'));
  put(g, t('Theirs'), 1);
  const b = put(g, bear);
  const n = g.log.length;
  manual(g, { m: 'destroy', id: b.id });
  expect(
    g.log
      .slice(n)
      .filter((l) => /gains 1 life/.test(l.text))
      .map((l) => l.p),
  ).toEqual([1, 0]);
});
void [make, mountain, waiting, settle];
