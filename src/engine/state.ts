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
  Reference,
  StackItem,
  Static,
  Target,
} from './types.ts';
import { getDef } from './cards.ts';

/** Adds up a number for each item in a list. */
export const sum = <T>(list: readonly T[], number: (item: T) => number) =>
  list.reduce((total, item) => total + number(item), 0);

export const faceOf = (card: Card): Face => {
  const definition = getDef(card.def);
  return definition.faces[card.face] ?? definition.faces[0];
};
export const nameOf = (game: Game, id: number) => (game.cards[id] ? faceOf(game.cards[id]).name : 'a card');
export const livingPlayers = (game: Game) => game.players.filter((player) => !player.lost);
export const opponents = (game: Game, playerId: number) =>
  game.players.filter((player) => player.id !== playerId && !player.lost);
export const isType = (card: Card, type: string) =>
  (type === 'Creature' && card.crewed) || faceOf(card).types.includes(type);
export const manaValueOf = (card: Card) => getDef(card.def).manaValue;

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
/** Everything worked out about the board, kept until something changes (`game.version`). */
function board(game: Game): Board {
  const known = cache.get(game);
  if (known?.version === game.version) return known;
  const statics = permanents(game).flatMap((source) =>
    source.entering
      ? []
      : faceOf(source)
          .script.statics.filter(({ level = 1 }) => level <= (source.level ?? 1))
          .map((ability) => ({ source, ability })),
  );
  const fresh: Board = { version: game.version, stats: new Map(), statics };
  cache.set(game, fresh);
  return fresh;
}
export const statics = (game: Game) => board(game).statics;

/** A card's power, toughness and keywords right now, with every bonus counted. */
export function statsOf(game: Game, card: Card): Stats {
  const { stats: known, statics: abilities } = board(game);
  const ready = known.get(card.id);
  if (ready) return ready;
  const { power = 0, toughness = 0, script } = faceOf(card);
  const stats: Stats = {
    power,
    toughness,
    keywords: new Set(script.keywords),
    protection: new Set(script.protection),
  };
  known.set(card.id, stats); // set first, so a card that counts itself sees its printed size and stops there
  for (const ability of script.statics) {
    if (ability.kind !== 'setPowerToughness') continue;
    const amount = amountOf(game, ability.amount, card.controller, card);
    if (ability.power) stats.power += amount;
    if (ability.toughness) stats.toughness += amount;
  }
  if (card.zone !== 'battlefield') return stats;

  for (const { source, ability } of abilities) {
    if (ability.kind !== 'anthem' || !anthemApplies(game, source, ability.filter, card)) continue;
    const morePower = amountOf(game, ability.power, source.controller, source);
    const moreToughness = amountOf(game, ability.toughness, source.controller, source);
    stats.power += ability.negative?.[0] ? -morePower : morePower;
    stats.toughness += ability.negative?.[1] ? -moreToughness : moreToughness;
    addKeywords(stats, ability.keywords);
  }
  const counters = (card.counters['+1/+1'] ?? 0) - (card.counters['-1/-1'] ?? 0);
  stats.power += card.tempPower + counters;
  stats.toughness += card.tempToughness + counters;
  addKeywords(stats, card.tempKeywords);
  // 122.1b: a flying counter gives flying, and so on.
  for (const kind in card.counters)
    if (card.counters[kind] > 0 && KEYWORD_COUNTERS.has(kind)) stats.keywords.add(kind);
  return stats;
}

