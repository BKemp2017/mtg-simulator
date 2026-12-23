// Changes the player makes by hand, for cards the game can't read.
import { getDef } from '../cards.ts';
import { nameOf } from '../state.ts';
import type { Game, TokenSpec, Zone } from '../types.ts';
import { damage } from './damage.ts';
import { say } from './log.ts';
import { shuffleLibrary } from './random.ts';
import { pump } from './stack.ts';
import {
  changeControl,
  createCard,
  createToken,
  discard,
  drawCards,
  mill,
  move,
  putInGraveyard,
} from './zones.ts';

export type HandChange =
  | { change: 'move'; id: number; to: Zone; bottom?: boolean; controller?: number; tapped?: boolean }
  | { change: 'tap'; id: number }
  | { change: 'counter'; id: number; kind: string; amount: number }
  | { change: 'damage'; id: number; amount: number }
  | { change: 'pump'; id: number; power: number; toughness: number }
  | { change: 'keyword'; id: number; keyword: string }
  | { change: 'attach'; id: number; to: number | null }
  | { change: 'copy'; id: number }
  | { change: 'flip'; id: number }
  | { change: 'control'; id: number; player: number }
  | { change: 'life'; player: number; amount: number }
  | { change: 'setLife'; player: number; amount: number }
  | { change: 'draw'; player: number; amount: number }
  | { change: 'mill'; player: number; amount: number }
  | { change: 'exileTop'; player: number }
  | { change: 'timeCounter'; id: number; amount: number }
  | { change: 'shuffle'; player: number }
  | { change: 'token'; player: number; token: TokenSpec; amount?: number }
  | { change: 'mana'; player: number; color: string }
  | { change: 'playerCounter'; player: number; kind: string; amount: number }
  | { change: 'commanderDamage'; player: number; id: number; amount: number }
  | { change: 'discard'; player: number; id: number }
  | { change: 'destroy'; id: number }
  | { change: 'untapAll'; player: number };

const signed = (amount: number) => (amount < 0 ? `−${-amount}` : `+${amount}`);

function describeHandChange(game: Game, change: HandChange, card: string): string {
  const who = 'player' in change ? game.players[change.player].name : '';
  switch (change.change) {
    case 'move':
      return `${card} moved to ${change.to === 'battlefield' ? 'the battlefield' : change.to}`;
    case 'destroy':
      return `${card} put in the graveyard`;
    case 'tap':
      return `${card} ${game.cards[change.id].tapped ? 'tapped' : 'untapped'}`;
    case 'counter':
      return `${card} ${change.amount > 0 ? 'gets' : 'loses'} a ${change.kind} counter`;
    case 'damage':
      return `${change.amount} damage to ${card}`;
    case 'pump':
      return `${card} gets ${signed(change.power)}/${signed(change.toughness)} this turn`;
    case 'keyword':
      return `${card} gains ${change.keyword} this turn`;
    case 'attach':
      return change.to === null ? `${card} unattached` : `${card} attached to ${nameOf(game, change.to)}`;
    case 'copy':
      return `copied ${card}`;
    case 'flip':
      return `${card} turned over`;
    case 'control':
      return `${who} controls ${card}`;
    case 'playerCounter':
      return `${who} ${change.amount > 0 ? 'gets' : 'loses'} a ${change.kind} counter`;
    case 'life':
      return `${who} ${change.amount < 0 ? 'loses' : 'gains'} ${Math.abs(change.amount)} life`;
    case 'setLife':
      return `${who} set to ${change.amount} life`;
    case 'draw':
      return `${who} draws ${change.amount === 1 ? 'an extra card' : `${change.amount} extra cards`}`;
    case 'mill':
      return `${who} mills ${change.amount}`;
    case 'exileTop': {
      const top = game.players[change.player].exile.at(-1);
      return `${who} exiles ${top === undefined ? 'nothing' : nameOf(game, top)} from the top of the library`;
    }
    case 'timeCounter':
      return `${card} ${change.amount > 0 ? 'gets' : 'loses'} a time counter (${game.cards[change.id].counters.time ?? 0} now)`;
    case 'shuffle':
      return `${who}'s library shuffled`;
    case 'token':
      return `${who} gets ${(change.amount ?? 1) > 1 ? change.amount : 'a'} ${change.token.power !== undefined ? `${change.token.power}/${change.token.toughness} ` : ''}${change.token.name} token${(change.amount ?? 1) > 1 ? 's' : ''}`;
    case 'mana':
      return `${who} gets one mana`;
    case 'commanderDamage':
      return `${who} takes ${change.amount} commander damage from ${card}`;
    case 'discard':
      return `${who} discards ${card}`;
    case 'untapAll':
      return `${who} untaps everything`;
  }
}

