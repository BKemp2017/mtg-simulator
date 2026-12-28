// The turn: moving from phase to phase, and knowing who has to decide something.
import {
  attackers,
  canAttack,
  canBlock,
  defenderPlayer,
  faceOf,
  hasKeyword,
  isType,
  nameOf,
  permanents,
  statics,
} from '../state.ts';
import type { Game, Phase, Player } from '../types.ts';
import { combatDamage, endCombat } from './combat.ts';
import { attackAbilities, instantsReady } from './legality.ts';
import { say } from './log.ts';
import { monarchDraws } from './monarch.ts';
import { endPermissions } from './playFrom.ts';
import { ask } from './prompts.ts';
import { emptyPool, freeMulligans } from './setup.ts';
import { asTargets } from './targets.ts';
import { fireTriggers, stackItem } from './triggers.ts';
import { addLore, changeControl, drawCards, move } from './zones.ts';

export function enterPhase(game: Game, phase: Phase) {
  game.phase = phase;
  game.stage = 0;
  game.asked = [];
  for (const player of game.players) player.manaPool = emptyPool(); // 106.4: unused mana is lost
}

/** Lets you act if you hold an instant you can afford. Returns true if it stopped to ask. */
export function offerWindow(
  game: Game,
  title: string,
  text: string,
  alreadyAsked: number[],
  except?: number,
): boolean {
  for (const player of game.players)
    if (
      player.seat === 'human' &&
      !player.lost &&
      player.id !== except &&
      !alreadyAsked.includes(player.id) &&
      instantsReady(game, player.id)
    ) {
      ask(game, { player: player.id, kind: 'respond', title, text, min: 0, max: 0 });
      return true;
    }
  return false;
}

function passTurn(game: Game) {
  const waiting = (game.extraTurnsFor ?? []).filter((id) => !game.players[id].lost);
  game.extraTurnsFor = waiting.slice(0, -1);
  if (waiting.length) {
    game.turnBefore ??= game.active;
    game.active = waiting.at(-1)!;
    say(game, game.active, 'takes an extra turn.');
    return;
  }
  // After extra turns, the usual order goes on from where it was.
  game.active = game.turnBefore ?? game.active;
  game.turnBefore = undefined;
  const nextFrom = (seat: number, skip: (player: Player) => boolean) => {
    let next = seat;
    do next = (next + 1) % game.players.length;
    while (skip(game.players[next]));
    return next;
  };
  const next = nextFrom(game.active, (player) => player.lost);
  // The horde sits out its first few turns, so you get to set up.
  if (game.players[next].seat === 'horde' && game.hordeSetup > 0) game.hordeSetup--;
  else game.active = next;
  if (game.players[game.active].seat === 'dummy')
    game.active = nextFrom(game.active, (player) => player.lost || player.seat === 'dummy');
}

export function beginTurn(game: Game) {
  game.turn++;
  if (game.turn > 1) passTurn(game);
  const player = game.players[game.active];
  for (const each of game.players) {
    each.discarded = each.drawn = 0;
    each.castThisTurn = [];
    each.entered = [];
    each.flashFor = undefined;
  }
  enterPhase(game, 'untap');
  // "Until your next turn" ends now.
  game.watching = game.watching?.filter((watch) => watch.player !== player.id);
  for (const card of permanents(game)) {
    if (card.goadedBy?.includes(player.id)) card.goadedBy = card.goadedBy.filter((id) => id !== player.id);
    if (card.noBlocks?.includes(player.id)) card.noBlocks = card.noBlocks.filter((id) => id !== player.id);
  }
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
  for (const card of permanents(game)) {
    card.usedAbilities = [];
    delete card.triggered;
  }
  game.version++;
}

/** The horde flips cards until a real one shows up. Tokens arrive together, then that card is cast. */
function hordeMain(game: Game, horde: Player) {
  let tokens = 0;
  const announceTokens = () => {
    if (tokens) say(game, horde.id, `${tokens} creature${tokens > 1 ? 's' : ''} join the horde.`);
  };
  while (horde.library.length) {
    const id = horde.library.pop()!;
    const card = game.cards[id];
    card.zone = 'stack';
    if (card.token) {
      move(game, id, 'battlefield', { controller: horde.id });
      tokens++;
      continue;
    }
    const face = faceOf(card);
    announceTokens();
    say(game, horde.id, `casts ${face.name}.`, id);
    const isSpell = face.types.includes('Instant') || face.types.includes('Sorcery');
    game.stack.push(stackItem(game, 'spell', card, isSpell ? face.script.spell : [], face.text));
    return;
  }
  announceTokens();
}

