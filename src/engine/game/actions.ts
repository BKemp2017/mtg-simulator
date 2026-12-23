// The things a player does on purpose: play a land, cast a spell, use an ability, move on.
import { faceOf, nameOf } from '../state.ts';
import type { Game } from '../types.ts';
import { crewFor, manaCostOf, payExtras, payMana } from './costs.ts';
import { castSpell } from './casting.ts';
import { wayToPlay } from './playFrom.ts';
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
  const from = game.cards[id].zone;
  move(game, id, 'battlefield', { controller: playerId, face });
  say(
    game,
    playerId,
    `plays ${nameOf(game, id)}${game.cards[id].tapped ? ' (tapped)' : ''}${from === 'hand' ? '' : ` from ${from === 'exile' ? 'exile' : 'the graveyard'}`}.`,
    id,
  );
  fireTriggers(game, 'played', { card: game.cards[id], player: playerId, from });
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
  const { exileAfter } = wayToPlay(game, playerId, card, face) ?? {};
  if (game.pending?.kind === 'respond') game.pending = null;
  castSpell(game, playerId, card, { cost, face, x: o.x, exileAfter });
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
    { use: card },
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
