// A question from the game that doesn't need its own window.
import { answer } from '../../engine/game.ts';
import type { Prompt } from '../../engine/types.ts';
import { MiniCard } from './MiniCard.tsx';
import { useTable } from './TableContext.ts';

export function PromptBox({ prompt }: { prompt: Prompt }) {
  const { game, act } = useTable();
  const { kind, title, text, source, modes } = prompt;
  return (
    <div className="prompt" role="status">
      <div>
        {source !== undefined && <MiniCard id={source} face={game.cards[source].face} />}
        <div>
          <b>{title}</b>
          {text && <p>{text}</p>}
          <HowToAnswer kind={kind} />
        </div>
      </div>
      {kind === 'yesno' && (
        <div className="rowbtns">
          <button className="btn go" onClick={() => act((game) => answer(game, { yes: true }))}>
            Yes
          </button>
          <button className="btn" onClick={() => act((game) => answer(game, { yes: false }))}>
            No
          </button>
        </div>
      )}
      {kind === 'mode' && (
        <div className={prompt.op === 'creatureType' ? 'modes short' : 'modes'}>
          {modes!.map((mode, i) => (
            <button key={i} className="btn" onClick={() => act((game) => answer(game, { mode: i }))}>
              {mode}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function HowToAnswer({ kind }: { kind: Prompt['kind'] }) {
  const { phone, coaching } = useTable();
  if (kind === 'respond')
    return (
      <p className="dim">
        {coaching === 'off'
          ? 'Click an instant or flash card in your hand to use it now.'
          : 'Click an outlined card in your hand to use it now.'}
      </p>
    );
  if (kind === 'manual')
    return (
      <p className="dim">
        {phone
          ? 'Tap a card, or a player’s “More”, to make the changes.'
          : "Right-click a card, or open a player's menu, to make the changes."}
      </p>
    );
  return null;
}
