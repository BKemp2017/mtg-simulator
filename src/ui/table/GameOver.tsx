// The window at the end of a game.
import type { Game } from '../../engine/types.ts';
import { useTable } from './TableContext.ts';
import { ME } from './useGame.ts';

interface GameOverProps {
  canUndo: boolean;
  undo: () => void;
  onAgain: () => void;
  onExit: () => void;
  onTitle: () => void;
}

function describeEnding({ winner, players, turn }: Game) {
  const me = players[ME];
  if (winner === ME) return { title: 'You win', text: `It took ${turn} turns and ${me.damageDealt} damage.` };
  return {
    title: winner === null ? 'Draw' : `${players[winner].name} wins`,
    text: me.lostBecause ? `You're out: ${me.lostBecause}.` : '',
  };
}

export function GameOver({ canUndo, undo, onAgain, onExit, onTitle }: GameOverProps) {
  const { game } = useTable();
  const { title, text } = describeEnding(game);
  const beatenRivals = game.players.filter((player) => player.id !== ME && player.lostBecause);
  return (
    <div className="modal soft">
      <div className="sheet end" role="dialog" aria-label="Game over">
        <h2>{title}</h2>
        <p>{text}</p>
        <ul>
          {beatenRivals.map(({ id, name, lostBecause }) => (
            <li key={id}>
              {name}: {lostBecause}
            </li>
          ))}
        </ul>
        <div className="rowbtns">
          <button className="btn go" onClick={onAgain}>
            Play again
          </button>
          <button className="btn" onClick={undo} disabled={!canUndo}>
            Undo and try another line
          </button>
          <button className="btn quiet" onClick={onExit}>
            New game
          </button>
          <button className="btn quiet" onClick={onTitle}>
            Main menu
          </button>
        </div>
      </div>
    </div>
  );
}
