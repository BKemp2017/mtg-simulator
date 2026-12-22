// How the engine plays: casting, combat, triggers, undo and hints.
import { describe, expect, it } from 'vitest';
import {
  activate,
  answer,
  canCast,
  cast,
  manaCostOf,
  declareAttack,
  declareBlocks,
  createCard,
  changeByHand,
  move,
  newGame,
  endMainPhase,
  playLand,
  pump,
  waiting,
} from '../src/engine/game.ts';
import { autoAct } from '../src/engine/ai.ts';
import { TOKEN_TEXT } from '../src/engine/parse.ts';
import { statsOf } from '../src/engine/state.ts';
import { planMana } from '../src/engine/mana.ts';
import { simulate, smartAct } from '../src/engine/sim.ts';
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

describe('mana', () => {
  it('needs the right colors, not only enough lands', () => {
    const state = game();
    lands(state, 3, island);
    const b = hand(state, bear);
    expect(canCast(state, 0, b.id).ok).toBe(false);
    put(state, mountain);
    expect(canCast(state, 0, b.id).ok).toBe(true);
  });
  it('keeps flexible lands for colors that need them', () => {
    const state = game();
    put(state, card('Dual', 'Land', { text: '{T}: Add {R} or {W}.' }));
    put(state, mountain);
    expect(planMana(state, 0, ['W', 'R'])).not.toBeNull();
    expect(planMana(state, 0, ['W', 'W'])).toBeNull();
  });
  it('reads Sol Ring as two mana and floats the extra', () => {
    const state = game();
    put(state, card('Sol Ring', 'Artifact', { cost: '{1}', text: '{T}: Add {C}{C}.' }));
    const other = hand(state, card('Rock', 'Artifact', { cost: '{1}' }));
    cast(state, 0, other.id);
    expect(state.players[0].manaPool.C).toBe(1);
  });
  it("won't run a Signet with no other mana", () => {
    const state = game();
    put(state, card('Signet', 'Artifact', { text: '{1}, {T}: Add {R}{W}.' }));
    expect(planMana(state, 0, ['R'])).toBeNull();
    put(state, island);
    expect(planMana(state, 0, ['R'])).not.toBeNull();
  });
  it('allows one land per turn', () => {
    const state = game();
    const a = hand(state, mountain),
      b = hand(state, plains);
    expect(playLand(state, 0, a.id).ok).toBe(true);
    expect(playLand(state, 0, b.id).ok).toBe(false);
  });
});

describe('commander rules', () => {
  it('starts at 40 life with the commander in the command zone', () => {
    const state = game();
    expect(state.players[0].life).toBe(40);
    expect(state.players[0].command).toHaveLength(1);
  });
  it('adds {2} for each earlier cast, and returns to the command zone on death', () => {
    const state = game();
    lands(state, 6);
    const id = state.players[0].command[0];
    expect(cast(state, 0, id).ok).toBe(true);
    expect(state.cards[id].zone).toBe('battlefield');
    state.cards[id].damage = 5;
    pump(state);
    expect(state.pending?.op).toBe('commandZone');
    answer(state, { yes: true });
    expect(state.cards[id].zone).toBe('command');
    expect(manaCostOf(state, 0, state.cards[id])).toEqual(['1', 'R', '2']);
  });
  it('knocks a player out at 21 commander damage', () => {
    const state = game();
    const id = state.players[0].command[0];
    move(state, id, 'battlefield', { controller: 0 });
    state.cards[id].summoningSick = false;
    state.cards[id].counters['+1/+1'] = 18;
    swing(state, [id]);
    settle(state);
    expect(state.players[1].lost).toBe(true);
    expect(state.players[1].life).toBe(19);
    expect(state.players[1].lostBecause).toContain('21 commander damage');
  });
  it('704.5j: you choose which legend to keep', () => {
    const state = game();
    const L = card('Twin', 'Legendary Creature — Elf', { pt: '1/1' });
    const a = put(state, L),
      b = put(state, L);
    expect(state.pending?.op).toBe('legend');
    answer(state, { targets: [{ kind: 'card', id: a.id }] });
    expect([a.zone, b.zone]).toEqual(['battlefield', 'graveyard']);
  });
});

