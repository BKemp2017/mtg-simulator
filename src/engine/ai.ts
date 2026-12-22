// One policy for everyone: AI opponents use it to play, the hint button uses it to explain,
// and the look-ahead simulator uses it to play out the rest of the game.
import type { Activated, Answer, CardInst, Effect, Game, Pending, Target } from './types.ts';
import { getDef } from './cards.ts';
import {
  activate,
  answer,
  abilitiesOf,
  canActivate,
  canCast,
  canPlayLand,
  cast,
  costOf,
  declareAttack,
  declareBlocks,
  isHarm,
  next,
  playLand,
  rand,
  waiting,
} from './game.ts';
import { manaAvailable, manaSources, planMana } from './mana.ts';
import {
  attackers,
  canAttack,
  canBlock,
  countF,
  defenderPlayer,
  faceOf,
  has,
  isType,
  matches,
  mvOf,
  nameOf,
  numOf,
  opps,
  permanents,
  stats,
} from './state.ts';
import { costValue } from './cards.ts';

const KW: Record<string, number> = {
  flying: 2,
  'first strike': 1,
  'double strike': 3,
  deathtouch: 2,
  lifelink: 1.5,
  vigilance: 0.7,
  haste: 0.8,
  trample: 1,
  menace: 1,
  hexproof: 1.2,
  indestructible: 3,
  reach: 0.4,
  defender: -2,
  infect: 2,
  wither: 0.5,
};
export function value(g: Game, c: CardInst): number {
  const F = faceOf(c);
  let v = 0;
  const sc = F.script;
  if (isType(c, 'Creature')) {
    const s = stats(g, c);
    v += s.p * 1.1 + s.t * 0.7;
    for (const k of s.kw)
      v += (KW[k] ?? 0) * (k === 'flying' || k === 'double strike' ? Math.max(1, s.p / 4) : 1);
  } else v += mvOf(c) * 0.9;
  if (isType(c, 'Land')) v += 1.5;
  if (sc.mana.length && !isType(c, 'Land')) v += 2;
  v +=
    sc.triggers.length * 1.4 + sc.activated.length * 0.6 + sc.statics.length * 0.9 + sc.unread.length * 0.7;
  if (c.commander) v += 3;
  if (F.loyalty) v += (c.counters.loyalty ?? 0) * 0.7;
  return v;
}
export const boardPower = (g: Game, p: number) =>
  g.players[p].battlefield.reduce(
    (a, id) => a + (isType(g.cards[id], 'Creature') ? stats(g, g.cards[id]).p : 0),
    0,
  );
export function threat(g: Game, p: number): number {
  return (
    g.players[p].battlefield.reduce(
      (a, id) => a + (isType(g.cards[id], 'Land') ? 0 : value(g, g.cards[id])),
      0,
    ) +
    Math.max(0, g.players[p].life) * 0.12
  );
}

/** How good is this position for player p? Used to compare simulated futures. */
export function evaluate(g: Game, p: number): number {
  const P = g.players[p];
  if (P.lost) return -120;
  if (g.over && g.winner === p) return 120;
  const os = g.players.filter((q) => q.id !== p);
  const mine =
    threat(g, p) +
    P.hand.length * 1.6 +
    g.players[p].battlefield.filter((id) => isType(g.cards[id], 'Land')).length * 1.1 +
    Math.min(P.life, 40) * 0.35;
  const theirs = os.map((q) =>
    q.lost
      ? 0
      : q.seat === 'horde'
        ? threat(g, q.id) + q.library.length * 0.5
        : q.seat === 'dummy'
          ? q.life * 0.5
          : threat(g, q.id) + q.hand.length * 1.2 + q.life * 0.4,
  );
  return mine - (theirs.reduce((a, b) => a + b, 0) / os.length) * 0.9 + os.filter((q) => q.lost).length * 15;
}

