// Works out which permanents to tap for a cost, the way a careful player would:
// colourless and single-colour sources first, painful or one-shot sources last.
import type { Game, ManaAbility } from './types.ts';
import { faceOf, hasKeyword, manaAbilityUsable, isType, opponents, statsOf } from './state.ts';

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

export function abilityColors(game: Game, playerId: number, unit: string[]): string[] {
  if (unit[0] === 'ID')
    return game.players[playerId].identity.length ? game.players[playerId].identity : ['C'];
  if (unit[0] === 'OPP') {
    const s = new Set<string>();
    for (const player of opponents(game, playerId))
      for (const id of player.battlefield)
        if (isType(game.cards[id], 'Land'))
          for (const ability of faceOf(game.cards[id]).script.mana)
            for (const u of ability.units)
              if (u[0].length === 1) u.forEach((c) => s.add(c));
              else player.identity.forEach((c) => s.add(c));
    s.delete('C');
    // Solo modes have no opposing lands, so be generous instead of leaving the card dead.
    if (
      !s.size &&
      opponents(game, playerId).every((player) => player.seat === 'dummy' || player.seat === 'horde')
    )
      return game.players[playerId].identity;
    return [...s];
  }
  return unit;
}

export function manaSources(game: Game, playerId: number, skip?: number): Unit[] {
  const out: Unit[] = [];
  for (const id of game.players[playerId].battlefield) {
    const card = game.cards[id];
    if (id === skip) continue;
    const abs = faceOf(card).script.mana;
    if (!abs.length) continue;
    const creature = isType(card, 'Creature');
    const ok = abs
      .map((ability, i) => ({ a: ability, i }))
      .filter(
        ({ a: ability }) =>
          !(
            ability.cost.tap &&
            (card.tapped || (creature && card.summoningSick && !hasKeyword(game, card, 'haste')))
          ) &&
          !ability.cost.sacrifice &&
          !ability.cost.discard &&
          manaAbilityUsable(game, card, ability),
      );
    if (!ok.length) continue;
    const isFilter = (ability: ManaAbility) => ability.cost.mana.length > 0;
    const keep = ok.filter(({ a: ability }) => !ability.cost.sacrificeSelf);
    const best = (keep.length ? keep : ok).reduce((x, y) => (net(y.a) > net(x.a) ? y : x)); // never sacrifice a land that could just tap
    const base = (isType(card, 'Land') ? 1 : 2) + (creature ? 4 : 0);
    if (net(best.a) > 1) {
      const n = net(best.a); // e.g. Sol Ring
      best.a.units.slice(0, n).forEach((u) => {
        const cs = abilityColors(game, playerId, u);
        out.push({
          src: id,
          ab: best.i,
          colors: cs,
          rank: (cs.includes('C') ? 0 : base) + (best.a.cost.sacrificeSelf ? 9 : 0),
          pain: {},
          abOf: Object.fromEntries(cs.map((x) => [x, best.i])),
          filter: false,
          sac: !!best.a.cost.sacrificeSelf,
        });
      });
      continue;
    }
    const pain: Record<string, number> = {},
      abOf: Record<string, number> = {};
    let filter = true,
      sac = true;
    for (const { a: ability, i } of ok)
      for (const u of ability.units)
        for (const col of abilityColors(game, playerId, u)) {
          const pn = ability.pain ?? 0;
          if (!(col in pain) || pn < pain[col]) {
            pain[col] = pn;
            abOf[col] = i;
          }
          if (!isFilter(ability)) filter = false;
          if (!ability.cost.sacrificeSelf) sac = false;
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
const net = (ability: ManaAbility) =>
  ability.units.length - ability.cost.mana.reduce((s, x) => s + (/^\d+$/.test(x) ? +x : 1), 0);

export function planMana(game: Game, playerId: number, cost: string[], x = 0, skip?: number): Plan | null {
  const player = game.players[playerId];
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
    for (let i = 0; i < player.manaPool[c]; i++)
      units.push({ src: -1, ab: 0, colors: [c], rank: -1, pain: {}, abOf: {}, filter: false, sac: false });
  units.push(...manaSources(game, playerId, skip));
  const owner = new Array<number>(units.length).fill(-1); // pip index using the unit
  const can = (source: Unit, i: number) => pips[i].want.some((c) => source.colors.includes(c));
  const order = pips
    .map((_, i) => i)
    .sort(
      (a, b) =>
        units.filter((source) => can(source, a)).length - units.filter((source) => can(source, b)).length,
    );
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
      if (pips[i].phy && player.life > life + 2) {
        life += 2;
        paid.add(i);
      } else return null;
    }
  }
  const usedSrc = new Set(
    units.filter((source, k) => owner[k] >= 0 && source.src >= 0).map((source) => source.src),
  );
  const free = units
    .map((source, k) => k)
    .filter((k) => owner[k] < 0)
    .sort(
      (a, b) =>
        (usedSrc.has(units[b].src) ? 1 : 0) - (usedSrc.has(units[a].src) ? 1 : 0) ||
        units[a].rank - units[b].rank,
    );
  if (free.length < generic) return null;
  const chosen = new Set<number>(free.slice(0, generic));
  const plan: Plan = { units: [], spare: [], pool: [], life };
  const pick = (source: Unit, want?: string[]) => {
    const o = want ? source.colors.filter((c) => want.includes(c)) : source.colors.slice();
    return o.sort((a, b) => (source.pain[a] ?? 0) - (source.pain[b] ?? 0) || (a === 'C' ? -1 : 0))[0];
  };
  const tapped = new Set<number>();
  let real = 0,
    filt = 0;
  units.forEach((source, k) => {
    if (owner[k] < 0 && !chosen.has(k)) return;
    const color = pick(source, owner[k] >= 0 ? pips[owner[k]].want : undefined);
    if (source.src < 0) {
      plan.pool.push(color);
      real++;
      return;
    }
    if (source.filter) filt++;
    else real++;
    tapped.add(source.src);
    plan.units.push({
      src: source.src,
      ab: source.abOf[color] ?? source.ab,
      color,
      pain: source.pain[color] ?? 0,
      sac: source.sac,
    });
  });
  if (filt && !real) {
    // a Signet needs another mana to turn on, and gives one back
    const feed = units.findIndex(
      (unit, k) => owner[k] < 0 && !chosen.has(k) && !unit.filter && unit.src >= 0 && !tapped.has(unit.src),
    );
    if (feed < 0) return null;
    const source = units[feed],
      c = pick(source);
    tapped.add(source.src);
    plan.units.push({
      src: source.src,
      ab: source.abOf[c] ?? source.ab,
      color: c,
      pain: source.pain[c] ?? 0,
      sac: source.sac,
    });
    chosen.add(feed);
    const sig = units.find((unit, k) => unit.filter && (owner[k] >= 0 || chosen.has(k)))!;
    plan.spare.push({
      src: sig.src,
      ab: sig.ab,
      color: sig.colors.find((q) => q !== plan.units.find((z) => z.src === sig.src)?.color) ?? sig.colors[0],
    });
  }
  units.forEach((source, k) => {
    if (source.src >= 0 && tapped.has(source.src) && owner[k] < 0 && !chosen.has(k))
      plan.spare.push({ src: source.src, ab: source.ab, color: source.colors[0] });
  });
  return plan;
}
export const manaAvailable = (game: Game, playerId: number) =>
  manaSources(game, playerId).length +
  Object.values(game.players[playerId].manaPool).reduce((a, b) => a + b, 0);
export { statsOf };
