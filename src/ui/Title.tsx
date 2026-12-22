// The main menu.
import { useEffect, useState } from 'react';
import { syncDecks } from './decks.ts';
import { savedGame } from './resume.ts';
import { RulesStatus } from './RulesStatus.tsx';
import type { Setup } from './start.ts';
import { allDecks, foeDeck, getHero, lastDeck, lastFoes, lastLevel, lastMode, quickPlay } from './start.ts';

const LEVEL_NAMES = { easy: 'Easy', normal: 'Medium', hard: 'Hard' };

/** What Quick play would start, such as "Kaalia against Goreclaw, Medium". */
function describeQuickPlay(): string {
  const decks = allDecks();
  const mode = lastMode();
  const shortName = (name: string) => name.split(',')[0];
  const mine = shortName(lastDeck(decks).name);
  if (mode === 'goldfish') return `${mine}, goldfish practice`;
  const chosen = lastFoes();
  const [first, second, third] = chosen.map((_, i) => shortName(foeDeck(decks, chosen, i).name));
  const rivals = {
    horde: 'the horde',
    duel: first,
    pod: `${first}, ${second} and ${third}`,
  };
  return `${mine} against ${rivals[mode]}, ${LEVEL_NAMES[lastLevel()]}`;
}

interface TitleProps {
  onStart: (setup: Setup) => void;
  onResume: () => void;
  onHome: (focus: 'play' | 'decks') => void;
}

const CARD_BACK = '/img/back.jpg';

export function Title({ onStart, onResume, onHome }: TitleProps) {
  const [hero] = useState(getHero);
  const [saved] = useState(savedGame);
  const [failed, setFailed] = useState({ card: false, art: false, back: false });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [quickPlayText, setQuickPlayText] = useState(describeQuickPlay);
  useEffect(() => {
    syncDecks()
      .then(() => setQuickPlayText(describeQuickPlay()))
      .catch(() => {}); // this browser's copy is fine
  }, []);

  const startQuickPlay = async () => {
    setBusy(true);
    setError('');
    try {
      onStart(await quickPlay());
    } catch (problem) {
      setBusy(false);
      const aboutCommander = problem instanceof Error && problem.message.includes('commander');
      setError(
        aboutCommander
          ? problem.message
          : "Couldn't load the cards. Check your internet connection, or press New game to choose another deck.",
      );
    }
  };

  const showHero = hero && !failed.card;
  const cardImage = showHero ? `/img/large/${hero.id}-front.jpg` : CARD_BACK;
  const art = hero && !failed.art ? `/img/art/${hero.id}-front.jpg` : null;
  return (
    <main className={`title ${art ? 'hasart' : ''}`}>
      {art && <img className="tart" src={art} alt="" onError={() => setFailed({ ...failed, art: true })} />}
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
          <button className={`tb ${saved ? '' : 'first'}`} onClick={startQuickPlay} disabled={busy}>
            <b>{busy ? 'Shuffling up…' : 'Quick play'}</b>
            <span>{quickPlayText}</span>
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
        {error && (
          <p className="alert" role="alert">
            {error}
          </p>
        )}
      </div>
      <div className="tcard">
        {!showHero && failed.back ? (
          <div className="plainback" />
        ) : (
          <img
            key={cardImage}
            src={cardImage}
            alt={showHero ? hero.name : 'Magic card back'}
            onError={() => setFailed({ ...failed, [showHero ? 'card' : 'back']: true })}
          />
        )}
      </div>
      <RulesStatus />
      <p className="tcredit">
        {art && hero?.artist ? `${hero.name}, art by ${hero.artist}. ` : ''}Unofficial fan content. Card
        images © Wizards of the Coast.
      </p>
    </main>
  );
}