// ---------- answering prompts ----------
function scoreTarget(g: Game, q: Pending, t: Target): number {
  const me = q.player;
  if (t.t === 'stack') {
    const s = g.stack.find((x) => x.id === t.id)!;
    return (s.ctrl === me ? -10 : 5) + mvOf(g.cards[s.card]);
  }
  if (t.t === 'player') {
    const P = g.players[t.id];
    if (q.intent === 'harm') {
      if (t.id === me) return -50;
      const amt = q.amount ?? 0;
      return amt >= P.life && P.seat !== 'horde'
        ? 100
        : 2.5 + amt * 0.35 + threat(g, t.id) * 0.03 + (P.seat === 'dummy' || P.seat === 'horde' ? 3 : 0);
    }
    return t.id === me ? 5 : -5;
  }
  const c = g.cards[t.id];
  const v = value(g, c);
  const mine = c.ctrl === me;
  if (q.op === 'recur') return v;
  if (q.op === 'pick') return isType(c, 'Creature') ? stats(g, c).p : 0;
  if (q.op === 'attach')
    return mine
      ? (c.commander ? 6 : 0) +
          v +
          (c.attacking ? 1 : 0) -
          (permanents(g).some((x) => x.attached === c.id) ? 3 : 0)
      : isHarmAura(g, q)
        ? v
        : -v;
  if (q.intent === 'harm') {
    if (mine) return -v - 5;
    if (q.op === 'damage' && isType(c, 'Creature')) {
      const left = stats(g, c).t - c.dmg;
      return (q.amount ?? 0) >= left ? v + 3 : v * 0.15;
    }
    if (q.op === 'tap' && c.tapped) return -1;
    return v;
  }
  if (q.op === 'untap') return mine && c.tapped ? v : 0;
  return mine ? v + (c.attacking ? 3 : 0) : -v;
}
const isHarmAura = (g: Game, q: Pending) =>
  q.source !== undefined &&
  faceOf(g.cards[q.source]).script.statics.some(
    (s) => s.s === 'anthem' && (s.neg?.[1] || s.kw.includes('pacified')),
  );
const keepValue = (g: Game, me: number, id: number) => {
  const c = g.cards[id];
  const lands = g.players[me].battlefield.filter((x) => isType(g.cards[x], 'Land')).length;
  const inHand = g.players[me].hand.filter((x) => isType(g.cards[x], 'Land')).length;
  if (isType(c, 'Land')) return lands + inHand < 6 ? 9 - lands * 0.5 : 2;
  return (
    Math.min(mvOf(c), 7) * 0.8 +
    2 -
    (mvOf(c) > lands + 4 ? 3 : 0) +
    (c.zone === 'battlefield' ? value(g, c) : 0)
  );
};
export function goodHand(g: Game, p: number): boolean {
  const h = g.players[p].hand;
  const l = h.filter((id) => isType(g.cards[id], 'Land')).length;
  return (
    (l >= 2 && l <= 5 && h.some((id) => !isType(g.cards[id], 'Land') && mvOf(g.cards[id]) <= 4)) ||
    g.players[p].mulligans >= 2
  );
}

export function pickAnswer(g: Game, q: Pending): Answer {
  const o = q.options ?? [];
  switch (q.kind) {
    case 'mulligan':
      return { yes: goodHand(g, q.player) };
    case 'respond':
      return {};
    case 'manual':
      return {};
    case 'yesno':
      return { yes: q.op !== 'shock' || g.players[q.player].life > 12 };
    case 'mode': {
      const it = g.stack.at(-1);
      const m = it?.effects.find((e) => e.op === 'modal') as Extract<Effect, { op: 'modal' }> | undefined;
      let best = 0,
        bs = -1e9;
      (q.modes ?? []).forEach((t, i) => {
        const e = m?.modes.find((x) => x.text.replace(/~/g, nameOf(g, it!.card)) === t);
        const s = e ? e.effects.reduce((a, x) => a + effectWorth(g, x, q.player, it!.card), 0) : 0;
        if (s > bs) {
          bs = s;
          best = i;
        }
      });
      return { mode: best };
    }
    case 'scry':
      return {
        targets: o.filter((t) => {
          const c = g.cards[t.id];
          const lands = g.players[q.player].battlefield.filter((x) => isType(g.cards[x], 'Land')).length;
          return isType(c, 'Land') ? lands >= 6 : mvOf(c) > lands + 3 || (lands < 3 && mvOf(c) > 4);
        }),
      };
    default: {
      if (q.intent === 'lose')
        return {
          targets: o
            .slice()
            .sort((a, b) => keepValue(g, q.player, a.id) - keepValue(g, q.player, b.id))
            .slice(0, q.min),
        };
      if (q.intent === 'keep') {
        const f =
          q.op === 'fromHand'
            ? (t: Target) => value(g, g.cards[t.id]) + mvOf(g.cards[t.id])
            : (t: Target) => keepValue(g, q.player, t.id) + value(g, g.cards[t.id]) * 0.3;
        return {
          targets: o
            .slice()
            .sort((a, b) => f(b) - f(a))
            .slice(0, q.max),
        };
      }
      const r = o.map((t) => ({ t, s: scoreTarget(g, q, t) })).sort((a, b) => b.s - a.s);
      const pos = r.filter((x) => x.s > 0);
      let k = Math.max(q.min, Math.min(q.max, pos.length));
      if (q.op === 'damage' && q.amount && q.max > 3) k = Math.max(1, Math.min(k, 1));
      return { targets: r.slice(0, k).map((x) => x.t) };
    }
  }
}