function anthemApplies(game: Game, source: Card, filter: Filter | 'attached' | 'self', card: Card): boolean {
  if (filter === 'attached') return source.attached === card.id;
  if (filter === 'self') return source.id === card.id;
  return couldApplyTo(card, filter) && matches(game, card, filter, source.controller, source.id, true);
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
    ? isType(card, 'Creature') || !!filter.types?.some((type) => isType(card, type))
    : true;
/** Protection travels as "proW", "proU" and so on. */
const addKeywords = (stats: Stats, keywords: string[]) => {
  for (const keyword of keywords)
    if (keyword.startsWith('pro')) stats.protection.add(keyword.slice(3));
    else stats.keywords.add(keyword);
};
export const hasKeyword = (game: Game, card: Card, keyword: string) =>
  statsOf(game, card).keywords.has(keyword);
export const lastKnownOf = (game: Game, card: Card): LastKnown => {
  const stats = statsOf(game, card);
  // 202.3e: while a spell is on the stack, X counts toward its mana value.
  const x = card.zone === 'stack' ? (game.stack.find((item) => item.card === card.id)?.x ?? 0) : 0;
  const xSymbols = x ? faceOf(card).cost.filter((symbol) => symbol === 'X').length : 0;
  return {
    controller: card.controller,
    owner: card.owner,
    power: stats.power,
    toughness: stats.toughness,
    manaValue: manaValueOf(card) + x * xSymbols,
  };
};

/**
 * Does a card fit a description like "creature you control with flying"?
 * `printed` looks at the card as printed instead of its current stats. It's needed while those stats
 * are still being worked out.
 */
export function matches(
  game: Game,
  card: Card,
  filter: Filter,
  you: number,
  sourceId?: number,
  printed = false,
): boolean {
  return (
    matchesWords(card, filter) &&
    matchesPlace(game, card, filter, you, sourceId) &&
    matchesType(game, card, filter, you, sourceId) &&
    matchesNumbers(game, card, filter, printed)
  );
}

const NOT_CREATURE_TYPES = new Set(
  (
    'Aura Background Cartouche Case Class Curse Role Room Rune Saga Shrine Shard Plan ' +
    'Equipment Vehicle Fortification Contraption Attraction Spacecraft ' +
    'Treasure Food Clue Blood Map Gold Powerstone Vibranium Junk Incubator ' +
    'Plains Island Swamp Mountain Forest Desert Gate Locus Lair Mine Tower Cave Sphere Town ' +
    'Adventure Arcane Lesson Trap Omen'
  ).split(' '),
);
// 702.73a: a changeling is every creature type.
const isEveryType = (card: Card) => faceOf(card).script.keywords.includes('changeling');
const hasSubtype = (card: Card, type: string) =>
  faceOf(card).subtypes.includes(type) ||
  (card.chosenType === type && !!faceOf(card).script.isChosenType) ||
  !!card.tempTypes?.includes(type) ||
  (isEveryType(card) && !NOT_CREATURE_TYPES.has(type));

export function creatureTypesOf(card: Card): string[] {
  const { subtypes, types, script } = faceOf(card);
  if (!types.includes('Creature') && !types.includes('Kindred')) return [];
  const printed = [...subtypes, ...(card.tempTypes ?? [])].filter((type) => !NOT_CREATURE_TYPES.has(type));
  return script.isChosenType && card.chosenType ? [...printed, card.chosenType] : printed;
}
const shareType = (a: Card, b: Card) =>
  creatureTypesOf(a).some((type) => hasSubtype(b, type)) ||
  creatureTypesOf(b).some((type) => hasSubtype(a, type));

/** Filters about a chosen creature type, or about sharing one. */
function matchesType(game: Game, card: Card, filter: Filter, you: number, sourceId = -1): boolean {
  const source = game.cards[sourceId];
  if (filter.chosenType) {
    if (!source?.chosenType) return false;
    if (hasSubtype(card, source.chosenType) !== (filter.chosenType === 'is')) return false;
  }
  if (filter.sharesTypeWith === 'source') return !!source && shareType(source, card);
  if (filter.sharesTypeWith === 'commander')
    return Object.keys(game.players[you].timesCast).some((id) => shareType(game.cards[+id], card));
  return true;
}

/** What's printed on it: types, subtypes and colors. */
function matchesWords(card: Card, filter: Filter): boolean {
  const face = faceOf(card);
  const hasType = (type: string) => isType(card, type);
  const hasSupertype = (type: string) => face.supertypes.includes(type);
  const hasColor = (color: string) => face.colors.includes(color);
  if (filter.types && !(filter.allTypes ? filter.types.every(hasType) : filter.types.some(hasType)))
    return false;
  if (filter.notTypes?.some(hasType)) return false;
  if (filter.subtypes && !filter.subtypes.some((type) => hasSubtype(card, type))) return false;
  if (filter.notSubtypes?.some((type) => hasSubtype(card, type))) return false;
  if (filter.supertypes && !filter.supertypes.every(hasSupertype)) return false;
  if (filter.notSupertypes?.some(hasSupertype)) return false;
  if (filter.colors && !filter.colors.some(hasColor)) return false;
  if (filter.notColors?.some(hasColor)) return false;
  return !(filter.colorless && face.colors.length);
}

/** The player this card, or the creature it's attached to, is attacking. */
function attackedBy(game: Game, sourceId = -1): number | null {
  const source = game.cards[sourceId];
  const target = source?.attacking ?? game.cards[source?.attached ?? -1]?.attacking;
  return target ? defenderPlayer(game, target) : null;
}

/** Whose it is, and what it's doing. */
function matchesPlace(game: Game, card: Card, filter: Filter, you: number, sourceId?: number): boolean {
  const yours = card.controller === you;
  if (filter.controller === 'you' && !yours) return false;
  if ((filter.controller === 'opponent' || filter.controller === 'notYou') && yours) return false;
  if (typeof filter.controller === 'object' && card.controller !== filter.controller.player) return false;
  if (filter.controller === 'defender' && card.controller !== attackedBy(game, sourceId)) return false;
  if (filter.token !== undefined && card.token !== filter.token) return false;
  if (filter.other && card.id === sourceId) return false;
  if (filter.commander && !card.commander) return false;
  if (filter.tapped && !card.tapped) return false;
  if (filter.untapped && card.tapped) return false;
  const inCombat = (filter.attacking && card.attacking) || (filter.blocking && card.blocking !== null);
  return !((filter.attacking || filter.blocking) && !inCombat);
}

const within = (value: number, min = -Infinity, max = Infinity) => value >= min && value <= max;

/** Mana value, size and keywords. */
function matchesNumbers(game: Game, card: Card, filter: Filter, printed: boolean): boolean {
  if (!within(manaValueOf(card), filter.minManaValue, filter.maxManaValue)) return false;
  const { keyword, notKeyword, minPower, maxPower, maxToughness } = filter;
  const asksForSize = minPower !== undefined || maxPower !== undefined || maxToughness !== undefined;
  if (!keyword && !notKeyword && !asksForSize) return true;
  const { power, toughness, keywords } = printed ? printedStats(card) : statsOf(game, card);
  if (keyword && !keywords.has(keyword)) return false;
  if (notKeyword && keywords.has(notKeyword)) return false;
  return within(power, minPower, maxPower) && within(toughness, undefined, maxToughness);
}

function printedStats(card: Card): Omit<Stats, 'protection'> {
  const { power = 0, toughness = 0, script } = faceOf(card);
  return { power, toughness, keywords: new Set([...script.keywords, ...card.tempKeywords]) };
}
export const countLands = (game: Game, playerId: number) =>
  game.players[playerId].battlefield.filter((id) => isType(game.cards[id], 'Land')).length;
export const permanents = (game: Game): Card[] =>
  game.players.flatMap((player) => player.battlefield.map((id) => game.cards[id]));
export const countMatching = (game: Game, filter: Filter, you: number, sourceId?: number) =>
  permanents(game).filter((card) => matches(game, card, filter, you, sourceId, true)).length;

/** Turns "the number of Elves you control" or "its power" into an actual number. */
export function amountOf(game: Game, amount: Amount, you: number, self?: Card, item?: StackItem): number {
  switch (amount.kind) {
    case 'number':
      return amount.value;
    case 'x':
      return item?.x ?? 0;
    case 'opponentCount':
      return opponents(game, you).length;
    case 'previous':
      return (item?.previousAmount ?? 0) * (amount.times ?? 1);
    case 'discarded':
      return (game.players[you].discarded ?? 0) * (amount.times ?? 1);
    case 'count': {
      const { zone, filter, times = 1 } = amount;
      if (!zone) return countMatching(game, filter, you, self?.id) * times;
      const cards = game.players[you][zone].map((id) => game.cards[id]);
      return cards.filter((card) => matches(game, card, filter, you, undefined, true)).length * times;
    }
    case 'stat': {
      const known = lastKnownFor(game, amount.of, self, item);
      return known ? Math.max(0, known[amount.stat]) : 0;
    }
  }
}

/** The card an amount looks at. If it already left, this is how it was just before. */
function lastKnownFor(
  game: Game,
  reference: Reference,
  self?: Card,
  item?: StackItem,
): LastKnown | undefined {
  if (reference === 'target' && item?.lastKnown) return item.lastKnown;
  const ids: Record<Reference, number | null | undefined> = {
    self: self?.id,
    attached: self?.attached,
    cause: item?.cause?.card,
    first: item?.firstTargets?.[0]?.id,
    target: item?.lastTargets?.[0]?.id,
    everyTarget: undefined,
  };
  const id = ids[reference];
  const card = id != null ? game.cards[id] : undefined;
  const isCause = reference === 'cause' || (reference === 'self' && item?.cause?.card === self?.id);
  if (isCause && item?.cause?.lastKnown && card?.zone !== 'battlefield') return item.cause.lastKnown;
  return card && lastKnownOf(game, card);
}

export const sameTarget = (a: Target, b: Target) => a.kind === b.kind && a.id === b.id;

export function canAttack(game: Game, card: Card): boolean {
  if (!isType(card, 'Creature') || card.tapped) return false;
  const { keywords } = statsOf(game, card);
  if (keywords.has('defender') || keywords.has('pacified')) return false;
  return !card.summoningSick || keywords.has('haste');
}

const BASIC_LANDS = ['Plains', 'Island', 'Swamp', 'Mountain', 'Forest'];

export function canBlock(game: Game, blocker: Card, attacker: Card): boolean {
  if (!isType(blocker, 'Creature') || blocker.tapped || blocker.noBlocks?.length) return false;
  const { keywords: mine } = statsOf(game, blocker);
  const { keywords: theirs, protection } = statsOf(game, attacker);
  if (mine.has('cantblock') || mine.has('pacified') || theirs.has('unblockable')) return false;
  if (theirs.has('flying') && !mine.has('flying') && !mine.has('reach')) return false;
  if (mine.has('blockfly') && !theirs.has('flying')) return false;

  const { colors } = faceOf(blocker);
  const isArtifact = isType(blocker, 'Artifact');
  const sharesColor = colors.some((color) => faceOf(attacker).colors.includes(color));
  if (theirs.has('fear') && !(isArtifact || colors.includes('B'))) return false;
  if (theirs.has('intimidate') && !(isArtifact || sharesColor)) return false;

  // Swampwalk and the like: it gets past anyone who controls that land.
  const defenderHas = (land: string) =>
    game.players[blocker.controller].battlefield.some((id) => faceOf(game.cards[id]).subtypes.includes(land));
  if (BASIC_LANDS.some((land) => theirs.has(`${land.toLowerCase()}walk`) && defenderHas(land))) return false;
  return !colors.some((color) => protection.has(color));
}

export const defenderPlayer = (game: Game, target: Target): number =>
  target.kind === 'player' ? target.id : (game.cards[target.id]?.controller ?? 0);
/** Is an "Activate only if you control…" mana ability switched on right now? */
export const manaAbilityUsable = (game: Game, card: Card, ability: ManaAbility) =>
  !ability.requires ||
  countMatching(game, ability.requires.filter, card.controller, card.id) >= ability.requires.min;
export const attackers = (game: Game) => permanents(game).filter((card) => card.attacking);

/** A copy that shares nothing that changes, for undo and for playing ahead. */
export function cloneGame(game: Game): Game {
  const cards: Record<number, Card> = {};
  for (const id in game.cards) {
    const card = game.cards[id];
    cards[id] = {
      ...card,
      counters: { ...card.counters },
      tempKeywords: card.tempKeywords.slice(),
      usedAbilities: card.usedAbilities.slice(),
      ...(card.spentAbilities && { spentAbilities: card.spentAbilities.slice() }),
    };
  }
  const copyItem = (entry: StackItem): StackItem => ({
    ...entry,
    effects: entry.effects.slice(),
    targets: entry.targets.slice(),
    asked: entry.asked.slice(),
    lastTargets: entry.lastTargets.slice(),
    firstTargets: entry.firstTargets.slice(),
  });
  const copyPlayer = (player: Player): Player => ({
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
    ...(player.castThisTurn && { castThisTurn: player.castThisTurn.slice() }),
    counters: { ...player.counters },
  });
  return {
    ...game,
    cards,
    players: game.players.map(copyPlayer),
    stack: game.stack.map(copyItem),
    triggers: game.triggers.map(copyItem),
    pending: game.pending && { ...game.pending },
    blocksLeft: game.blocksLeft.slice(),
    asked: game.asked.slice(),
    log: game.log.slice(),
  };
}
