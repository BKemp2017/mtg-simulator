// Everything the coach says about rules, in one place.
import type { Game } from './types.ts';
import { faceOf, isType, nameOf } from './state.ts';
import { landsLeft, listNames, waiting } from './game.ts';
import { describe, pickAnswer, planAttack, planBlocks, rankActions } from './ai.ts';
import { manaAvailable } from './mana.ts';

export const KEYWORD_HELP: Record<string, string> = {
  flying: 'Only creatures with flying or reach can block it.',
  reach: 'It can block creatures with flying.',
  'first strike': 'It deals its combat damage first, so it can kill a blocker before being hit back.',
  'double strike': 'It deals combat damage twice: first, and again with everyone else.',
  deathtouch: 'Any damage it deals to a creature kills that creature.',
  lifelink: 'You gain life equal to the damage it deals.',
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
  ward: 'Opponents pay extra to target it, or their spell is countered.',
  protection: "Things of that color can't damage, target or block it.",
};
export function keywordsIn(text: string): [string, string][] {
  const t = text.toLowerCase().replace(/\([^)]*\)/g, '');
  return Object.entries(KEYWORD_HELP).filter(([k]) => new RegExp(`\\b${k}\\b`).test(t));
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

export function rightNow(game: Game, me: number): { title: string; text: string } {
  const w = waiting(game);
  if (game.over) return { title: 'Game over', text: '' };
  const who = game.players[game.active];
  if (!w || w.player !== me)
    return {
      title: `${who.name}'s turn`,
      text: 'Watch what they do. If you hold an instant you can afford, the game stops and lets you respond.',
    };
  if (w.kind === 'prompt')
    return {
      title: game.pending!.title,
      text:
        game.pending!.kind === 'mulligan'
          ? 'A good opening hand has 3 or 4 lands and something to cast early. Fewer than 2 lands or more than 5 is usually a mulligan.'
          : '',
    };
  if (w.kind === 'attack')
    return {
      title: 'Choose your attackers',
      text: "Click the creatures you want to attack with. Click an opponent, or one of their planeswalkers, to change who they attack. Attacking taps them, so they can't block until your next turn.",
    };
  if (w.kind === 'block')
    return {
      title: "You're being attacked",
      text: 'Click one of your untapped creatures, then the attacker it should block. Anything you leave unblocked hits you.',
    };
  const land = landsLeft(game, me) > 0 && game.players[me].hand.some((id) => isType(game.cards[id], 'Land'));
  const m = manaAvailable(game, me);
  const tax = game.players[me].command
    .map((id) => 2 * (game.players[me].timesCast[id] ?? 0))
    .find((x) => x > 0);
  return {
    title: game.phase === 'main1' ? 'Your first main phase' : 'Your second main phase',
    text: `${land ? 'You can still play a land. ' : ''}You have ${m} mana to spend. ${game.phase === 'main1' ? 'When you are done, go to combat.' : 'Mana does not carry over, so use what you can, then end your turn.'}${tax ? ` Your commander costs {${tax}} extra from being cast before.` : ''}`,
  };
}

