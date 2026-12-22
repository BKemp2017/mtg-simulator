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
  manual,
  move,
  next,
  tapMana,
} from '../src/engine/game.ts';
import { getDef } from '../src/engine/cards.ts';
import { stats } from '../src/engine/state.ts';
import { bear, card, cmd, game, hand, island, lands, plains, put, swing } from './helpers.ts';

const spell = (text: string, type = 'Sorcery') => card('Test Spell', type, { cost: '{R}', text });
const run = (text: string, pre?: (g: ReturnType<typeof game>) => void) => {
  const g = game('dummy');
  lands(g, 1);
  pre?.(g);
  cast(g, 0, hand(g, spell(text)).id);
  return g;
};
describe('life', () => {
  it('gains and losses from spells', () => {
    expect(run('You gain 5 life.').players[0].life).toBe(45);
    expect(run('Each opponent loses 3 life and you gain 3 life.').players.map((p) => p.life)).toEqual([
      43, 37,
    ]);
  });
  it('combat damage and lifelink', () => {
    const g = game('dummy');
    const a = put(g, card('Vamp', 'Creature — Vampire', { pt: '3/3', text: 'Lifelink' }));
    swing(g, [a.id]);
    expect(g.players.map((p) => p.life)).toEqual([43, 37]);
  });
  it('commander damage, separately from life', () => {
    const g = game('dummy');
    const id = g.players[0].command[0];
    move(g, id, 'battlefield', { ctrl: 0 });
    g.cards[id].sick = false;
    swing(g, [id]);
    const p = stats(g, g.cards[id]).p;
    expect(g.players[1].cmdDmg[id]).toBe(p);
    expect(g.players[1].life).toBe(40 - p);
  });
  it('21 commander damage wins', () => {
    const g = game('dummy');
    const id = g.players[0].command[0];
    move(g, id, 'battlefield', { ctrl: 0 });
    g.cards[id].sick = false;
    g.players[1].cmdDmg[id] = 20;
    swing(g, [id]);
    expect(g.players[1].lost).toBe(true);
  });
});
describe('tokens', () => {
  it('makes Treasures, spends them for mana, and removes them', () => {
    const g = run('Create two Treasure tokens.');
    const T = () => g.players[0].battlefield.filter((i) => g.cards[i].token);
    expect(T()).toHaveLength(2);
    const r = cast(g, 0, hand(g, card('Two Drop', 'Creature — Elf', { cost: '{1}{G}', pt: '2/2' })).id);
    expect(r.ok).toBe(true);
    expect(T()).toHaveLength(0);
  });
  it('makes creature tokens with the right size', () => {
    const g = run('Create three 1/1 red Goblin creature tokens.');
    const t = g.players[0].battlefield.map((i) => g.cards[i]).filter((c) => c.token);
    expect(t).toHaveLength(3);
    expect(stats(g, t[0])).toMatchObject({ p: 1, t: 1 });
  });
});
describe('counters', () => {
  it('+1/+1 counters change power and toughness', () => {
    const g = game();
    lands(g, 1);
    const b = put(g, bear);
    cast(g, 0, hand(g, spell('Put two +1/+1 counters on target creature.')).id);
    answer(g, { targets: [{ t: 'card', id: b.id }] });
    expect(b.counters['+1/+1']).toBe(2);
    expect(stats(g, b)).toMatchObject({ p: 4, t: 4 });
  });
  it('counters are gone once the card leaves', () => {
    const g = game();
    const b = put(g, bear);
    b.counters['+1/+1'] = 2;
    manual(g, { m: 'move', id: b.id, to: 'hand' });
    expect(b.counters).toEqual({});
  });
  it('loyalty goes up, down, and drops with damage', () => {
    const g = game('human');
    const w = put(
      g,
      card('Walker', 'Planeswalker — Test', {
        loyalty: '4',
        text: '+1: You gain 1 life.\n-2: You gain 2 life.',
      }),
    );
    activate(g, 0, w.id, 0);
    expect(w.counters.loyalty).toBe(5);
    expect(activate(g, 0, w.id, 1).ok).toBe(false);
    const a = put(g, bear, 1);
    g.active = 1;
    g.phase = 'main1';
    next(g);
    declareAttack(g, [{ id: a.id, def: { t: 'card', id: w.id } }]);
    declareBlocks(g, 0, []);
    expect(w.counters.loyalty).toBe(3);
  });
  it('commander tax climbs by two each cast', () => {
    const g = game('dummy');
    lands(g, 12);
    lands(g, 4, plains);
    lands(g, 4, island);
    const id = g.players[0].command[0];
    const used = () => g.players[0].battlefield.filter((i) => g.cards[i].tapped).length;
    expect(cast(g, 0, id).ok).toBe(true);
    const first = used();
    manual(g, { m: 'destroy', id });
    if (g.pending) answer(g, { yes: true });
    cast(g, 0, id);
    expect(used() - first).toBe(first + 2);
  });
  it('a short card name inside another word is left alone', () => {
    const g = game('dummy');
    const a = put(g, card('Tox', 'Creature — Rat', { pt: '1/1', text: 'Toxic 2' }));
    swing(g, [a.id]);
    expect(g.players[1].counters.poison).toBe(2);
  });
});
describe('costs that eat your own permanents', () => {
  it('"sacrifice another creature" needs another creature, and takes it', () => {
    const g = game('dummy');
    const a = put(
      g,
      card('Eater', 'Creature — Imp', { pt: '1/1', text: 'Sacrifice another creature: You gain 2 life.' }),
    );
    expect(canActivate(g, 0, a.id, 0).ok).toBe(false);
    const b = put(g, bear),
      c = put(g, bear);
    expect(activate(g, 0, a.id, 0).ok).toBe(true);
    expect(g.pending).toMatchObject({ min: 1, max: 1 });
    expect(g.pending!.options).toHaveLength(2);
    answer(g, { targets: [{ t: 'card', id: b.id }] });
    expect([b.zone, c.zone, a.zone, g.players[0].life]).toEqual([
      'graveyard',
      'battlefield',
      'battlefield',
      42,
    ]);
  });
  it('mana from a sacrifice asks what to give up first', () => {
    const g = game('dummy');
    const altar = put(
      g,
      card('Altar', 'Artifact', { text: 'Sacrifice a creature: Add one mana of any color.' }),
    );
    tapMana(g, altar.id, 0, 'R');
    expect(g.players[0].pool.R).toBe(0);
    const b = put(g, bear);
    tapMana(g, altar.id, 0, 'R');
    expect(g.pending?.op).toBe('manaCost');
    expect(g.players[0].pool.R).toBe(0);
    answer(g, { targets: [{ t: 'card', id: b.id }] });
    expect([b.zone, g.players[0].pool.R]).toEqual(['graveyard', 1]);
  });
  it('"activate only if" switches a land on and off', () => {
    const g = game('dummy');
    put(
      g,
      card('Temple', 'Land', { text: '{T}: Add {C}{C}. Activate only if you control five or more lands.' }),
    );
    const x = hand(g, card('Two', 'Artifact', { cost: '{2}' }));
    expect(canCast(g, 0, x.id).ok).toBe(false);
    lands(g, 3);
    const temple = g.players[0].battlefield[0];
    const rest = () => {
      for (const i of g.players[0].battlefield) g.cards[i].tapped = i !== temple;
      g.v++;
    };
    rest();
    expect(canCast(g, 0, x.id).ok).toBe(false);
    lands(g, 1);
    rest();
    g.v++;
    expect(canCast(g, 0, x.id).ok).toBe(true);
  });
  it('702.177: exhaust works once while it stays in play', () => {
    const g = game('dummy');
    const a = put(
      g,
      card('Racer', 'Creature — Goat', {
        pt: '1/1',
        text: 'Exhaust — Pay 1 life: Put a +1/+1 counter on Racer.',
      }),
    );
    expect(activate(g, 0, a.id, 0).ok).toBe(true);
    a.used = [];
    expect(activate(g, 0, a.id, 0).ok).toBe(false);
    manual(g, { m: 'move', id: a.id, to: 'hand' });
    manual(g, { m: 'move', id: a.id, to: 'battlefield' });
    expect(canActivate(g, 0, a.id, 0).ok).toBe(true);
  });
  it('you can only take "if you do" when you did', () => {
    const g = game('dummy');
    lands(g, 1);
    const s = hand(g, spell('You may sacrifice an artifact. If you do, you gain 9 life.'));
    cast(g, 0, s.id);
    expect(g.pending).toBeNull();
    expect(g.players[0].life).toBe(40);
  });
});

describe('text it is not sure about is left to you, not guessed', () => {
  const read = (text = '', type = 'Sorcery') => {
    const s = getDef(card('Odd Card', type, { cost: '{1}', text })).faces[0].script;
    return s.unread.length > 0 || JSON.stringify(s).includes('"manual"');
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
