// Everything the coach says about rules, in one place. Hints about what to play are in ./coach.
import type { Game } from './types.ts';
import { isType } from './state.ts';
import { landsLeft, waiting } from './game.ts';
import { manaAvailable } from './mana.ts';

export const KEYWORD_HELP: Record<string, string> = {
  flying: 'Only creatures with flying or reach can block it.',
  reach: 'It can block creatures with flying.',
  'first strike': 'It deals its combat damage first, so it can kill a blocker before being hit back.',
  'double strike': 'It deals combat damage twice: first, and again with everyone else.',
  deathtouch: 'Any damage it deals to a creature kills that creature.',
  lifelink: 'You gain life equal to the damage it deals.',
  connives:
    'Draw a card, then discard a card. If you discarded a nonland card, the creature that connived gets a +1/+1 counter.',
  vigilance: "Attacking doesn't tap it, so it can still block.",
  haste: 'It can attack and use {T} abilities the turn it arrives.',
  trample: 'Damage left over after killing its blockers hits the player.',
  menace: 'It takes two or more creatures to block it.',
  defender: "It can't attack.",
  hexproof: "Opponents can't target it.",
  shroud: 'Nobody can target it, not even you.',
  indestructible: "Damage and “destroy” effects don't kill it. Exile, sacrifice and -X/-X still work.",
  flash: 'You can cast it any time you could cast an instant.',
  fear: 'Only artifact or black creatures can block it.',
  intimidate: 'Only artifact creatures, or creatures that share a color with it, can block it.',
  prowess: 'Each noncreature spell you cast gives it +1/+1 this turn.',
  infect:
    'It deals damage to players as poison counters, and to creatures as -1/-1 counters. Ten poison counters knock a player out.',
  wither: 'It deals damage to creatures as -1/-1 counters.',
  toxic: 'Its combat damage to a player also gives them poison counters. Ten knocks a player out.',
  dethrone: 'Attack the player with the most life to add a +1/+1 counter.',
  unblockable: "It can't be blocked.",
  goad: 'Until your next turn it has to attack, and it has to attack somebody other than you if it can.',
  mayhem: 'If you discarded it this turn, you can cast it from your graveyard for its mayhem cost.',
  flashback: 'You can cast it once more from your graveyard for its flashback cost. Then it is exiled.',
  suspend:
    'It waits in exile with time counters. One comes off at the start of each of your turns, and after the last one you may cast it for free.',
  unearth:
    'Pay this in your main phase to bring it back from your graveyard for one turn. Then it is exiled for good.',
  ward: 'Opponents pay extra to target it, or their spell is countered.',
  protection: "Things of that color can't damage, target or block it.",
};
/** The keywords in a card's text, each with what it means. Reminder text doesn't count. */
export function keywordsIn(text: string): [keyword: string, meaning: string][] {
  const plain = text.toLowerCase().replace(/\([^)]*\)/g, '');
  return Object.entries(KEYWORD_HELP).filter(([keyword]) => new RegExp(`\\b${keyword}\\b`).test(plain));
}

export const PHASES: { id: string; label: string; phases: string[]; help: string }[] = [
  {
    id: 'begin',
    label: 'Beginning',
    phases: ['untap', 'upkeep', 'draw'],
    help: 'Untap everything, handle “at the beginning of your upkeep” effects, then draw a card.',
  },
  {
    id: 'main1',
    label: 'Main 1',
    phases: ['main1'],
    help: 'Play a land and cast spells. Anything that helps your attack goes here.',
  },
  {
    id: 'combat',
    label: 'Combat',
    phases: ['combat', 'attackers', 'blockers', 'tricks', 'damage'],
    help: 'Choose attackers, the defender chooses blockers, then damage happens all at once.',
  },
  {
    id: 'main2',
    label: 'Main 2',
    phases: ['main2'],
    help: 'Same rules as Main 1. Good for creatures that could not attack anyway, so opponents block with less information.',
  },
  {
    id: 'end',
    label: 'End',
    phases: ['end', 'cleanup'],
    help: 'End-of-turn effects, discard down to 7 cards, and damage wears off.',
  },
];

// ---- What to do now ----

/** What the coach says about this moment, hint or no hint. */
export function rightNow(game: Game, me: number): { title: string; text: string } {
  if (game.over) return { title: 'Game over', text: '' };
  const decision = waiting(game);
  if (decision?.player !== me)
    return {
      title: `${game.players[game.active].name}'s turn`,
      text: 'Watch what they do. If you hold an instant you can afford, the game stops and lets you respond.',
    };
  switch (decision.kind) {
    case 'prompt':
      return {
        title: game.pending!.title,
        text:
          game.pending!.kind === 'mulligan'
            ? 'A good opening hand has 3 or 4 lands and something to cast early. Fewer than 2 lands or more than 5 is usually a mulligan.'
            : '',
      };
    case 'attack':
      return {
        title: 'Choose your attackers',
        text: "Click the creatures you want to attack with. Click an opponent, or one of their planeswalkers, to change who they attack. Attacking taps them, so they can't block until your next turn.",
      };
    case 'block':
      return {
        title: "You're being attacked",
        text: 'Click one of your untapped creatures, then the attacker it should block. Anything you leave unblocked hits you.',
      };
    case 'main':
      return mainPhaseHelp(game, me);
  }
}

function mainPhaseHelp(game: Game, me: number) {
  const { hand, command, timesCast } = game.players[me];
  const isFirst = game.phase === 'main1';
  const canPlayLand = landsLeft(game, me) > 0 && hand.some((id) => isType(game.cards[id], 'Land'));
  const tax = command.map((id) => 2 * (timesCast[id] ?? 0)).find((extra) => extra > 0);
  const sentences = [
    canPlayLand && 'You can still play a land.',
    `You have ${manaAvailable(game, me)} mana to spend.`,
    isFirst
      ? 'When you are done, go to combat.'
      : 'Mana does not carry over, so use what you can, then end your turn.',
    tax && `Your commander costs {${tax}} extra from being cast before.`,
  ];
  return {
    title: isFirst ? 'Your first main phase' : 'Your second main phase',
    text: sentences.filter(Boolean).join(' '),
  };
}
