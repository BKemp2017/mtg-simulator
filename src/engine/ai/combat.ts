// Decides who attacks whom, and who blocks what.
import {
  attackers,
  canAttack,
  canBlock,
  defenderPlayer,
  faceOf,
  hasKeyword,
  isType,
  matches,
  nameOf,
  opponents,
  permanents,
  statsOf,
  sum,
} from '../state.ts';
import type { Card, Game, Player, Target } from '../types.ts';
import { boardThreat, cardValue } from './values.ts';

export interface AttackPlan {
  id: number;
  def: Target;
  why: string;
}

/** One opponent, seen as somewhere to attack. */
interface Rival {
  player: Player;
  blockers: Card[];
  /** Damage they can't block at all. */
  open: number;
  /** How much we'd like to attack them, all else being equal. */
  appeal: number;
}

const powerOf = (game: Game, card: Card) => statsOf(game, card).power;
const canWinByDamage = (player: Player) => player.seat !== 'horde';

/** The most that could hit us back next turn. With several opponents, they won't all aim at us. */
function counterattack(game: Game, rivals: Player[]): number {
  const total = sum(rivals, (rival) => {
    if (rival.seat === 'dummy') return 0;
    const creatures = permanents(game).filter(
      (card) => card.controller === rival.id && isType(card, 'Creature'),
    );
    const power = sum(creatures, (card) => Math.max(0, powerOf(game, card)));
    return power * (rivals.length > 1 ? 0.55 : 1);
  });
  return total * (rivals.some((rival) => rival.seat === 'horde') ? 1.35 : 1);
}

function sizeUp(game: Game, player: Player, mine: Card[]): Rival {
  const blockers = permanents(game).filter(
    (card) => card.controller === player.id && isType(card, 'Creature') && !card.tapped,
  );
  const unblockable = mine.filter((card) => !blockers.some((blocker) => canBlock(game, blocker, card)));
  const open = sum(unblockable, (card) => powerOf(game, card));
  const lethal = canWinByDamage(player) && open >= player.life;
  const appeal =
    open * 2 -
    player.life * 0.25 +
    boardThreat(game, player.id) * 0.25 -
    blockers.length +
    (lethal ? 200 : 0);
  return { player, blockers, open, appeal };
}

interface AttackOption {
  rival: Rival;
  value: number;
  why: string;
}

/** How would attacking this opponent with this creature go? Assumes they make their best block. */
function rateAttack(game: Game, attacker: Card, rival: Rival): AttackOption {
  const { power, toughness, keywords } = statsOf(game, attacker);
  const blockers = rival.blockers.filter((blocker) => canBlock(game, blocker, attacker));
  if (!blockers.length || (keywords.has('menace') && blockers.length < 2))
    return { rival, value: power + 2, why: `${rival.player.name} has nothing that can block it.` };

  const outcomes = blockers.map((blocker) => {
    const theirs = statsOf(game, blocker);
    const weDie =
      (theirs.power >= toughness && !keywords.has('indestructible')) || theirs.keywords.has('deathtouch');
    const theyDie = power >= theirs.toughness || keywords.has('deathtouch');
    return (weDie ? -cardValue(game, attacker) : 0) + (theyDie ? cardValue(game, blocker) * 0.9 : 0);
  });
  const worst = Math.min(...outcomes);
  return {
    rival,
    value: worst + power * 0.25,
    why: worst >= 0 ? 'Any block is bad for them.' : 'They could trade with it.',
  };
}

const attackTriggers = (card: Card) =>
  faceOf(card).script.triggers.filter((trigger) => trigger.on === 'attacks');

/** Kaalia and friends: "whenever this attacks, you may put a creature from your hand onto the battlefield". */
const cheatsCardIntoPlay = (game: Game, playerId: number, card: Card) =>
  attackTriggers(card).some((trigger) =>
    trigger.effects.some(
      (effect) =>
        effect.op === 'may' &&
        effect.effects.some(
          (inner) =>
            inner.op === 'fromHand' &&
            game.players[playerId].hand.some((id) => matches(game, game.cards[id], inner.filter, playerId)),
        ),
    ),
  );

export function planAttack(game: Game, playerId: number): AttackPlan[] {
  const player = game.players[playerId];
  const mine = player.battlefield.map((id) => game.cards[id]).filter((card) => canAttack(game, card));
  const foes = opponents(game, playerId);
  if (!mine.length || !foes.length) return [];
  const danger = counterattack(game, foes);
  const rivals = foes.map((foe) => sizeUp(game, foe, mine)).sort((a, b) => b.appeal - a.appeal);

  const beatable = rivals.find((rival) => canWinByDamage(rival.player) && rival.open >= rival.player.life);
  if (beatable)
    return mine.map((card) => ({
      id: card.id,
      def: { kind: 'player', id: beatable.player.id },
      why: `This is lethal on ${beatable.player.name}.`,
    }));

  const plan: AttackPlan[] = [];
  const needGuards = player.life - danger < 12;
  let guards = 0;
  for (const card of mine.sort((a, b) => powerOf(game, b) - powerOf(game, a))) {
    const hasTrigger = attackTriggers(card).length > 0;
    if (powerOf(game, card) <= 0 && !hasTrigger) continue;
    let best: AttackOption | null = null;
    const free = rivals.filter((rival) => !card.goadedBy?.includes(rival.player.id));
    for (const rival of free.length ? free : rivals) {
      const option = rateAttack(game, card, rival);
      if (hasTrigger) option.value += 2.5;
      option.value += rival.appeal * 0.02;
      if (!best || option.value > best.value) best = option;
    }
    if (!best) continue;
    if (cheatsCardIntoPlay(game, playerId, card)) {
      best.value += 9;
      best.why = 'Its attack trigger puts a big card into play for free.';
    }
    const staysHome =
      needGuards && guards < Math.ceil(danger / 6) && !hasKeyword(game, card, 'vigilance') && best.value < 8;
    if (staysHome) {
      guards++;
      continue;
    }
    const riskyCommander = card.commander && best.value < 2;
    if (best.value > 0.4 && !riskyCommander)
      plan.push({ id: card.id, def: { kind: 'player', id: best.rival.player.id }, why: best.why });
  }
  aimAtPlaneswalkers(game, foes, plan);
  return plan;
}

