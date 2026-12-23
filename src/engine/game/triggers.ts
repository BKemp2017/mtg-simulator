// "Whenever", "when" and "at" abilities: noticing them and lining them up for the stack.
import { countMatching, defenderPlayer, faceOf, livingPlayers, matches } from '../state.ts';
import type { Card, Effect, Game, LastKnown, StackItem, Target, Trigger, TriggerOn } from '../types.ts';

interface GameEvent {
  card?: Card;
  player?: number;
  lastKnown?: LastKnown;
  def?: Target;
  combat?: boolean;
}

/** Tells every card on the battlefield that something happened. Triggers wait until `pump` stacks them. */
export function fireTriggers(game: Game, on: TriggerOn, event: GameEvent) {
  for (const player of game.players)
    for (const id of player.battlefield) {
      const card = game.cards[id];
      const triggers = faceOf(card).script.triggers;
      for (const trigger of triggers) {
        if (trigger.on === on && triggerApplies(game, card, trigger, event))
          queueTrigger(game, card, trigger, event);
      }
    }
}

function triggerApplies(game: Game, card: Card, trigger: Trigger, event: GameEvent): boolean {
  if (trigger.turn && event.player !== undefined) {
    if (trigger.turn === 'you' && event.player !== card.controller) return false;
    if (trigger.turn === 'opponent' && event.player === card.controller) return false;
  }
  if (trigger.on === 'youAttack' && event.player !== card.controller) return false;
  if (trigger.on === 'sacrificed' && event.player !== card.controller) return false;
  if (trigger.combatOnly && !event.combat) return false;
  if (trigger.oncePerTurn && card.triggered?.includes(trigger.text)) return false;
  if (trigger.attacksYou && !(event.def?.kind === 'player' && event.def.id === card.controller)) return false;
  if (trigger.subject === 'self') {
    if (event.card?.id !== card.id) return false;
  } else if (trigger.subject === 'attached') {
    if (!event.card || card.attached !== event.card.id) return false;
  } else if (trigger.subject && event.card) {
    if (
      !(trigger.orSelf && event.card.id === card.id) &&
      !matches(game, event.card, trigger.subject, card.controller, card.id)
    )
      return false;
  }
  if (trigger.condition) {
    if ('mostLife' in trigger.condition) {
      const rivals = livingPlayers(game).filter((player) => player.seat !== 'horde');
      const mostLife = Math.max(...rivals.map((player) => player.life));
      if (!event.def || game.players[defenderPlayer(game, event.def)].life < mostLife) return false;
    } else if (countMatching(game, trigger.condition.count, card.controller, card.id) < trigger.condition.min)
      return false;
  }
  return true;
}

function queueTrigger(game: Game, card: Card, trigger: Trigger, event: GameEvent) {
  if (trigger.batch && game.triggers.some((item) => item.card === card.id && item.text === trigger.text))
    return;
  if (trigger.oncePerTurn) card.triggered = [...(card.triggered ?? []), trigger.text];
  game.triggers.push(
    stackItem(game, 'ability', card, trigger.effects, trigger.text, {
      card: event.card?.id,
      player: event.player ?? event.lastKnown?.controller,
      lastKnown: event.lastKnown,
      def: event.def,
    }),
  );
}

/** A fresh spell or ability, ready to go on the stack. */
export function stackItem(
  game: Game,
  kind: 'spell' | 'ability',
  card: Card,
  effects: Effect[],
  text: string,
  cause?: StackItem['cause'],
): StackItem {
  return {
    id: game.nextId++,
    kind,
    card: card.id,
    face: card.face,
    controller: card.controller,
    text: text.replace(/~/g, faceOf(card).name),
    effects: effects.slice(),
    targets: effects.map(() => null),
    x: 0,
    announced: false,
    asked: [],
    resolving: false,
    step: 0,
    answer: null,
    previousAmount: 0,
    lastTargets: [],
    firstTargets: [],
    lastKnown: null,
    cause,
  };
}
