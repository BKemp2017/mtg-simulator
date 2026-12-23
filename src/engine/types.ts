// Shared shapes for the whole engine. Everything in Game is plain data, so a game can be
// cloned (undo, hint simulations) or posted to a worker.

import type { Answer, Prompt } from './promptTypes.ts';
import type { CopyChanges, RawCard } from './rawCard.ts';

export type Color = 'W' | 'U' | 'B' | 'R' | 'G';
export const COLORS: Color[] = ['W', 'U', 'B', 'R', 'G'];

export type { CopyChanges, RawCard, RawFace } from './rawCard.ts';

export type Zone = 'library' | 'hand' | 'battlefield' | 'graveyard' | 'exile' | 'command' | 'stack' | 'gone';

export interface Filter {
  types?: string[];
  notTypes?: string[];
  subtypes?: string[];
  notSubtypes?: string[];
  supertypes?: string[];
  notSupertypes?: string[];
  colors?: string[];
  notColors?: string[];
  /** 'defender' is whoever the card this is written on is attacking. */
  controller?: 'you' | 'opponent' | 'notYou' | 'defender' | { player: number };
  token?: boolean;
  other?: boolean;
  keyword?: string;
  notKeyword?: string;
  minPower?: number;
  maxPower?: number;
  minManaValue?: number;
  maxManaValue?: number;
  maxToughness?: number;
  tapped?: boolean;
  untapped?: boolean;
  attacking?: boolean;
  blocking?: boolean;
  blocked?: boolean;
  commander?: boolean;
  colorless?: boolean;
  allTypes?: boolean;
  /** Of the creature type chosen for the card this is written on, or not of it. */
  chosenType?: 'is' | 'not';
  /** "That shares a creature type with it", or with your commander. */
  sharesTypeWith?: 'source' | 'commander';
}

export type Amount =
  | { kind: 'number'; value: number }
  | { kind: 'x' }
  | { kind: 'count'; filter: Filter; times?: number; zone?: 'graveyard' | 'hand' }
  | { kind: 'stat'; stat: 'power' | 'toughness' | 'manaValue'; of: Reference }
  /** How many cards or creatures the step before this one dealt with. */
  | { kind: 'previous'; times?: number }
  /** Cards you've discarded this turn. */
  | { kind: 'discarded'; times?: number }
  | { kind: 'opponentCount' };

/** Who or what a later clause points back at. */
export type Reference = 'self' | 'target' | 'cause' | 'first' | 'attached' | 'everyTarget';

export type Who =
  'you' | 'target' | 'targetOpponent' | 'eachOpponent' | 'each' | 'that' | 'controller' | { player: number };

export interface TargetSpec {
  filter?: Filter; // permanents
  players?: 'any' | 'opponent'; // players allowed too
  graveyard?: { filter: Filter; whose: 'you' | 'any' }; // cards in graveyards
  spell?: Filter; // spells on the stack
  min: number;
  max: number;
  /** "With mana value less than or equal to its power" */
  maxManaValue?: Amount;
}

export type Selector =
  { sel: 'target'; spec: TargetSpec } | { sel: 'all'; filter: Filter } | { sel: 'ref'; ref: Reference };