export interface Hint {
  nudge: string;
  answer: string;
  why: string;
  ids: number[];
  canSim: boolean;
}
/** The nudge points at the idea; the answer names the play. */
export function hintFor(game: Game, me: number): Hint | null {
  const w = waiting(game);
  if (!w || w.player !== me) return null;
  if (w.kind === 'attack') {
    const p = planAttack(game, me);
    if (!p.length)
      return {
        nudge: 'Look at what could block you, and what could hit you back next turn.',
        answer: 'Stay home this turn.',
        why: 'Every attack here either loses a creature for little damage or leaves you open to a counterattack.',
        ids: [],
        canSim: true,
      };
    const names = listNames(p.map((x) => nameOf(game, x.id)));
    const to = [
      ...new Set(
        p.map((x) => (x.def.kind === 'player' ? game.players[x.def.id].name : nameOf(game, x.def.id))),
      ),
    ].join(' and ');
    return {
      nudge: `Which of your creatures can attack without a bad block? Check ${to}'s untapped creatures.`,
      answer: `Attack ${to} with ${names}.`,
      why: [...new Set(p.map((x) => x.why))].slice(0, 2).join(' '),
      ids: p.map((x) => x.id),
      canSim: true,
    };
  }
  if (w.kind === 'block') {
    const p = planBlocks(game, me);
    if (!p.length)
      return {
        nudge: 'Can you afford to just take this damage?',
        answer: "Don't block.",
        why: 'You would lose more by blocking than by taking the damage.',
        ids: [],
        canSim: true,
      };
    return {
      nudge: 'Look for a block where your creature survives, or takes something better down with it.',
      answer: p.map((x) => `Block ${nameOf(game, x.attacker)} with ${nameOf(game, x.blocker)}.`).join(' '),
      why: p[0].why,
      ids: p.map((x) => x.blocker),
      canSim: true,
    };
  }
  if (w.kind === 'prompt') {
    const prompt = game.pending!;
    const a = pickAnswer(game, prompt);
    const ts =
      a.targets?.map((target) =>
        target.kind === 'player'
          ? target.id === me
            ? 'yourself'
            : game.players[target.id].name
          : target.kind === 'card'
            ? nameOf(game, target.id)
            : 'that spell',
      ) ?? [];
    const ids = a.targets?.filter((target) => target.kind === 'card').map((target) => target.id) ?? [];
    switch (prompt.kind) {
      case 'mulligan':
        return {
          nudge: 'Count your lands, then ask: what do I cast on turns 2 and 3?',
          answer: a.yes ? 'Keep it.' : 'Take a mulligan.',
          why: a.yes
            ? 'You have enough lands and something to do early.'
            : 'This hand has the wrong number of lands, or nothing cheap to cast.',
          ids: [],
          canSim: false,
        };
      case 'yesno':
        if (prompt.op === 'commandZone')
          return {
            nudge: 'Do you want to cast your commander again?',
            answer: 'Say yes.',
            why: 'You can recast it from the command zone. Say no only if your deck can bring it back from where it is.',
            ids: [],
            canSim: false,
          };
        if (prompt.op === 'shock')
          return {
            nudge: 'Do you need this mana right now?',
            answer: a.yes ? 'Pay the life.' : 'Let it enter tapped.',
            why: a.yes
              ? 'You have life to spare, and untapped mana is tempo.'
              : "You're low on life, so save it unless you need the mana this turn.",
            ids: [],
            canSim: false,
          };
        return {
          nudge: 'Is there any cost to saying yes?',
          answer: 'Say yes.',
          why: 'The effect helps you, and there is rarely a reason to skip it.',
          ids: [],
          canSim: false,
        };
      case 'mode':
        return {
          nudge: 'Which option changes the board the most right now?',
          answer: `Choose “${prompt.modes?.[a.mode ?? 0]}”`,
          why: 'It has the biggest effect on the board as it stands.',
          ids: [],
          canSim: false,
        };
      case 'respond':
        return {
          nudge: 'Is this a big enough threat to spend a card on?',
          answer: 'Usually, save your instant for something that would beat you or your commander.',
          why: 'Removal is limited in a 100-card deck, so spend it on the scariest thing at the table.',
          ids: [],
          canSim: false,
        };
      case 'manual':
        return {
          nudge: 'Read the text slowly, one sentence at a time.',
          answer:
            'Right-click any card, or use the player menus, to move cards, change life or make tokens. Then press Done.',
          why: "This card does something the game doesn't automate.",
          ids: [],
          canSim: false,
        };
      case 'scry':
        return {
          nudge: 'What do you need most: lands, or something to cast?',
          answer: ts.length ? `Send away ${ts.join(', ')}.` : 'Keep them all.',
          why: ts.length ? "They don't help you in the next couple of turns." : 'You can use these soon.',
          ids,
          canSim: false,
        };
      default:
        return {
          nudge:
            prompt.intent === 'lose'
              ? 'Which card would you miss least?'
              : prompt.intent === 'keep'
                ? 'What is your plan missing right now?'
                : prompt.intent === 'harm'
                  ? 'What is the scariest thing you can hit?'
                  : 'Which of yours gets the most out of this?',
          answer: ts.length ? `Choose ${ts.join(', ')}.` : 'Choose nothing.',
          why:
            prompt.intent === 'harm'
              ? 'It is the most valuable thing you can take out with this.'
              : prompt.intent === 'lose'
                ? 'It does the least for you in this position.'
                : 'It gives you the most value here.',
          ids,
          canSim: false,
        };
    }
  }
  const r = rankActions(game, me);
  const top =
    r[0].action.type === 'pass' || r[0].score < 1.5
      ? r.find((choice) => choice.action.type === 'pass')!
      : r[0];
  const a = top.action;
  if (a.type === 'pass')
    return {
      nudge:
        game.phase === 'main1'
          ? 'You may be done here. Is there a good attack?'
          : 'Check your hand once more. Is there anything left to spend mana on?',
      answer: `${describe(game, a)}.`,
      why: top.why,
      ids: [],
      canSim: r.length > 1,
    };
  const id = (a as { id: number }).id;
  const face = faceOf(game.cards[id]);
  const nudge =
    a.type === 'land'
      ? "You haven't played your land yet. Which one gives you the colors you need next?"
      : a.type === 'use'
        ? 'Something already on your board can do more for you.'
        : game.cards[id].commander
          ? 'Your most important card is not in your hand.'
          : face.script.mana.length
            ? 'Think about next turn: can you set yourself up with more mana?'
            : face.types.includes('Creature')
              ? 'You have the mana for a creature. Which one changes the board the most?'
              : face.types.includes('Instant') || face.types.includes('Sorcery')
                ? 'One of your spells has a good moment right now.'
                : 'You could add something that pays you back every turn.';
  return { nudge, answer: `${describe(game, a)}.`, why: top.why, ids: [id], canSim: true };
}
