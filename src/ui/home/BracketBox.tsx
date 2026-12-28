// The deck's Commander bracket and why, on the deck page and live while you edit a list.
import { useEffect, useMemo, useRef, useState } from 'react';
import type { Bracket } from '../../engine/bracket.ts';
import {
  BRACKET_RULES_DATE,
  bracketLabel,
  bracketOf,
  bracketRulesMayBeOld,
  howToLower,
} from '../../engine/bracket.ts';
import type { Deck } from '../../engine/deck.ts';
import type { LoadedDeck, SavedDeck } from '../decks.ts';
import { loadDeck } from '../decks.ts';

const LEVELS = [1, 2, 3, 4, 5];

/** Five steps, filled up to the deck's bracket. */
const Meter = ({ number }: { number: number }) => (
  <span className="bmeter" aria-hidden="true">
    {LEVELS.map((level) => (
      <i key={level} className={level <= number ? 'on' : ''} />
    ))}
  </span>
);

const rulesDate = new Date(`${BRACKET_RULES_DATE}T12:00:00`).toLocaleDateString('en-US', {
  month: 'long',
  day: 'numeric',
  year: 'numeric',
});

export function BracketBox({ deck }: { deck: Deck }) {
  const bracket = useMemo(() => bracketOf(deck), [deck]);
  const [mayBeOld] = useState(() => bracketRulesMayBeOld(new Date().toISOString().slice(0, 10)));
  return (
    <section className="bracket" aria-label="Deck bracket">
      <h3>
        <Meter number={bracket.number} /> {bracketLabel(bracket)}
      </h3>
      <Reasons bracket={bracket} />
      <p className="dim">
        This is the lowest bracket that fits the official rules of {rulesDate}. It knows the common two-card
        combos, not all of them, and it can't tell how you plan to play.
        {mayBeOld && ' New bracket rules may be out since then, so check for an update.'}
      </p>
    </section>
  );
}

function Reasons({ bracket }: { bracket: Bracket }) {
  const { reasons } = bracket;
  if (!reasons.length)
    return (
      <p>No Game Changers, fast mana, mass land denial, known two-card combos or repeated extra turns.</p>
    );
  return (
    <>
      <ul>
        {reasons.map(({ text }) => (
          <li key={text}>{text}</li>
        ))}
      </ul>
      <p>{howToLower(bracket)}</p>
    </>
  );
}

/** Long enough that it doesn't look up every half-typed card name. */
const TYPING_PAUSE = 800;

/** What the bracket would be if you saved this list now. */
export function LiveBracket({ deck, text }: { deck: SavedDeck; text: string }) {
  const [state, setState] = useState<'ready' | 'checking' | 'failed'>('checking');
  const [now, setNow] = useState<LoadedDeck | null>(null);
  /** The bracket before you changed anything. */
  const before = useRef<Bracket | null>(null);

  useEffect(() => {
    if (!text.trim()) return setNow(null);
    let isLatest = true;
    setState('checking');
    const look = async () => {
      try {
        const loaded = await loadDeck({ ...deck, text });
        if (!isLatest) return;
        if (text === deck.text) before.current = bracketOf(loaded);
        setNow(loaded);
        setState('ready');
      } catch {
        if (isLatest) setState('failed');
      }
    };
    const timer = setTimeout(look, text === deck.text ? 0 : TYPING_PAUSE);
    return () => {
      isLatest = false;
      clearTimeout(timer);
    };
  }, [text]);

  if (!text.trim()) return null;
  if (state === 'failed') return <p className="dim">Couldn't check the bracket.</p>;
  if (!now) return <p className="dim">Checking the bracket…</p>;
  const bracket = bracketOf(now);
  const was = before.current && before.current.number !== bracket.number ? before.current : null;
  return (
    <div className="bracket live" aria-live="polite" aria-busy={state === 'checking'}>
      <p>
        <Meter number={bracket.number} /> <b>{bracketLabel(bracket)}</b>
        {was && <span className="dim"> (was {bracketLabel(was)})</span>}
        {state === 'checking' && <span className="dim"> Checking…</span>}
      </p>
      {bracket.reasons.length > 0 && <p>{bracket.reasons[0].text}</p>}
      {now.missing.length > 0 && <p className="dim">Not counted, not found: {now.missing.join(', ')}</p>}
    </div>
  );
}
