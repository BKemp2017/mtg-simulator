// The big button in the middle bar. The space bar presses it too.
import { answer, declareAttack, declareBlocks, endMainPhase, waiting } from '../../engine/game.ts';
import type { Game } from '../../engine/types.ts';
import type { TableTools } from './TableContext.ts';
import { ME } from './useGame.ts';

export interface MainButton {
  label: string;
  press: () => void;
  red?: boolean;
}

/** Null when there's nothing to press, such as on someone else's turn. */
export function mainButton(table: TableTools): MainButton | null {
  const { game, decision, act } = table;
  const { attacks, blocks } = table.selection;
  switch (decision?.kind) {
    case 'main':
      return {
        label: game.phase === 'main1' ? 'Go to combat' : 'End turn',
        press: () => act(endMainPhase),
      };
    case 'attack': {
      const attackers = Object.entries(attacks).map(([id, def]) => ({ id: +id, def }));
      return {
        label: attackers.length ? `Attack with ${attackers.length}` : 'Skip attack',
        red: attackers.length > 0,
        press: () =>
          act((game) => declareAttack(game, attackers), {
            type: 'attack',
            label: 'Your attack',
            attacks: attackers,
          }),
      };
    }
    case 'block': {
      const pairs = Object.entries(blocks).map(([blocker, attacker]) => ({ blocker: +blocker, attacker }));
      return {
        label: pairs.length ? 'Confirm blocks' : 'No blocks',
        press: () =>
          act((game) => declareBlocks(game, ME, pairs), {
            type: 'block',
            label: 'Your blocks',
            blocks: pairs,
          }),
      };
    }
    case 'prompt':
      return promptButton(table);
    default:
      return null;
  }
}

function promptButton({ prompt, answerOnTable, selection, act, say }: TableTools): MainButton | null {
  if (!prompt) return null;
  if (prompt.kind === 'respond')
    return { label: 'Let it happen', press: () => act((game) => answer(game, {})) };
  if (prompt.kind === 'manual') return { label: 'Done', press: () => act((game) => answer(game, {})) };
  // When you have to pick exactly one target, clicking it is enough.
  const needsConfirming = prompt.max > 1 || prompt.min === 0;
  if (!answerOnTable || !needsConfirming || !prompt.options?.length) return null;
  const { picked } = selection;
  return {
    label: picked.length ? `Choose ${picked.length}` : 'Choose none',
    press: () => {
      if (picked.length < prompt.min) say(`Choose at least ${prompt.min}.`);
      else act((game) => answer(game, { targets: picked }));
    },
  };
}

/** Skips straight to the end of your turn, stopping if the game has a question for you. */
export function endTurn(game: Game) {
  // A turn has two main phases and one attack, so this is more than enough.
  for (let step = 0; step < 8; step++) {
    const decision = waiting(game);
    if (decision?.player !== ME || game.active !== ME) return;
    if (decision.kind === 'main') endMainPhase(game);
    else if (decision.kind === 'attack') declareAttack(game, []);
    else return;
  }
}