// ---------- valuing cards ----------
function bestOf(g: Game, me: number, f: (c: CardInst) => boolean) {
  let b = 0;
  for (const c of permanents(g)) if (c.ctrl !== me && f(c)) b = Math.max(b, value(g, c));
  return b;
}
export function effectWorth(g: Game, e: Effect, me: number, src: number, x = 0): number {
  const c = g.cards[src];
  const it = { x } as never;
  const n = 'n' in e && typeof e.n === 'object' ? numOf(g, e.n, me, c, it) : 0;
  const side = (w: unknown) => (w === 'you' ? 1 : w === 'each' ? 0 : w === 'target' ? 1 : -1);
  switch (e.op) {
    case 'draw':
      return side('who' in e && e.who) * n * 2.4;
    case 'gain':
      return side(e.who) * n * 0.3;
    case 'lose':
      return -side(e.who) * n * 0.35 * (e.who === 'eachOpp' ? opps(g, me).length : 1);
    case 'discard':
      return e.who === 'you'
        ? -1.5 * n
        : 1.8 * n * (e.who === 'eachOpp' ? opps(g, me).filter((p) => p.hand.length).length : 1);
    case 'scry':
    case 'surveil':
      return 0.6 * n;
    case 'mill':
      return 0.1;
    case 'pcounter':
      return (e.kind === 'poison' ? -side(e.who) * 2 : side(e.who)) * n;
    case 'token':
      return e.who === 'you'
        ? n * (e.tok.p !== undefined ? e.tok.p * 1.1 + (e.tok.t ?? 0) * 0.7 + e.tok.kw.length : 1.6)
        : 0;
    case 'search':
      return e.dest === 'battlefield' ? 4 : 4.5;
    case 'recur':
      return 4;
    case 'fromHand':
      return 6;
    case 'sacrifice':
      return e.who === 'eachOpp' ? 3 * opps(g, me).length : e.who === 'you' ? -2.5 : 3;
    case 'damage': {
      if (e.to.sel === 'who')
        return e.to.who === 'eachOpp'
          ? n * 0.5 * opps(g, me).length
          : e.to.who === 'you'
            ? -n * 0.3
            : n * 0.4;
      if (e.to.sel === 'all') {
        const f = e.to.f;
        let s = 0;
        for (const p of permanents(g))
          if (matches(g, p, f, me, src) && isType(p, 'Creature') && stats(g, p).t - p.dmg <= n)
            s += (p.ctrl === me ? -1.15 : 1) * value(g, p);
        return s;
      }
      if (e.to.sel === 'target') {
        const f = e.to.t.f;
        const kill = f
          ? bestOf(
              g,
              me,
              (p) => matches(g, p, f, me, src) && isType(p, 'Creature') && stats(g, p).t - p.dmg <= n,
            )
          : 0;
        const face = e.to.t.players
          ? opps(g, me).some((p) => p.life <= n && p.seat !== 'horde')
            ? 60
            : n * 0.45
          : 0;
        return Math.max(kill, face);
      }
      return 0;
    }
    case 'destroy':
    case 'exile':
    case 'bounce':
    case 'steal':
    case 'tuck':
    case 'tap': {
      const m = e.op === 'bounce' ? 0.45 : e.op === 'tap' ? 0.2 : e.op === 'steal' ? 1.8 : 1;
      if (e.to.sel === 'all') {
        const f = e.to.f;
        let s = 0;
        for (const p of permanents(g))
          if (matches(g, p, f, me, src)) s += (p.ctrl === me ? -1.15 : 1) * value(g, p);
        return s * m;
      }
      if (e.to.sel === 'target') {
        const f = e.to.t.f ?? {};
        return bestOf(g, me, (p) => matches(g, p, f, me, src)) * m;
      }
      return 0;
    }
    case 'pump': {
      if (isHarm(e)) return e.to.sel === 'target' ? 2 : 3;
      const now = g.phase === 'main1' && g.active === me;
      const mine = permanents(g).filter((c) => c.ctrl === me && canAttack(g, c));
      return now && mine.length
        ? (e.to.sel === 'all' ? mine.length : 1) * (numOf(g, e.p, me, c, it) * 0.7 + e.kw.length * 0.8)
        : 0;
    }
    case 'counters':
      return e.kind === '+1/+1' ? n * 1.6 : 0.5;
    case 'fight':
      return 3;
    case 'win':
      return 500;
    case 'extraTurn':
      return 12;
    case 'extraCombat':
      return 5;
    case 'extraLand':
      return 1.5;
    case 'mana':
      return 0;
    case 'attach':
      return 3;
    case 'may':
      return e.effects.reduce((a, q) => a + effectWorth(g, q, me, src, x), 0);
    case 'modal':
      return Math.max(
        ...e.modes.map((m) => m.effects.reduce((a, q) => a + effectWorth(g, q, me, src, x), 0)),
      );
    case 'manual':
      return 1;
    default:
      return 0.3;
  }
}

