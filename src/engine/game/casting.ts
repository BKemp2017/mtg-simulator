// Putting a spell on the stack, whether you cast it yourself or an effect lets you.
import { creatureTypesOf, faceOf } from '../state.ts';
import type { Card, Effect, Face, Game } from '../types.ts';
import { payExtras, payMana } from './costs.ts';
import { say } from './log.ts';
import { fireTriggers, stackItem } from './triggers.ts';
import { move } from './zones.ts';

interface CastOptions {
  cost: string[];
  face?: number;
  x?: number;
  exileAfter?: boolean;
  haste?: boolean;
}

function effectsOf({ types, script, text }: Face): Effect[] {
  if (!types.includes('Instant') && !types.includes('Sorcery'))
    return script.enchant ? [{ op: 'attach', to: { sel: 'target', spec: script.enchant } }] : [];
  if (script.spell.length) return script.spell;
  return script.unread.length ? [{ op: 'manual', text }] : [];
}

/** Pays for the spell and puts it on the stack. Whether that's allowed has to be checked first. */
export function castSpell(game: Game, playerId: number, card: Card, options: CastOptions) {
  const { cost, face = 0, x = 0, exileAfter } = options;
  const player = game.players[playerId];
  const from = card.zone;
  payMana(game, playerId, cost, x, undefined, { cast: card });
  if (from === 'command') player.timesCast[card.id]++;
  move(game, card.id, 'stack');
  card.face = face;
  card.controller = playerId;
  card.exileAfter = exileAfter;
  const cardFace = faceOf(card);
  const item = stackItem(game, 'spell', card, effectsOf(cardFace), cardFace.text);
  item.x = x;
  item.haste = options.haste;
  game.stack.push(item);
  const where = from === 'graveyard' ? ' from the graveyard' : from === 'exile' ? ' from exile' : '';
  say(game, playerId, `casts ${cardFace.name}${x ? ` with X = ${x}` : ''}${where}.`, card.id);
  if (cardFace.script.additionalCost) payExtras(game, playerId, cardFace.script.additionalCost, card, item);
  if (player.flashFor && creatureTypesOf(card).includes(player.flashFor)) player.flashFor = undefined;
  player.castThisTurn = [...(player.castThisTurn ?? []), card.id];
  fireTriggers(game, 'cast', { card, player: playerId });
  fireTriggers(game, 'played', { card, player: playerId, from });
}
