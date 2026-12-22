// The right side of the setup screen: game type, difficulty, coaching and opponents.
import { useState } from 'react';
import type { Deck } from '../../engine/deck.ts';
import type { Difficulty } from '../../engine/horde.ts';
import type { Mode } from '../../engine/types.ts';
import type { SavedDeck } from '../decks.ts';
import type { Coaching } from '../prefs.ts';
import { COACHING, getCoaching, setPref } from '../prefs.ts';
import { foeDeck, SMALLEST_DECK } from '../start.ts';
import { deckSize } from './DeckView.tsx';

const MODES: { id: Mode; name: string; text: string }[] = [
  {
    id: 'goldfish',
    name: 'Goldfish',
    text: 'No opponent fights back. Learn your opening hands, mana and combos.',
  },
  {
    id: 'horde',
    name: 'Horde',
    text: 'A zombie army grows and attacks every turn. Survive until its deck runs out.',
  },
  { id: 'duel', name: 'One opponent', text: 'A computer deck that casts, attacks and blocks.' },
  { id: 'pod', name: 'Four-player table', text: 'Three computer decks. Real Commander: pick your fights.' },
];
const OPPONENTS: Record<Mode, number[]> = { goldfish: [], horde: [], duel: [0], pod: [0, 1, 2] };

const HORDE_LEVELS: Record<Difficulty, string> = {
  easy: 'Easy: 40 cards, 5 turns to set up',
  normal: 'Medium: 60 cards, 4 turns to set up',
  hard: 'Hard: 80 cards, 3 turns to set up',
};
const COMPUTER_LEVELS: Record<Difficulty, string> = {
  easy: 'Easy: makes beginner mistakes',
  normal: 'Medium: plays a solid game',
  hard: 'Hard: thinks ahead each move',
};

interface PlayPanelProps {
  deck: Deck | null;
  decks: SavedDeck[];
  busy: boolean;
  mode: Mode;
  setMode: (mode: Mode) => void;
  level: Difficulty;
  setLevel: (level: Difficulty) => void;
  /** Deck ids, one per opponent. */
  foes: string[];
  changeFoe: (index: number, id: string) => void;
  onBrowseFoe: (index: number) => void;
  onStart: () => void;
  /** Only when there's an unfinished game. */
  onResume?: () => void;
}

export function PlayPanel(props: PlayPanelProps) {
  const { deck, busy, mode, setMode, level, setLevel, onStart, onResume } = props;
  const [coaching, setCoaching] = useState(getCoaching);
  const levels = mode === 'horde' ? HORDE_LEVELS : COMPUTER_LEVELS;
  let problem = '';
  if (deck && !deck.commanders.length) problem = 'Choose a commander first.';
  else if (deck && deckSize(deck) < SMALLEST_DECK) problem = `Add at least ${SMALLEST_DECK} cards to play.`;
  return (
    <aside className="play">
      <h2>Play</h2>
      {onResume && (
        <button className="btn main" onClick={onResume}>
          Resume your last game
        </button>
      )}
      <div role="radiogroup" aria-label="Game type">
        {MODES.map(({ id, name, text }) => (
          <button
            key={id}
            role="radio"
            aria-checked={mode === id}
            className={`mode ${mode === id ? 'on' : ''}`}
            onClick={() => setMode(id)}
          >
            <b>{name}</b>
            <span>{text}</span>
          </button>
        ))}
      </div>
      {mode !== 'goldfish' && (
        <label className="field">
          Difficulty
          <select value={level} onChange={(event) => setLevel(event.target.value as Difficulty)}>
            {Object.entries(levels).map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
        </label>
      )}
      <label className="field">
        Coaching
        <select
          value={coaching}
          onChange={(event) => {
            setCoaching(event.target.value as Coaching);
            setPref('coaching', event.target.value);
          }}
        >
          {COACHING.map(({ id, name }) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
      </label>
      {OPPONENTS[mode].map((index) => (
        <OpponentPicker key={index} index={index} {...props} />
      ))}
      <button className="btn go" disabled={!deck || busy || !!problem} onClick={onStart}>
        {busy ? 'Loading…' : 'Start game'}
      </button>
      {problem && !busy && <p className="dim">{problem}</p>}
    </aside>
  );
}

function OpponentPicker(props: PlayPanelProps & { index: number }) {
  const { index, mode, decks, foes, changeFoe, onBrowseFoe } = props;
  const id = `foe${index}`;
  return (
    <div className="field">
      <label htmlFor={id}>Opponent{mode === 'pod' ? ` ${index + 1}` : ''}</label>
      <div className="foe">
        <select
          id={id}
          value={foeDeck(decks, foes, index).id}
          onChange={(event) => changeFoe(index, event.target.value)}
        >
          {decks.map((deck) => (
            <option key={deck.id} value={deck.id}>
              {deck.name}
            </option>
          ))}
        </select>
        <button
          className="btn"
          onClick={() => onBrowseFoe(index)}
          aria-label={`Choose a precon for opponent ${index + 1}`}
        >
          Precons
        </button>
      </div>
    </div>
  );
}