export type Effect =
  | { op: 'draw' | 'mill' | 'scry' | 'surveil' | 'gain' | 'lose'; amount: Amount; who: Who }
  | { op: 'playerCounter'; kind: string; amount: Amount; who: Who }
  | { op: 'discard'; amount: Amount; who: Who; random?: boolean; hand?: boolean; filter?: Filter }
  | { op: 'sacrifice'; amount: Amount; who: Who; filter: Filter; greatest?: boolean }
  | {
      op: 'damage';
      amount: Amount;
      to: Selector | { sel: 'who'; who: Who };
      from?: Reference;
      divided?: boolean;
    }
  | {
      op: 'destroy' | 'exile' | 'bounce' | 'tap' | 'untap' | 'tuck' | 'pick' | 'exert';
      to: Selector;
    }
  /** `after` only happens if it really was sacrificed. */
  | { op: 'sacrificeIt'; to: Selector; after?: Effect[] }
  | { op: 'counters'; amount: Amount; kind: string; to: Selector }
  | { op: 'connive'; amount: Amount; to: Selector }
  | {
      op: 'pump';
      power: Amount;
      toughness: Amount;
      negative?: [boolean, boolean];
      keywords: string[];
      /** "It becomes a Villain in addition to its other types" */
      types?: string[];
      to: Selector;
    }
  | { op: 'token'; amount: Amount; token: TokenSpec; tapped?: boolean; attacking?: boolean; who: Who }
  | {
      op: 'copyToken';
      of: Selector;
      amount: Amount;
      changes: CopyChanges;
      tapped?: boolean;
      attacking?: boolean;
      /** What happens to the tokens at the beginning of the next end step. */
      atEnd?: 'exile' | 'sacrifice';
      who: Who;
    }
  | {
      op: 'search';
      filter: Filter;
      amount: number;
      destination: 'battlefield' | 'hand' | 'top' | 'graveyard';
      tapped?: boolean;
      who: Who;
    }
  | { op: 'fromHand'; filter: Filter; tapped?: boolean; attacking?: boolean }
  | {
      op: 'returnFromGraveyard';
      spec: TargetSpec;
      destination: 'hand' | 'battlefield' | 'top';
      tapped?: boolean;
    }
  | { op: 'exileGraveyard'; who: Who }
  | { op: 'counter'; spec: TargetSpec; unless?: number }
  | { op: 'mana'; units: string[][] }
  | { op: 'fight'; fighter: Reference; to: Selector }
  | { op: 'may'; effects: Effect[]; text: string; oncePerTurn?: boolean }
  | {
      op: 'modal';
      choose: number;
      upTo?: boolean;
      /** Picked by chance. With 'unlessDiscarded', you choose if you discarded a card this turn. */
      random?: 'always' | 'unlessDiscarded';
      modes: { text: string; effects: Effect[] }[];
    }
  /** Done once for each opponent, with a separate target for each. */
  | { op: 'forEachOpponent'; effects: Effect[] }
  | { op: 'pay'; mana: string[] }
  | { op: 'exileTop'; amount: Amount; who: Who; faceDown?: boolean }
  | { op: 'searchToExile'; who: Who }
  /** `all`: later text is about the lands too, not only the nonland card. */
  | { op: 'exileUntilNonland'; all?: boolean }
  /** Exile it with time counters: a target, this card itself, or the card exiled just before. */
  | { op: 'suspend'; amount: number; spec?: TargetSpec; self?: boolean }
  | { op: 'tickSuspend' }
  | { op: 'noBlocks'; to: Selector }
  /** exileCause: the card that set this off. handAtEnd and restToHand: the cards exiled just before. */
  | { op: 'exileCause' | 'handAtEnd' | 'restToHand' }
  | {
      op: 'mayPlay';
      until: 'turn' | 'nextTurn' | 'always' | 'replaced';
      castOnly?: boolean;
      free?: boolean;
      anyMana?: boolean;
    }
  | {
      /** Cast something while this resolves: a target, or cards exiled just before. */
      op: 'castNow';
      spec?: TargetSpec;
      most: number;
      free?: boolean;
      exileAfter?: boolean;
      haste?: boolean;
      /** "If you cast a spell this way, …" */
      after?: Effect[];
    }
  | {
      op: 'returnSelf';
      destination: 'hand' | 'battlefield';
      tapped?: boolean;
      finality?: boolean;
      unearth?: boolean;
    }
  | { op: 'transform'; to: Selector }
  /** "Exile this Saga, then return it to the battlefield transformed" */
  | { op: 'returnTransformed' | 'chooseType' | 'flashForType' }
  | { op: 'goad'; to: Selector }
  | { op: 'steal'; to: Selector; untilEndOfTurn?: boolean }
  /** "Then if you control six or more Humans, …" */
  | { op: 'ifYouControl'; filter: Filter; min: number; effects: Effect[] }
  /** "Until your next turn, whenever any of those creatures deals combat damage to a player, …" */
  | { op: 'watch'; to: Selector; effects: Effect[]; text: string }
  | { op: 'attach'; to: Selector }
  | { op: 'crew'; amount: number }
  | { op: 'extraLand' | 'extraCombat' | 'extraTurn' | 'win' | 'noop' | 'proliferate' }
  | { op: 'manual'; text: string };

