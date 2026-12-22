// Shared shapes for the whole engine. Everything in Game is plain data, so a game can be
// cloned (undo, hint simulations) or posted to a worker.

export type Color = 'W' | 'U' | 'B' | 'R' | 'G';
export const COLORS: Color[] = ['W', 'U', 'B', 'R', 'G'];

/** The subset of a Scryfall card object the app uses. */
export interface RawFace {
  name: string;
  mana_cost?: string;
  type_line?: string;
  oracle_text?: string;
  power?: string;
  toughness?: string;
  loyalty?: string;
  colors?: string[];
}
export interface RawCard extends RawFace {
  id: string;
  oracle_id?: string;
  layout?: string;
  cmc?: number;
  color_identity?: string[];
  keywords?: string[];
  legalities?: Record<string, string>;
  card_faces?: RawFace[];
  set?: string;
  collector_number?: string;
  artist?: string;
  game_changer?: boolean;
  scryfall_uri?: string;
  hasBackImage?: boolean;
  token?: boolean;
}

export type Zone = 'library' | 'hand' | 'battlefield' | 'graveyard' | 'exile' | 'command' | 'stack' | 'gone';

export interface Filter {
  types?: string[];
  notTypes?: string[];
  subs?: string[];
  notSubs?: string[];
  supers?: string[];
  notSupers?: string[];
  colors?: string[];
  notColors?: string[];
  ctrl?: 'you' | 'opp' | 'notyou';
  token?: boolean;
  other?: boolean;
  kw?: string;
  notKw?: string;
  minPow?: number;
  maxPow?: number;
  minMv?: number;
  maxMv?: number;
  maxTou?: number;
  tapped?: boolean;
  untapped?: boolean;
  attacking?: boolean;
  blocking?: boolean;
  blocked?: boolean;
  commander?: boolean;
  colorless?: boolean;
  allTypes?: boolean;
}

export type Num =
  | { k: 'n'; v: number }
  | { k: 'x' }
  | { k: 'count'; f: Filter; mul?: number; zone?: 'graveyard' | 'hand' }
  | { k: 'stat'; s: 'power' | 'toughness' | 'mv'; of: Ref }
  | { k: 'prev' }
  | { k: 'opps' };

/** Who or what a later clause points back at. */
export type Ref = 'self' | 'target' | 'trig' | 'first' | 'attached';

export type Who = 'you' | 'target' | 'targetOpp' | 'eachOpp' | 'each' | 'that' | 'controller' | { p: number };

export interface TargetSpec {
  f?: Filter; // permanents
  players?: 'any' | 'opp'; // players allowed too
  gy?: { f: Filter; whose: 'you' | 'any' }; // cards in graveyards
  spell?: Filter; // spells on the stack
  min: number;
  max: number;
}

export type Sel = { sel: 'target'; t: TargetSpec } | { sel: 'all'; f: Filter } | { sel: 'ref'; r: Ref };

export type Effect =
  | { op: 'draw' | 'mill' | 'scry' | 'surveil' | 'gain' | 'lose'; n: Num; who: Who }
  | { op: 'pcounter'; kind: string; n: Num; who: Who }
  | { op: 'discard'; n: Num; who: Who; random?: boolean; hand?: boolean }
  | { op: 'sacrifice'; n: Num; who: Who; f: Filter; greatest?: boolean }
  | { op: 'damage'; n: Num; to: Sel | { sel: 'who'; who: Who }; from?: Ref; divided?: boolean }
  | {
      op: 'destroy' | 'exile' | 'bounce' | 'tap' | 'untap' | 'steal' | 'tuck' | 'pick' | 'exert' | 'sacIt';
      to: Sel;
    }
  | { op: 'counters'; n: Num; kind: string; to: Sel }
  | { op: 'pump'; p: Num; t: Num; neg?: [boolean, boolean]; kw: string[]; to: Sel }
  | { op: 'token'; n: Num; tok: TokenSpec; tapped?: boolean; attacking?: boolean; who: Who }
  | {
      op: 'search';
      f: Filter;
      n: number;
      dest: 'battlefield' | 'hand' | 'top' | 'graveyard';
      tapped?: boolean;
      who: Who;
    }
  | { op: 'fromHand'; f: Filter; tapped?: boolean; attacking?: boolean }
  | { op: 'recur'; t: TargetSpec; dest: 'hand' | 'battlefield' | 'top'; tapped?: boolean }
  | { op: 'exileGy'; who: Who }
  | { op: 'counter'; t: TargetSpec; unless?: number }
  | { op: 'mana'; units: string[][] }
  | { op: 'fight'; a: Ref; to: Sel }
  | { op: 'may'; effects: Effect[]; text: string }
  | { op: 'modal'; choose: number; upTo?: boolean; modes: { text: string; effects: Effect[] }[] }
  | { op: 'attach'; to: Sel }
  | { op: 'crew'; n: number }
  | { op: 'extraLand' | 'extraCombat' | 'extraTurn' | 'win' | 'noop' | 'proliferate' }
  | { op: 'manual'; text: string };

export interface TokenSpec {
  name: string;
  p?: number;
  t?: number;
  colors: string[];
  types: string[];
  subs: string[];
  kw: string[];
  text?: string;
}

export interface Cost {
  mana: string[];
  tap?: boolean;
  untapSelf?: boolean;
  sacSelf?: boolean;
  sac?: Filter;
  sacN?: number;
  life?: number;
  discard?: number;
  loyalty?: number;
  exert?: boolean;
}
export interface Activated {
  text: string;
  cost: Cost;
  effects: Effect[];
  sorcery?: boolean;
  once?: boolean;
  /** once for as long as it stays on the battlefield */ ever?: boolean;
  zone?: 'hand' | 'battlefield';
  label?: string;
}
export interface ManaAbility {
  units: string[][];
  cost: Cost;
  pain?: number;
  /** "Activate only if you control…" */ need?: { f: Filter; min: number };
}