export type Action =
  | { a: 'land'; id: number; face: number }
  | { a: 'cast'; id: number; face: number; x: number }
  | { a: 'use'; id: number; i: number; x: number }
  | { a: 'pass' }
  | { a: 'attack'; label: string; ds: { id: number; def: Target }[] }
  | { a: 'block'; label: string; bs: { blocker: number; attacker: number }[] };
export interface Ranked {
  action: Action;
  score: number;
  why: string;
}
export const describe = (g: Game, a: Action): string =>
  a.a === 'attack' || a.a === 'block'
    ? a.label
    : a.a === 'land'
      ? `Play ${getDef(g.cards[a.id].def).faces[a.face].name}`
      : a.a === 'cast'
        ? `Cast ${getDef(g.cards[a.id].def).faces[a.face].name}${a.x ? ` with X = ${a.x}` : ''}`
        : a.a === 'use'
          ? `Use ${nameOf(g, a.id)}${faceOf(g.cards[a.id]).script.activated[a.i].label ? ` (${faceOf(g.cards[a.id]).script.activated[a.i].label})` : "'s ability"}`
          : g.phase === 'main1'
            ? 'Go to combat'
            : 'End your turn';
export function doAction(g: Game, p: number, a: Action) {
  return a.a === 'land'
    ? playLand(g, p, a.id, a.face)
    : a.a === 'cast'
      ? cast(g, p, a.id, { face: a.face, x: a.x })
      : a.a === 'use'
        ? activate(g, p, a.id, a.i, a.x)
        : (a.a === 'attack' ? declareAttack(g, a.ds) : a.a === 'block' ? declareBlocks(g, p, a.bs) : next(g),
          { ok: true as const });
}
const facesOf = (c: CardInst) => (getDef(c.def).layout === 'modal_dfc' ? [0, 1] : [0]);

