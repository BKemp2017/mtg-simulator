// Attacking, blocking and combat damage.
import {
  attackers,
  canAttack,
  canBlock,
  defenderPlayer,
  hasKeyword,
  nameOf,
  opponents,
  permanents,
  statics,
  statsOf,
} from '../state.ts';
import type { Card, Game, Player, Target } from '../types.ts';
import { damage } from './damage.ts';
import { listNames, say } from './log.ts';
import { payMana } from './costs.ts';
import { pump } from './stack.ts';
import { fireTriggers, stackItem } from './triggers.ts';

export interface Attack {
  id: number;
  def: Target;
}

/** Anyone will do, but a goaded creature goes for somebody who didn't goad it, if there is one. */
function whoToAttack(game: Game, card: Card): Player | undefined {
  const rivals = opponents(game, card.controller);
  return rivals.find((rival) => !card.goadedBy?.includes(rival.id)) ?? rivals[0];
}

/** 701.15b: a goaded creature can't pick the player who goaded it while there's somebody else. */
function turnGoadedAway(game: Game, attacks: Attack[]) {
  for (const attack of attacks) {
    const card = game.cards[attack.id];
    if (!card.goadedBy?.includes(defenderPlayer(game, attack.def))) continue;
    const other = whoToAttack(game, card);
    if (!other || card.goadedBy.includes(other.id)) continue;
    attack.def = { kind: 'player', id: other.id };
    say(game, game.active, `${nameOf(game, card.id)} is goaded, so it attacks ${other.name}.`, card.id);
  }
}

/** 508.1d: creatures that attack "if able" join in, whether you picked them or not. */
function addForcedAttackers(game: Game, attacks: Attack[]) {
  for (const id of game.players[game.active].battlefield) {
    const card = game.cards[id];
    const forced = (hasKeyword(game, card, 'mustattack') || !!card.goadedBy?.length) && canAttack(game, card);
    const rival = whoToAttack(game, card);
    // 508.1d: nobody has to pay to attack.
    if (rival && attackTax(game, rival.id)) continue;
    if (!forced || !rival || attacks.some((attack) => attack.id === id)) continue;
    attacks.push({ id, def: { kind: 'player', id: rival.id } });
    say(game, game.active, `has to attack with ${nameOf(game, id)}.`, id);
  }
}

/** Propaganda: what each creature has to pay to attack this player. */
export const attackTax = (game: Game, defender: number) =>
  statics(game).reduce(
    (total, { source, ability }) =>
      total + (ability.kind === 'attackTax' && source.controller === defender ? ability.amount : 0),
    0,
  );

/** Pays for as many attackers as the mana allows. The rest stay home. */
function payToAttack(game: Game, attacks: Attack[]): Attack[] {
  const taxes = new Map(game.players.map(({ id }) => [id, attackTax(game, id)]));
  if (![...taxes.values()].some(Boolean)) return attacks;
  let paid = 0;
  const strongestFirst = [...attacks].sort(
    (a, b) => statsOf(game, game.cards[b.id]).power - statsOf(game, game.cards[a.id]).power,
  );
  const kept = strongestFirst.filter(({ id, def }) => {
    const tax = def.kind === 'player' ? taxes.get(def.id)! : 0;
    if (!tax) return true;
    // A creature that taps for this mana can't attack anymore.
    if (game.cards[id].tapped || !payMana(game, game.active, [String(tax)], 0, id)) return false;
    paid += tax;
    return true;
  });
  const home = attacks.length - kept.length;
  if (paid) say(game, game.active, `pays {${paid}} to attack.`);
  if (home)
    say(game, game.active, `can't pay for ${home} more attacker${home > 1 ? 's' : ''}, so they stay home.`);
  return kept.filter(({ id }) => !game.cards[id].tapped);
}

export function declareAttack(game: Game, chosen: Attack[]) {
  if (game.phase !== 'attackers' || game.stage) return;
  game.stage = 1;
  const wanted = chosen
    .filter(({ id }) => canAttack(game, game.cards[id]) && game.cards[id].controller === game.active)
    .map((attack) => ({ ...attack }));
  turnGoadedAway(game, wanted);
  const attacks = payToAttack(game, wanted);
  addForcedAttackers(game, attacks);
  for (const { id, def } of attacks) {
    const card = game.cards[id];
    card.attacking = def;
    if (!hasKeyword(game, card, 'vigilance')) card.tapped = true;
  }
  game.version++;
  if (attacks.length) {
    game.attacked = true;
    const attackersOf = new Map<string, string[]>();
    for (const { id, def } of attacks) {
      const defender = def.kind === 'player' ? game.players[def.id].name : nameOf(game, def.id);
      attackersOf.set(defender, [...(attackersOf.get(defender) ?? []), nameOf(game, id)]);
    }
    for (const [defender, names] of attackersOf)
      say(game, game.active, `attacks ${defender} with ${listNames(names)}.`, attacks[0].id);
  }
  for (const { id, def } of attacks)
    fireTriggers(game, 'attacks', { card: game.cards[id], player: defenderPlayer(game, def), def });
  addMelee(game, attacks);
  if (attacks.length) fireTriggers(game, 'youAttack', { player: game.active });
  const attacked = new Set(attacks.filter(({ def }) => def.kind === 'player').map(({ def }) => def.id));
  for (const id of attacked) {
    fireTriggers(game, 'attacksEnchanted', { player: id, by: game.active });
    fireTriggers(game, 'playerAttacksYou', { player: game.active, by: id });
  }
  pump(game);
}

