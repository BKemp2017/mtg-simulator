// The strip between you and your opponents: phases, what just happened, and the buttons to move on.
import { canAttack, nameOf } from '../../engine/state.ts';
import { PHASES } from '../../engine/teach.ts';
import type { MainButton } from './mainButton.ts';
import { endTurn } from './mainButton.ts';
import { goFullscreen, useCanGoFullscreen } from '../fullscreen.ts';
import { MiniCard } from './MiniCard.tsx';
import { useTable } from './TableContext.ts';
import { ME } from './useGame.ts';

interface MiddleBarProps {
  main: MainButton | null;
  canUndo: boolean;
  undo: () => void;
  /** On a phone, the side panel is hidden until you ask for it. */
  panelOpen: boolean;
  setPanelOpen: (open: boolean) => void;
}

export function MiddleBar(props: MiddleBarProps) {
  const { game, phone, decision } = useTable();
  return (
    <section className="mid">
      <ol className="track">
        {PHASES.map(({ id, label, phases, help }) => (
          <li key={id} className={phases.includes(game.phase) ? 'on' : ''} title={help}>
            {label}
          </li>
        ))}
      </ol>
      <div className="ticker" aria-live="polite">
        {game.stack.length > 0 ? <Stack /> : phone && decision ? <WhatToDo /> : <LastRivalMove />}
      </div>
      <Buttons {...props} />
    </section>
  );
}

/** Spells and abilities that haven't happened yet. The next one to happen comes first. */
function Stack() {
  const { game } = useTable();
  const next = game.stack.slice(-3).reverse();
  return (
    <>
      <b>Waiting to happen</b>
      {next.map((item) => (
        <MiniCard key={item.id} id={item.card} face={item.face} />
      ))}
      <span className="tt">{nameOf(game, next[0].card)}</span>
    </>
  );
}

/** One line on what the game is waiting for. A computer has the panel on the right for this. */
function WhatToDo() {
  const { game, decision, prompt, coaching, isPlayable } = useTable();
  const { hand, command } = game.players[ME];
  let text = '';
  if (prompt) text = prompt.title;
  else if (decision?.kind === 'attack') text = 'Tap the creatures you want to attack with.';
  else if (decision?.kind === 'block') text = 'Tap your blocker, then the attacker it blocks.';
  else if (![...hand, ...command].some(isPlayable)) text = 'Nothing in your hand can be played now.';
  else text = coaching === 'off' ? 'Your turn. Tap a card.' : 'Your turn. Tap an outlined card to play it.';
  return <span className="todo">{text}</span>;
}

function LastRivalMove() {
  const { game } = useTable();
  const line = game.log.findLast((line) => line.card !== undefined && line.player !== ME);
  if (!line) return null;
  return (
    <>
      <MiniCard id={line.card!} />
      <span className="tt">
        <b>{game.players[line.player].name}</b> {line.text}
      </span>
    </>
  );
}

function Buttons({ main, canUndo, undo, panelOpen, setPanelOpen }: MiddleBarProps) {
  const { game, phone, decision, selection, hints, act, goBack, goHome } = useTable();
  const canGoFullscreen = useCanGoFullscreen();
  const selectAll = () =>
    selection.attackWith(game.players[ME].battlefield.filter((id) => canAttack(game, game.cards[id])));
  const showHint = () => {
    setPanelOpen(true);
    if (hints.level === 'none') hints.showMore();
  };
  return (
    <div className="acts">
      {phone && (
        <div className="tools">
          <button className="btn quiet" onClick={goBack}>
            ‹ Back
          </button>
          <button className="btn quiet" onClick={goHome}>
            Home
          </button>
          {canGoFullscreen && (
            <button className="btn quiet" onClick={goFullscreen} aria-label="Full screen">
              <FullScreenIcon />
            </button>
          )}
        </div>
      )}
      {phone && (
        <div className="tools">
          <button className="btn quiet" disabled={!canUndo} onClick={undo}>
            Undo
          </button>
          {hints.available && (
            <button className="btn hintb" onClick={showHint}>
              Hint
            </button>
          )}
          <button className="btn" onClick={() => setPanelOpen(!panelOpen)}>
            {panelOpen ? 'Close' : 'Log'}
          </button>
        </div>
      )}
      {decision?.kind === 'attack' && (
        <button className="btn" onClick={selectAll}>
          Select all
        </button>
      )}
      {decision?.kind === 'main' && game.phase === 'main1' && !panelOpen && (
        <button className="btn" onClick={() => act(endTurn)}>
          End turn
        </button>
      )}
      {main ? (
        <button className={`btn go ${main.red ? 'red' : ''}`} onClick={main.press}>
          {main.label}
        </button>
      ) : (
        <WhoseMove />
      )}
    </div>
  );
}

const FullScreenIcon = () => (
  <svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2">
    <path d="M2 6V2h4M10 2h4v4M14 10v4h-4M6 14H2v-4" />
  </svg>
);

function WhoseMove() {
  const { game, phone, decision, thinking } = useTable();
  let text = `${game.players[thinking].name} is thinking…`;
  if (game.over) text = '';
  else if (decision) text = phone ? 'Your choice' : 'Choose in the panel on the right';
  return <span className="dim">{text}</span>;
}