export function rank(g: Game, p: number): Ranked[] {
  const P = g.players[p];
  const out: Ranked[] = [
    { action: { a: 'pass' }, score: 1, why: 'Nothing else here is worth the mana right now.' },
  ];
  const mana = manaAvailable(g, p);
  const landsOut = P.battlefield.filter((id) => isType(g.cards[id], 'Land')).length;
  const pool = [...P.hand, ...P.command];
  for (const id of P.hand)
    for (const face of facesOf(g.cards[id]))
      if (canPlayLand(g, p, id, face).ok) {
        const F = getDef(g.cards[id].def).faces[face];
        const have = new Set(manaSources(g, p).flatMap((u) => u.colors));
        const cols = new Set(
          F.script.mana
            .flatMap((m) => m.units.flat())
            .flatMap((c) => (c === 'ID' || c === 'OPP' ? P.identity : [c])),
        );
        const news = [...cols].filter((c) => c !== 'C' && !have.has(c));
        const tapped =
          !!F.script.enters.tapped &&
          !(
            typeof F.script.enters.unless === 'object' &&
            countF(g, F.script.enters.unless.count, p) >= (F.script.enters.unless.min ?? 0)
          );
        const wantNow = pool.some((h) => {
          const c = g.cards[h];
          const v = costValue(costOf(g, p, c));
          return !isType(c, 'Land') && v === mana + 1;
        });
        const fetch = F.script.activated.some((a) => a.effects.some((e) => e.op === 'search'));
        const s =
          60 +
          news.length * 3 +
          cols.size * 0.6 +
          (tapped ? (wantNow ? -5 : 2.5) : wantNow ? 2 : 0) +
          (fetch ? 1.5 : 0) +
          (F.supers.includes('Basic') ? -0.4 : 0) -
          (face ? 4 : 0);
        out.push({
          action: { a: 'land', id, face },
          score: s,
          why: `${news.length ? `You don't have ${news.map(colorName).join(' or ')} mana yet, and this gives it to you. ` : ''}${tapped && !wantNow ? "It enters tapped, so play it on a turn when you don't need the mana. " : wantNow && !tapped ? 'It gives you mana right away for something in your hand. ' : ''}Playing a land every turn matters more than almost anything early on.`,
        });
      }
  for (const id of pool)
    for (const face of facesOf(g.cards[id])) {
      const c = g.cards[id];
      const F = getDef(c.def).faces[face];
      if (F.types.includes('Land')) continue;
      let x = 0;
      if (F.cost.includes('X')) {
        while (x < 20 && planMana(g, p, costOf(g, p, c, face), x + 1)) x++;
        if (!x) continue;
      }
      if (!canCast(g, p, id, face, x).ok) continue;
      const sc = F.script;
      const mv = costValue(costOf(g, p, c, face)) + x;
      let s = 0;
      let why = '';
      const etb = sc.triggers
        .filter((t) => t.on === 'etb' && t.subj === 'self')
        .reduce((a, t) => a + t.effects.reduce((b, e) => b + effectWorth(g, e, p, id, x), 0), 0);
      if (F.types.includes('Creature')) {
        s =
          (F.p ?? 0) * 1.1 +
          (F.t ?? 0) * 0.7 +
          sc.keywords.reduce((a, k) => a + (KW[k] ?? 0), 0) +
          etb +
          (sc.triggers.length + sc.statics.length) * 1.3 +
          2;
        why =
          etb > 2
            ? 'You get its enters effect right away, and a body on the board. '
            : `A ${F.ptText} body puts pressure on the table. `;
        if (c.commander) {
          s += 4;
          const tax = 2 * (P.cast[id] ?? 0);
          why = tax
            ? `Your commander is your engine, even with ${tax} extra tax. `
            : 'Your deck is built around your commander, so get it out when you can. ';
        }
        if (sc.mana.length) {
          s += landsOut < 5 ? 5 : 0;
          why = 'It makes mana, so your bigger cards arrive sooner. ';
        }
      } else if (sc.mana.length) {
        s = landsOut < 6 ? 11 - mv : 4;
        why = 'Mana first: it pays you back every turn after this one. ';
      } else if (F.types.includes('Instant') || F.types.includes('Sorcery')) {
        s = sc.spell.reduce((a, e) => a + effectWorth(g, e, p, id, x), 0) - (sc.addCost ? 2 : 0);
        const e = sc.spell[0];
        const kills = sc.spell.some((q) => ['destroy', 'exile', 'damage', 'steal'].includes(q.op));
        if (kills && s < (F.types.includes('Instant') ? 6 : 4.5)) s = -1;
        why = kills
          ? sc.spell.some((q) => 'to' in q && (q.to as { sel: string }).sel === 'all')
            ? 'They have more to lose than you do, so clearing the board helps you. '
            : "There's a real threat worth removing. "
          : e?.op === 'draw' || e?.op === 'scry'
            ? 'More cards means more options, and your mana would go unused otherwise. '
            : e?.op === 'search'
              ? e.dest === 'battlefield'
                ? 'Extra land puts you ahead of everyone else. '
                : 'You get to pick the exact card you need. '
              : 'Good value at this point in the game. ';
        if (sc.spell.every((q) => q.op === 'counter')) s = -1;
        if (sc.spell.every((q) => q.op === 'pump')) s -= 1.5;
        if (sc.spell.every((q) => q.op === 'manual')) s = 3;
      } else if (F.subs.includes('Equipment')) {
        const any = P.battlefield.some((q) => isType(g.cards[q], 'Creature'));
        s = any ? 4.5 : 1.5;
        why = 'You have a creature that can use it. ';
      } else {
        s =
          3.5 +
          etb +
          sc.triggers.reduce(
            (a, t) =>
              a +
              Math.max(
                0,
                t.effects.reduce((b, q) => b + effectWorth(g, q, p, id), 0),
              ) *
                0.6,
            0,
          ) +
          sc.statics.length * 1.5 +
          (F.loyalty ?? 0) * 0.7;
        why = 'It keeps giving you value every turn, so earlier is better. ';
        if (sc.enchant) {
          s = isHarmA(sc.statics) ? bestOf(g, p, (q) => isType(q, 'Creature')) : 3;
          why = isHarmA(sc.statics)
            ? 'It shuts down their best creature. '
            : 'It makes one of your creatures a real threat. ';
        }
      }
      if (s > 0) {
        s += mv * 0.8;
        if (mv >= mana - 1 && mv > 1)
          why += `It uses ${mv >= mana ? 'all' : 'nearly all'} of your mana, so nothing goes to waste.`;
      }
      out.push({ action: { a: 'cast', id, face, x }, score: s, why: why.trim() });
    }
  for (const id of [...P.battlefield, ...P.hand]) {
    const c = g.cards[id];
    for (const { a, i } of abilitiesOf(g, c)) {
      if (!canActivate(g, p, id, i).ok) continue;
      const r = rateUse(g, p, c, a);
      if (r.s > 0) out.push({ action: { a: 'use', id, i, x: 0 }, score: r.s, why: r.why });
    }
  }
  return out.sort((a, b) => b.score - a.score);
}
const isHarmA = (ss: { s: string }[]) =>
  ss.some((s) => {
    const q = s as { s: string; neg?: boolean[]; kw?: string[] };
    return q.s === 'anthem' && (q.neg?.[1] || q.kw?.includes('pacified'));
  });
