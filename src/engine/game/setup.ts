// Building a new game from decks and seats.
import { getDef } from '../cards.ts';
import type { Game, ManaPool, Mode, Player, Seat, Skill } from '../types.ts';
import { shuffle } from './random.ts';
import { pump } from './stack.ts';
import { createCard, takeTopCard } from './zones.ts';

export const emptyPool = (): ManaPool => ({ W: 0, U: 0, B: 0, R: 0, G: 0, C: 0 });

export interface SeatSpec {
  name: string;
  seat: Seat;
  commanders: string[];
  cards: string[];
  first?: boolean;
}

export function newGame(setup: {
  mode: Mode;
  seats: SeatSpec[];
  seed?: number;
  hordeSetup?: number;
  start?: number;
  skill?: Skill;
}): Game {
  const game: Game = {
    mode: setup.mode,
    players: [],
    cards: {},
    nextId: 1,
    rng: setup.seed ?? Math.floor(Math.random() * 2 ** 31),
    active: setup.start ?? 0,
    turn: 0,
    phase: 'setup',
    stage: 0,
    stack: [],
    triggers: [],
    pending: null,
    promptCount: 0,
    blocksLeft: [],
    attacked: false,
    extraCombats: 0,
    extraTurns: 0,
    hordeSetup: Math.max(0, (setup.hordeSetup ?? 0) - 1),
    first: setup.start ?? 0,
    skill: setup.skill ?? 'normal',
    log: [],
    logCount: 0,
    winner: null,
    over: false,
    version: 1,
    quiet: false,
    asked: [],
  };
  setup.seats.forEach((seat, i) => {
    const identity = [...new Set(seat.commanders.flatMap((definition) => getDef(definition).identity))];
    const player: Player = {
      id: i,
      name: seat.name,
      seat: seat.seat,
      life: seat.seat === 'horde' ? 0 : 40,
      lost: false,
      library: [],
      hand: [],
      battlefield: [],
      graveyard: [],
      exile: [],
      command: [],
      manaPool: emptyPool(),
      landsPlayed: 0,
      extraLands: 0,
      timesCast: {},
      commanderDamage: {},
      identity,
      mulligans: 0,
      drewFromEmpty: false,
      damageDealt: 0,
      shuffles: 0,
      counters: {},
    };
    game.players.push(player);
    for (const definition of seat.cards) player.library.push(createCard(game, definition, i, 'library').id);
    for (const definition of seat.commanders) {
      const card = createCard(game, definition, i, 'command');
      card.commander = true;
      player.command.push(card.id);
      player.timesCast[card.id] = 0;
    }
    shuffle(game, player.library);
    if (seat.seat === 'human' || seat.seat === 'ai')
      for (let n = 0; n < 7; n++) player.hand.push(takeTopCard(game, player)!);
  });
  game.asked = [];
  pump(game);
  return game;
}

/** 103.5c: the first mulligan is free in multiplayer games. Solo practice modes are just as kind. */
export const freeMulligans = (game: Game) => (game.mode === 'duel' ? 0 : 1);