export interface TokenSpec {
  name: string;
  power?: number;
  toughness?: number;
  colors: string[];
  types: string[];
  subtypes: string[];
  keywords: string[];
  text?: string;
}

export interface Cost {
  mana: string[];
  tap?: boolean;
  untapSelf?: boolean;
  sacrificeSelf?: boolean;
  sacrifice?: Filter;
  sacrificeCount?: number;
  life?: number | 'X';
  discard?: number;
  /** "Discard a land card" */
  discardFilter?: Filter;
  loyalty?: number;
  exert?: boolean;
}
export interface Activated {
  text: string;
  cost: Cost;
  effects: Effect[];
  sorcerySpeed?: boolean;
  oncePerTurn?: boolean;
  yourTurnOnly?: boolean;
  /** once for as long as it stays on the battlefield */ onceEver?: boolean;
  zone?: 'hand' | 'battlefield' | 'graveyard';
  label?: string;
}
export interface ManaAbility {
  units: string[][];
  cost: Cost;
  pain?: number;
  /** "Activate only if you control…" */ requires?: { filter: Filter; min: number };
  /** "Spend this mana only to cast a creature spell": what it may cast, and whose abilities it may pay for. */
  onlyFor?: { cast?: Filter; use?: Filter };
  /** "When that mana is spent to cast a creature spell, scry 1." */
  whenSpent?: { cast: Filter; effects: Effect[]; text: string };
}

export type TriggerOn =
  | 'enters'
  | 'dies'
  | 'attacks'
  | 'blocks'
  | 'damagesPlayer'
  | 'upkeep'
  | 'draw'
  | 'end'
  | 'combat'
  | 'main'
  | 'cast'
  | 'gainLife'
  | 'draws'
  | 'discards'
  | 'cycled'
  | 'connives'
  | 'youAttack'
  | 'sacrificed'
  | 'played'
  | 'counterReached'
  | 'becomesTarget';
export interface Trigger {
  on: TriggerOn;
  text: string;
  effects: Effect[];
  subject?: 'self' | 'attached' | Filter;
  orSelf?: boolean; // whose event
  turn?: 'you' | 'opponent' | 'any'; // for phase triggers / cast triggers
  condition?: { count: Filter; min: number } | { entered: Filter; min: number } | { mostLife: true };
  combatOnly?: boolean;
  /** Only when you are attacked, not another player or a planeswalker. */
  attacksYou?: boolean;
  /** It can only trigger once each turn. */
  oncePerTurn?: boolean;
  /** "Your second card each turn", "their first noncreature spell each turn" */
  nth?: number;
  /** With `nth`: "the fifth plan counter" */
  counter?: string;
  /** "Enters from a graveyard", "play a card from exile" */
  from?: Zone;
  /** It works while the card is in your graveyard, not on the battlefield. */
  zone?: 'graveyard';
  batch?: boolean;
  ready: boolean; // ready = effect is fully automated
}
export type Static =
  | {
      kind: 'anthem';
      filter: Filter | 'attached' | 'self';
      power: Amount;
      toughness: Amount;
      negative?: [boolean, boolean];
      keywords: string[];
    }
  | { kind: 'reduce'; filter: Filter; amount: number; from?: Zone }
  | { kind: 'selfReduce'; amount: number; per: Amount }
  | { kind: 'extraLand'; amount: number }
  | { kind: 'noMaxHand' | 'skipDraw' | 'landsFromGraveyard' | 'mayhemForAll' }
  | { kind: 'setPowerToughness'; amount: Amount; power: boolean; toughness: boolean };

