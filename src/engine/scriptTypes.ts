// What the reader makes of a card's text: its costs, abilities and triggers.
import type { Amount, Effect, Filter, TargetSpec, Zone } from './types.ts';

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
  /** "Activate only if it's attacking" */
  ifAttacking?: boolean;
  /** Classes: the level it needs. */
  level?: number;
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
  /** You attack the player this Aura enchants, and a player attacks you. */
  | 'attacksEnchanted'
  | 'playerAttacksYou'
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
  /** "Deals damage to an opponent", not just to any player. */
  toOpponent?: boolean;
  /** Classes: the level it needs. */
  level?: number;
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
export type Static = { level?: number } & (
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
  | { kind: 'maxHand'; cards: number }
  /** "If a creature you control would connive, instead you draw a card, then that creature connives." */
  | { kind: 'drawBeforeConnive' }
  /** Attacking its controller costs this much for each creature. */
  | { kind: 'attackTax'; amount: number }
  | { kind: 'setPowerToughness'; amount: Amount; power: boolean; toughness: boolean }
);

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
  /** Your creatures can help pay for it. */
  convoke?: boolean;
  /** Another price, for hitting everything instead of one target. */
  overload?: { cost: string[]; effects: Effect[] };
  /** It may enter as a copy of something that fits. */
  entersAs?: { filter: Filter; keepsName?: boolean; notLegendary?: boolean; extraCounter?: boolean };
  /** Classes: the highest level. */
  topLevel?: number;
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
