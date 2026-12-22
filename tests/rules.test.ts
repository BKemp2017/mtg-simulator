import { describe, expect, it } from 'vitest';
import { activate, answer, canCast, cast, costOf, declareAttack, declareBlocks, make, manual, move, newGame, next, playLand, pump, waiting } from '../src/engine/game.ts';
import { autoAct } from '../src/engine/ai.ts';
import { TOKEN_TEXT } from '../src/engine/parse.ts';
import { faceOf, stats } from '../src/engine/state.ts';
import { planMana } from '../src/engine/mana.ts';
import { simulate, smartAct } from '../src/engine/sim.ts';
import type { Game } from '../src/engine/types.ts';
import { card, land } from './helpers.ts';

const mountain = land('Mountain', 'R'), plains = land('Plains', 'W'), island = land('Island', 'U');
const cmd = card('Test Captain', 'Legendary Creature — Human', { cost: '{1}{R}', pt: '3/3' });
const bear = card('Bear', 'Creature — Bear', { cost: '{1}{R}', pt: '2/2' });
const filler = card('Filler', 'Artifact', { cost: '{9}' });

/** Two players, empty hands, player 0 in their first main phase. */
function game(other: 'ai' | 'dummy' | 'human' = 'ai'): Game {
  const seat = (name: string, s: 'human' | 'ai' | 'dummy') => ({ name, seat: s, commanders: s === 'dummy' ? [] : [cmd], cards: s === 'dummy' ? [] : Array(40).fill(filler) });
  const g = newGame({ mode: 'duel', seats: [seat('Me', 'human'), seat('Them', other)], seed: 7 });
  while (g.pending?.kind === 'mulligan') answer(g, { yes: true });
  for (const p of g.players) { for (const id of p.hand.slice()) move(g, id, 'library'); }
  expect(g.phase).toBe('main1'); return g;
}
const put = (g: Game, def: string, p = 0, sick = false) => { const c = make(g, def, p, 'gone'); c.zone = 'stack'; move(g, c.id, 'battlefield', { ctrl: p }); c.sick = sick; if (!g.pending) pump(g); return c; };
const hand = (g: Game, def: string, p = 0) => { const c = make(g, def, p, 'hand'); g.players[p].hand.push(c.id); return c; };
const lands = (g: Game, n: number, def = mountain, p = 0) => { for (let i = 0; i < n; i++) put(g, def, p); };
const swing = (g: Game, ids: number[]) => { next(g); declareAttack(g, ids.map((id) => ({ id, def: { t: 'player', id: 1 } }))); };
const settle = (g: Game) => { for (let i = 0; i < 50 && waiting(g) && (waiting(g)!.kind === 'prompt' || waiting(g)!.kind === 'block'); i++) autoAct(g); };

describe('mana', () => {
  it('needs the right colors, not only enough lands', () => { const g = game(); lands(g, 3, island); const b = hand(g, bear); expect(canCast(g, 0, b.id).ok).toBe(false); put(g, mountain); expect(canCast(g, 0, b.id).ok).toBe(true); });
  it('keeps flexible lands for colors that need them', () => { const g = game(); put(g, card('Dual', 'Land', { text: '{T}: Add {R} or {W}.' })); put(g, mountain); expect(planMana(g, 0, ['W', 'R'])).not.toBeNull(); expect(planMana(g, 0, ['W', 'W'])).toBeNull(); });
  it('reads Sol Ring as two mana and floats the extra', () => { const g = game(); put(g, card('Sol Ring', 'Artifact', { cost: '{1}', text: '{T}: Add {C}{C}.' })); const x = hand(g, card('Rock', 'Artifact', { cost: '{1}' })); cast(g, 0, x.id); expect(g.players[0].pool.C).toBe(1); });
  it("won't run a Signet with no other mana", () => { const g = game(); put(g, card('Signet', 'Artifact', { text: '{1}, {T}: Add {R}{W}.' })); expect(planMana(g, 0, ['R'])).toBeNull(); put(g, island); expect(planMana(g, 0, ['R'])).not.toBeNull(); });
  it('allows one land per turn', () => { const g = game(); const a = hand(g, mountain), b = hand(g, plains); expect(playLand(g, 0, a.id).ok).toBe(true); expect(playLand(g, 0, b.id).ok).toBe(false); });
});