export function changeByHand(game: Game, change: HandChange) {
  game.version++;
  const name = 'id' in change && game.cards[change.id] ? nameOf(game, change.id) : '';
  switch (change.change) {
    case 'move':
      move(game, change.id, change.to, {
        bottom: change.bottom,
        controller: change.controller,
        tapped: change.tapped,
      });
      break;
    case 'destroy':
      putInGraveyard(game, [change.id]);
      break;
    case 'tap':
      game.cards[change.id].tapped = !game.cards[change.id].tapped;
      break;
    case 'counter': {
      const card = game.cards[change.id];
      card.counters[change.kind] = Math.max(0, (card.counters[change.kind] ?? 0) + change.amount);
      break;
    }
    case 'damage':
      damage(game, game.cards[change.id], { kind: 'card', id: change.id }, change.amount);
      break;
    case 'pump':
      game.cards[change.id].tempPower += change.power;
      game.cards[change.id].tempToughness += change.toughness;
      break;
    case 'keyword':
      game.cards[change.id].tempKeywords.push(change.keyword);
      break;
    case 'attach':
      game.cards[change.id].attached = change.to;
      break;
    case 'flip': {
      const card = game.cards[change.id];
      card.face = card.face ? 0 : getDef(card.def).faces.length > 1 ? 1 : 0;
      break;
    }
    case 'copy': {
      const card = game.cards[change.id];
      const other = createCard(game, card.def, card.controller, 'gone');
      other.token = true;
      other.zone = 'stack';
      other.face = card.face;
      move(game, other.id, 'battlefield', { controller: card.controller, face: card.face });
      break;
    }
    case 'control': {
      const card = game.cards[change.id];
      card.returnTo = undefined;
      changeControl(game, card, change.player);
      break;
    }
    case 'life':
      game.players[change.player].life += change.amount;
      break;
    case 'setLife':
      game.players[change.player].life = change.amount;
      break;
    case 'draw':
      drawCards(game, change.player, change.amount);
      break;
    case 'mill':
      mill(game, game.players[change.player], change.amount);
      break;
    case 'exileTop': {
      const top = game.players[change.player].library.at(-1);
      if (top !== undefined) move(game, top, 'exile');
      break;
    }
    case 'timeCounter': {
      const card = game.cards[change.id];
      card.counters.time = Math.max(0, (card.counters.time ?? 0) + change.amount);
      card.suspended = card.counters.time > 0;
      break;
    }
    case 'shuffle':
      shuffleLibrary(game, game.players[change.player]);
      break;
    case 'token':
      for (let i = 0; i < (change.amount ?? 1); i++) createToken(game, change.player, change.token);
      break;
    case 'mana':
      game.players[change.player].manaPool[change.color as 'C']++;
      break;
    case 'playerCounter': {
      const { counters } = game.players[change.player];
      counters[change.kind] = Math.max(0, (counters[change.kind] ?? 0) + change.amount);
      break;
    }
    case 'commanderDamage':
      game.players[change.player].commanderDamage[change.id] = Math.max(
        0,
        (game.players[change.player].commanderDamage[change.id] ?? 0) + change.amount,
      );
      break;
    case 'discard':
      discard(game, change.player, change.id);
      break;
    case 'untapAll':
      for (const id of game.players[change.player].battlefield) game.cards[id].tapped = false;
      break;
  }
  game.version++;
  if (change.change !== 'mill')
    say(
      game,
      'player' in change ? change.player : (game.cards[(change as { id: number }).id]?.controller ?? 0),
      `By hand: ${describeHandChange(game, change, name)
        .replace(/^You's/, 'your')
        .replace(/^You (\w+?)s\b/, 'you $1')}.`,
    );
  if (!game.pending) pump(game);
}
