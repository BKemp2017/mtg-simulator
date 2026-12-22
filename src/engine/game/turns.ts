// The turn: moving from phase to phase, and knowing who has to decide something.
import {
  attackers,
  canAttack,
  canBlock,
  defenderPlayer,
  faceOf,
  hasKeyword,
  isType,
  permanents,
  statics,
} from '../state.ts';
import type { Game, Phase, Player } from '../types.ts';
import { combatDamage, endCombat } from './combat.ts';
import { instantsReady } from './legality.ts';
import { say } from './log.ts';
import { ask } from './prompts.ts';
import { freeMulligans } from './setup.ts';
import { asTargets } from './targets.ts';
import { fireTriggers, stackItem } from './triggers.ts';
import { drawCards, move } from './zones.ts';

export function enterPhase(game: Game, ph: Phase) {
  game.phase = ph;
  game.stage = 0;
  game.asked = [];
  for (const player of game.players) {
    player.manaPool.W =
      player.manaPool.U =
      player.manaPool.B =
      player.manaPool.R =
      player.manaPool.G =
      player.manaPool.C =
        0;
  }
}

export function offerWindow(game: Game, title: string, text: string, asked: number[], not: number): boolean {
  for (const player of game.players)
    if (
      player.seat === 'human' &&
      !player.lost &&
      player.id !== not &&
      !asked.includes(player.id) &&
      instantsReady(game, player.id)
    ) {
      ask(game, { player: player.id, kind: 'respond', title, text, min: 0, max: 0 });
      return true;
    }
  return false;
}

export function beginTurn(game: Game) {
  game.turn++;
  if (game.turn > 1) {
    if (game.extraTurns > 0) game.extraTurns--;
    else {
      let n = game.active;
      do n = (n + 1) % game.players.length;
      while (game.players[n].lost);
      if (game.players[n].seat === 'horde' && game.hordeSetup > 0) {
        game.hordeSetup--;
      } else game.active = n;
      if (game.players[game.active].seat === 'dummy') {
        let k = game.active;
        do k = (k + 1) % game.players.length;
        while (game.players[k].lost || game.players[k].seat === 'dummy');
        game.active = k;
      }
    }
  }
  const player = game.players[game.active];
  enterPhase(game, 'untap');
  player.landsPlayed = 0;
  player.extraLands = 0;
  game.attacked = false;
  say(game, player.id, `Turn ${game.turn}: ${player.name}`);
  for (const id of player.battlefield) {
    const card = game.cards[id];
    card.summoningSick = false;
    if (card.skipUntap) card.skipUntap = false;
    else if (card.counters.stun > 0) card.counters.stun--;
    else if (!hasKeyword(game, card, 'nountap')) card.tapped = false;
  }
  for (const card of permanents(game)) card.usedAbilities = [];
  game.version++;
}

function hordeMain(game: Game, player: Player) {
  // Flip until a real card shows up. Tokens arrive together, then that card is cast.
  let toks = 0;
  while (player.library.length) {
    const id = player.library.pop()!;
    const card = game.cards[id];
    card.zone = 'stack';
    if (card.token) {
      move(game, id, 'battlefield', { controller: player.id });
      toks++;
      continue;
    }
    const face = faceOf(card);
    if (toks) say(game, player.id, `${toks} creature${toks > 1 ? 's' : ''} join the horde.`);
    say(game, player.id, `casts ${face.name}.`, id);
    const spell = face.types.includes('Instant') || face.types.includes('Sorcery');
    const item = stackItem(game, 'spell', card, spell ? face.script.spell : [], face.text);
    game.stack.push(item);
    return;
  }
  if (toks) say(game, player.id, `${toks} creature${toks > 1 ? 's' : ''} join the horde.`);
}