export interface Script {
  keywords: string[];
  ward?: number;
  toxic?: number;
  protection: string[];
  triggers: Trigger[];
  activated: Activated[];
  mana: ManaAbility[];
  statics: Static[];
  spell: Effect[];
  enchant?: TargetSpec;
  additionalCost?: Cost;
  /** What it costs from the graveyard. Lands with mayhem have an empty cost. */
  mayhem?: string[];
  flashback?: string[];
  suspend?: boolean;
  enters: {
    tapped?: boolean;
    unless?: { count: Filter; min?: number; max?: number } | 'twoOpponents' | { reveal: Filter };
    shock?: number;
    counters?: { amount: Amount; kind: string };
    chooseType?: boolean;
  };
  /** It has the chosen creature type itself. */
  isChosenType?: boolean;
  /** Sagas: the number of the last chapter. */
  lastChapter?: number;
  /** Text the reader did not understand. Shown to the player as "handle by hand". */
  unread: string[];
}

export interface Face {
  name: string;
  cost: string[];
  costText: string;
  typeLine: string;
  text: string;
  types: string[];
  subtypes: string[];
  supertypes: string[];
  colors: string[];
  power?: number;
  toughness?: number;
  powerToughness?: string;
  loyalty?: number;
  script: Script;
}
export interface CardDef {
  id: string;
  name: string;
  manaValue: number;
  identity: string[];
  layout: string;
  faces: Face[];
  raw: RawCard;
  token?: boolean;
}

export type Target =
  { kind: 'card'; id: number } | { kind: 'player'; id: number } | { kind: 'stack'; id: number };

export interface Card {
  id: number;
  def: string;
  face: number;
  owner: number;
  controller: number;
  zone: Zone;
  tapped: boolean;
  summoningSick: boolean;
  damage: number;
  deathtouched: boolean;
  counters: Record<string, number>;
  tempPower: number;
  tempToughness: number;
  tempKeywords: string[];
  tempTypes?: string[];
  /** Borrowed until end of turn: who gets it back. */
  returnTo?: number;
  attached: number | null;
  commander: boolean;
  token: boolean;
  attacking: Target | null;
  blocking: number | null;
  blocked: boolean;
  usedAbilities: number[];
  /** Once-per-turn abilities that already happened this turn, by their text. */
  triggered?: string[];
  spentAbilities?: number[];
  skipUntap: boolean;
  /** A token that only stays until the next end step. */
  atEnd?: 'exile' | 'sacrifice';
  /** It gets exiled when it leaves the battlefield. */
  unearthed?: boolean;
  /** It gets exiled when it leaves the stack. */
  exileAfter?: boolean;
  /** The turn it was discarded, while it's still in the graveyard. */
  discardedOn?: number;
  /** In exile: who may play it, and for how long. */
  playable?: {
    player: number;
    until: 'turn' | 'nextTurn' | 'always' | 'replaced';
    since: number;
    source: number;
    castOnly?: boolean;
    free?: boolean;
    anyMana?: boolean;
  };
  faceDown?: boolean;
  /** In exile: it loses a time counter each turn, and is cast for free after the last one. */
  suspended?: boolean;
  /** Players until whose next turn it can't block. */
  noBlocks?: number[];
  /** The creature type chosen for it, and whether that still has to be asked. */
  chosenType?: string;
  askType?: boolean;
  /** Players who goaded it. It has to attack, and not them if it can help it. */
  goadedBy?: number[];
  /** In exile: it goes to this player's hand at their next end step. */
  handAtEnd?: number;
  crewed: boolean;
  /** Waiting on a question: go to the command zone (903.9a)? Pay life to enter untapped? `loose` marks an Aura whose host left. */
  askCommandZone: boolean;
  shockLife: number;
  lostHost: boolean;
}