export type TriggerOn =
  | 'etb'
  | 'dies'
  | 'attacks'
  | 'blocks'
  | 'dmgPlayer'
  | 'upkeep'
  | 'draw'
  | 'end'
  | 'combat'
  | 'main'
  | 'cast'
  | 'gainLife'
  | 'drawCard'
  | 'discards'
  | 'youAttack'
  | 'sacrificed'
  | 'becomesTarget';
export interface Trigger {
  on: TriggerOn;
  text: string;
  effects: Effect[];
  subj?: 'self' | 'attached' | Filter;
  selfToo?: boolean; // whose event
  turn?: 'you' | 'opp' | 'any'; // for phase triggers / cast triggers
  cond?: { count: Filter; min: number } | { mostLife: true };
  combatOnly?: boolean;
  batch?: boolean;
  ready: boolean; // ready = effect is fully automated
}
export type Static =
  | { s: 'anthem'; f: Filter | 'attached' | 'self'; p: Num; t: Num; neg?: [boolean, boolean]; kw: string[] }
  | { s: 'reduce'; f: Filter; n: number }
  | { s: 'selfReduce'; n: number; per: Num }
  | { s: 'extraLand'; n: number }
  | { s: 'noMaxHand' }
  | { s: 'cdaPT'; n: Num; p: boolean; t: boolean };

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
  addCost?: Cost;
  enters: {
    tapped?: boolean;
    unless?: { count: Filter; min?: number; max?: number } | 'twoOpps';
    shock?: number;
    counters?: { n: Num; kind: string };
  };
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
  subs: string[];
  supers: string[];
  colors: string[];
  p?: number;
  t?: number;
  ptText?: string;
  loyalty?: number;
  script: Script;
}
export interface CardDef {
  id: string;
  name: string;
  mv: number;
  identity: string[];
  layout: string;
  faces: Face[];
  raw: RawCard;
  token?: boolean;
}

export type Target = { t: 'card'; id: number } | { t: 'player'; id: number } | { t: 'stack'; id: number };

export interface CardInst {
  id: number;
  def: string;
  face: number;
  owner: number;
  ctrl: number;
  zone: Zone;
  tapped: boolean;
  sick: boolean;
  dmg: number;
  dt: boolean;
  counters: Record<string, number>;
  tp: number;
  tt: number;
  tkw: string[];
  attached: number | null;
  commander: boolean;
  token: boolean;
  attacking: Target | null;
  blocking: number | null;
  blocked: boolean;
  used: number[];
  spent?: number[];
  skipUntap: boolean;
  crewed: boolean;
  /** Waiting on a question: go to the command zone (903.9a)? Pay life to enter untapped? `loose` marks an Aura whose host left. */
  cz: boolean;
  shock: number;
  loose: boolean;
}

export type Pool = Record<Color | 'C', number>;
export type Seat = 'human' | 'ai' | 'dummy' | 'horde';
export interface Player {
  id: number;
  name: string;
  seat: Seat;
  life: number;
  lost: boolean;
  why?: string;
  library: number[];
  hand: number[];
  battlefield: number[];
  graveyard: number[];
  exile: number[];
  command: number[];
  pool: Pool;
  lands: number;
  extraLands: number;
  cast: Record<number, number>;
  cmdDmg: Record<number, number>;
  identity: string[];
  mulligans: number;
  drewEmpty: boolean;
  dealt: number;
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
  ctrl: number;
  text: string;
  effects: Effect[];
  targets: (Target[] | null)[];
  x: number;
  announced: boolean;
  asked: number[];
  resolving: boolean;
  i: number;
  ans: Answer | null;
  prev: number;
  last: Target[];
  first: Target[];
  lki: Lki | null;
  trig?: { card?: number; player?: number; lki?: Lki; def?: Target };
}
export interface Lki {
  ctrl: number;
  owner: number;
  power: number;
  toughness: number;
  mv: number;
}

export interface Answer {
  targets?: Target[];
  yes?: boolean;
  mode?: number;
  n?: number;
}
export type PendingKind =
  'mulligan' | 'bottom' | 'target' | 'cards' | 'yesno' | 'mode' | 'scry' | 'manual' | 'respond';
export interface Pending {
  id: number;
  player: number;
  kind: PendingKind;
  title: string;
  text?: string;
  source?: number;
  options?: Target[];
  min: number;
  max: number;
  modes?: string[];
  intent?: 'harm' | 'help' | 'keep' | 'lose';
  op?: string;
  optional?: boolean;
  surveil?: boolean;
  amount?: number;
}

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
  n: number;
  turn: number;
  p: number;
  text: string;
  card?: number;
  teach?: string;
}
export interface Game {
  mode: Mode;
  players: Player[];
  cards: Record<number, CardInst>;
  nextId: number;
  rng: number;
  active: number;
  turn: number;
  phase: Phase;
  stage: number;
  stack: StackItem[];
  triggers: StackItem[];
  pending: Pending | null;
  pid: number;
  blocksLeft: number[];
  attacked: boolean;
  extraCombats: number;
  extraTurns: number;
  landfallHint?: boolean;
  hordeSetup: number;
  first: number;
  skill: Skill;
  log: LogLine[];
  logN: number;
  winner: number | null;
  over: boolean;
  v: number;
  quiet: boolean;
  asked: number[];
}
