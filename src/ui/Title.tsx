import { useEffect, useState } from 'react';
import { syncDecks } from './data.ts';
import type { Setup } from './Home.tsx';
import { savedGame } from './resume.ts';
import { allDecks, foeDeck, getHero, lastDeck, lastFoes, lastLevel, lastMode, quickPlay } from './start.ts';

const LEVEL = { easy: 'Easy', normal: 'Medium', hard: 'Hard' };
function lastTime(): string {
  const decks = allDecks();
  const me = lastDeck(decks).name.split(',')[0],
    mode = lastMode();
  if (mode === 'goldfish') return `${me}, goldfish practice`;
  const foes = lastFoes().map((_, i, f) => foeDeck(decks, f, i).name.split(',')[0]);
  return `${me} against ${mode === 'horde' ? 'the horde' : mode === 'duel' ? foes[0] : `${foes[0]}, ${foes[1]} and ${foes[2]}`}, ${LEVEL[lastLevel()]}`;
}
interface Status {
  checkedAgainst: string;
  commanderDate: string;
  uses: number;
  latest: string | null;
  changed: { rule: string; now: string | null }[];
  offline?: boolean;
}
const day = (d: string) =>
  new Date(`${d}T12:00:00`).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
function Rules() {
  const [s, setS] = useState<Status | null>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    fetch('/api/rules')
      .then((r) => (r.ok ? r.json() : null))
      .then(setS)
      .catch(() => {});
  }, []);
  if (!s) return null;
  const newer = !!s.latest && s.latest > s.checkedAgainst;
  const short = newer
    ? s.changed.length
      ? 'New rules are out'
      : 'Rules up to date'
    : s.latest
      ? 'Rules up to date'
      : `Rules from ${day(s.checkedAgainst)}`;
  return (
    <>
      <button className={`btn rules ${newer && s.changed.length ? 'new' : ''}`} onClick={() => setOpen(true)}>
        {short}
      </button>
      {open && (
        <div className="modal" onClick={() => setOpen(false)}>
          <div className="sheet" role="dialog" aria-label="Rules" onClick={(e) => e.stopPropagation()}>
            <header>
              <h2>Rules</h2>
              <button className="btn quiet" onClick={() => setOpen(false)}>
                Close
              </button>
            </header>
            <p>
              This version was checked against the official Comprehensive Rules of{' '}
              <b>{day(s.checkedAgainst)}</b> and the Commander update of <b>{day(s.commanderDate)}</b>.
            </p>
            {!s.latest ? (
              <p>The official rules page couldn't be reached to look for a newer version.</p>
            ) : !newer ? (
              <p>That's the newest version.{s.offline ? ' (From the last successful check.)' : ''}</p>
            ) : s.changed.length ? (
              <>
                <p>
                  A newer version came out on <b>{day(s.latest)}</b>. {s.changed.length} of the {s.uses} rules
                  this game relies on changed, so it may not match until it's updated:
                </p>
                <ul>
                  {s.changed.map((c) => (
                    <li key={c.rule}>
                      <b>{c.rule}</b> {c.now ?? 'This rule was moved or removed.'}
                    </li>
                  ))}
                </ul>
              </>
            ) : (
              <p>
                A newer version came out on <b>{day(s.latest)}</b>, but none of the {s.uses} rules this game
                relies on changed.
              </p>
            )}
            <p>
              <b>Updates by itself:</b> card wording, the banned list and the Game Changers list, at least
              every two days when you load a deck.
            </p>
            <p>
              <b>Needs a new version of the game:</b> changes to how the rules work.
            </p>
            <p>
              <a href="https://magic.wizards.com/en/rules" target="_blank" rel="noreferrer">
                Read the official rules
              </a>
            </p>
          </div>
        </div>
      )}
    </>
  );
}
export function Title({
  onStart,
  onResume,
  onHome,
}: {
  onStart: (s: Setup) => void;
  onResume: () => void;
  onHome: (f: 'play' | 'decks') => void;
}) {
  const [hero] = useState(getHero);
  const [saved] = useState(savedGame);
  const [bad, setBad] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [last, setLast] = useState(lastTime);
  useEffect(() => {
    syncDecks()
      .then(() => setLast(lastTime()))
      .catch(() => {
        /* this browser's copy is fine */
      });
  }, []);
  const quick = async () => {
    setBusy(true);
    setErr('');
    try {
      onStart(await quickPlay());
    } catch (e) {
      setBusy(false);
      setErr(
        e instanceof Error && e.message.includes('commander')
          ? e.message
          : "Couldn't load the cards. Check your internet connection, or press New game to choose another deck.",
      );
    }
  };
  const fail = (k: string) => setBad((b) => ({ ...b, [k]: true }));
  const card = hero && !bad.card ? `/img/large/${hero.id}-front.jpg` : '/img/back.jpg';
  const art = hero && !bad.art ? `/img/art/${hero.id}-front.jpg` : null;
  return (
    <main className={`title ${art ? 'hasart' : ''}`}>
      {art && <img className="tart" src={art} alt="" onError={() => fail('art')} />}
      <div className="tmenu">
        <h1>
          Commander <br />
          trainer
        </h1>
        <nav aria-label="Main menu">
          {saved && (
            <button className="tb first" onClick={onResume} disabled={busy}>
              <b>Continue</b>
              <span>
                {saved.game.turn
                  ? `Turn ${saved.game.turn}, you have ${saved.game.players[0].life} life`
                  : 'At your opening hand'}
              </span>
            </button>
          )}
          <button className={`tb ${saved ? '' : 'first'}`} onClick={quick} disabled={busy}>
            <b>{busy ? 'Shuffling up…' : 'Quick play'}</b>
            <span>{last}</span>
          </button>
          <button className="tb" onClick={() => onHome('play')} disabled={busy}>
            <b>New game</b>
            <span>Choose the mode, opponents and difficulty</span>
          </button>
          <button className="tb" onClick={() => onHome('decks')} disabled={busy}>
            <b>Decks</b>
            <span>Add, edit or browse decks</span>
          </button>
        </nav>
        {err && (
          <p className="alert" role="alert">
            {err}
          </p>
        )}
      </div>
      <div className="tcard">
        {bad.back && card === '/img/back.jpg' ? (
          <div className="plainback" />
        ) : (
          <img
            key={card}
            src={card}
            alt={hero && !bad.card ? hero.name : 'Magic card back'}
            onError={() => fail(card === '/img/back.jpg' ? 'back' : 'card')}
          />
        )}
      </div>
      <Rules />
      <p className="tcredit">
        {art && hero?.artist ? `${hero.name}, art by ${hero.artist}. ` : ''}Unofficial fan content. Card
        images © Wizards of the Coast.
      </p>
    </main>
  );
}
