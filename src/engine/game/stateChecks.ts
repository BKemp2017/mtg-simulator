// State-based actions (rule 704): what the game tidies up before anyone gets to act.
import { defenderPlayer, faceOf, isType, livingPlayers, nameOf, permanents, statsOf } from '../state.ts';
import type { Card, Game, Player, StackItem } from '../types.ts';
import { payShock } from './damage.ts';
import { checkCopies } from './entering.ts';
import { say } from './log.ts';
import { passCrown } from './monarch.ts';
import { typesToOffer } from './creatureTypes.ts';
import { ask, askForType } from './prompts.ts';
import { fireTriggers } from './triggers.ts';
import { asTargets } from './targets.ts';
import { leaveZone, move, putInGraveyard } from './zones.ts';

export function loseGame(game: Game, player: Player, why: string) {
  if (player.lost) return;
  player.lost = true;
  player.lostBecause = why;
  say(game, player.id, `is out of the game: ${why}.`);
  // 800.4a: everything they own leaves, and anything they had borrowed goes back.
  for (const id of player.battlefield.slice()) {
    const card = game.cards[id];
    if (card.owner !== player.id && !game.players[card.owner].lost) {
      leaveZone(game, card);
      card.controller = card.owner;
      card.attacking = null;
      card.blocking = null;
      card.summoningSick = true;
      game.players[card.owner].battlefield.push(id);
    }
  }
  for (const card of permanents(game))
    if (card.owner === player.id || card.controller === player.id) {
      leaveZone(game, card);
      card.zone = 'gone';
    }
  for (const card of permanents(game)) {
    if (card.attached !== null && game.cards[card.attached].zone !== 'battlefield') {
      card.attached = null;
      card.lostHost = true;
    }
    if (card.blocking !== null && game.cards[card.blocking].zone !== 'battlefield') card.blocking = null;
  }
  game.stack = game.stack.filter((item) => item.controller !== player.id);
  game.triggers = game.triggers.filter((item) => item.controller !== player.id);
  game.blocksLeft = game.blocksLeft.filter((id) => id !== player.id);
  for (const card of permanents(game))
    if (card.attacking && defenderPlayer(game, card.attacking) === player.id) card.attacking = null;
  for (const card of permanents(game))
    if (card.attachedPlayer === player.id) {
      card.attachedPlayer = undefined;
      card.lostHost = true;
    }
  if (game.pending?.player === player.id) game.pending = null;
  passCrown(game, player.id);
  game.version++;
}

/**
 * Applies every state-based action that's due. Returns true when something changed, because one
 * change can lead to another and the checks have to run again.
 */
export function checkStateBasedActions(game: Game): boolean {
  const copies = checkCopies(game);
  if (copies !== 'nothing') return true;
  let changed = checkPlayers(game);
  if (checkPermanents(game)) changed = true;
  if (checkSagas(game)) changed = true;
  const legends = checkLegends(game);
  if (legends === 'asked') return true;
  const choices = checkOwnersChoices(game);
  if (choices === 'asked') return true;
  if (checkHorde(game)) return true;
  checkForWinner(game);
  return changed || legends === 'changed' || choices === 'changed';
}

type CheckResult = 'nothing' | 'changed' | 'asked';

/** 704.5a to c and 704.6c: the ways a player loses. */
function whyLosing(game: Game, player: Player): string {
  if (player.life <= 0) return 'no life left';
  if (player.drewFromEmpty) return 'had to draw from an empty library';
  if ((player.counters.poison ?? 0) >= 10) return 'ten poison counters';
  const lethal = Object.entries(player.commanderDamage).find(([, damage]) => damage >= 21);
  return lethal ? `21 commander damage from ${nameOf(game, +lethal[0])}` : '';
}

function checkPlayers(game: Game): boolean {
  let changed = false;
  for (const player of game.players) {
    if (player.lost || player.seat === 'horde') continue;
    const why = whyLosing(game, player);
    if (!why) continue;
    loseGame(game, player, why);
    changed = true;
  }
  return changed;
}

/** 704.5q: +1/+1 and -1/-1 counters remove each other. */
function cancelCounters(game: Game, card: Card) {
  const pairs = Math.min(card.counters['+1/+1'] ?? 0, card.counters['-1/-1'] ?? 0);
  if (pairs <= 0) return;
  card.counters['+1/+1'] -= pairs;
  card.counters['-1/-1'] -= pairs;
  game.version++;
}

/** 704.5f to n: creatures, planeswalkers and Auras that can't stay. */
function checkPermanents(game: Game): boolean {
  const destroyed: number[] = [];
  const gone: number[] = [];
  for (const card of permanents(game)) {
    cancelCounters(game, card);
    if (isType(card, 'Creature')) {
      const { toughness, keywords } = statsOf(game, card);
      const lethal = card.damage >= toughness || card.deathtouched;
      if (toughness <= 0) gone.push(card.id);
      else if (lethal && !keywords.has('indestructible')) destroyed.push(card.id);
    } else if (isType(card, 'Planeswalker') && (card.counters.loyalty ?? 0) <= 0) gone.push(card.id);

    const isLooseAura =
      faceOf(card).subtypes.includes('Aura') &&
      card.attached === null &&
      card.attachedPlayer === undefined &&
      card.lostHost;
    if (isLooseAura && !game.stack.some((item) => item.card === card.id)) gone.push(card.id);
  }
  if (!destroyed.length && !gone.length) return false;
  putInGraveyard(game, [...gone, ...destroyed]);
  return true;
}

