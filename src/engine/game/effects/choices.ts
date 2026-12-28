// "You may", and the parts of a card the game can't read.
import { planMana } from '../../mana.ts';
import { countMatching, matches, opponents } from '../../state.ts';
import type { Effect } from '../../types.ts';
import { payMana } from '../costs.ts';
import { say } from '../log.ts';
import { typesToOffer } from '../creatureTypes.ts';
import { ask, askForType } from '../prompts.ts';
import { hasTargets, isHarmful } from '../targets.ts';
import type { EffectOf, EffectRun, Outcome } from './run.ts';
import { insertEffects, oncePerOpponent } from './insert.ts';

/** "You may sacrifice a creature. If you do…" is only worth asking if there's a creature to sacrifice. */
function canPayFor(run: EffectRun, effects: Effect[]): boolean {
  const { game, item, player } = run;
  const [cost] = effects;
  if (cost?.op === 'sacrifice' && cost.who === 'you')
    return player.battlefield.some((id) => matches(game, game.cards[id], cost.filter, player.id, item.card));
  if (cost?.op === 'discard' && cost.who === 'you') return player.hand.length > 0;
  if (cost?.op === 'pay') return !!planMana(game, player.id, cost.mana);
  return true;
}

/** "You may put a creature card from your hand…" needs such a card in hand. */
const hasCardsFor = ({ game, item, player }: EffectRun, effects: Effect[]) =>
  effects.every((effect) => {
    switch (effect.op) {
      case 'fromHand':
        return player.hand.some((id) => matches(game, game.cards[id], effect.filter, player.id));
      case 'exileCause':
        return game.cards[item.cause?.card ?? -1]?.zone === 'graveyard';
      case 'attachToPlayer':
        return game.cards[item.card].attachedPlayer !== item.cause?.player;
      case 'returnSelf':
        return game.cards[item.card].zone === 'graveyard';
      default:
        return true;
    }
  });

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

export function chooseType(run: EffectRun): Outcome {
  const { game, item, name, reply, source } = run;
  const types = typesToOffer(game, item.controller, source);
  if (!reply) {
    askForType(game, item.controller, source.id, name, types);
    return 'waiting';
  }
  source.chosenType = types[reply.mode ?? 0];
  say(game, item.controller, `chooses ${source.chosenType}.`, source.id);
}

/** Progenitor's Icon: your next spell of the chosen type can be cast at any time. */
export function flashForType({ game, item, source }: EffectRun) {
  const { chosenType } = source;
  if (!chosenType) return;
  game.players[item.controller].flashFor = chosenType;
  say(game, item.controller, `can cast their next ${chosenType} this turn at any time.`, source.id);
}

/** Inside a "you may", the targets are only chosen once you've said yes. */
export function forEachOpponent(run: EffectRun, effect: EffectOf<'forEachOpponent'>) {
  const rivals = opponents(run.game, run.item.controller).map((player) => player.id);
  insertEffects(run.item, run.index, [{ op: 'noop' }, ...oncePerOpponent(effect.effects, rivals)]);
}

/** "Then if you control six or more Humans, draw a card." */
export function ifYouControl(run: EffectRun, effect: EffectOf<'ifYouControl'>) {
  const { game, item, index } = run;
  const count = countMatching(game, effect.filter, item.controller, item.card);
  if (count >= effect.min) insertEffects(item, index, [{ op: 'noop' }, ...effect.effects]);
}

/** "You may pay {1}. If you do, …" */
export function pay(run: EffectRun, effect: EffectOf<'pay'>) {
  const { game, item, index } = run;
  const cost = effect.mana.map((symbol) => `{${symbol}}`).join('');
  if (payMana(game, item.controller, effect.mana)) say(game, item.controller, `pays ${cost}.`, item.card);
  else item.effects.length = item.targets.length = index + 1; // not paid, so nothing else happens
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