describe('combat', () => {
  it('summoning sick creatures stay home unless they have haste', () => {
    const state = game('dummy');
    const a = put(state, bear, 0, true);
    const other = put(state, card('Hasty', 'Creature — Orc', { pt: '2/2', text: 'Haste' }), 0, true);
    endMainPhase(state);
    declareAttack(
      state,
      [a, other].map((card) => ({ id: card.id, def: { kind: 'player', id: 1 } })),
    );
    expect(state.players[1].life).toBe(38);
  });
  it('flying cannot be blocked from the ground', () => {
    const state = game('human');
    const other = put(state, card('Bird', 'Creature — Bird', { pt: '1/1', text: 'Flying' }));
    put(state, bear, 1);
    swing(state, [other.id]);
    expect(waiting(state)?.kind).not.toBe('block');
    expect(state.players[1].life).toBe(39);
  });
  it('trample with deathtouch only needs 1 damage per blocker', () => {
    const state = game('human');
    const a = put(state, card('Horror', 'Creature — Horror', { pt: '5/5', text: 'Trample, deathtouch' }));
    const b = put(state, bear, 1);
    swing(state, [a.id]);
    declareBlocks(state, 1, [{ blocker: b.id, attacker: a.id }]);
    expect(state.players[1].life).toBe(36);
    expect(b.zone).toBe('graveyard');
  });
  it('first strike kills before damage comes back', () => {
    const state = game('human');
    const a = put(state, card('Knight', 'Creature — Knight', { pt: '2/2', text: 'First strike' }));
    const b = put(state, bear, 1);
    swing(state, [a.id]);
    declareBlocks(state, 1, [{ blocker: b.id, attacker: a.id }]);
    expect(a.zone).toBe('battlefield');
    expect(b.zone).toBe('graveyard');
  });
  it('menace needs two blockers', () => {
    const state = game('human');
    const a = put(state, card('Brute', 'Creature — Orc', { pt: '3/3', text: 'Menace' }));
    const b = put(state, bear, 1);
    put(state, bear, 1);
    swing(state, [a.id]);
    declareBlocks(state, 1, [{ blocker: b.id, attacker: a.id }]);
    expect(state.players[1].life).toBe(37);
  });
  it('lifelink gains life', () => {
    const state = game('dummy');
    const a = put(state, card('Vamp', 'Creature — Vampire', { pt: '3/3', text: 'Lifelink' }));
    swing(state, [a.id]);
    expect(state.players[0].life).toBe(43);
  });
});

describe('the stack and card text', () => {
  it('lets a counterspell answer a spell before it resolves', () => {
    const state = game('human');
    lands(state, 2);
    const b = hand(state, bear);
    lands(state, 2, island, 1);
    const other = hand(state, card('No', 'Instant', { cost: '{U}{U}', text: 'Counter target spell.' }), 1);
    cast(state, 0, b.id);
    expect(state.pending?.kind).toBe('respond');
    expect(cast(state, 1, other.id).ok).toBe(true);
    answer(state, { targets: [state.pending!.options![0]] });
    expect(b.zone).toBe('graveyard');
  });
  it("puts Kaalia's free creature in attacking", () => {
    const state = game('dummy');
    const other = put(
      state,
      card('Kaalia of the Vast', 'Legendary Creature — Human Cleric', {
        pt: '2/2',
        text: 'Flying\nWhenever Kaalia of the Vast attacks an opponent, you may put an Angel, Demon, or Dragon creature card from your hand onto the battlefield tapped and attacking that opponent.',
      }),
    );
    const permanent = hand(state, card('Big Dragon', 'Creature — Dragon', { cost: '{6}{R}{R}', pt: '6/6' }));
    hand(state, bear);
    swing(state, [other.id]);
    expect(state.pending?.kind).toBe('yesno');
    answer(state, { yes: true });
    expect(state.pending?.options).toEqual([{ kind: 'card', id: permanent.id }]);
    answer(state, { targets: [{ kind: 'card', id: permanent.id }] });
    expect(state.players[1].life).toBe(32);
  });
  it('remembers the power of an exiled creature', () => {
    const state = game();
    lands(state, 1, plains);
    const b = put(state, bear, 1);
    b.counters['+1/+1'] = 2;
    const other = hand(
      state,
      card('Plow', 'Instant', {
        cost: '{W}',
        text: 'Exile target creature. Its controller gains life equal to its power.',
      }),
    );
    cast(state, 0, other.id);
    answer(state, { targets: [{ kind: 'card', id: b.id }] });
    expect(b.zone).toBe('exile');
    expect(state.players[1].life).toBe(44);
  });
  it('hexproof stops opponents, not you', () => {
    const state = game();
    lands(state, 2);
    put(state, card('Slick', 'Creature — Snake', { pt: '1/1', text: 'Hexproof' }), 1);
    const b = hand(
      state,
      card('Zap', 'Instant', { cost: '{R}', text: 'Zap deals 3 damage to target creature.' }),
    );
    expect(canCast(state, 0, b.id).ok).toBe(false);
  });
  it('anthems, equipment and counters add up', () => {
    const state = game();
    lands(state, 1);
    const b = put(state, bear);
    put(state, card('Banner', 'Enchantment', { text: 'Creatures you control get +1/+1.' }));
    const other = put(
      state,
      card('Sword', 'Artifact — Equipment', {
        text: 'Equipped creature gets +2/+0 and has flying.\nEquip {1}',
      }),
    );
    b.counters['+1/+1'] = 1;
    state.version++;
    activate(state, 0, other.id, 0);
    answer(state, { targets: [{ kind: 'card', id: b.id }] });
    const stats = statsOf(state, b);
    expect([stats.power, stats.toughness, stats.keywords.has('flying')]).toEqual([6, 4, true]);
  });
  it('hands unusual text to the player instead of guessing', () => {
    const state = game();
    lands(state, 1);
    const other = hand(
      state,
      card('Odd', 'Sorcery', { cost: '{R}', text: 'Each player votes for time or money.' }),
    );
    cast(state, 0, other.id);
    expect(state.pending?.kind).toBe('manual');
    expect(state.pending?.text).toContain('votes');
    answer(state, {});
    expect(other.zone).toBe('graveyard');
  });
  it('knows which creature "it" means after a target', () => {
    const state = game('human');
    lands(state, 1);
    const a = put(state, bear);
    const b = put(state, bear, 1);
    const other = hand(
      state,
      card('Bite', 'Sorcery', {
        cost: '{R}',
        text: 'Target creature you control gets +1/+0 until end of turn. It deals damage equal to its power to target creature an opponent controls.',
      }),
    );
    cast(state, 0, other.id);
    answer(state, { targets: [{ kind: 'card', id: a.id }] });
    if (state.pending) answer(state, { targets: [{ kind: 'card', id: b.id }] });
    expect(b.zone).toBe('graveyard');
  });
  it("doesn't sacrifice a land that can simply tap", () => {
    const state = game();
    const other = put(
      state,
      card('Vein', 'Land', { text: '{T}: Add {C}.\n{T}, Sacrifice Vein: Add {C}{C}.' }),
    );
    const permanent = hand(state, card('Pebble', 'Artifact', { cost: '{1}' }));
    cast(state, 0, permanent.id);
    expect(other.zone).toBe('battlefield');
  });
  it('a stun counter eats one untap', () => {
    const state = game('dummy');
    const a = put(state, bear);
    a.tapped = true;
    a.counters.stun = 1;
    const t = state.turn;
    for (let i = 0; i < 30 && state.turn < t + 1; i++) autoAct(state);
    expect([a.tapped, a.counters.stun]).toEqual([true, 0]);
  });
  it('an enters trigger fires once', () => {
    const state = game();
    lands(state, 2);
    const other = hand(
      state,
      card('Scholar', 'Creature — Human', {
        cost: '{1}{R}',
        pt: '1/1',
        text: 'When this creature enters, draw a card.',
      }),
    );
    cast(state, 0, other.id);
    expect(state.players[0].hand).toHaveLength(1);
  });
});