export const colorName = (c: string) =>
  ({ W: 'white', U: 'blue', B: 'black', R: 'red', G: 'green', C: 'colorless' })[c] ?? c;

function rateUse(g: Game, p: number, c: CardInst, a: Activated): { s: number; why: string } {
  const no = { s: -1, why: '' };
  const e0 = a.effects[0];
  const mv = costValue(a.cost.mana);
  if (a.label === 'Equip') {
    if (g.phase !== 'main1') return no;
    const cur = c.attached !== null ? g.cards[c.attached] : null;
    const cs = g.players[p].battlefield
      .map((i) => g.cards[i])
      .filter((q) => isType(q, 'Creature') && !has(g, q, 'shroud'));
    if (!cs.length) return no;
    if (cur && cur.ctrl === p) return no;
    return { s: 7 - mv * 0.5, why: 'Equip before combat so the bonus counts this turn.' };
  }
  if (a.label === 'Cycle') {
    const lands = g.players[p].battlefield.filter((i) => isType(g.cards[i], 'Land')).length;
    return isType(c, 'Land') && lands >= 5 && g.phase === 'main2'
      ? { s: 2, why: 'You have enough lands, so trade this one for a fresh card.' }
      : no;
  }
  if (e0?.op === 'crew') return no;
  if (c.used.filter((u) => faceOf(c).script.activated[u] === a).length >= 1) return no;
  const w = a.effects.reduce((s, e) => s + effectWorth(g, e, p, c.id), 0);
  if (a.cost.loyalty !== undefined)
    return {
      s: 12 + w + a.cost.loyalty * 0.5,
      why: 'Planeswalker abilities cost no mana, so use one every turn.',
    };
  if (a.effects.some((e) => e.op === 'search') && a.cost.sacSelf)
    return { s: 50, why: 'Crack it now: you get the land you need, and your deck gets one land thinner.' };
  if (a.cost.sac || (a.cost.sacSelf && !faceOf(c).subs.some((s) => ['Clue', 'Food', 'Blood'].includes(s))))
    return w > 9 ? { s: w - 5, why: 'The effect is worth more than what you give up.' } : no;
  if (a.effects.every((e) => e.op === 'pump')) {
    if (g.phase !== 'main1') return no;
    return {
      s: w - mv * 0.3 > 1 ? 2 + w * 0.3 : -1,
      why: 'You have spare mana, so make the attack hit harder.',
    };
  }
  const s = w - (a.cost.life ?? 0) * 0.5 + (mv === 0 ? 2 : 0) - (a.cost.tap && isType(c, 'Creature') ? 1 : 0);
  return s > 1.2 && !a.effects.some((e) => e.op === 'manual')
    ? { s: 2 + s * 0.7, why: "It's extra value from mana you'd otherwise leave unused." }
    : no;
}