/** One automatic step. Returns false when the active phase waits for a player. */
export function advance(game: Game): boolean {
  const player = game.players[game.active];
  switch (game.phase) {
    case 'setup': {
      for (const rival of game.players)
        if ((rival.seat === 'human' || rival.seat === 'ai') && !game.asked.includes(rival.id)) {
          const lands = rival.hand.filter((id) => isType(game.cards[id], 'Land')).length;
          ask(game, {
            player: rival.id,
            kind: 'mulligan',
            title: 'Keep this hand?',
            text: `${lands} land${lands === 1 ? '' : 's'} and ${7 - lands} spells.${rival.mulligans ? '' : freeMulligans(game) ? ' Your first mulligan is free.' : ' With only two players, every mulligan costs a card.'}`,
            options: asTargets(rival.hand),
            min: 0,
            max: 0,
          });
          return true;
        }
      beginTurn(game);
      return true;
    }
    case 'untap':
      enterPhase(game, 'upkeep');
      fireTriggers(game, 'upkeep', { player: game.active });
      return true;
    case 'upkeep':
      enterPhase(game, 'draw');
      if (player.seat === 'human' || player.seat === 'ai') {
        if (!(game.turn === 1 && game.mode === 'duel')) drawCards(game, game.active, 1);
        fireTriggers(game, 'draw', { player: game.active });
      }
      return true;
    case 'draw':
      enterPhase(game, 'main1');
      fireTriggers(game, 'main', { player: game.active });
      if (player.seat === 'horde') {
        game.stage = 1;
        hordeMain(game, player);
      }
      return true;
    case 'main1':
      if (player.seat === 'horde') {
        enterPhase(game, 'combat');
        return true;
      }
      return false;
    case 'main2':
      if (player.seat === 'horde') {
        enterPhase(game, 'end');
        return true;
      }
      return false;
    case 'combat':
      if (game.stage === 0) {
        game.stage = 1;
        fireTriggers(game, 'combat', { player: game.active });
        return true;
      }
      enterPhase(game, 'attackers');
      return true;
    case 'attackers':
      if (game.stage === 0) {
        if (player.battlefield.some((id) => canAttack(game, game.cards[id]))) return false;
        enterPhase(game, 'main2');
        return true;
      }
      if (!attackers(game).length) {
        endCombat(game);
        enterPhase(game, 'main2');
        return true;
      }
      if (
        offerWindow(
          game,
          'Attackers are declared',
          'Last chance to act before blocks: kill, tap or bounce an attacker now.',
          game.asked,
          -1,
        )
      )
        return true;
      {
        const ds = new Set(attackers(game).map((a) => defenderPlayer(game, a.attacking!)));
        enterPhase(game, 'blockers');
        game.blocksLeft = [...ds].filter((d) =>
          permanents(game).some(
            (b) =>
              b.controller === d &&
              attackers(game).some((a) => defenderPlayer(game, a.attacking!) === d && canBlock(game, b, a)),
          ),
        );
        return true;
      }
    case 'blockers':
      if (game.blocksLeft.length) return false;
      enterPhase(game, 'tricks');
      return true;
    case 'tricks':
      if (
        offerWindow(
          game,
          'Blocks are locked in',
          'Combat tricks work best here: the other player can no longer change their blocks.',
          game.asked,
          -1,
        )
      )
        return true;
      enterPhase(game, 'damage');
      return true;
    case 'damage':
      if (game.stage < 2) {
        combatDamage(game);
        return true;
      }
      endCombat(game);
      if (game.extraCombats > 0) {
        game.extraCombats--;
        enterPhase(game, 'combat');
      } else enterPhase(game, 'main2');
      return true;
    case 'end':
      if (game.stage === 0) {
        game.stage = 1;
        fireTriggers(game, 'end', { player: game.active });
        return true;
      }
      if (
        offerWindow(
          game,
          `${player.name}'s turn is ending`,
          'A good time for instants and flash creatures: your own turn is next, so your mana comes right back.',
          game.asked,
          game.active,
        )
      )
        return true;
      enterPhase(game, 'cleanup');
      return true;
    case 'cleanup': {
      const over = player.hand.length - 7;
      if (
        (player.seat === 'human' || player.seat === 'ai') &&
        over > 0 &&
        !statics(game).some(
          ({ source, ability }) => ability.kind === 'noMaxHand' && source.controller === player.id,
        )
      ) {
        ask(game, {
          player: player.id,
          kind: 'cards',
          title: `Discard down to 7 cards`,
          text: `You have ${player.hand.length} cards. The maximum hand size is 7 at the end of your turn.`,
          options: asTargets(player.hand),
          min: over,
          max: over,
          intent: 'lose',
          op: 'cleanup',
        });
        return true;
      }
      for (const card of permanents(game)) {
        card.damage = 0;
        card.deathtouched = false;
        card.tempPower = card.tempToughness = 0;
        card.tempKeywords = [];
        card.crewed = false;
      }
      game.version++;
      beginTurn(game);
      return true;
    }
  }
}

export type Waiting = { player: number; kind: 'prompt' | 'main' | 'attack' | 'block' } | null;

export function waiting(game: Game): Waiting {
  if (game.over) return null;
  if (game.pending) return { player: game.pending.player, kind: 'prompt' };
  if (game.stack.length || game.triggers.length) return null;
  if (game.phase === 'main1' || game.phase === 'main2')
    return game.players[game.active].seat === 'horde' ? null : { player: game.active, kind: 'main' };
  if (
    game.phase === 'attackers' &&
    game.stage === 0 &&
    game.players[game.active].battlefield.some((id) => canAttack(game, game.cards[id]))
  )
    return { player: game.active, kind: 'attack' };
  if (game.phase === 'blockers' && game.blocksLeft.length)
    return { player: game.blocksLeft[0], kind: 'block' };
  return null;
}