/** 704.5j: a player keeps only one legendary permanent of each name. */
function checkLegends(game: Game): CheckResult {
  let result: CheckResult = 'nothing';
  const legendNamed = (id: number, name: string) => {
    const face = faceOf(game.cards[id]);
    return face.name === name && face.supertypes.includes('Legendary');
  };
  for (const player of game.players) {
    const seen = new Set<string>();
    for (const id of player.battlefield) {
      const { name, supertypes } = faceOf(game.cards[id]);
      if (!supertypes.includes('Legendary')) continue;
      if (!seen.has(name)) {
        seen.add(name);
        continue;
      }
      const copies = player.battlefield.filter((other) => legendNamed(other, name));
      if (player.seat === 'human') {
        ask(game, {
          player: player.id,
          kind: 'cards',
          title: `Legend rule: which ${name} do you keep?`,
          text: 'You can control only one legendary permanent with the same name. The others go to the graveyard.',
          options: asTargets(copies),
          min: 1,
          max: 1,
          intent: 'keep',
          op: 'legend',
        });
        return 'asked';
      }
      say(game, player.id, `Legend rule: only one ${name} can stay.`, id);
      putInGraveyard(
        game,
        copies.filter((other) => other !== id),
        'is put into the graveyard',
      );
      result = 'changed';
      break; // the battlefield just changed, so look again on the next pass
    }
  }
  return result;
}

/** Choices that belong to one player: paying for shock lands, and where a commander goes. */
function checkOwnersChoices(game: Game): CheckResult {
  let result: CheckResult = 'nothing';
  for (const player of game.players) {
    if (player.lost) continue;
    for (const id of player.battlefield) {
      const card = game.cards[id];
      if (card.askType) {
        if (offerTypes(game, player, card)) return 'asked';
        result = 'changed';
      }
      if (!card.shockLife) continue;
      if (offerShockPayment(game, player, card)) return 'asked';
      result = 'changed';
    }
    for (const key in player.timesCast) {
      const card = game.cards[+key];
      if (!card.askCommandZone) continue;
      card.askCommandZone = false;
      if (['gone', 'command', 'stack', 'battlefield'].includes(card.zone)) continue;
      if (offerCommandZone(game, player, card)) return 'asked';
      result = 'changed';
    }
  }
  return result;
}

/** Returns true if the player has to answer first. */
function offerTypes(game: Game, player: Player, card: Card): boolean {
  const types = typesToOffer(game, player.id, card);
  if (player.seat === 'human') {
    askForType(game, player.id, card.id, nameOf(game, card.id), types);
    return true;
  }
  card.askType = undefined;
  [card.chosenType] = types;
  game.version++;
  say(game, player.id, `chooses ${card.chosenType} for ${nameOf(game, card.id)}.`, card.id);
  return false;
}

/** 715.4: a Saga is sacrificed once its last chapter has happened. */
function checkSagas(game: Game): boolean {
  const isDone = (card: Card) => {
    const { lastChapter } = faceOf(card).script;
    if (!lastChapter || (card.counters.lore ?? 0) < lastChapter) return false;
    const ownAbility = (item: StackItem) => item.kind === 'ability' && item.card === card.id;
    return !game.stack.some(ownAbility) && !game.triggers.some(ownAbility);
  };
  const done = permanents(game).filter(isDone);
  for (const card of done) {
    fireTriggers(game, 'sacrificed', { card, player: card.controller });
    putInGraveyard(game, [card.id], 'is sacrificed');
  }
  return done.length > 0;
}

/** Returns true if the player has to answer first. */
function offerShockPayment(game: Game, player: Player, card: Card): boolean {
  const life = card.shockLife;
  card.shockLife = 0;
  if (player.seat !== 'human') {
    if (player.life > 12) payShock(game, card, life);
    return false;
  }
  ask(game, {
    player: player.id,
    kind: 'yesno',
    title: `${nameOf(game, card.id)}: pay ${life} life?`,
    text: `If you do, it enters untapped and you can use it now. You have ${player.life} life.`,
    source: card.id,
    min: 0,
    max: 0,
    intent: 'help',
    op: 'shock',
    amount: life,
  });
  return true;
}

/** 903.9: a commander's owner may put it in the command zone. Returns true if they have to answer first. */
function offerCommandZone(game: Game, player: Player, card: Card): boolean {
  const name = nameOf(game, card.id);
  if (player.seat !== 'human') {
    move(game, card.id, 'command');
    say(game, player.id, `${name} goes back to the command zone.`, card.id);
    return false;
  }
  ask(game, {
    player: player.id,
    kind: 'yesno',
    title: `Put ${name} in the command zone?`,
    text: `Otherwise it goes to your ${card.zone}. From the command zone, you can cast it again for {2} more each time.`,
    source: card.id,
    min: 0,
    max: 0,
    intent: 'help',
    op: 'commandZone',
  });
  return true;
}

/** The horde is beaten once its library is empty and its last creature is gone. */
function checkHorde(game: Game): boolean {
  const horde = game.players.find((player) => player.seat === 'horde');
  if (!horde || horde.lost || horde.library.length || game.phase === 'setup') return false;
  if (horde.battlefield.some((id) => isType(game.cards[id], 'Creature'))) return false;
  loseGame(game, horde, 'the horde has run out');
  return true;
}

/** The game ends with one player left, or when you're out. Look-ahead games play on without you. */
function checkForWinner(game: Game) {
  const left = livingPlayers(game);
  const human = game.players.find((player) => player.seat === 'human');
  const youAreOut = human?.lost && !game.quiet;
  if (game.over || (left.length > 1 && !youAreOut)) return;
  game.over = true;
  game.winner = left.length === 1 ? left[0].id : (left.sort((a, b) => b.life - a.life)[0]?.id ?? null);
  game.pending = null;
  game.stack = [];
  game.triggers = [];
  if (left.length === 1) say(game, game.winner!, 'wins the game!');
}
