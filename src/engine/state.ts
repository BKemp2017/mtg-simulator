// Reading the board: characteristics, filters, counting. No mutation here.
import type {
  CardInst,
  Face,
  Filter,
  Game,
  Lki,
  ManaAbility,
  Num,
  Player,
  StackItem,
  Static,
  Target,
} from './types.ts';
import { getDef } from './cards.ts';

export const faceOf = (c: CardInst): Face => {
  const d = getDef(c.def);
  return d.faces[c.face] ?? d.faces[0];
};
export const nameOf = (g: Game, id: number) => (g.cards[id] ? faceOf(g.cards[id]).name : 'a card');
export const alive = (g: Game) => g.players.filter((p) => !p.lost);
export const opps = (g: Game, p: number) => g.players.filter((q) => q.id !== p && !q.lost);
export const isType = (c: CardInst, t: string) =>
  (t === 'Creature' && c.crewed) || faceOf(c).types.includes(t);
export const mvOf = (c: CardInst) => (c.token ? 0 : getDef(c.def).mv);

export interface Stats {
  p: number;
  t: number;
  kw: Set<string>;
  pro: Set<string>;
}
interface Board {
  v: number;
  stats: Map<number, Stats>;
  statics: { src: CardInst; st: Static }[];
}
const cache = new WeakMap<Game, Board>();
function board(g: Game): Board {
  let b = cache.get(g);
  if (b && b.v === g.v) return b;
  b = { v: g.v, stats: new Map(), statics: [] };
  for (const p of g.players)
    for (const id of p.battlefield) {
      const c = g.cards[id];
      for (const st of faceOf(c).script.statics) b.statics.push({ src: c, st });
    }
  cache.set(g, b);
  return b;
}
export const statics = (g: Game) => board(g).statics;

export function stats(g: Game, c: CardInst): Stats {
  const b = board(g);
  const had = b.stats.get(c.id);
  if (had) return had;
  const f = faceOf(c);
  const s: Stats = {
    p: f.p ?? 0,
    t: f.t ?? 0,
    kw: new Set(f.script.keywords),
    pro: new Set(f.script.protection),
  };
  b.stats.set(c.id, s); // set first so a self-referencing count sees base values instead of recursing
  for (const st of f.script.statics)
    if (st.s === 'cdaPT') {
      const n = numOf(g, st.n, c.ctrl, c);
      if (st.p) s.p += n;
      if (st.t) s.t += n;
    }
  if (c.zone !== 'battlefield') return s;
  for (const { src, st } of b.statics) {
    if (st.s !== 'anthem') continue;
    const hit =
      st.f === 'attached'
        ? src.attached === c.id
        : st.f === 'self'
          ? src.id === c.id
          : isTypeOk(c, st.f) && matches(g, c, st.f, src.ctrl, src.id, true);
    if (!hit) continue;
    const a = numOf(g, st.p, src.ctrl, src),
      t = numOf(g, st.t, src.ctrl, src);
    s.p += st.neg?.[0] ? -a : a;
    s.t += st.neg?.[1] ? -t : t;
    addKw(s, st.kw);
  }
  const n = (c.counters['+1/+1'] ?? 0) - (c.counters['-1/-1'] ?? 0);
  s.p += c.tp + n;
  s.t += c.tt + n;
  addKw(s, c.tkw);
  for (const k in c.counters) if (c.counters[k] > 0 && KEYWORD_COUNTERS.has(k)) s.kw.add(k); // 122.1b
  return s;
}
const KEYWORD_COUNTERS = new Set([
  'flying',
  'first strike',
  'double strike',
  'deathtouch',
  'haste',
  'hexproof',
  'indestructible',
  'lifelink',
  'menace',
  'reach',
  'trample',
  'vigilance',
]);
const isTypeOk = (c: CardInst, f: Filter) =>
  f.types || f.subs || f.token !== undefined
    ? isType(c, 'Creature') || !!f.types?.some((t) => isType(c, t))
    : true;