export type ManaPool = Record<Color | 'C', number>;
export type Seat = 'human' | 'ai' | 'dummy' | 'horde';
export interface Player {
  id: number;
  name: string;
  seat: Seat;
  life: number;
  lost: boolean;
  lostBecause?: string;
  library: number[];
  hand: number[];
  battlefield: number[];
  graveyard: number[];
  exile: number[];
  command: number[];
  manaPool: ManaPool;
  landsPlayed: number;
  extraLands: number;
  timesCast: Record<number, number>;
  commanderDamage: Record<number, number>;
  identity: string[];
  mulligans: number;
  drewFromEmpty: boolean;
  damageDealt: number;
  /** Cards discarded this turn. Missing in games saved before this was counted. */
  discarded?: number;
  /** Cards drawn this turn, and spells cast this turn. */
  drawn?: number;
  castThisTurn?: number[];
  /** What entered under this player's control this turn. */
  entered?: number[];
  /** The next spell of this creature type can be cast at instant speed. */
  flashFor?: string;
  /** Counts shuffles, so the table knows when to animate one. */
  shuffles: number;
  /** Poison, energy, experience and anything else a player collects. */
  counters: Record<string, number>;
}

export interface StackItem {
  id: number;
  kind: 'spell' | 'ability';
  card: number;
  face: number;
  controller: number;
  text: string;
  effects: Effect[];
  targets: (Target[] | null)[];
  x: number;
  announced: boolean;
  asked: number[];
  resolving: boolean;
  step: number;
  answer: Answer | null;
  previousAmount: number;
  lastTargets: Target[];
  firstTargets: Target[];
  lastKnown: LastKnown | null;
  /** Cards this has exiled, for "you may play those cards". */
  exiled?: number[];
  /** A spell that was suspended: if it's a creature, it can attack right away. */
  haste?: boolean;
  cause?: { card?: number; player?: number; lastKnown?: LastKnown; def?: Target };
}
export interface LastKnown {
  controller: number;
  owner: number;
  power: number;
  toughness: number;
  manaValue: number;
}

export type { Answer, Prompt, PromptKind } from './promptTypes.ts';

export type Phase =
  | 'setup'
  | 'untap'
  | 'upkeep'
  | 'draw'
  | 'main1'
  | 'combat'
  | 'attackers'
  | 'blockers'
  | 'tricks'
  | 'damage'
  | 'main2'
  | 'end'
  | 'cleanup';
/** How well the computer opponents play. */
export type Skill = 'easy' | 'normal' | 'hard';
export type Mode = 'goldfish' | 'horde' | 'duel' | 'pod';

export interface LogLine {
  number: number;
  turn: number;
  player: number;
  text: string;
  card?: number;
  teach?: string;
}
export interface Game {
  mode: Mode;
  players: Player[];
  cards: Record<number, Card>;
  nextId: number;
  rng: number;
  active: number;
  turn: number;
  phase: Phase;
  stage: number;
  stack: StackItem[];
  triggers: StackItem[];
  pending: Prompt | null;
  promptCount: number;
  blocksLeft: number[];
  attacked: boolean;
  extraCombats: number;
  extraTurns: number;
  landfallHint?: boolean;
  hordeSetup: number;
  first: number;
  skill: Skill;
  log: LogLine[];
  logCount: number;
  winner: number | null;
  over: boolean;
  version: number;
  quiet: boolean;
  asked: number[];
  /** Things to notice about certain creatures until their controller's next turn. */
  watching?: { cards: number[]; player: number; source: number; effects: Effect[]; text: string }[];
}
