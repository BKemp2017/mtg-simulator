// Works out which permanents to tap for a cost, the way a careful player would:
// colourless and single-colour sources first, painful or one-shot sources last.
import type { Game, ManaAbility } from './types.ts';
import { faceOf, has, manaOn, isType, opps, stats } from './state.ts';

interface Unit {
  src: number;
  ab: number;
  colors: string[];
  rank: number;
  pain: Record<string, number>;
  abOf: Record<string, number>;
  filter: boolean;
  sac: boolean;
}
export interface Plan {
  units: { src: number; ab: number; color: string; pain: number; sac: boolean }[];
  spare: { src: number; ab: number; color: string }[];
  pool: string[];
  life: number;
}

export function abilityColors(g: Game, p: number, unit: string[]): string[] {
  if (unit[0] === 'ID') return g.players[p].identity.length ? g.players[p].identity : ['C'];
  if (unit[0] === 'OPP') {
    const s = new Set<string>();
    for (const q of opps(g, p))
      for (const id of q.battlefield)
        if (isType(g.cards[id], 'Land'))
          for (const m of faceOf(g.cards[id]).script.mana)
            for (const u of m.units)
              if (u[0].length === 1) u.forEach((c) => s.add(c));
              else q.identity.forEach((c) => s.add(c));
    s.delete('C');
    // Solo modes have no opposing lands, so be generous instead of leaving the card dead.
    if (!s.size && opps(g, p).every((q) => q.seat === 'dummy' || q.seat === 'horde'))
      return g.players[p].identity;
    return [...s];
  }
  return unit;
}

export function manaSources(g: Game, p: number, skip?: number): Unit[] {
  const out: Unit[] = [];
  for (const id of g.players[p].battlefield) {
    const c = g.cards[id];
    if (id === skip) continue;
    const abs = faceOf(c).script.mana;
    if (!abs.length) continue;
    const creature = isType(c, 'Creature');
    const ok = abs
      .map((a, i) => ({ a, i }))
      .filter(
        ({ a }) =>
          !(a.cost.tap && (c.tapped || (creature && c.sick && !has(g, c, 'haste')))) &&
          !a.cost.sac &&
          !a.cost.discard &&
          manaOn(g, c, a),
      );
    if (!ok.length) continue;
    const isFilter = (a: ManaAbility) => a.cost.mana.length > 0;
    const keep = ok.filter(({ a }) => !a.cost.sacSelf);
    const best = (keep.length ? keep : ok).reduce((x, y) => (net(y.a) > net(x.a) ? y : x)); // never sacrifice a land that could just tap
    const base = (isType(c, 'Land') ? 1 : 2) + (creature ? 4 : 0);
    if (net(best.a) > 1) {
      const n = net(best.a); // e.g. Sol Ring
      best.a.units.slice(0, n).forEach((u) => {
        const cs = abilityColors(g, p, u);
        out.push({
          src: id,
          ab: best.i,
          colors: cs,
          rank: (cs.includes('C') ? 0 : base) + (best.a.cost.sacSelf ? 9 : 0),
          pain: {},
          abOf: Object.fromEntries(cs.map((x) => [x, best.i])),
          filter: false,
          sac: !!best.a.cost.sacSelf,
        });
      });
      continue;
    }
    const pain: Record<string, number> = {},
      abOf: Record<string, number> = {};
    let filter = true,
      sac = true;
    for (const { a, i } of ok)
      for (const u of a.units)
        for (const col of abilityColors(g, p, u)) {
          const pn = a.pain ?? 0;
          if (!(col in pain) || pn < pain[col]) {
            pain[col] = pn;
            abOf[col] = i;
          }
          if (!isFilter(a)) filter = false;
          if (!a.cost.sacSelf) sac = false;
        }
    const colors = Object.keys(abOf);
    if (!colors.length) continue;
    out.push({
      src: id,
      ab: ok[0].i,
      colors,
      rank:
        base +
        colors.length * 0.3 +
        (filter ? 0.5 : 0) +
        (sac ? 9 : 0) +
        (Object.values(pain).every((x) => x > 0) ? 1 : 0),
      pain,
      abOf,
      filter,
      sac,
    });
  }
  return out.sort((a, b) => a.rank - b.rank);
}
const net = (a: ManaAbility) =>
  a.units.length - a.cost.mana.reduce((s, x) => s + (/^\d+$/.test(x) ? +x : 1), 0);

