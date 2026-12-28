// Works out which permanents to tap for a cost, the way a careful player would:
// colorless and single-color sources first, painful or one-shot sources last.
import type { Card, Game, ManaAbility } from './types.ts';
import { faceOf, hasKeyword, isType, manaAbilityUsable, matches, opponents, sum } from './state.ts';

/** One mana that could be made right now. A Sol Ring counts as two of these. */
interface Unit {
  /** The card that makes it, or FROM_POOL for mana that's already floating. */
  source: number;
  ability: number;
  colors: string[];
  /** Lower gets tapped first. */
  rank: number;
  /** Life lost, by color. */
  pain: Record<string, number>;
  /** Which ability makes which color. */
  abilityFor: Record<string, number>;
  /** It turns mana into other mana, like a Signet, so something else has to go first. */
  needsMana: boolean;
  /** It has to be sacrificed, like a Treasure. */
  oneShot: boolean;
}
const FROM_POOL = -1;
/** Stands in for the ability when a creature is tapped for convoke. */
export const CONVOKE = -1;

export interface Plan {
  units: { source: number; ability: number; color: string; pain: number; oneShot: boolean }[];
  /** Extra mana that gets made along the way and stays floating. */
  spare: { source: number; ability: number; color: string }[];
  fromPool: string[];
  life: number;
}

/** The colors one mana could be. ID and OPP are explained in parse/costs.ts. */
export function abilityColors(game: Game, playerId: number, unit: string[]): string[] {
  const { identity } = game.players[playerId];
  if (unit[0] === 'ID') return identity.length ? identity : ['C'];
  if (unit[0] !== 'OPP') return unit;
  const rivals = opponents(game, playerId);
  const colors = new Set<string>();
  for (const rival of rivals)
    for (const id of rival.battlefield) {
      if (!isType(game.cards[id], 'Land')) continue;
      for (const made of faceOf(game.cards[id]).script.mana.flatMap((ability) => ability.units)) {
        const isPlainColor = made[0].length === 1;
        for (const color of isPlainColor ? made : rival.identity) colors.add(color);
      }
    }
  colors.delete('C');
  // Solo modes have no opposing lands, so be generous instead of leaving the card dead.
  const solo = rivals.every((rival) => rival.seat === 'dummy' || rival.seat === 'horde');
  return !colors.size && solo ? identity : [...colors];
}

/** How much mana an ability makes, after paying for itself. */
const netMana = (ability: ManaAbility) =>
  ability.units.length - sum(ability.cost.mana, (symbol) => (/^\d+$/.test(symbol) ? +symbol : 1));

/** What the mana is for. Some mana can only be spent on certain things. 'any' ignores that. */
export type ManaUse =
  | { cast: Card; /** Convoke: only these creatures may help, and they go first. */ helpers?: number[] }
  | { use: Card }
  | 'any';

function mayBeSpentOn(game: Game, card: Card, { onlyFor }: ManaAbility, use?: ManaUse): boolean {
  if (!onlyFor || use === 'any') return true;
  if (!use) return false;
  const [what, filter] = 'cast' in use ? [use.cast, onlyFor.cast] : [use.use, onlyFor.use];
  return !!filter && matches(game, what, filter, card.controller, card.id);
}

/** Can it make mana right now, without giving up another card? */
function isAvailable(game: Game, card: Card, ability: ManaAbility, use?: ManaUse): boolean {
  const { cost } = ability;
  if (!mayBeSpentOn(game, card, ability, use)) return false;
  const tooNew = isType(card, 'Creature') && card.summoningSick && !hasKeyword(game, card, 'haste');
  if (cost.tap && (card.tapped || tooNew)) return false;
  return !cost.sacrifice && !cost.discard && manaAbilityUsable(game, card, ability);
}

/** Everything a player could tap for mana, best to use first. */
export function manaSources(game: Game, playerId: number, skip?: number, use?: ManaUse): Unit[] {
  const sources = game.players[playerId].battlefield
    .filter((id) => id !== skip)
    .flatMap((id) => unitsFrom(game, playerId, game.cards[id], use));
  return addConvoke(game, playerId, sources, use).sort((a, b) => a.rank - b.rank);
}

/** 702.51: any untapped creature can help, even one that just arrived. */
export const convokers = (game: Game, playerId: number) =>
  game.players[playerId].battlefield.filter(
    (id) => isType(game.cards[id], 'Creature') && !game.cards[id].tapped,
  );

function addConvoke(game: Game, playerId: number, sources: Unit[], use?: ManaUse): Unit[] {
  if (!use || use === 'any' || !('cast' in use) || !faceOf(use.cast).script.convoke) return sources;
  const { helpers } = use;
  const ids = convokers(game, playerId).filter((id) => !helpers || helpers.includes(id));
  // Chosen creatures help by convoke, not with a mana ability they may also have.
  const others = sources.filter(({ source }) => !helpers?.includes(source));
  const units = ids
    .filter((id) => !others.some(({ source }) => source === id))
    .map((id) => ({
      source: id,
      ability: CONVOKE,
      colors: faceOf(game.cards[id]).colors.length ? faceOf(game.cards[id]).colors : ['C'],
      rank: helpers ? CHOSEN : LAST_RESORT,
      pain: {},
      abilityFor: {},
      needsMana: false,
      oneShot: false,
    }));
  return [...others, ...units];
}
const CHOSEN = -5;
const LAST_RESORT = 20;

