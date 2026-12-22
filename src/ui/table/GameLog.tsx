// The list of everything that has happened in this game.
import type { ReactNode } from 'react';
import { useEffect, useRef } from 'react';
import type { Game, LogLine } from '../../engine/types.ts';
import { useTable } from './TableContext.ts';

const LINES_SHOWN = 160;

export function GameLog() {
  const { game, showCard, hideCard } = useTable();
  const list = useRef<HTMLOListElement>(null);
  useEffect(() => {
    const element = list.current!;
    element.scrollTop = element.scrollHeight;
  }, [game.log.at(-1)?.number]);
  return (
    <ol className="log" ref={list} tabIndex={0} aria-label="Game log">
      {game.log.slice(-LINES_SHOWN).map((line) => (
        <li
          key={line.number}
          className={isNewTurn(line) ? 'turn' : ''}
          data-p={line.player}
          onMouseEnter={(event) => {
            if (line.card !== undefined && game.cards[line.card]) showCard(line.card, event);
          }}
          onMouseLeave={hideCard}
        >
          {lineText(line, game)}
        </li>
      ))}
    </ol>
  );
}

const isNewTurn = ({ text }: LogLine) => /^Turn \d+:/.test(text);

/** Lines that start with one of these are about a player, so their name goes in front. */
const STARTS_WITH_ACTION =
  /^(plays|casts|draws|uses|attacks|blocks|gains|loses|mills|takes|creates|discards|puts|returns|searches|scries|surveils|counters|attaches|pays|wins|gets|will|is) /;

function lineText(line: LogLine, game: Game): ReactNode {
  if (!STARTS_WITH_ACTION.test(line.text)) return line.text;
  const { name } = game.players[line.player];
  return (
    <>
      <b>{name}</b> {name === 'You' ? aboutYou(line.text) : line.text}
    </>
  );
}

const IRREGULAR: Record<string, string> = {
  is: 'are',
  discards: 'discard',
  searches: 'search',
  scries: 'scry',
  attaches: 'attach',
};
/** "draws a card" becomes "draw a card". */
const aboutYou = (text: string) =>
  text
    .replace(/^\w+/, (verb) => IRREGULAR[verb] ?? verb.replace(/s$/, ''))
    .replace('their library', 'your library');