describe('commander rules', () => {
  it('starts at 40 life with the commander in the command zone', () => { const g = game(); expect(g.players[0].life).toBe(40); expect(g.players[0].command).toHaveLength(1); });
  it('adds {2} for each earlier cast, and returns to the command zone on death', () => {
    const g = game(); lands(g, 6); const id = g.players[0].command[0]; expect(cast(g, 0, id).ok).toBe(true); expect(g.cards[id].zone).toBe('battlefield');
    g.cards[id].dmg = 5; pump(g); expect(g.cards[id].zone).toBe('command'); expect(costOf(g, 0, g.cards[id])).toEqual(['1', 'R', '2']);
  });
  it('knocks a player out at 21 commander damage', () => { const g = game(); const id = g.players[0].command[0]; move(g, id, 'battlefield', { ctrl: 0 }); g.cards[id].sick = false; g.cards[id].counters['+1/+1'] = 18; swing(g, [id]); settle(g); expect(g.players[1].lost).toBe(true); expect(g.players[1].life).toBe(19); expect(g.players[1].why).toContain('21 commander damage'); });
  it('applies the legend rule', () => { const g = game(); const L = card('Twin', 'Legendary Creature — Elf', { pt: '1/1' }); put(g, L); put(g, L); expect(g.players[0].battlefield.filter((i) => faceOf(g.cards[i]).name === 'Twin')).toHaveLength(1); });
});

describe('combat', () => {
  it('summoning sick creatures stay home unless they have haste', () => { const g = game('dummy'); const a = put(g, bear, 0, true); const h = put(g, card('Hasty', 'Creature — Orc', { pt: '2/2', text: 'Haste' }), 0, true); next(g); declareAttack(g, [a, h].map((c) => ({ id: c.id, def: { t: 'player', id: 1 } }))); expect(g.players[1].life).toBe(38); });
  it('flying cannot be blocked from the ground', () => { const g = game('human'); const f = put(g, card('Bird', 'Creature — Bird', { pt: '1/1', text: 'Flying' })); put(g, bear, 1); swing(g, [f.id]); expect(waiting(g)?.kind).not.toBe('block'); expect(g.players[1].life).toBe(39); });
  it('trample with deathtouch only needs 1 damage per blocker', () => { const g = game('human'); const a = put(g, card('Horror', 'Creature — Horror', { pt: '5/5', text: 'Trample, deathtouch' })); const b = put(g, bear, 1); swing(g, [a.id]); declareBlocks(g, 1, [{ blocker: b.id, attacker: a.id }]); expect(g.players[1].life).toBe(36); expect(b.zone).toBe('graveyard'); });
  it('first strike kills before damage comes back', () => { const g = game('human'); const a = put(g, card('Knight', 'Creature — Knight', { pt: '2/2', text: 'First strike' })); const b = put(g, bear, 1); swing(g, [a.id]); declareBlocks(g, 1, [{ blocker: b.id, attacker: a.id }]); expect(a.zone).toBe('battlefield'); expect(b.zone).toBe('graveyard'); });
  it('menace needs two blockers', () => { const g = game('human'); const a = put(g, card('Brute', 'Creature — Orc', { pt: '3/3', text: 'Menace' })); const b = put(g, bear, 1); put(g, bear, 1); swing(g, [a.id]); declareBlocks(g, 1, [{ blocker: b.id, attacker: a.id }]); expect(g.players[1].life).toBe(37); });
  it('lifelink gains life', () => { const g = game('dummy'); const a = put(g, card('Vamp', 'Creature — Vampire', { pt: '3/3', text: 'Lifelink' })); swing(g, [a.id]); expect(g.players[0].life).toBe(43); });
});

