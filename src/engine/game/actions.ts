// The things a player does on purpose: play a land, cast a spell, use an ability, move on.
import { faceOf, nameOf } from '../state.ts';
import type { Game } from '../types.ts';
import { crewFor, manaCostOf, payExtras, payMana } from './costs.ts';
import type { Verdict } from './legality.ts';
import { canActivate, canCast, canPlayLand } from './legality.ts';
import { say } from './log.ts';
import { pump } from './stack.ts';
import { fireTriggers, stackItem } from './triggers.ts';
import { enterPhase } from './turns.ts';
import { move } from './zones.ts';

export function playLand(game: Game, playerId: number, id: number, face = 0): Verdict {
  const verdict = canPlayLand(game, playerId, id, face);
  if (!verdict.ok) return verdict;
  game.players[playerId].landsPlayed++;
  move(game, id, 'battlefield', { controller: playerId, face });
  say(game, playerId, `plays ${nameOf(game, id)}${game.cards[id].tapped ? ' (tapped)' : ''}.`, id);
  pump(game);
  return { ok: true };
}

export function cast(
  game: Game,
  playerId: number,
  id: number,
  o: { face?: number; x?: number } = {},
): Verdict {
  const verdict = canCast(game, playerId, id, o.face, o.x);
  if (!verdict.ok) return verdict;
  const card = game.cards[id];
  const face = o.face ?? 0;
  const cost = manaCostOf(game, playerId, card, face);
  if (game.pending?.kind === 'respond') game.pending = null;
  const from = card.zone;
  payMana(game, playerId, cost, o.x ?? 0);
  if (from === 'command') game.players[playerId].timesCast[id]++;
  move(game, id, 'stack');
  card.face = face;
  card.controller = playerId;
  const cardFace = faceOf(card);
  const perm = !cardFace.types.includes('Instant') && !cardFace.types.includes('Sorcery');
  const item = stackItem(
    game,
    'spell',
    card,
    perm
      ? cardFace.script.enchant
        ? [{ op: 'attach', to: { sel: 'target', spec: cardFace.script.enchant } }]
        : []
      : cardFace.script.spell.length
        ? cardFace.script.spell
        : cardFace.script.unread.length
          ? [{ op: 'manual', text: cardFace.text }]
          : [],
    cardFace.text,
  );
  item.x = o.x ?? 0;
  game.stack.push(item);
  say(game, playerId, `casts ${cardFace.name}${o.x ? ` with X = ${o.x}` : ''}.`, id);
  if (cardFace.script.additionalCost) payExtras(game, playerId, cardFace.script.additionalCost, card, item);
  const player = game.players[playerId];
  player.castThisTurn = [...(player.castThisTurn ?? []), id];
  fireTriggers(game, 'cast', { card, player: playerId });
  pump(game);
  return { ok: true };
}

export function activate(game: Game, playerId: number, id: number, i: number, x = 0): Verdict {
  const verdict = canActivate(game, playerId, id, i, x);
  if (!verdict.ok) return verdict;
  const card = game.cards[id];
  const ability = faceOf(card).script.activated[i];
  if (game.pending?.kind === 'respond') game.pending = null;
  payMana(
    game,
    playerId,
    ability.cost.mana,
    x,
    ability.cost.tap || ability.cost.sacrificeSelf ? id : undefined,
  );
  card.usedAbilities.push(i);
  if (ability.onceEver) (card.spentAbilities ??= []).push(i);
  const item = stackItem(game, 'ability', card, ability.effects, ability.text);
  item.controller = playerId;
  item.x = x;
  if (ability.effects[0]?.op === 'crew')
    for (const k of crewFor(game, card, ability.effects[0].amount)!) game.cards[k].tapped = true;
  game.stack.push(item);
  say(game, playerId, `uses ${faceOf(card).name}${ability.label ? ` (${ability.label})` : ''}.`, id);
  payExtras(game, playerId, ability.cost, card, item);
  pump(game);
  return { ok: true };
}

/** Leave the current main phase. */
export function endMainPhase(game: Game) {
  if (game.over || game.pending || game.stack.length) return;
  if (game.phase === 'main1') enterPhase(game, 'combat');
  else if (game.phase === 'main2') enterPhase(game, 'end');
  else return;
  pump(game);
}