/** Points at cards whose ability only works while they attack, because it's easy to miss. */
function attackAbilityHint(game: Game): string {
  const { id } = game.players.find((player) => player.seat === 'human') ?? {};
  const usable = id === undefined ? [] : attackAbilities(game, id);
  if (!usable.length) return '';
  return ` You can use ${usable.map((card) => nameOf(game, card)).join(' or ')} now, while it attacks: open its card menu.`;
}

/** One automatic step. Returns false when the active phase waits for a player. */
export function advance(game: Game): boolean {
  return PHASES[game.phase](game, game.players[game.active]);
}

/** Humans and computer opponents draw, discard and mulligan. The horde and the dummy don't. */
const hasHand = (player: Player) => player.seat === 'human' || player.seat === 'ai';

const goTo = (game: Game, phase: Phase) => {
  enterPhase(game, phase);
  return true;
};

const SUSPEND = 'Suspend: remove a time counter. After the last one, you may cast it for free.';

/** What each phase does by itself. Phases run in this order. */
const PHASES: Record<Phase, (game: Game, player: Player) => boolean> = {
  setup,
  untap(game) {
    enterPhase(game, 'upkeep');
    fireTriggers(game, 'upkeep', { player: game.active });
    for (const id of game.players[game.active].exile) {
      const card = game.cards[id];
      if (!card.suspended || !(card.counters.time > 0)) continue;
      game.triggers.push(stackItem(game, 'ability', card, [{ op: 'tickSuspend' }], SUSPEND));
    }
    return true;
  },
  upkeep(game, player) {
    enterPhase(game, 'draw');
    if (hasHand(player)) {
      const skipsDraw = game.turn === 1 && game.mode === 'duel'; // 103.8a
      const noDrawStep = statics(game).some(
        ({ source, ability }) => ability.kind === 'skipDraw' && source.controller === player.id,
      );
      if (noDrawStep) return true;
      if (!skipsDraw) drawCards(game, game.active, 1);
      fireTriggers(game, 'draw', { player: game.active });
    }
    return true;
  },
  draw(game, player) {
    enterPhase(game, 'main1');
    for (const id of player.battlefield) {
      const card = game.cards[id];
      if (faceOf(card).script.lastChapter) addLore(game, card); // 505.4
    }
    fireTriggers(game, 'main', { player: game.active });
    if (player.seat === 'horde') {
      game.stage = 1;
      hordeMain(game, player);
    }
    return true;
  },
  main1: (game, player) => player.seat === 'horde' && goTo(game, 'combat'),
  combat(game) {
    if (game.stage !== 0) return goTo(game, 'attackers');
    game.stage = 1;
    fireTriggers(game, 'combat', { player: game.active });
    return true;
  },
  attackers: attackersStep,
  blockers: (game) => game.blocksLeft.length === 0 && goTo(game, 'tricks'),
  tricks: (game) =>
    offerWindow(
      game,
      'Blocks are locked in',
      `Combat tricks work best here: the other player can no longer change their blocks.${attackAbilityHint(game)}`,
      game.asked,
    ) || goTo(game, 'damage'),
  damage(game) {
    // Two steps, because first strike damage comes before regular damage.
    if (game.stage < 2) {
      combatDamage(game);
      return true;
    }
    endCombat(game);
    if (game.extraCombats === 0) return goTo(game, 'main2');
    game.extraCombats--;
    return goTo(game, 'combat');
  },
  main2: (game, player) => player.seat === 'horde' && goTo(game, 'end'),
  end(game, player) {
    if (game.stage === 0) {
      game.stage = 1;
      fireTriggers(game, 'end', { player: game.active });
      monarchDraws(game);
      sendTokensAway(game);
      takeFromExile(game, player);
      return true;
    }
    return (
      offerWindow(
        game,
        `${player.name}'s turn is ending`,
        'A good time for instants and flash creatures: your own turn is next, so your mana comes right back.',
        game.asked,
        game.active,
      ) || goTo(game, 'cleanup')
    );
  },
  cleanup,
};

