// What every effect gets to work with while it runs.
import { amountOf } from '../../state.ts';
import type { Amount, Answer, Card, Effect, Game, Player, Selector, StackItem, Target } from '../../types.ts';
import { refTargets } from '../targets.ts';

export interface EffectRun {
  game: Game;
  /** The spell or ability this effect belongs to, and where the effect sits in it. */
  item: StackItem;
  index: number;
  /** The card the effect comes from. */
  source: Card;
  name: string;
  /** The player the effect happens to. For effects that don't name one, whoever controls it. */
  player: Player;
  targets: Target[] | null;
  /** The player's answer, if this effect already asked its question. */
  reply: Answer | null;
}

/** The exact shape of one kind of effect, such as EffectOf<'draw'>. */
export type EffectOf<Op extends Effect['op']> = Op extends unknown
  ? Effect extends infer E
    ? E extends { op: infer Ops }
      ? Op extends Ops
        ? E & { op: Op }
        : never
      : never
    : never
  : never;

/** An effect returns 'waiting' when it has asked the player something. Otherwise it's finished. */
export type Outcome = void | 'waiting';

export const resolveAmount = (run: EffectRun, amount: Amount) =>
  amountOf(run.game, amount, run.item.controller, run.source, run.item);

/** The permanents an effect applies to. */
export const affectedCards = (run: EffectRun, selector: Selector): Card[] =>
  refTargets(run.game, run.item, selector, run.index)
    .filter((target) => target.kind === 'card')
    .map((target) => run.game.cards[target.id]);

export const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`;