describe('the stack and card text', () => {
  it('lets a counterspell answer a spell before it resolves', () => {
    const g = game('human'); lands(g, 2); const b = hand(g, bear); lands(g, 2, island, 1); const c = hand(g, card('No', 'Instant', { cost: '{U}{U}', text: 'Counter target spell.' }), 1); cast(g, 0, b.id);
    expect(g.pending?.kind).toBe('respond'); expect(cast(g, 1, c.id).ok).toBe(true); answer(g, { targets: [g.pending!.options![0]] }); expect(b.zone).toBe('graveyard');
  });
  it("puts Kaalia's free creature in attacking", () => {
    const g = game('dummy'); const k = put(g, card('Kaalia of the Vast', 'Legendary Creature — Human Cleric', { pt: '2/2', text: 'Flying\nWhenever Kaalia of the Vast attacks an opponent, you may put an Angel, Demon, or Dragon creature card from your hand onto the battlefield tapped and attacking that opponent.' })); const d = hand(g, card('Big Dragon', 'Creature — Dragon', { cost: '{6}{R}{R}', pt: '6/6' })); hand(g, bear);
    swing(g, [k.id]); expect(g.pending?.kind).toBe('yesno'); answer(g, { yes: true }); expect(g.pending?.options).toEqual([{ t: 'card', id: d.id }]); answer(g, { targets: [{ t: 'card', id: d.id }] }); expect(g.players[1].life).toBe(32);
  });
  it('remembers the power of an exiled creature', () => { const g = game(); lands(g, 1, plains); const b = put(g, bear, 1); b.counters['+1/+1'] = 2; const s = hand(g, card('Plow', 'Instant', { cost: '{W}', text: 'Exile target creature. Its controller gains life equal to its power.' })); cast(g, 0, s.id); answer(g, { targets: [{ t: 'card', id: b.id }] }); expect(b.zone).toBe('exile'); expect(g.players[1].life).toBe(44); });
  it('hexproof stops opponents, not you', () => { const g = game(); lands(g, 2); put(g, card('Slick', 'Creature — Snake', { pt: '1/1', text: 'Hexproof' }), 1); const b = hand(g, card('Zap', 'Instant', { cost: '{R}', text: 'Zap deals 3 damage to target creature.' })); expect(canCast(g, 0, b.id).ok).toBe(false); });
  it('anthems, equipment and counters add up', () => { const g = game(); lands(g, 1); const b = put(g, bear); put(g, card('Banner', 'Enchantment', { text: 'Creatures you control get +1/+1.' })); const e = put(g, card('Sword', 'Artifact — Equipment', { text: 'Equipped creature gets +2/+0 and has flying.\nEquip {1}' })); b.counters['+1/+1'] = 1; g.v++; activate(g, 0, e.id, 0); answer(g, { targets: [{ t: 'card', id: b.id }] }); const s = stats(g, b); expect([s.p, s.t, s.kw.has('flying')]).toEqual([6, 4, true]); });
  it('hands unusual text to the player instead of guessing', () => { const g = game(); lands(g, 1); const s = hand(g, card('Odd', 'Sorcery', { cost: '{R}', text: 'Each player votes for time or money.' })); cast(g, 0, s.id); expect(g.pending?.kind).toBe('manual'); expect(g.pending?.text).toContain('votes'); answer(g, {}); expect(s.zone).toBe('graveyard'); });
  it('knows which creature "it" means after a target', () => { const g = game('human'); lands(g, 1); const a = put(g, bear); const b = put(g, bear, 1); const s = hand(g, card('Bite', 'Sorcery', { cost: '{R}', text: 'Target creature you control gets +1/+0 until end of turn. It deals damage equal to its power to target creature an opponent controls.' })); cast(g, 0, s.id); answer(g, { targets: [{ t: 'card', id: a.id }] }); if (g.pending) answer(g, { targets: [{ t: 'card', id: b.id }] }); expect(b.zone).toBe('graveyard'); });
  it("doesn't sacrifice a land that can simply tap", () => { const g = game(); const v = put(g, card('Vein', 'Land', { text: '{T}: Add {C}.\n{T}, Sacrifice Vein: Add {C}{C}.' })); const r = hand(g, card('Pebble', 'Artifact', { cost: '{1}' })); cast(g, 0, r.id); expect(v.zone).toBe('battlefield'); });
  it('a stun counter eats one untap', () => { const g = game('dummy'); const a = put(g, bear); a.tapped = true; a.counters.stun = 1; const t = g.turn; for (let i = 0; i < 30 && g.turn < t + 1; i++) autoAct(g); expect([a.tapped, a.counters.stun]).toEqual([true, 0]); });
  it('an enters trigger fires once', () => { const g = game(); lands(g, 2); const s = hand(g, card('Scholar', 'Creature — Human', { cost: '{1}{R}', pt: '1/1', text: 'When this creature enters, draw a card.' })); cast(g, 0, s.id); expect(g.players[0].hand).toHaveLength(1); });
});