/** Mulligans, one player at a time, and then the first turn. */
function setup(game: Game): boolean {
  const player = game.players.find((someone) => hasHand(someone) && !game.asked.includes(someone.id));
  if (!player) {
    beginTurn(game);
    return true;
  }
  const lands = player.hand.filter((id) => isType(game.cards[id], 'Land')).length;
  const mulliganNote = player.mulligans
    ? ''
    : freeMulligans(game)
      ? ' Your first mulligan is free.'
      : ' With only two players, every mulligan costs a card.';
  ask(game, {
    player: player.id,
    kind: 'mulligan',
    title: 'Keep this hand?',
    text: `${lands} land${lands === 1 ? '' : 's'} and ${7 - lands} spells.${mulliganNote}`,
    options: asTargets(player.hand),
    min: 0,
    max: 0,
  });
  return true;
}

function attackersStep(game: Game, player: Player): boolean {
  const declared = game.stage !== 0;
  if (!declared) {
    if (player.battlefield.some((id) => canAttack(game, game.cards[id]))) return false;
    return goTo(game, 'main2');
  }
  if (!attackers(game).length) {
    endCombat(game);
    return goTo(game, 'main2');
  }
  const waitingForYou = offerWindow(
    game,
    'Attackers are declared',
    'Last chance to act before blocks: kill, tap or bounce an attacker now.',
    game.asked,
  );
  if (waitingForYou) return true;
  const defenders = new Set(attackers(game).map((card) => defenderPlayer(game, card.attacking!)));
  enterPhase(game, 'blockers');
  game.blocksLeft = [...defenders].filter((id) => hasPossibleBlock(game, id));
  return true;
}

function hasPossibleBlock(game: Game, defender: number): boolean {
  const incoming = attackers(game).filter((card) => defenderPlayer(game, card.attacking!) === defender);
  return permanents(game).some(
    (card) => card.controller === defender && incoming.some((attacker) => canBlock(game, card, attacker)),
  );
}

/** Necropotence: the cards you paid life for arrive now. */
function takeFromExile(game: Game, player: Player) {
  const ids = player.exile.filter((id) => game.cards[id].handAtEnd === player.id);
  for (const id of ids) move(game, id, 'hand');
  if (ids.length)
    say(game, player.id, `puts ${ids.length} exiled card${ids.length > 1 ? 's' : ''} into their hand.`);
}

/** "Exile it at the beginning of the next end step." */
function sendTokensAway(game: Game) {
  for (const card of permanents(game)) {
    if (!card.atEnd) continue;
    const itself = { sel: 'ref', ref: 'self' } as const;
    const op = card.atEnd === 'exile' ? 'exile' : 'sacrificeIt';
    const text = `${card.atEnd === 'exile' ? 'Exile' : 'Sacrifice'} the token.`;
    game.triggers.push(stackItem(game, 'ability', card, [{ op, to: itself }], text));
  }
}

const MAX_HAND_SIZE = 7;

/** 514.2: damage and "until end of turn" effects wear off together. */
export function wearOff(game: Game) {
  for (const card of permanents(game)) {
    card.damage = 0;
    card.deathtouched = false;
    card.tempPower = card.tempToughness = 0;
    card.tempKeywords = [];
    card.tempTypes = undefined;
    card.crewed = false;
    if (card.returnTo === undefined) continue;
    const { returnTo } = card;
    card.returnTo = undefined;
    if (returnTo === card.controller || game.players[returnTo].lost) continue;
    changeControl(game, card, returnTo);
    say(game, returnTo, `gets ${nameOf(game, card.id)} back.`, card.id);
  }
  game.version++;
}

/** Seven cards, unless something changes it. The newest change counts. */
function handLimit(game: Game, player: Player): number {
  let limit = MAX_HAND_SIZE;
  for (const { source, ability } of statics(game)) {
    if (source.controller !== player.id) continue;
    if (ability.kind === 'noMaxHand') return Infinity;
    if (ability.kind === 'maxHand') limit = ability.cards;
  }
  return limit;
}

function cleanup(game: Game, player: Player): boolean {
  const limit = handLimit(game, player);
  const extra = player.hand.length - limit;
  if (hasHand(player) && extra > 0) {
    ask(game, {
      player: player.id,
      kind: 'cards',
      title: `Discard down to ${limit} cards`,
      text: `You have ${player.hand.length} cards. Your maximum hand size is ${limit} at the end of your turn.`,
      options: asTargets(player.hand),
      min: extra,
      max: extra,
      intent: 'lose',
      op: 'cleanup',
    });
    return true;
  }
  endPermissions(game);
  wearOff(game);
  beginTurn(game);
  return true;
}

export type Waiting = { player: number; kind: 'prompt' | 'main' | 'attack' | 'block' } | null;

/** Who has to decide something right now, or null while the game can go on by itself. */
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