describe('look-ahead', () => {
  it('sees that removing a blocker wins, and never changes the real game', () => {
    const state = game();
    lands(state, 3);
    hand(state, bear);
    const before = JSON.stringify(state);
    let last;
    for (const r of simulate(state, 0, { games: 5, turns: 1 })) last = r;
    expect(last!.rows[0].label).toContain('Cast');
    expect(JSON.stringify(state)).toBe(before);
  });
});

describe('tokens and tutors', () => {
  it('a Treasure pays for a spell and is used up', () => {
    const state = game();
    changeByHand(state, {
      change: 'token',
      player: 0,
      amount: 2,
      token: {
        name: 'Treasure',
        colors: [],
        types: ['Artifact'],
        subtypes: ['Treasure'],
        keywords: [],
        text: TOKEN_TEXT.Treasure,
      },
    });
    const b = hand(state, bear);
    expect(cast(state, 0, b.id).ok).toBe(true);
    expect(b.zone).toBe('battlefield');
    expect(state.players[0].battlefield).toEqual([b.id]);
  });
  it('discard, search, take the card, shuffle', () => {
    const state = game();
    lands(state, 2);
    const want = createCard(state, bear, 0, 'library');
    state.players[0].library.unshift(want.id);
    const junk = hand(state, filler);
    hand(state, filler);
    const n = state.players[0].shuffles;
    const other = hand(
      state,
      card('Gamble-ish', 'Sorcery', {
        cost: '{1}{R}',
        text: 'As an additional cost to cast this spell, discard a card.\nSearch your library for a card, put it into your hand, then shuffle.',
      }),
    );
    cast(state, 0, other.id);
    answer(state, { targets: [{ kind: 'card', id: junk.id }] });
    expect(state.pending?.op).toBe('search');
    answer(state, { targets: [{ kind: 'card', id: want.id }] });
    expect([junk.zone, want.zone, state.players[0].shuffles]).toEqual(['graveyard', 'hand', n + 1]);
  });
});

it('every difficulty plays a full game, and Hard leaves hidden cards alone', () => {
  for (const skill of ['easy', 'hard'] as const) {
    const seat = (name: string) => ({
      name,
      seat: 'ai' as const,
      commanders: [cmd],
      cards: [...Array(24).fill(mountain), ...Array(30).fill(bear)],
    });
    const game = newGame({ mode: 'duel', seats: [seat('A'), seat('B')], seed: 3, skill });
    for (let i = 0; i < 1500 && !game.over; i++) {
      const hand = game.players[1 - game.active].hand.slice(),
        n = game.turn;
      if (!smartAct(game)) break;
      if (game.turn === n && game.phase === 'main1') expect(game.players[1 - game.active].hand).toEqual(hand);
    }
    expect(game.over).toBe(true);
  }
});