interface IndexedAbility {
  ability: ManaAbility;
  index: number;
}

function unitsFrom(game: Game, playerId: number, card: Card, use?: ManaUse): Unit[] {
  const available: IndexedAbility[] = faceOf(card)
    .script.mana.map((ability, index) => ({ ability, index }))
    .filter(({ ability }) => isAvailable(game, card, ability, use));
  if (!available.length) return [];
  // Creatures might be needed for combat, so lands and rocks go first.
  const baseRank = (isType(card, 'Land') ? 1 : 2) + (isType(card, 'Creature') ? 4 : 0);

  // Never sacrifice a land that could just tap.
  const reusable = available.filter(({ ability }) => !ability.cost.sacrificeSelf);
  const best = (reusable.length ? reusable : available).reduce((a, b) =>
    netMana(b.ability) > netMana(a.ability) ? b : a,
  );
  if (netMana(best.ability) > 1) return bigSource(game, playerId, card, best, baseRank);

  const unit = singleSource(game, playerId, card, available, baseRank);
  return unit ? [unit] : [];
}

/** Something that makes two or more at once, like Sol Ring. */
function bigSource(
  game: Game,
  playerId: number,
  card: Card,
  { ability, index }: IndexedAbility,
  baseRank: number,
): Unit[] {
  const oneShot = !!ability.cost.sacrificeSelf;
  return ability.units.slice(0, netMana(ability)).map((made) => {
    const colors = abilityColors(game, playerId, made);
    return {
      source: card.id,
      ability: index,
      colors,
      rank: (colors.includes('C') ? 0 : baseRank) + (oneShot ? 9 : 0),
      pain: {},
      abilityFor: Object.fromEntries(colors.map((color) => [color, index])),
      needsMana: false,
      oneShot,
    };
  });
}

/** Something that makes one mana, perhaps in different ways: a painland, a Signet, a Treasure. */
function singleSource(
  game: Game,
  playerId: number,
  card: Card,
  available: IndexedAbility[],
  baseRank: number,
): Unit | null {
  const pain: Record<string, number> = {};
  const abilityFor: Record<string, number> = {};
  let needsMana = true;
  let oneShot = true;
  for (const { ability, index } of available)
    for (const color of ability.units.flatMap((made) => abilityColors(game, playerId, made))) {
      const hurts = ability.pain ?? 0;
      if (!(color in pain) || hurts < pain[color]) {
        pain[color] = hurts;
        abilityFor[color] = index;
      }
      if (!ability.cost.mana.length) needsMana = false;
      if (!ability.cost.sacrificeSelf) oneShot = false;
    }
  const colors = Object.keys(abilityFor);
  if (!colors.length) return null;
  const alwaysHurts = Object.values(pain).every((life) => life > 0);
  const rank =
    baseRank + colors.length * 0.3 + (needsMana ? 0.5 : 0) + (oneShot ? 9 : 0) + (alwaysHurts ? 1 : 0);
  return {
    source: card.id,
    ability: available[0].index,
    colors,
    rank,
    pain,
    abilityFor,
    needsMana,
    oneShot,
  };
}

/** One colored symbol in a cost, and the colors that can pay for it. */
interface Pip {
  colors: string[];
  /** Phyrexian mana, which can be paid with 2 life instead. */
  orLife: boolean;
}

function readCost(cost: string[], x: number): { generic: number; pips: Pip[] } {
  let generic = 0;
  const pips: Pip[] = [];
  for (const symbol of cost) {
    if (/^\d+$/.test(symbol)) generic += +symbol;
    else if (symbol === 'S') generic++;
    else if (symbol === 'X') generic += x;
    else if (symbol.includes('/')) {
      const parts = symbol.split('/');
      if (parts.includes('P')) pips.push({ colors: [parts[0]], orLife: true });
      else pips.push({ colors: parts.filter((part) => part !== '2'), orLife: false });
    } else pips.push({ colors: [symbol], orLife: false });
  }
  return { generic, pips };
}

const floatingMana = (game: Game, playerId: number): Unit[] =>
  (['C', 'W', 'U', 'B', 'R', 'G'] as const).flatMap((color) =>
    Array.from({ length: game.players[playerId].manaPool[color] }, () => ({
      source: FROM_POOL,
      ability: 0,
      colors: [color],
      rank: -1,
      pain: {},
      abilityFor: {},
      needsMana: false,
      oneShot: false,
    })),
  );

const canPay = (unit: Unit, pip: Pip) => pip.colors.some((color) => unit.colors.includes(color));

/**
 * Gives every colored symbol its own mana. If a source is taken, it looks for another way to pay the
 * symbol that took it, so a dual land is never wasted on a color something else could make.
 * Returns which pip each unit pays for, or null if it can't be done.
 */