// ---------- combat ----------
export interface AttackPlan {
  id: number;
  def: Target;
  why: string;
}
export function planAttack(g: Game, p: number): AttackPlan[] {
  const mine = g.players[p].battlefield.map((id) => g.cards[id]).filter((c) => canAttack(g, c));
  const foes = opps(g, p);
  if (!mine.length || !foes.length) return [];
  const all = permanents(g);
  const blockersOf = (q: number) => all.filter((c) => c.ctrl === q && isType(c, 'Creature') && !c.tapped);
  // Could they kill us on the way back?
  const crack =
    foes.reduce(
      (a, f) =>
        a +
        (f.seat === 'dummy'
          ? 0
          : all
              .filter((c) => c.ctrl === f.id && isType(c, 'Creature'))
              .reduce((b, c) => b + Math.max(0, stats(g, c).p), 0)) *
          (foes.length > 1 ? 0.55 : 1),
      0,
    ) * (foes.some((f) => f.seat === 'horde') ? 1.35 : 1);
  const life = g.players[p].life;
  const out: AttackPlan[] = [];
  const target = foes
    .map((f) => {
      const bs = blockersOf(f.id);
      const open = mine
        .filter((a) => !bs.some((b) => canBlock(g, b, a)))
        .reduce((s, a) => s + stats(g, a).p, 0);
      return {
        f,
        bs,
        open,
        s:
          open * 2 -
          f.life * 0.25 +
          threat(g, f.id) * 0.25 -
          bs.length +
          (f.seat !== 'horde' && open >= f.life ? 200 : 0),
      };
    })
    .sort((a, b) => b.s - a.s);
  const lethal = target.find((t) => t.f.seat !== 'horde' && t.open >= t.f.life);
  if (lethal)
    return mine.map((a) => ({
      id: a.id,
      def: { t: 'player', id: lethal.f.id },
      why: `This is lethal on ${lethal.f.name}.`,
    }));
  let guard = 0;
  const need = life - crack < 12;
  for (const a of mine.sort((x, y) => stats(g, y).p - stats(g, x).p)) {
    const s = stats(g, a);
    const trig = faceOf(a).script.triggers.some((t) => t.on === 'attacks');
    if (s.p <= 0 && !trig) continue;
    let best: { t: (typeof target)[number]; v: number; why: string } | null = null;
    for (const t of target) {
      const cb = t.bs.filter((b) => canBlock(g, b, a));
      let v = 0,
        why = '';
      if (!cb.length || (s.kw.has('menace') && cb.length < 2)) {
        v = s.p + 2;
        why = `${t.f.name} has nothing that can block it.`;
      } else {
        const kills = (b: CardInst) =>
          (stats(g, b).p >= s.t && !s.kw.has('indestructible')) || has(g, b, 'deathtouch');
        const dies = (b: CardInst) => s.p >= stats(g, b).t || s.kw.has('deathtouch');
        const worst = cb
          .map((b) => (kills(b) ? -value(g, a) : 0) + (dies(b) ? value(g, b) * 0.9 : 0))
          .reduce((x, y) => Math.min(x, y));
        v = worst + s.p * 0.25;
        why = worst >= 0 ? 'Any block is bad for them.' : 'They could trade with it.';
      }
      if (trig) v += 2.5;
      v += t.s * 0.02;
      if (!best || v > best.v) best = { t, v, why };
    }
    if (
      faceOf(a).script.triggers.some(
        (t) =>
          t.on === 'attacks' &&
          t.effects.some(
            (e) =>
              e.op === 'may' &&
              e.effects.some(
                (q) =>
                  q.op === 'fromHand' &&
                  g.players[p].hand.some((h) => matches(g, g.cards[h], (q as { f: object }).f, p)),
              ),
          ),
      )
    ) {
      best!.v += 9;
      best!.why = 'Its attack trigger puts a big card into play for free.';
    }
    const mustStay = need && guard < Math.ceil(crack / 6) && !s.kw.has('vigilance') && best!.v < 8;
    if (mustStay) {
      guard++;
      continue;
    }
    if (best && best.v > 0.4 && !(a.commander && best.v < 2))
      out.push({ id: a.id, def: { t: 'player', id: best.t.f.id }, why: best.why });
  }
  // A planeswalker that one unblocked attacker can finish is worth more than the same damage to a player.
  for (const f of foes)
    for (const id of g.players[f.id].battlefield) {
      const w = g.cards[id];
      if (!isType(w, 'Planeswalker') || isType(w, 'Creature')) continue;
      const hit = out
        .filter(
          (o) =>
            o.def.t === 'player' &&
            o.def.id === f.id &&
            stats(g, g.cards[o.id]).p >= (w.counters.loyalty ?? 0) &&
            o.why.includes('nothing that can block'),
        )
        .sort((x, y) => stats(g, g.cards[x.id]).p - stats(g, g.cards[y.id]).p)[0];
      if (hit) {
        hit.def = { t: 'card', id };
        hit.why = `It can take out ${nameOf(g, id)}.`;
      }
    }
  return out;
}
export interface BlockPlan {
  blocker: number;
  attacker: number;
  why: string;
}
export function planBlocks(g: Game, p: number): BlockPlan[] {
  const as = attackers(g)
    .filter((a) => a.attacking && defenderPlayer(g, a.attacking) === p)
    .sort((a, b) => stats(g, b).p - stats(g, a).p);
  const free = g.players[p].battlefield
    .map((id) => g.cards[id])
    .filter((c) => isType(c, 'Creature') && !c.tapped);
  const out: BlockPlan[] = [];
  let incoming = as
    .filter((a) => a.attacking!.t === 'player')
    .reduce((s, a) => s + stats(g, a).p * (has(g, a, 'double strike') ? 2 : 1), 0);
  const life = g.players[p].life;
  const used = new Set<number>();
  const cmdDanger = (a: CardInst) => a.commander && (g.players[p].cmdDmg[a.id] ?? 0) + stats(g, a).p >= 21;
  for (const a of as) {
    if (has(g, a, 'menace')) continue;
    const A = stats(g, a);
    const o = free
      .filter((b) => !used.has(b.id) && canBlock(g, b, a))
      .map((b) => {
        const B = stats(g, b);
        const first = A.kw.has('first strike') || A.kw.has('double strike');
        const dies = (A.p >= B.t - b.dmg || A.kw.has('deathtouch')) && !B.kw.has('indestructible');
        const kills =
          (B.p >= A.t - a.dmg || B.kw.has('deathtouch')) &&
          !A.kw.has('indestructible') &&
          !(first && dies && !B.kw.has('first strike'));
        return { b, dies, kills, v: (kills ? value(g, a) : 0) - (dies ? value(g, b) : 0) + (dies ? 0 : 0.5) };
      })
      .sort((x, y) => y.v - x.v);
    if (!o.length) continue;
    const danger = incoming >= life - 3 || cmdDanger(a);
    const good =
      o[0].v > 0.4 ? o[0] : danger ? o.slice().sort((x, y) => value(g, x.b) - value(g, y.b))[0] : null;
    if (!good) continue;
    used.add(good.b.id);
    incoming -= A.p;
    out.push({
      blocker: good.b.id,
      attacker: a.id,
      why:
        good.kills && !good.dies
          ? 'It kills the attacker and survives.'
          : good.kills
            ? 'They trade, and you come out ahead.'
            : good.dies
              ? 'A chump block: you lose the creature, but you stay alive.'
              : 'It stops the damage and survives.',
    });
  }
  return out;
}

