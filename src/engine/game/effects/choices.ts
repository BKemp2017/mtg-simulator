// "You may", and the parts of a card the game can't read.
import { matches } from '../../state.ts';
import type { Effect } from '../../types.ts';
import { say } from '../log.ts';
import { ask } from '../prompts.ts';
import { hasTargets, isHarmful } from '../targets.ts';
import type { EffectOf, EffectRun, Outcome } from './run.ts';
import { insertEffects } from './insert.ts';

/** "You may sacrifice a creature. If you do…" is only worth asking if there's a creature to sacrifice. */
function canPayFor(run: EffectRun, effects: Effect[]): boolean {
  const { game, item, player } = run;
  const [cost] = effects;
  if (cost?.op === 'sacrifice' && cost.who === 'you')
    return player.battlefield.some((id) => matches(game, game.cards[id], cost.filter, player.id, item.card));
  if (cost?.op === 'discard' && cost.who === 'you') return player.hand.length > 0;
  return true;
}

/** "You may put a creature card from your hand…" needs such a card in hand. */
const hasCardsFor = ({ game, player }: EffectRun, effects: Effect[]) =>
  effects.every(
    (effect) =>
      effect.op !== 'fromHand' ||
      player.hand.some((id) => matches(game, game.cards[id], effect.filter, player.id)),
  );

export function youMay(run: EffectRun, effect: EffectOf<'may'>): Outcome {
  const { game, item, name, reply, source } = run;
  if (effect.oncePerTurn && source.triggered?.includes(effect.text)) return;
  const possible =
    hasCardsFor(run, effect.effects) &&
    hasTargets(game, effect.effects, item.controller, item.card) &&
    canPayFor(run, effect.effects);
  if (!possible) return;
  if (!reply) {
    ask(game, {
      player: item.controller,
      kind: 'yesno',
      title: `${name}: use this?`,
      text: effect.text.replace(/~/g, name),
      source: item.card,
      min: 0,
      max: 0,
      intent: effect.effects.some(isHarmful) ? 'harm' : 'help',
      op: effect.effects[0]?.op,
    });
    return 'waiting';
  }
  if (reply.yes && effect.oncePerTurn) source.triggered = [...(source.triggered ?? []), effect.text];
  if (reply.yes) insertEffects(item, run.index, [{ op: 'noop' }, ...effect.effects]);
}

export function doByHand(run: EffectRun, effect: EffectOf<'manual'>): Outcome {
  const { game, item, name, reply } = run;
  const text = effect.text.replace(/~/g, name);
  if (game.players[item.controller].seat !== 'human') {
    say(
      game,
      item.controller,
      `${name}: “${text}” isn't automated, so it was skipped. Use the card menu if you want to apply it.`,
      item.card,
    );
    return;
  }
  if (reply) return;
  ask(game, {
    player: item.controller,
    kind: 'manual',
    title: `${name}: do this part by hand`,
    text,
    source: item.card,
    min: 0,
    max: 0,
  });
  return 'waiting';
}
