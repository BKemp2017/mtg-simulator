// Things worth knowing about a deck: missing cards, broken rules, its bracket, and what needs your help.
import { useMemo } from 'react';
import type { Bracket, Deck } from '../../engine/deck.ts';
import { automation, bracketOf, checkDeck } from '../../engine/deck.ts';
import type { LoadedDeck } from '../decks.ts';

export function DeckNotes({ deck, onRetry }: { deck: LoadedDeck; onRetry: () => void }) {
  const issues = useMemo(() => checkDeck(deck), [deck]);
  return (
    <>
      <MissingCards deck={deck} onRetry={onRetry} />
      {issues.map(({ level, text }) => (
        <p key={text} className={`issue ${level}`}>
          {text}
        </p>
      ))}
      {deck.commanders.length > 0 && <BracketNote deck={deck} />}
      <ByHandCards deck={deck} />
    </>
  );
}

function MissingCards({ deck: { offline, missing }, onRetry }: { deck: LoadedDeck; onRetry: () => void }) {
  if (offline)
    return (
      <p className="alert">
        Couldn't reach Scryfall, so only cards already saved on this computer are shown.
        {missing.length > 0 && ` ${missing.length} still need to download.`}{' '}
        <button className="btn" onClick={onRetry}>
          Try again
        </button>
      </p>
    );
  if (!missing.length) return null;
  return <p className="alert">Not found: {missing.join(', ')}. Check the spelling, then edit the list.</p>;
}

function BracketNote({ deck }: { deck: Deck }) {
  const bracket = useMemo(() => bracketOf(deck), [deck]);
  const { number, name } = bracket;
  return (
    <p className="bracket">
      <b>{number === 2 ? 'Bracket 1 or 2' : `At least Bracket ${number}, ${name}`}</b>{' '}
      {bracketReason(bracket)}{' '}
      <span className="dim">Two-card combos aren't checked, and could raise it.</span>
    </p>
  );
}

function bracketReason({ land, changers, fast }: Bracket): string {
  if (land.length) return `It has mass land denial: ${land.join(', ')}.`;
  if (!changers.length) return 'It has no Game Changers.';
  const fastMana = fast.length ? ` Fast mana: ${fast.join(', ')}.` : '';
  return `Game Changers: ${changers.join(', ')}.${fastMana}`;
}

function ByHandCards({ deck }: { deck: Deck }) {
  const { full, total, byHand } = useMemo(() => automation(deck), [deck]);
  if (!byHand.length) return null;
  return (
    <details className="byhand">
      <summary>
        {full} of {total} different cards play themselves. {byHand.length} need a hand from you.
      </summary>
      <p className="dim">
        When one of these comes up, the game stops, shows you the exact words, and lets you apply them.
      </p>
      <ul>
        {byHand.map(({ name, text }) => (
          <li key={name}>
            <b>{name}</b> {text.join(' ')}
          </li>
        ))}
      </ul>
    </details>
  );
}