/** 702.121a: +1/+1 for each opponent attacked. Planeswalkers don't count. */
function addMelee(game: Game, attacks: Attack[]) {
  const attacked = new Set(attacks.filter(({ def }) => def.kind === 'player').map(({ def }) => def.id));
  const size = { kind: 'number', value: attacked.size } as const;
  for (const { id } of attacks) {
    const card = game.cards[id];
    if (!hasKeyword(game, card, 'melee')) continue;
    const itself = { sel: 'ref', ref: 'self' } as const;
    const bonus = { op: 'pump', power: size, toughness: size, keywords: [], to: itself } as const;
    const text = 'Melee: gets +1/+1 this turn for each opponent you attacked.';
    game.triggers.push(stackItem(game, 'ability', card, [{ ...bonus, keywords: [] }], text));
  }
}

export function declareBlocks(game: Game, playerId: number, blocks: { blocker: number; attacker: number }[]) {
  if (game.phase !== 'blockers' || game.blocksLeft[0] !== playerId) return;
  game.blocksLeft.shift();
  const blockersOf = new Map<number, number[]>();
  for (const block of blocks) {
    const blocker = game.cards[block.blocker];
    const attacker = game.cards[block.attacker];
    const attackingMe = attacker.attacking && defenderPlayer(game, attacker.attacking) === playerId;
    if (blocker.controller === playerId && attackingMe && canBlock(game, blocker, attacker))
      blockersOf.set(attacker.id, [...(blockersOf.get(attacker.id) ?? []), blocker.id]);
  }
  for (const [attackerId, blockers] of blockersOf) {
    const attacker = game.cards[attackerId];
    if (hasKeyword(game, attacker, 'menace') && blockers.length < 2) continue;
    attacker.blocked = true;
    for (const id of blockers) {
      game.cards[id].blocking = attackerId;
      fireTriggers(game, 'blocks', { card: game.cards[id] });
    }
    const names = blockers.map((id) => nameOf(game, id)).join(' and ');
    say(game, playerId, `blocks ${nameOf(game, attackerId)} with ${names}.`, blockers[0]);
  }
  game.version++;
  pump(game);
}

interface Hit {
  source: Card;
  target: Target;
  amount: number;
}

/** With first strike around, combat has two damage steps. This is who hits in each one. */
function strikesIn(game: Game, card: Card, firstStep: boolean) {
  const double = hasKeyword(game, card, 'double strike');
  const first = hasKeyword(game, card, 'first strike');
  return firstStep ? first || double : !first || double;
}

/** 510.1c: damage goes to one blocker at a time, weakest first. Trample carries over to the player. */
function blockedAttackerHits(game: Game, attacker: Card, blockers: Card[]): Hit[] {
  const hits: Hit[] = [];
  const deathtouch = hasKeyword(game, attacker, 'deathtouch');
  const trample = hasKeyword(game, attacker, 'trample');
  const healthLeft = (card: Card) => statsOf(game, card).toughness - card.damage;
  let left = Math.max(0, statsOf(game, attacker).power);
  blockers.sort((a, b) => healthLeft(a) - healthLeft(b));
  blockers.forEach((blocker, i) => {
    const lethal = deathtouch ? 1 : Math.max(1, healthLeft(blocker));
    const isLast = i === blockers.length - 1;
    const amount = isLast && !trample ? left : Math.min(left, lethal);
    if (amount > 0) hits.push({ source: attacker, target: { kind: 'card', id: blocker.id }, amount });
    left -= amount;
  });
  if (trample && left > 0) hits.push({ source: attacker, target: attacker.attacking!, amount: left });
  return hits;
}

/** One combat damage step. All of its damage is dealt at the same time. */
export function combatDamage(game: Game) {
  const fighters = [...attackers(game), ...permanents(game).filter((card) => card.blocking !== null)];
  const anyFirstStrike = fighters.some(
    (card) => hasKeyword(game, card, 'first strike') || hasKeyword(game, card, 'double strike'),
  );
  if (game.stage === 0 && !anyFirstStrike) game.stage = 1;
  const firstStep = game.stage === 0;
  game.stage++;

  const hits: Hit[] = [];
  for (const attacker of attackers(game)) {
    const blockers = permanents(game).filter((card) => card.blocking === attacker.id);
    if (strikesIn(game, attacker, firstStep)) {
      const power = Math.max(0, statsOf(game, attacker).power);
      if (attacker.blocked) hits.push(...blockedAttackerHits(game, attacker, blockers));
      else hits.push({ source: attacker, target: attacker.attacking!, amount: power });
    }
    for (const blocker of blockers)
      if (strikesIn(game, blocker, firstStep))
        hits.push({
          source: blocker,
          target: { kind: 'card', id: attacker.id },
          amount: Math.max(0, statsOf(game, blocker).power),
        });
  }
  for (const { source, target, amount } of hits) damage(game, source, target, amount, true);
  for (const player of game.players) reportDamage(game, player, hits);
}

function reportDamage(game: Game, player: Player, hits: Hit[]) {
  const taken = hits.filter(
    ({ target, amount }) => target.kind === 'player' && target.id === player.id && amount > 0,
  );
  if (!taken.length) return;
  const total = taken.reduce((sum, hit) => sum + hit.amount, 0);
  const names = listNames(taken.map((hit) => nameOf(game, hit.source.id)));
  say(
    game,
    player.id,
    player.seat === 'horde'
      ? `takes ${total} combat damage, so it loses that many cards (${player.library.length} left).`
      : `takes ${total} combat damage from ${names} (${player.life} life).`,
    taken[0].source.id,
  );
}

export function endCombat(game: Game) {
  for (const card of permanents(game)) {
    card.attacking = null;
    card.blocking = null;
    card.blocked = false;
  }
  game.version++;
}
