// "Whenever", "when" and "at" abilities: noticing them and lining them up for the stack.
import { countMatching, defenderPlayer, faceOf, livingPlayers, matches } from '../state.ts';
import type { Card, Effect, Game, LastKnown, StackItem, Target, Trigger, TriggerOn, Zone } from '../types.ts';

interface GameEvent {
  card?: Card;
  player?: number;
  lastKnown?: LastKnown;
  def?: Target;
  combat?: boolean;
  /** The other side of an attack. */
  by?: number;
  /** Where the card came from. */
  from?: Zone;
  /** How many counters of a kind it had, and has now. */
  counters?: { kind: string; before: number; after: number };
}

/** Tells every card on the battlefield that something happened. Triggers wait until `pump` stacks them. */
export function fireTriggers(game: Game, on: TriggerOn, event: GameEvent) {
  const notice = (id: number, zone?: 'graveyard') => {
    const card = game.cards[id];
    for (const trigger of faceOf(card).script.triggers)
      if (trigger.on === on && trigger.zone === zone && triggerApplies(game, card, trigger, event))
        queueTrigger(game, card, trigger, event);
  };
  for (const player of game.players) {
    for (const id of player.battlefield) notice(id);
    for (const id of player.graveyard) notice(id, 'graveyard');
  }
  if (on === 'damagesPlayer' && event.combat)
    for (const { cards, player, source, effects, text } of game.watching ?? []) {
      if (!cards.includes(event.card!.id)) continue;
      const cause = { card: event.card!.id, player: event.player };
      const item = stackItem(game, 'ability', game.cards[source], effects, text, cause);
      item.controller = player;
      game.triggers.push(item);
    }
}

function triggerApplies(game: Game, card: Card, trigger: Trigger, event: GameEvent): boolean {
  if (trigger.turn && event.player !== undefined) {
    if (trigger.turn === 'you' && event.player !== card.controller) return false;
    if (trigger.turn === 'opponent' && event.player === card.controller) return false;
  }
  if ((trigger.level ?? 1) > (card.level ?? 1)) return false;
  if (trigger.on === 'attacksEnchanted')
    return event.by === card.controller && event.player === card.attachedPlayer;
  if (trigger.on === 'playerAttacksYou') return event.by === card.controller;
  if (trigger.toOpponent && event.player === card.controller) return false;
  if (trigger.on === 'youAttack' && event.player !== card.controller) return false;
  if (trigger.on === 'sacrificed' && event.player !== card.controller) return false;
  if (trigger.combatOnly && !event.combat) return false;
  if (trigger.oncePerTurn && card.triggered?.includes(trigger.text)) return false;
  if (trigger.from && trigger.from !== event.from) return false;
  if (trigger.counter) {
    const { kind, before, after } = event.counters!;
    if (kind !== trigger.counter || before >= trigger.nth! || after < trigger.nth!) return false;
  } else if (trigger.nth && trigger.nth !== timesThisTurn(game, card, trigger, event)) return false;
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
    } else if ('entered' in trigger.condition) {
      const { entered, min } = trigger.condition;
      const cards = (game.players[card.controller].entered ?? []).map((id) => game.cards[id]);
      if (cards.filter((other) => matches(game, other, entered, card.controller, card.id)).length < min)
        return false;
    } else if (countMatching(game, trigger.condition.count, card.controller, card.id) < trigger.condition.min)
      return false;
  }
  return true;
}

/** Which card drawn or spell cast this turn is this, for the player it happened to? */
function timesThisTurn(game: Game, card: Card, { on, subject }: Trigger, { player: id }: GameEvent): number {
  const player = game.players[id ?? card.controller];
  if (on === 'draws') return player.drawn ?? 0;
  const spells = (player.castThisTurn ?? []).map((spell) => game.cards[spell]);
  if (typeof subject !== 'object') return spells.length;
  return spells.filter((spell) => matches(game, spell, subject, card.controller, card.id)).length;
}

/** For things a card notices about itself from outside the battlefield, such as being cycled. */
export function fireOwnTriggers(game: Game, on: TriggerOn, card: Card, event: GameEvent) {
  for (const trigger of faceOf(card).script.triggers)
    if (trigger.on === on) queueTrigger(game, card, trigger, event);
}

function queueTrigger(game: Game, card: Card, trigger: Trigger, event: GameEvent) {
  // "One or more" triggers once, however many there were. For damage, that's once for each player hit.
  const alreadyWaiting = (item: StackItem) =>
    item.card === card.id &&
    item.text === trigger.text.replace(/~/g, faceOf(card).name) &&
    (trigger.on !== 'damagesPlayer' || item.cause?.player === event.player);
  if (trigger.batch && game.triggers.some(alreadyWaiting)) return;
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