describe('look-ahead', () => {
  it('sees that removing a blocker wins, and never changes the real game', () => {
    const g = game(); lands(g, 3); hand(g, bear); const before = JSON.stringify(g); let last; for (const r of simulate(g, 0, { games: 5, turns: 1 })) last = r; expect(last!.rows[0].label).toContain('Cast'); expect(JSON.stringify(g)).toBe(before);
  });
});

describe('tokens and tutors', () => {
  it('a Treasure pays for a spell and is used up', () => { const g = game(); manual(g, { m: 'token', p: 0, n: 2, tok: { name: 'Treasure', colors: [], types: ['Artifact'], subs: ['Treasure'], kw: [], text: TOKEN_TEXT.Treasure } }); const b = hand(g, bear); expect(cast(g, 0, b.id).ok).toBe(true); expect(b.zone).toBe('battlefield'); expect(g.players[0].battlefield).toEqual([b.id]); });
  it('discard, search, take the card, shuffle', () => {
    const g = game(); lands(g, 2); const want = make(g, bear, 0, 'library'); g.players[0].library.unshift(want.id); const junk = hand(g, filler); hand(g, filler); const n = g.players[0].shuffles;
    const s = hand(g, card('Gamble-ish', 'Sorcery', { cost: '{1}{R}', text: 'As an additional cost to cast this spell, discard a card.\nSearch your library for a card, put it into your hand, then shuffle.' }));
    cast(g, 0, s.id); answer(g, { targets: [{ t: 'card', id: junk.id }] }); expect(g.pending?.op).toBe('search'); answer(g, { targets: [{ t: 'card', id: want.id }] });
    expect([junk.zone, want.zone, g.players[0].shuffles]).toEqual(['graveyard', 'hand', n + 1]);
  });
});

it('every difficulty plays a full game, and Hard leaves hidden cards alone', () => {
  for (const skill of ['easy', 'hard'] as const) {
    const seat = (name: string) => ({ name, seat: 'ai' as const, commanders: [cmd], cards: [...Array(24).fill(mountain), ...Array(30).fill(bear)] });
    const g = newGame({ mode: 'duel', seats: [seat('A'), seat('B')], seed: 3, skill }); for (let i = 0; i < 1500 && !g.over; i++) { const hand = g.players[1 - g.active].hand.slice(), n = g.turn; if (!smartAct(g)) break; if (g.turn === n && g.phase === 'main1') expect(g.players[1 - g.active].hand).toEqual(hand); }
    expect(g.over).toBe(true);
  }
});