const addKw = (s: Stats, kw: string[]) => {
  for (const k of kw)
    if (k.startsWith('pro')) s.pro.add(k.slice(3));
    else s.kw.add(k);
};
export const has = (g: Game, c: CardInst, k: string) => stats(g, c).kw.has(k);
export const lkiOf = (g: Game, c: CardInst): Lki => {
  const s = stats(g, c);
  return { ctrl: c.ctrl, owner: c.owner, power: s.p, toughness: s.t, mv: mvOf(c) };
};

/** base=true skips checks that would need computed stats (used while computing them). */
export function matches(g: Game, c: CardInst, f: Filter, you: number, src?: number, base = false): boolean {
  const F = faceOf(c);
  if (f.types && !(f.allTypes ? f.types.every((t) => isType(c, t)) : f.types.some((t) => isType(c, t))))
    return false;
  if (f.notTypes?.some((t) => isType(c, t))) return false;
  if (f.subs && !f.subs.some((s) => F.subs.includes(s))) return false;
  if (f.notSubs?.some((s) => F.subs.includes(s))) return false;
  if (f.supers && !f.supers.every((s) => F.supers.includes(s))) return false;
  if (f.notSupers?.some((s) => F.supers.includes(s))) return false;
  if (f.colors && !f.colors.some((s) => F.colors.includes(s))) return false;
  if (f.notColors?.some((s) => F.colors.includes(s))) return false;
  if (f.colorless && F.colors.length) return false;
  if (f.ctrl === 'you' && c.ctrl !== you) return false;
  if ((f.ctrl === 'opp' || f.ctrl === 'notyou') && c.ctrl === you) return false;
  if (f.token !== undefined && c.token !== f.token) return false;
  if (f.other && c.id === src) return false;
  if (f.commander && !c.commander) return false;
  if (f.tapped && !c.tapped) return false;
  if (f.untapped && c.tapped) return false;
  if (f.attacking || f.blocking)
    if (!((f.attacking && c.attacking) || (f.blocking && c.blocking !== null))) return false;
  if (f.minMv !== undefined && mvOf(c) < f.minMv) return false;
  if (f.maxMv !== undefined && mvOf(c) > f.maxMv) return false;
  if (f.kw || f.notKw) {
    const k = base ? new Set([...F.script.keywords, ...c.tkw]) : stats(g, c).kw;
    if (f.kw && !k.has(f.kw)) return false;
    if (f.notKw && k.has(f.notKw)) return false;
  }
  if (f.minPow !== undefined || f.maxPow !== undefined || f.maxTou !== undefined) {
    const s = base ? { p: F.p ?? 0, t: F.t ?? 0 } : stats(g, c);
    if (f.minPow !== undefined && s.p < f.minPow) return false;
    if (f.maxPow !== undefined && s.p > f.maxPow) return false;
    if (f.maxTou !== undefined && s.t > f.maxTou) return false;
  }
  return true;
}
export const permanents = (g: Game): CardInst[] =>
  g.players.flatMap((p) => p.battlefield.map((id) => g.cards[id]));
export const countF = (g: Game, f: Filter, you: number, src?: number) => {
  let n = 0;
  for (const p of g.players)
    for (const id of p.battlefield) if (matches(g, g.cards[id], f, you, src, true)) n++;
  return n;
};

export function numOf(g: Game, n: Num, you: number, self?: CardInst, item?: StackItem): number {
  switch (n.k) {
    case 'n':
      return n.v;
    case 'x':
      return item?.x ?? 0;
    case 'opps':
      return opps(g, you).length;
    case 'prev':
      return item?.prev ?? 0;
    case 'count': {
      const P = g.players[you];
      const c = n.zone
        ? P[n.zone].filter((id) => matches(g, g.cards[id], n.f, you, undefined, true)).length
        : countF(g, n.f, you, self?.id);
      return c * (n.mul ?? 1);
    }
    case 'stat': {
      const pick = (l: Lki) => (n.s === 'power' ? l.power : n.s === 'toughness' ? l.toughness : l.mv);
      if (n.of === 'target') {
        if (item?.lki) return Math.max(0, pick(item.lki));
      }
      const id =
        n.of === 'self'
          ? self?.id
          : n.of === 'attached'
            ? self?.attached
            : n.of === 'trig'
              ? item?.trig?.card
              : n.of === 'first'
                ? item?.first?.[0]?.id
                : item?.last?.[0]?.id;
      const c = id != null ? g.cards[id] : undefined;
      if (
        (n.of === 'trig' || (n.of === 'self' && item?.trig?.card === self?.id)) &&
        item?.trig?.lki &&
        c?.zone !== 'battlefield'
      )
        return Math.max(0, pick(item.trig.lki));
      return c ? Math.max(0, pick(lkiOf(g, c))) : 0;
    }
  }
}

