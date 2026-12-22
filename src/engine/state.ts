// Reading the board: characteristics, filters, counting. No mutation here.
import type {
  Card,
  Face,
  Filter,
  Game,
  LastKnown,
  ManaAbility,
  Amount,
  Player,
  StackItem,
  Static,
  Target,
} from './types.ts';
import { getDef } from './cards.ts';

export const faceOf = (card: Card): Face => {
  const definition = getDef(card.def);
  return definition.faces[card.face] ?? definition.faces[0];
};
export const nameOf = (game: Game, id: number) => (game.cards[id] ? faceOf(game.cards[id]).name : 'a card');
export const livingPlayers = (game: Game) => game.players.filter((player) => !player.lost);
export const opponents = (game: Game, playerId: number) =>
  game.players.filter((player) => player.id !== playerId && !player.lost);
export const isType = (card: Card, t: string) =>
  (t === 'Creature' && card.crewed) || faceOf(card).types.includes(t);
export const manaValueOf = (card: Card) => (card.token ? 0 : getDef(card.def).manaValue);

export interface Stats {
  power: number;
  toughness: number;
  keywords: Set<string>;
  protection: Set<string>;
}
interface Board {
  version: number;
  stats: Map<number, Stats>;
  statics: { source: Card; ability: Static }[];
}
const cache = new WeakMap<Game, Board>();
function board(game: Game): Board {
  let b = cache.get(game);
  if (b && b.version === game.version) return b;
  b = { version: game.version, stats: new Map(), statics: [] };
  for (const player of game.players)
    for (const id of player.battlefield) {
      const card = game.cards[id];
      for (const ability of faceOf(card).script.statics) b.statics.push({ source: card, ability });
    }
  cache.set(game, b);
  return b;
}
export const statics = (game: Game) => board(game).statics;

