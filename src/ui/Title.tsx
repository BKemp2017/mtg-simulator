import { useEffect, useState } from 'react';
import { syncDecks } from './data.ts';
import type { Setup } from './Home.tsx';
import { savedGame } from './resume.ts';
import { allDecks, foeDeck, getHero, lastDeck, lastFoes, lastLevel, lastMode, quickPlay } from './start.ts';

const LEVEL = { easy: 'Easy', normal: 'Medium', hard: 'Hard' };
function lastTime(): string {
  const decks = allDecks(); const me = lastDeck(decks).name.split(',')[0], m = lastMode(); if (m === 'goldfish') return `${me}, goldfish practice`;
  const foes = lastFoes().map((_, i, f) => foeDeck(decks, f, i).name.split(',')[0]); return `${me} against ${m === 'horde' ? 'the horde' : m === 'duel' ? foes[0] : `${foes[0]}, ${foes[1]} and ${foes[2]}`}, ${LEVEL[lastLevel()]}`;
}
export function Title({ onStart, onResume, onHome }: { onStart: (s: Setup) => void; onResume: () => void; onHome: (f: 'play' | 'decks') => void }) {
  const [hero] = useState(getHero); const [saved] = useState(savedGame); const [bad, setBad] = useState<Record<string, boolean>>({}); const [busy, setBusy] = useState(false); const [err, setErr] = useState(''); const [last, setLast] = useState(lastTime);
  useEffect(() => { syncDecks().then(() => setLast(lastTime())).catch(() => { /* this browser's copy is fine */ }); }, []);
  const quick = async () => { setBusy(true); setErr(''); try { onStart(await quickPlay()); } catch (e) { setBusy(false); setErr(e instanceof Error && e.message.includes('commander') ? e.message : "Couldn't load the cards. Check your internet connection, or press New game to choose another deck."); } };
  const fail = (k: string) => setBad((b) => ({ ...b, [k]: true })); const card = hero && !bad.card ? `/img/large/${hero.id}-front.jpg` : '/img/back.jpg'; const art = hero && !bad.art ? `/img/art/${hero.id}-front.jpg` : null;
  return (
    <main className={`title ${art ? 'hasart' : ''}`}>
      {art && <img className="tart" src={art} alt="" onError={() => fail('art')} />}
      <div className="tmenu">
        <h1>Commander <br />trainer</h1>
        <nav aria-label="Main menu">
          {saved && <button className="tb first" onClick={onResume} disabled={busy}><b>Continue</b><span>{saved.game.turn ? `Turn ${saved.game.turn}, you have ${saved.game.players[0].life} life` : 'At your opening hand'}</span></button>}
          <button className={`tb ${saved ? '' : 'first'}`} onClick={quick} disabled={busy}><b>{busy ? 'Shuffling up…' : 'Quick play'}</b><span>{last}</span></button>
          <button className="tb" onClick={() => onHome('play')} disabled={busy}><b>New game</b><span>Choose the mode, opponents and difficulty</span></button>
          <button className="tb" onClick={() => onHome('decks')} disabled={busy}><b>Decks</b><span>Add, edit or browse decks</span></button>
        </nav>
        {err && <p className="alert" role="alert">{err}</p>}
      </div>
      <div className="tcard">{bad.back && card === '/img/back.jpg' ? <div className="plainback" /> : <img key={card} src={card} alt={hero && !bad.card ? hero.name : 'Magic card back'} onError={() => fail(card === '/img/back.jpg' ? 'back' : 'card')} />}</div>
      <p className="tcredit">{art && hero?.artist ? `${hero.name}, art by ${hero.artist}. ` : ''}Unofficial fan content. Card images © Wizards of the Coast.</p>
    </main>
  );
}