export const sameTarget = (a: Target, b: Target) => a.t === b.t && a.id === b.id;

export function canAttack(g: Game, c: CardInst): boolean {
  if (!isType(c, 'Creature') || c.tapped) return false;
  const k = stats(g, c).kw;
  return !(k.has('defender') || k.has('pacified') || (c.sick && !k.has('haste')));
}
export function canBlock(g: Game, b: CardInst, a: CardInst): boolean {
  if (!isType(b, 'Creature') || b.tapped) return false;
  const B = stats(g, b),
    A = stats(g, a);
  const bf = faceOf(b),
    af = faceOf(a);
  if (B.kw.has('cantblock') || B.kw.has('pacified') || A.kw.has('unblockable')) return false;
  if (A.kw.has('flying') && !B.kw.has('flying') && !B.kw.has('reach')) return false;
  if (B.kw.has('blockfly') && !A.kw.has('flying')) return false;
  if (A.kw.has('fear') && !(bf.colors.includes('B') || isType(b, 'Artifact'))) return false;
  if (A.kw.has('intimidate') && !(isType(b, 'Artifact') || bf.colors.some((c) => af.colors.includes(c))))
    return false;
  for (const l of ['Plains', 'Island', 'Swamp', 'Mountain', 'Forest'])
    if (
      A.kw.has(`${l.toLowerCase()}walk`) &&
      g.players[b.ctrl].battlefield.some((id) => faceOf(g.cards[id]).subs.includes(l))
    )
      return false;
  return !bf.colors.some((c) => A.pro.has(c));
}
export const defenderPlayer = (g: Game, d: Target): number =>
  d.t === 'player' ? d.id : (g.cards[d.id]?.ctrl ?? 0);
/** Is an "Activate only if you control…" mana ability switched on right now? */
export const manaOn = (g: Game, c: CardInst, a: ManaAbility) =>
  !a.need || countF(g, a.need.f, c.ctrl, c.id) >= a.need.min;
export const attackers = (g: Game) => permanents(g).filter((c) => c.attacking);

export function cloneGame(g: Game): Game {
  const cards: Record<number, CardInst> = {};
  for (const k in g.cards) {
    const c = g.cards[k];
    cards[k] = {
      ...c,
      counters: { ...c.counters },
      tkw: c.tkw.slice(),
      used: c.used.slice(),
      ...(c.spent && { spent: c.spent.slice() }),
    };
  }
  const it = (s: StackItem): StackItem => ({
    ...s,
    effects: s.effects.slice(),
    targets: s.targets.slice(),
    asked: s.asked.slice(),
    last: s.last.slice(),
    first: s.first.slice(),
  });
  const pl = (p: Player): Player => ({
    ...p,
    library: p.library.slice(),
    hand: p.hand.slice(),
    battlefield: p.battlefield.slice(),
    graveyard: p.graveyard.slice(),
    exile: p.exile.slice(),
    command: p.command.slice(),
    pool: { ...p.pool },
    cast: { ...p.cast },
    cmdDmg: { ...p.cmdDmg },
    counters: { ...p.counters },
  });
  return {
    ...g,
    cards,
    players: g.players.map(pl),
    stack: g.stack.map(it),
    triggers: g.triggers.map(it),
    pending: g.pending && { ...g.pending },
    blocksLeft: g.blocksLeft.slice(),
    asked: g.asked.slice(),
    log: g.log.slice(),
  };
}
