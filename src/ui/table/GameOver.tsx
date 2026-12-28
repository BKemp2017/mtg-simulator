// The window at the end of a game.
import { useState } from 'react';
import type { GameRecord, Moment } from '../../engine/review.ts';
import type { Game } from '../../engine/types.ts';
import { GameReview } from './GameReview.tsx';
import { useTable } from './TableContext.ts';
import { ME } from './useGame.ts';

interface GameOverProps {
  record: GameRecord;
  canReplay: (moment: Moment) => boolean;
  replay: (moment: Moment) => void;
  canUndo: boolean;
  undo: () => void;
  onAgain: () => void;
  onExit: () => void;
  onTitle: () => void;
}

function describeEnding({ winner, players, turn }: Game) {
  const me = players[ME];
  if (winner === ME)
    return {
      title: 'You win',
      text: `It took ${turn} ${turn === 1 ? 'turn' : 'turns'} and ${me.damageDealt} damage.`,
    };
  return {
    title: winner === null ? 'Draw' : `${players[winner].name} wins`,
    text: me.lostBecause ? `You're out: ${me.lostBecause}.` : '',
  };
}

export function GameOver(props: GameOverProps) {
  const { record, canReplay, replay, canUndo, undo, onAgain, onExit, onTitle } = props;
  const { game, coaching } = useTable();
  // With coaching off, tips wait until you ask for them.
  const [showReview, setShowReview] = useState(coaching !== 'off');
  const { title, text } = describeEnding(game);
  const beatenRivals = game.players.filter((player) => player.id !== ME && player.lostBecause);
  return (
    <div className="modal soft">
      <div className={`sheet end ${showReview ? 'reviewed' : ''}`} role="dialog" aria-label="Game over">
        <h2>{title}</h2>
        <p>{text}</p>
        <ul>
          {beatenRivals.map(({ id, name, lostBecause }) => (
            <li key={id}>
              {name}: {lostBecause}
            </li>
          ))}
        </ul>
        {showReview && record.turns.length > 0 && (
          <GameReview record={record} canReplay={canReplay} replay={replay} />
        )}
        <div className="rowbtns">
          <button className="btn go" onClick={onAgain}>
            Play again
          </button>
          <button className="btn" onClick={undo} disabled={!canUndo}>
            Undo and try another line
          </button>
          {!showReview && (
            <button className="btn" onClick={() => setShowReview(true)}>
              Review the game
            </button>
          )}
          <button className="btn quiet" onClick={onExit}>
            New game
          </button>
          <button className="btn quiet" onClick={onTitle}>
            Home
          </button>
        </div>
      </div>
    </div>
  );
}
