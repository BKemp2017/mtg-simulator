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

/** Points an effect's "an opponent controls" at one particular opponent. */
function aimAt(effect: Effect, player: number): Effect {
  if (!('to' in effect) || effect.to.sel !== 'target') return effect;
  const { spec } = effect.to;
  const filter = { ...spec.filter, controller: { player } };
  return { ...effect, to: { sel: 'target', spec: { ...spec, filter } } } as Effect;
}

/** "For each opponent, …" becomes one set of effects per opponent, each with its own target. */
export const oncePerOpponent = (effects: Effect[], opponentIds: number[]): Effect[] =>
  opponentIds.flatMap((id) => effects.map((effect) => aimAt(effect, id)));
