// A window for choosing cards that aren't on the table: opening hands, searching, discarding, scrying.
import { useState } from 'react';
import { answer } from '../../engine/game.ts';
import { sameTarget } from '../../engine/state.ts';
import type { Prompt, Target } from '../../engine/types.ts';
import { CardImage } from '../Card.tsx';
import { OtherOptions } from './OtherOptions.tsx';
import { classes, useTable } from './TableContext.ts';

/** A long hint can end up below the edge of a phone's screen. */
const showWhole = (box: HTMLElement | null) => box?.scrollIntoView({ block: 'nearest' });

export function ChoiceSheet({ prompt }: { prompt: Prompt }) {
  const { hints, goBack } = useTable();
  const [lookingAtTable, setLookingAtTable] = useState(false);
  const { level, hint } = hints;
  if (lookingAtTable)
    return (
      <button className="btn go peekb" onClick={() => setLookingAtTable(false)}>
        Back to your choice
      </button>
    );
  const isMulligan = prompt.kind === 'mulligan';
  return (
    <div className="modal soft">
      <div className="sheet wide" role="dialog" aria-label={prompt.title}>
        <header>
          <div>
            <h2>{prompt.title}</h2>
            {prompt.text && <p>{prompt.text}</p>}
          </div>
          <div className="rowbtns">
            {isMulligan && (
              <button className="btn quiet" onClick={goBack}>
                ‹ Back
              </button>
            )}
            <button className="btn quiet" onClick={() => setLookingAtTable(true)}>
              Look at the table
            </button>
          </div>
        </header>
        <div className={`grid pick ${isMulligan ? 'mull' : ''}`}>
          {prompt.options?.map((target) => (
            <Choice key={target.id} target={target} isMulligan={isMulligan} />
          ))}
        </div>
        {hint && (
          <div className="hintbox" key={level} ref={showWhole}>
            {level === 'nudge' ? (
              <p>{hint.nudge}</p>
            ) : (
              <>
                <p>
                  <b>{hint.answer}</b> {hint.why}
                </p>
                <OtherOptions others={hint.others} />
              </>
            )}
          </div>
        )}
        <div className="rowbtns">
          {isMulligan ? <MulliganButtons /> : <ConfirmButton prompt={prompt} />}
          {hints.available && hints.canShowMore && (
            <button className="btn hintb" onClick={hints.showMore}>
              {level === 'none' ? 'Hint' : 'Show me'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

function Choice({ target, isMulligan }: { target: Target; isMulligan: boolean }) {
  const { game, phone, selection, highlighted, toggleTarget, enlarge } = useTable();
  const { id } = target;
  const card = target.kind === 'card' ? game.cards[id] : null;
  const isPicked = selection.picked.some((other) => sameTarget(other, target));
  return (
    <button
      className={classes('cardbtn', isPicked && 'sel', highlighted.has(id) && 'hint')}
      disabled={isMulligan && !phone}
      aria-pressed={isPicked}
      onClick={() => (isMulligan ? enlarge(id) : toggleTarget(target))}
      onContextMenu={(event) => {
        if (!phone || !card) return;
        event.preventDefault();
        enlarge(id);
      }}
    >
      {card ? <CardImage def={card.def} /> : <span className="plopt">{game.players[id]?.name}</span>}
      {card?.zone === 'graveyard' && <small>{game.players[card.owner].name}</small>}
    </button>
  );
}

function MulliganButtons() {
  const { act } = useTable();
  return (
    <>
      <button className="btn go" onClick={() => act((game) => answer(game, { yes: true }))}>
        Keep
      </button>
      <button className="btn" onClick={() => act((game) => answer(game, { yes: false }))}>
        Mulligan
      </button>
    </>
  );
}

function ConfirmButton({ prompt }: { prompt: Prompt }) {
  const { selection, act } = useTable();
  const { picked } = selection;
  const isScry = prompt.kind === 'scry';
  let label = isScry ? 'Keep all on top' : 'Choose none';
  if (picked.length) label = isScry ? `Send ${picked.length} away` : `Confirm ${picked.length}`;
  else if (prompt.min) label = `Choose ${prompt.min}`;
  return (
    <button
      className="btn go"
      disabled={picked.length < prompt.min}
      onClick={() => act((game) => answer(game, { targets: picked }))}
    >
      {label}
    </button>
  );
}