/** A planeswalker one unblocked attacker can finish is worth more than the same damage to a player. */
function aimAtPlaneswalkers(game: Game, foes: Player[], plan: AttackPlan[]) {
  for (const foe of foes)
    for (const id of foe.battlefield) {
      const card = game.cards[id];
      if (!isType(card, 'Planeswalker') || isType(card, 'Creature')) continue;
      const power = (attack: AttackPlan) => powerOf(game, game.cards[attack.id]);
      const [smallestThatWorks] = plan
        .filter(
          (attack) =>
            attack.def.kind === 'player' &&
            attack.def.id === foe.id &&
            power(attack) >= (card.counters.loyalty ?? 0) &&
            attack.why.includes('nothing that can block'),
        )
        .sort((a, b) => power(a) - power(b));
      if (!smallestThatWorks) continue;
      smallestThatWorks.def = { kind: 'card', id };
      smallestThatWorks.why = `It can take out ${nameOf(game, id)}.`;
    }
}

export interface BlockPlan {
  blocker: number;
  attacker: number;
  why: string;
}

interface BlockOption {
  blocker: Card;
  dies: boolean;
  kills: boolean;
  value: number;
}

function rateBlock(game: Game, attacker: Card, blocker: Card): BlockOption {
  const theirs = statsOf(game, attacker);
  const ours = statsOf(game, blocker);
  const dies =
    (theirs.power >= ours.toughness - blocker.damage || theirs.keywords.has('deathtouch')) &&
    !ours.keywords.has('indestructible');
  const strikesFirst = theirs.keywords.has('first strike') || theirs.keywords.has('double strike');
  const deadBeforeHitting = strikesFirst && dies && !ours.keywords.has('first strike');
  const kills =
    (ours.power >= theirs.toughness - attacker.damage || ours.keywords.has('deathtouch')) &&
    !theirs.keywords.has('indestructible') &&
    !deadBeforeHitting;
  const value =
    (kills ? cardValue(game, attacker) : 0) - (dies ? cardValue(game, blocker) : 0) + (dies ? 0 : 0.5);
  return { blocker, dies, kills, value };
}

function whyBlock({ kills, dies }: BlockOption): string {
  if (kills && !dies) return 'It kills the attacker and survives.';
  if (kills) return 'They trade, and you come out ahead.';
  if (dies) return 'A chump block: you lose the creature, but you stay alive.';
  return 'It stops the damage and survives.';
}

export function planBlocks(game: Game, playerId: number): BlockPlan[] {
  const player = game.players[playerId];
  const incoming = attackers(game)
    .filter((card) => defenderPlayer(game, card.attacking!) === playerId)
    .sort((a, b) => powerOf(game, b) - powerOf(game, a));
  const available = new Set(
    player.battlefield.map((id) => game.cards[id]).filter((card) => isType(card, 'Creature') && !card.tapped),
  );
  let damage = sum(
    incoming.filter((card) => card.attacking!.kind === 'player'),
    (card) => powerOf(game, card) * (hasKeyword(game, card, 'double strike') ? 2 : 1),
  );
  const isLethalCommander = (card: Card) =>
    card.commander && (player.commanderDamage[card.id] ?? 0) + powerOf(game, card) >= 21;

  const plan: BlockPlan[] = [];
  for (const attacker of incoming) {
    if (hasKeyword(game, attacker, 'menace')) continue;
    const options = [...available]
      .filter((blocker) => canBlock(game, blocker, attacker))
      .map((blocker) => rateBlock(game, attacker, blocker))
      .sort((a, b) => b.value - a.value);
    if (!options.length) continue;
    const mustBlock = damage >= player.life - 3 || isLethalCommander(attacker);
    const cheapest = () => options.sort((a, b) => cardValue(game, a.blocker) - cardValue(game, b.blocker))[0];
    const chosen = options[0].value > 0.4 ? options[0] : mustBlock ? cheapest() : null;
    if (!chosen) continue;
    available.delete(chosen.blocker);
    damage -= powerOf(game, attacker);
    plan.push({ blocker: chosen.blocker.id, attacker: attacker.id, why: whyBlock(chosen) });
  }
  return plan;
}