export function planMana(g: Game, p: number, cost: string[], x = 0, skip?: number): Plan | null {
  const P = g.players[p];
  let generic = 0;
  const pips: { want: string[]; phy: boolean }[] = [];
  for (const s of cost) {
    if (/^\d+$/.test(s)) generic += +s;
    else if (s === 'S') generic++;
    else if (s === 'X') generic += x;
    else if (s.includes('/')) {
      const o = s.split('/');
      if (o.includes('P')) pips.push({ want: [o[0]], phy: true });
      else pips.push({ want: o.filter((c) => c !== '2'), phy: false });
    } else pips.push({ want: [s], phy: false });
  }
  if (!pips.length && !generic) return { units: [], spare: [], pool: [], life: 0 };
  const units: Unit[] = [];
  for (const c of ['C', 'W', 'U', 'B', 'R', 'G'] as const)
    for (let i = 0; i < P.pool[c]; i++)
      units.push({ src: -1, ab: 0, colors: [c], rank: -1, pain: {}, abOf: {}, filter: false, sac: false });
  units.push(...manaSources(g, p, skip));
  const owner = new Array<number>(units.length).fill(-1); // pip index using the unit
  const can = (u: Unit, i: number) => pips[i].want.some((c) => u.colors.includes(c));
  const order = pips
    .map((_, i) => i)
    .sort((a, b) => units.filter((u) => can(u, a)).length - units.filter((u) => can(u, b)).length);
  let life = 0;
  const paid = new Set<number>();
  for (const i of order) {
    const seen = new Set<number>();
    const tryPip = (j: number): boolean => {
      for (let k = 0; k < units.length; k++) {
        if (seen.has(k) || !can(units[k], j)) continue;
        seen.add(k);
        if (owner[k] < 0 || tryPip(owner[k])) {
          owner[k] = j;
          return true;
        }
      }
      return false;
    };
    if (!tryPip(i)) {
      if (pips[i].phy && P.life > life + 2) {
        life += 2;
        paid.add(i);
      } else return null;
    }
  }
  const usedSrc = new Set(units.filter((u, k) => owner[k] >= 0 && u.src >= 0).map((u) => u.src));
  const free = units
    .map((u, k) => k)
    .filter((k) => owner[k] < 0)
    .sort(
      (a, b) =>
        (usedSrc.has(units[b].src) ? 1 : 0) - (usedSrc.has(units[a].src) ? 1 : 0) ||
        units[a].rank - units[b].rank,
    );
  if (free.length < generic) return null;
  const chosen = new Set<number>(free.slice(0, generic));
  const plan: Plan = { units: [], spare: [], pool: [], life };
  const pick = (u: Unit, want?: string[]) => {
    const o = want ? u.colors.filter((c) => want.includes(c)) : u.colors.slice();
    return o.sort((a, b) => (u.pain[a] ?? 0) - (u.pain[b] ?? 0) || (a === 'C' ? -1 : 0))[0];
  };
  const tapped = new Set<number>();
  let real = 0,
    filt = 0;
  units.forEach((u, k) => {
    if (owner[k] < 0 && !chosen.has(k)) return;
    const color = pick(u, owner[k] >= 0 ? pips[owner[k]].want : undefined);
    if (u.src < 0) {
      plan.pool.push(color);
      real++;
      return;
    }
    if (u.filter) filt++;
    else real++;
    tapped.add(u.src);
    plan.units.push({ src: u.src, ab: u.abOf[color] ?? u.ab, color, pain: u.pain[color] ?? 0, sac: u.sac });
  });
  if (filt && !real) {
    // a Signet needs another mana to turn on, and gives one back
    const feed = units.findIndex(
      (u, k) => owner[k] < 0 && !chosen.has(k) && !u.filter && u.src >= 0 && !tapped.has(u.src),
    );
    if (feed < 0) return null;
    const u = units[feed],
      c = pick(u);
    tapped.add(u.src);
    plan.units.push({ src: u.src, ab: u.abOf[c] ?? u.ab, color: c, pain: u.pain[c] ?? 0, sac: u.sac });
    chosen.add(feed);
    const sig = units.find((v, k) => v.filter && (owner[k] >= 0 || chosen.has(k)))!;
    plan.spare.push({
      src: sig.src,
      ab: sig.ab,
      color: sig.colors.find((q) => q !== plan.units.find((z) => z.src === sig.src)?.color) ?? sig.colors[0],
    });
  }
  units.forEach((u, k) => {
    if (u.src >= 0 && tapped.has(u.src) && owner[k] < 0 && !chosen.has(k))
      plan.spare.push({ src: u.src, ab: u.ab, color: u.colors[0] });
  });
  return plan;
}
export const manaAvailable = (g: Game, p: number) =>
  manaSources(g, p).length + Object.values(g.players[p].pool).reduce((a, b) => a + b, 0);
export { stats };
