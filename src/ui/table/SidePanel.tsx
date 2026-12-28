// The panel on the right: the coach, the game log and a few settings.
import { rightNow } from '../../engine/teach.ts';
import type { Coaching } from '../prefs.ts';
import { COACHING } from '../prefs.ts';
import { GameLog } from './GameLog.tsx';
import { LookAheadResults } from './LookAheadResults.tsx';
import { OtherOptions } from './OtherOptions.tsx';
import { PromptBox } from './PromptBox.tsx';
import { useTable } from './TableContext.ts';
import type { Speed } from './useGame.ts';
import { ME } from './useGame.ts';

interface SidePanelProps {
  open: boolean;
  canUndo: boolean;
  undo: () => void;
  speed: Speed;
  setSpeed: (speed: Speed) => void;
  setCoaching: (coaching: Coaching) => void;
}

export function SidePanel({ open, canUndo, undo, speed, setSpeed, setCoaching }: SidePanelProps) {
  const { game, coaching, goBack, goHome } = useTable();
  return (
    <aside className={`side ${open ? 'open' : ''}`}>
      <header>
        <div className="nav">
          <button className="btn quiet" onClick={goBack} title="Your game is saved">
            ‹ Back
          </button>
          <button className="btn quiet" onClick={goHome} title="Your game is saved">
            Home
          </button>
        </div>
        <span className="dim">Turn {game.turn}</span>
        <button className="btn" disabled={!canUndo} onClick={undo}>
          Undo
        </button>
      </header>
      <Coach />
      <GameLog />
      <footer>
        <label>
          Coaching
          <select value={coaching} onChange={(event) => setCoaching(event.target.value as Coaching)}>
            {COACHING.map(({ id, name }) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Opponent speed
          <select value={speed} onChange={(event) => setSpeed(event.target.value as Speed)}>
            <option value="slow">Slow</option>
            <option value="normal">Normal</option>
            <option value="fast">Fast</option>
          </select>
        </label>
      </footer>
    </aside>
  );
}

function Coach() {
  const { game, phone, coaching, prompt, answerInBox, hints } = useTable();
  const now = rightNow(game, ME);
  const lesson = game.log.findLast((line) => line.teach);
  return (
    <section className="coach">
      {prompt && answerInBox && !phone ? (
        <PromptBox prompt={prompt} />
      ) : (
        <>
          <h2>{now.title}</h2>
          {coaching === 'full' && now.text && (
            <p>{phone ? now.text.replace(/\bClick\b/g, 'Tap') : now.text}</p>
          )}
        </>
      )}
      {hints.available && <Hints />}
      {coaching === 'full' && lesson && game.turn - lesson.turn <= 1 && (
        <p className="lesson">{lesson.teach}</p>
      )}
    </section>
  );
}

function Hints() {
  const { hints } = useTable();
  const { level, hint, lookAhead, canShowMore, showMore, test } = hints;
  let label = 'Hint shown';
  if (level === 'none') label = 'Hint';
  else if (canShowMore) label = 'Show me the play';
  return (
    <>
      <div className="rowbtns">
        <button className="btn hintb" onClick={showMore} disabled={!canShowMore}>
          {label}
        </button>
        {level === 'answer' && hint?.canSim && !lookAhead && (
          <button className="btn" onClick={test}>
            Test it
          </button>
        )}
      </div>
      {hint && (
        <div className="hintbox">
          {level === 'nudge' ? (
            <p>{hint.nudge}</p>
          ) : (
            <p>
              <b>{hint.answer}</b> {hint.why}
            </p>
          )}
          {level === 'answer' && <OtherOptions others={hint.others} />}
        </div>
      )}
      {lookAhead && <LookAheadResults lookAhead={lookAhead} suggested={hint?.answer.replace(/\.$/, '')} />}
    </>
  );
}