export function statsOf(game: Game, card: Card): Stats {
  const b = board(game);
  const had = b.stats.get(card.id);
  if (had) return had;
  const face = faceOf(card);
  const stats: Stats = {
    power: face.power ?? 0,
    toughness: face.toughness ?? 0,
    keywords: new Set(face.script.keywords),
    protection: new Set(face.script.protection),
  };
  b.stats.set(card.id, stats); // set first so a self-referencing count sees base values instead of recursing
  for (const ability of face.script.statics)
    if (ability.kind === 'setPowerToughness') {
      const n = amountOf(game, ability.amount, card.controller, card);
      if (ability.power) stats.power += n;
      if (ability.toughness) stats.toughness += n;
    }
  if (card.zone !== 'battlefield') return stats;
  for (const { source, ability } of b.statics) {
    if (ability.kind !== 'anthem') continue;
    const hit =
      ability.filter === 'attached'
        ? source.attached === card.id
        : ability.filter === 'self'
          ? source.id === card.id
          : couldApplyTo(card, ability.filter) &&
            matches(game, card, ability.filter, source.controller, source.id, true);
    if (!hit) continue;
    const a = amountOf(game, ability.power, source.controller, source),
      t = amountOf(game, ability.toughness, source.controller, source);
    stats.power += ability.negative?.[0] ? -a : a;
    stats.toughness += ability.negative?.[1] ? -t : t;
    addKeywords(stats, ability.keywords);
  }
  const n = (card.counters['+1/+1'] ?? 0) - (card.counters['-1/-1'] ?? 0);
  stats.power += card.tempPower + n;
  stats.toughness += card.tempToughness + n;
  addKeywords(stats, card.tempKeywords);
  for (const k in card.counters) if (card.counters[k] > 0 && KEYWORD_COUNTERS.has(k)) stats.keywords.add(k); // 122.1b
  return stats;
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
const couldApplyTo = (card: Card, filter: Filter) =>
  filter.types || filter.subtypes || filter.token !== undefined
    ? isType(card, 'Creature') || !!filter.types?.some((t) => isType(card, t))
    : true;
const addKeywords = (stats: Stats, kw: string[]) => {
  for (const k of kw)
    if (k.startsWith('pro')) stats.protection.add(k.slice(3));
    else stats.keywords.add(k);
};
export const hasKeyword = (game: Game, card: Card, k: string) => statsOf(game, card).keywords.has(k);
export const lastKnownOf = (game: Game, card: Card): LastKnown => {
  const stats = statsOf(game, card);
  return {
    controller: card.controller,
    owner: card.owner,
    power: stats.power,
    toughness: stats.toughness,
    manaValue: manaValueOf(card),
  };
};

/** base=true skips checks that would need computed stats (used while computing them). */
export function matches(
  game: Game,
  card: Card,
  filter: Filter,
  you: number,
  sourceId?: number,
  base = false,
): boolean {
  const face = faceOf(card);
  if (
    filter.types &&
    !(filter.allTypes
      ? filter.types.every((t) => isType(card, t))
      : filter.types.some((t) => isType(card, t)))
  )
    return false;
  if (filter.notTypes?.some((t) => isType(card, t))) return false;
  if (filter.subtypes && !filter.subtypes.some((s) => face.subtypes.includes(s))) return false;
  if (filter.notSubtypes?.some((s) => face.subtypes.includes(s))) return false;
  if (filter.supertypes && !filter.supertypes.every((s) => face.supertypes.includes(s))) return false;
  if (filter.notSupertypes?.some((s) => face.supertypes.includes(s))) return false;
  if (filter.colors && !filter.colors.some((s) => face.colors.includes(s))) return false;
  if (filter.notColors?.some((s) => face.colors.includes(s))) return false;
  if (filter.colorless && face.colors.length) return false;
  if (filter.controller === 'you' && card.controller !== you) return false;
  if ((filter.controller === 'opponent' || filter.controller === 'notYou') && card.controller === you)
    return false;
  if (filter.token !== undefined && card.token !== filter.token) return false;
  if (filter.other && card.id === sourceId) return false;
  if (filter.commander && !card.commander) return false;
  if (filter.tapped && !card.tapped) return false;
  if (filter.untapped && card.tapped) return false;
  if (filter.attacking || filter.blocking)
    if (!((filter.attacking && card.attacking) || (filter.blocking && card.blocking !== null))) return false;
  if (filter.minManaValue !== undefined && manaValueOf(card) < filter.minManaValue) return false;
  if (filter.maxManaValue !== undefined && manaValueOf(card) > filter.maxManaValue) return false;
  if (filter.keyword || filter.notKeyword) {
    const k = base ? new Set([...face.script.keywords, ...card.tempKeywords]) : statsOf(game, card).keywords;
    if (filter.keyword && !k.has(filter.keyword)) return false;
    if (filter.notKeyword && k.has(filter.notKeyword)) return false;
  }
  if (filter.minPower !== undefined || filter.maxPower !== undefined || filter.maxToughness !== undefined) {
    const s = base ? { power: face.power ?? 0, toughness: face.toughness ?? 0 } : statsOf(game, card);
    if (filter.minPower !== undefined && s.power < filter.minPower) return false;
    if (filter.maxPower !== undefined && s.power > filter.maxPower) return false;
    if (filter.maxToughness !== undefined && s.toughness > filter.maxToughness) return false;
  }
  return true;
}
export const permanents = (game: Game): Card[] =>
  game.players.flatMap((player) => player.battlefield.map((id) => game.cards[id]));
export const countMatching = (game: Game, filter: Filter, you: number, sourceId?: number) => {
  let n = 0;
  for (const player of game.players)
    for (const id of player.battlefield) if (matches(game, game.cards[id], filter, you, sourceId, true)) n++;
  return n;
};

export function amountOf(game: Game, amount: Amount, you: number, self?: Card, item?: StackItem): number {
  switch (amount.kind) {
    case 'number':
      return amount.value;
    case 'x':
      return item?.x ?? 0;
    case 'opponentCount':
      return opponents(game, you).length;
    case 'previous':
      return item?.previousAmount ?? 0;
    case 'count': {
      const player = game.players[you];
      const c = amount.zone
        ? player[amount.zone].filter((id) =>
            matches(game, game.cards[id], amount.filter, you, undefined, true),
          ).length
        : countMatching(game, amount.filter, you, self?.id);
      return c * (amount.times ?? 1);
    }
    case 'stat': {
      const pick = (lastKnown: LastKnown) =>
        amount.stat === 'power'
          ? lastKnown.power
          : amount.stat === 'toughness'
            ? lastKnown.toughness
            : lastKnown.manaValue;
      if (amount.of === 'target') {
        if (item?.lastKnown) return Math.max(0, pick(item.lastKnown));
      }
      const id =
        amount.of === 'self'
          ? self?.id
          : amount.of === 'attached'
            ? self?.attached
            : amount.of === 'cause'
              ? item?.cause?.card
              : amount.of === 'first'
                ? item?.firstTargets?.[0]?.id
                : item?.lastTargets?.[0]?.id;
      const card = id != null ? game.cards[id] : undefined;
      if (
        (amount.of === 'cause' || (amount.of === 'self' && item?.cause?.card === self?.id)) &&
        item?.cause?.lastKnown &&
        card?.zone !== 'battlefield'
      )
        return Math.max(0, pick(item.cause.lastKnown));
      return card ? Math.max(0, pick(lastKnownOf(game, card))) : 0;
    }
  }
}

export const sameTarget = (a: Target, b: Target) => a.kind === b.kind && a.id === b.id;

export function canAttack(game: Game, card: Card): boolean {
  if (!isType(card, 'Creature') || card.tapped) return false;
  const k = statsOf(game, card).keywords;
  return !(k.has('defender') || k.has('pacified') || (card.summoningSick && !k.has('haste')));
}
export function canBlock(game: Game, b: Card, a: Card): boolean {
  if (!isType(b, 'Creature') || b.tapped) return false;
  const stats = statsOf(game, b),
    size = statsOf(game, a);
  const face = faceOf(b),
    cardFace = faceOf(a);
  if (stats.keywords.has('cantblock') || stats.keywords.has('pacified') || size.keywords.has('unblockable'))
    return false;
  if (size.keywords.has('flying') && !stats.keywords.has('flying') && !stats.keywords.has('reach'))
    return false;
  if (stats.keywords.has('blockfly') && !size.keywords.has('flying')) return false;
  if (size.keywords.has('fear') && !(face.colors.includes('B') || isType(b, 'Artifact'))) return false;
  if (
    size.keywords.has('intimidate') &&
    !(isType(b, 'Artifact') || face.colors.some((c) => cardFace.colors.includes(c)))
  )
    return false;
  for (const l of ['Plains', 'Island', 'Swamp', 'Mountain', 'Forest'])
    if (
      size.keywords.has(`${l.toLowerCase()}walk`) &&
      game.players[b.controller].battlefield.some((id) => faceOf(game.cards[id]).subtypes.includes(l))
    )
      return false;
  return !face.colors.some((c) => size.protection.has(c));
}
export const defenderPlayer = (game: Game, target: Target): number =>
  target.kind === 'player' ? target.id : (game.cards[target.id]?.controller ?? 0);
/** Is an "Activate only if you control…" mana ability switched on right now? */
export const manaAbilityUsable = (game: Game, card: Card, ability: ManaAbility) =>
  !ability.requires ||
  countMatching(game, ability.requires.filter, card.controller, card.id) >= ability.requires.min;
export const attackers = (game: Game) => permanents(game).filter((card) => card.attacking);

export function cloneGame(game: Game): Game {
  const cards: Record<number, Card> = {};
  for (const k in game.cards) {
    const card = game.cards[k];
    cards[k] = {
      ...card,
      counters: { ...card.counters },
      tempKeywords: card.tempKeywords.slice(),
      usedAbilities: card.usedAbilities.slice(),
      ...(card.spentAbilities && { spentAbilities: card.spentAbilities.slice() }),
    };
  }
  const item = (entry: StackItem): StackItem => ({
    ...entry,
    effects: entry.effects.slice(),
    targets: entry.targets.slice(),
    asked: entry.asked.slice(),
    lastTargets: entry.lastTargets.slice(),
    firstTargets: entry.firstTargets.slice(),
  });
  const pl = (player: Player): Player => ({
    ...player,
    library: player.library.slice(),
    hand: player.hand.slice(),
    battlefield: player.battlefield.slice(),
    graveyard: player.graveyard.slice(),
    exile: player.exile.slice(),
    command: player.command.slice(),
    manaPool: { ...player.manaPool },
    timesCast: { ...player.timesCast },
    commanderDamage: { ...player.commanderDamage },
    counters: { ...player.counters },
  });
  return {
    ...game,
    cards,
    players: game.players.map(pl),
    stack: game.stack.map(item),
    triggers: game.triggers.map(item),
    pending: game.pending && { ...game.pending },
    blocksLeft: game.blocksLeft.slice(),
    asked: game.asked.slice(),
    log: game.log.slice(),
  };
}