/** Beginner play: often leaves mana unused, attacks timidly and forgets to block. */
function easyAct(g: Game, p: number, kind: 'main' | 'attack' | 'block'): boolean {
  if (kind === 'attack') {
    declareAttack(
      g,
      planAttack(g, p).filter(() => rand(g) < 0.55),
    );
    return true;
  }
  if (kind === 'block') {
    declareBlocks(
      g,
      p,
      planBlocks(g, p).filter(() => rand(g) < 0.6),
    );
    return true;
  }
  const r = rank(g, p).filter((x) => x.action.a !== 'pass' && x.score >= 1.5);
  const land = r.find((x) => x.action.a === 'land');
  if (land && doAction(g, p, land.action).ok) return true;
  if (r.length && rand(g) < 0.6 && doAction(g, p, r[Math.floor(rand(g) * r.length)].action).ok) return true;
  next(g);
  return true;
}
/** Make the next decision for whoever is up. Returns false when nobody is waiting. */
export function autoAct(g: Game): boolean {
  const w = waiting(g);
  if (!w) return false;
  if (g.skill === 'easy' && g.players[w.player].seat === 'ai' && w.kind !== 'prompt')
    return easyAct(g, w.player, w.kind);
  if (w.kind === 'prompt') {
    answer(g, pickAnswer(g, g.pending!));
    return true;
  }
  if (w.kind === 'attack') {
    declareAttack(g, planAttack(g, w.player));
    return true;
  }
  if (w.kind === 'block') {
    declareBlocks(g, w.player, planBlocks(g, w.player));
    return true;
  }
  for (const r of rank(g, w.player)) {
    if (r.action.a === 'pass' || r.score < 1.5) break;
    if (doAction(g, w.player, r.action).ok) return true;
  }
  next(g);
  return true;
}
export { attackers };
