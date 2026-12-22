// Questions the game asks a player, and what happens with the answer.
import { nameOf } from '../state.ts';
import type { Answer, Game, Prompt } from '../types.ts';
import { tapMana } from './costs.ts';
import { payShock } from './damage.ts';
import { say } from './log.ts';
import { shuffleLibrary } from './random.ts';
import { freeMulligans } from './setup.ts';
import { pump } from './stack.ts';
import { discard, move, putInGraveyard, takeTopCard } from './zones.ts';

export function ask(game: Game, p: Omit<Prompt, 'id'>) {
  game.pending = { ...p, id: ++game.promptCount };
}

export function answer(game: Game, reply: Answer) {
  const prompt = game.pending;
  if (!prompt) return;
  game.pending = null;
  if (prompt.op === 'commandZone') {
    const card = game.cards[prompt.source!];
    if (reply.yes) {
      const cmd = nameOf(game, card.id);
      move(game, card.id, 'command');
      say(
        game,
        card.owner,
        `${cmd} goes back to the command zone.`,
        card.id,
        'You can cast your commander again from the command zone. It costs {2} more each time you do.',
      );
    }
    pump(game);
    return;
  }
  if (prompt.op === 'shock') {
    const card = game.cards[prompt.source!];
    if (reply.yes) payShock(game, card, prompt.amount ?? 2);
    pump(game);
    return;
  }
  if (prompt.op === 'manaCost') {
    const v = reply.targets?.[0]?.id;
    if (v !== undefined) tapMana(game, prompt.source!, prompt.amount!, prompt.modes![0], v);
    pump(game);
    return;
  }
  if (prompt.op === 'legend') {
    const keep = reply.targets?.[0]?.id ?? prompt.options![0].id;
    putInGraveyard(
      game,
      prompt.options!.map((target) => target.id).filter((id) => id !== keep),
      'is put into the graveyard',
    );
    pump(game);
    return;
  }
  if (prompt.kind === 'mulligan') {
    const player = game.players[prompt.player];
    if (reply.yes) {
      game.asked.push(prompt.player);
      const k = Math.min(6, player.mulligans - freeMulligans(game));
      if (k > 0)
        ask(game, {
          player: player.id,
          kind: 'bottom',
          title: `Put ${k} card${k > 1 ? 's' : ''} on the bottom of your library`,
          text: freeMulligans(game)
            ? 'Your first mulligan was free. After that, each one costs you a card.'
            : 'Each mulligan costs you a card in a two-player game.',
          options: player.hand.map((id) => ({ kind: 'card', id })),
          min: k,
          max: k,
          intent: 'lose',
        });
    } else {
      player.mulligans++;
      for (const id of player.hand) game.cards[id].zone = 'library';
      player.library.push(...player.hand);
      player.hand = [];
      shuffleLibrary(game, player);
      for (let k = 0; k < 7; k++) player.hand.push(takeTopCard(game, player)!);
      say(game, player.id, 'takes a mulligan.');
    }
    pump(game);
    return;
  }
  if (prompt.kind === 'bottom') {
    for (const target of reply.targets ?? []) move(game, target.id, 'library', { bottom: true });
    pump(game);
    return;
  }
  if (prompt.op === 'cleanup') {
    for (const target of reply.targets ?? []) discard(game, prompt.player, target.id);
    pump(game);
    return;
  }
  if (prompt.kind === 'respond') {
    const top = game.stack.at(-1);
    if (top) top.asked.push(prompt.player);
    else game.asked.push(prompt.player);
    pump(game);
    return;
  }
  const item = game.stack.at(-1);
  if (item) item.answer = reply;
  pump(game);
}
