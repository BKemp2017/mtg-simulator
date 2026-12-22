// Swaps one effect in a list for several others.
import type { Effect, StackItem, Target } from '../../types.ts';

/** Replaces the effect at `index` with others, keeping the list of targets lined up. */
export function insertEffects(
  item: StackItem,
  index: number,
  effects: Effect[],
  targets: (Target[] | null)[] = effects.map(() => null),
) {
  item.effects.splice(index, 1, ...effects);
  item.targets.splice(index, 1, ...targets);
}
