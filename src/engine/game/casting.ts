// Putting a spell on the stack, whether you cast it yourself or an effect lets you.
import { CONVOKE } from '../mana.ts';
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
  overload?: boolean;
  /** Creatures chosen to help pay, for convoke. */
  helpers?: number[];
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
  const paid =
    (options.helpers &&
      payMana(game, playerId, cost, x, undefined, { cast: card, helpers: options.helpers })) ||
    payMana(game, playerId, cost, x, undefined, { cast: card });
  if (from === 'command') player.timesCast[card.id]++;
  move(game, card.id, 'stack');
  card.face = face;
  card.controller = playerId;
  card.exileAfter = exileAfter;
  const cardFace = faceOf(card);
  const effects = (options.overload && cardFace.script.overload?.effects) || effectsOf(cardFace);
  const item = stackItem(game, 'spell', card, effects, cardFace.text);
  item.convoked = paid?.units.filter(({ ability }) => ability === CONVOKE).map(({ source }) => source);
  item.x = x;
  item.haste = options.haste;
  game.stack.push(item);
  const where = from === 'graveyard' ? ' from the graveyard' : from === 'exile' ? ' from exile' : '';
  say(
    game,
    playerId,
    `casts ${cardFace.name}${x ? ` with X = ${x}` : ''}${options.overload ? ' with overload' : ''}${where}.`,
    card.id,
  );
  if (cardFace.script.additionalCost) payExtras(game, playerId, cardFace.script.additionalCost, card, item);
  if (player.flashFor && creatureTypesOf(card).includes(player.flashFor)) player.flashFor = undefined;
  player.castThisTurn = [...(player.castThisTurn ?? []), card.id];
  fireTriggers(game, 'cast', { card, player: playerId });
  fireTriggers(game, 'played', { card, player: playerId, from });
}