function payPips(pips: Pip[], units: Unit[], lifeTotal: number): { paysFor: number[]; life: number } | null {
  const NOTHING = -1;
  const paysFor = units.map(() => NOTHING);
  const choices = (pip: Pip) => units.filter((unit) => canPay(unit, pip)).length;
  const hardestFirst = pips.map((_, i) => i).sort((a, b) => choices(pips[a]) - choices(pips[b]));
  let life = 0;
  for (const pip of hardestFirst) {
    const tried = new Set<number>();
    const findMana = (wanted: number): boolean =>
      units.some((unit, i) => {
        if (tried.has(i) || !canPay(unit, pips[wanted])) return false;
        tried.add(i);
        const isFree = paysFor[i] === NOTHING || findMana(paysFor[i]);
        if (isFree) paysFor[i] = wanted;
        return isFree;
      });
    if (findMana(pip)) continue;
    if (!pips[pip].orLife || lifeTotal <= life + 2) return null;
    life += 2;
  }
  return { paysFor, life };
}

/** The least painful color a unit can make, preferring colorless when it doesn't matter. */
function pickColor(unit: Unit, wanted?: string[]): string {
  const colors = wanted ? unit.colors.filter((color) => wanted.includes(color)) : [...unit.colors];
  const painOf = (color: string) => unit.pain[color] ?? 0;
  return colors.sort((a, b) => painOf(a) - painOf(b) || (a === 'C' ? -1 : 0))[0];
}

/** How to pay a cost, or null if it can't be paid. Changes nothing. */
export function planMana(
  game: Game,
  playerId: number,
  cost: string[],
  x = 0,
  skip?: number,
  use?: ManaUse,
): Plan | null {
  const { generic, pips } = readCost(cost, x);
  const plan: Plan = { units: [], spare: [], fromPool: [], life: 0 };
  if (!pips.length && !generic) return plan;
  const units = [...floatingMana(game, playerId), ...manaSources(game, playerId, skip, use)];
  const paid = payPips(pips, units, game.players[playerId].life);
  if (!paid) return null;
  const { paysFor } = paid;
  plan.life = paid.life;

  // Generic costs take whatever is left, starting with cards that are being tapped anyway.
  const alreadyTapping = new Set(units.filter((unit, i) => paysFor[i] >= 0).map((unit) => unit.source));
  alreadyTapping.delete(FROM_POOL);
  const isTapping = (i: number) => (alreadyTapping.has(units[i].source) ? 1 : 0);
  const isChosen = (i: number) => (units[i].rank === CHOSEN ? 1 : 0);
  const free = units
    .map((_, i) => i)
    .filter((i) => paysFor[i] < 0)
    .sort(
      (a, b) => isChosen(b) - isChosen(a) || isTapping(b) - isTapping(a) || units[a].rank - units[b].rank,
    );
  if (free.length < generic) return null;
  const forGeneric = new Set(free.slice(0, generic));
  const isUsed = (i: number) => paysFor[i] >= 0 || forGeneric.has(i);

  const tapped = new Set<number>();
  const tap = (unit: Unit, color: string) => {
    tapped.add(unit.source);
    plan.units.push({
      source: unit.source,
      ability: unit.abilityFor[color] ?? unit.ability,
      color,
      pain: unit.pain[color] ?? 0,
      oneShot: unit.oneShot,
    });
  };
  units.forEach((unit, i) => {
    if (!isUsed(i)) return;
    const color = pickColor(unit, paysFor[i] >= 0 ? pips[paysFor[i]].colors : undefined);
    if (unit.source === FROM_POOL) plan.fromPool.push(color);
    else tap(unit, color);
  });

  // A Signet needs another mana to turn on, and gives one back.
  const used = units.filter((_, i) => isUsed(i));
  if (used.length && used.every((unit) => unit.needsMana)) {
    const starter = units.findIndex(
      (unit, i) => !isUsed(i) && !unit.needsMana && unit.source !== FROM_POOL && !tapped.has(unit.source),
    );
    if (starter < 0) return null;
    tap(units[starter], pickColor(units[starter]));
    forGeneric.add(starter);
    const signet = used[0];
    const spentColor = plan.units.find((unit) => unit.source === signet.source)?.color;
    const otherColor = signet.colors.find((color) => color !== spentColor) ?? signet.colors[0];
    plan.spare.push({ source: signet.source, ability: signet.ability, color: otherColor });
  }
  // Tapping a Sol Ring for one mana leaves the other one floating. Restricted mana isn't kept: the pool
  // doesn't remember what it was for.
  units.forEach((unit, i) => {
    if (unit.source !== FROM_POOL && tapped.has(unit.source) && !isUsed(i) && !isRestricted(game, unit))
      plan.spare.push({ source: unit.source, ability: unit.ability, color: unit.colors[0] });
  });
  return plan;
}

const isRestricted = (game: Game, { source, ability }: Unit) =>
  !!faceOf(game.cards[source]).script.mana[ability]?.onlyFor;

export const manaAvailable = (game: Game, playerId: number) =>
  manaSources(game, playerId, undefined, 'any').length +
  sum(Object.values(game.players[playerId].manaPool), (amount) => amount);
