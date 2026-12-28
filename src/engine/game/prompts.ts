// Questions the game asks a player, and what happens with the answer.
import { nameOf } from '../state.ts';
import type { Answer, Game, Player, Prompt } from '../types.ts';
import { castSpell } from './casting.ts';
import { manaCostOf, tapMana } from './costs.ts';
import { enterAs } from './entering.ts';
import { wayToPlay } from './playFrom.ts';
import { payShock } from './damage.ts';
import { say } from './log.ts';
import { shuffleLibrary } from './random.ts';
import { freeMulligans } from './setup.ts';
import { pump } from './stack.ts';
import { asTargets } from './targets.ts';
import { discard, move, putInGraveyard, takeTopCard } from './zones.ts';

export function ask(game: Game, question: Omit<Prompt, 'id'>) {
  game.pending = { ...question, id: ++game.promptCount };
}

export function askForType(game: Game, player: number, source: number, name: string, modes: string[]) {
  ask(game, {
    player,
    kind: 'mode',
    title: `${name}: choose a creature type`,
    text: 'The best choice for this card is probably the first one.',
    source,
    modes,
    min: 1,
    max: 1,
    op: 'creatureType',
  });
}

/** Gives the player's answer to the current question, then lets the game carry on. */
export function answer(game: Game, reply: Answer) {
  const prompt = game.pending;
  if (!prompt) return;
  game.pending = null;
  // The same question, asked while a spell resolves, belongs to that spell.
  const isForSpell = prompt.op === 'creatureType' && !game.cards[prompt.source!].askType;
  const handler = isForSpell
    ? answerTopOfStack
    : (BY_REASON[prompt.op ?? ''] ?? BY_KIND[prompt.kind] ?? answerTopOfStack);
  handler(game, prompt, reply);
  pump(game);
}

type AnswerHandler = (game: Game, prompt: Prompt, reply: Answer) => void;

/** Questions from the rules themselves, each with its own follow-up. */
const BY_REASON: Record<string, AnswerHandler> = {
  commandZone: returnToCommandZone,
  shock: payForShockLand,
  creatureType: rememberType,
  enterAs: chooseCopy,
  convoke: castWithHelp,
  manaCost: payForMana,
  legend: keepOneLegend,
  cleanup: discardExtraCards,
};
const BY_KIND: Partial<Record<Prompt['kind'], AnswerHandler>> = {
  mulligan: keepOrMulligan,
  bottom: putOnBottom,
  respond: passInstead,
};

/** Everything else is a choice for the spell or ability that's happening right now. */
function answerTopOfStack(game: Game, _prompt: Prompt, reply: Answer) {
  const item = game.stack.at(-1);
  if (item) item.answer = reply;
}

function returnToCommandZone(game: Game, prompt: Prompt, reply: Answer) {
  if (!reply.yes) return;
  const card = game.cards[prompt.source!];
  const name = nameOf(game, card.id);
  move(game, card.id, 'command');
  say(
    game,
    card.owner,
    `${name} goes back to the command zone.`,
    card.id,
    'You can cast your commander again from the command zone. It costs {2} more each time you do.',
  );
}

function payForShockLand(game: Game, prompt: Prompt, reply: Answer) {
  if (reply.yes) payShock(game, game.cards[prompt.source!], prompt.amount ?? 2);
}

function chooseCopy(game: Game, prompt: Prompt, reply: Answer) {
  enterAs(game, game.cards[prompt.source!], reply.targets?.[0]?.id);
}

/** The creatures that help pay have been chosen, so finish casting the spell. */
function castWithHelp(game: Game, prompt: Prompt, reply: Answer) {
  const card = game.cards[prompt.source!];
  const cost = manaCostOf(game, prompt.player, card);
  const { exileAfter } = wayToPlay(game, prompt.player, card) ?? {};
  const helpers = (reply.targets ?? []).map((target) => target.id);
  castSpell(game, prompt.player, card, { cost, exileAfter, helpers });
}

/** "As this enters, choose a creature type." */
function rememberType(game: Game, prompt: Prompt, reply: Answer) {
  const card = game.cards[prompt.source!];
  card.askType = undefined;
  card.chosenType = prompt.modes![reply.mode ?? 0];
  game.version++;
  say(game, card.controller, `chooses ${card.chosenType} for ${nameOf(game, card.id)}.`, card.id);
}

/** The card given up for mana has been chosen, so finish making the mana. */
function payForMana(game: Game, prompt: Prompt, reply: Answer) {
  const paid = reply.targets?.[0]?.id;
  if (paid !== undefined) tapMana(game, prompt.source!, prompt.amount!, prompt.modes![0], paid);
}

function keepOneLegend(game: Game, prompt: Prompt, reply: Answer) {
  const legends = prompt.options!.map((option) => option.id);
  const keep = reply.targets?.[0]?.id ?? legends[0];
  putInGraveyard(
    game,
    legends.filter((id) => id !== keep),
    'is put into the graveyard',
  );
}

function discardExtraCards(game: Game, prompt: Prompt, reply: Answer) {
  for (const target of reply.targets ?? []) discard(game, prompt.player, target.id);
}

function keepOrMulligan(game: Game, prompt: Prompt, reply: Answer) {
  const player = game.players[prompt.player];
  if (!reply.yes) return takeMulligan(game, player);
  game.asked.push(prompt.player);
  const count = Math.min(6, player.mulligans - freeMulligans(game));
  if (count > 0)
    ask(game, {
      player: player.id,
      kind: 'bottom',
      title: `Put ${count} card${count > 1 ? 's' : ''} on the bottom of your library`,
      text: freeMulligans(game)
        ? 'Your first mulligan was free. After that, each one costs you a card.'
        : 'Each mulligan costs you a card in a two-player game.',
      options: asTargets(player.hand),
      min: count,
      max: count,
      intent: 'lose',
    });
}

function takeMulligan(game: Game, player: Player) {
  player.mulligans++;
  for (const id of player.hand) game.cards[id].zone = 'library';
  player.library.push(...player.hand);
  player.hand = [];
  shuffleLibrary(game, player);
  for (let i = 0; i < 7; i++) player.hand.push(takeTopCard(game, player)!);
  say(game, player.id, 'takes a mulligan.');
}

function putOnBottom(game: Game, _prompt: Prompt, reply: Answer) {
  for (const target of reply.targets ?? []) move(game, target.id, 'library', { bottom: true });
}

/** The player was offered a chance to respond and chose not to. Don't ask them again. */
function passInstead(game: Game, prompt: Prompt) {
  const top = game.stack.at(-1);
  if (top) top.asked.push(prompt.player);
  else game.asked.push(prompt.player);
}
