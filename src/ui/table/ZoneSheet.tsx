// Looking through a graveyard, exile or your library.
import type { ReactNode } from 'react';
import { nameOf } from '../../engine/state.ts';
import { CardImage } from '../Card.tsx';
import { Dialog } from '../Dialog.tsx';
import type { BrowsableZone } from './TableContext.ts';
import { useTable } from './TableContext.ts';
import { ME } from './useGame.ts';

interface ZoneSheetProps {
  player: number;
  zone: BrowsableZone;
  close: () => void;
}

/** Some cards are exiled face down, and not everyone gets to look. */
const CardOrBack = ({ hidden, children }: { hidden: boolean; children: ReactNode }) =>
  hidden ? <span className="facedown">Face down</span> : children;

export function ZoneSheet({ player: id, zone, close }: ZoneSheetProps) {
  const { game, phone, changeByHand, openMenu } = useTable();
  const player = game.players[id];
  const isLibrary = zone === 'library';
  const cards = [...player[zone]];
  const isHidden = (card: number) => !!game.cards[card].faceDown && game.cards[card].playable?.player !== ME;
  if (isLibrary) cards.sort((a, b) => nameOf(game, a).localeCompare(nameOf(game, b)));
  return (
    <Dialog label={zone} close={close} wide>
      <header>
        <div>
          <h2>
            {player.name}: {zone === 'battlefield' ? 'on the table' : zone}
          </h2>
          {isLibrary && (
            <p className="dim">
              Sorted by name, so the first card here is not your top card. For the top card, use{' '}
              {phone ? 'More' : 'Change by hand'} under your library. Click a card to move it.
            </p>
          )}
        </div>
        <div className="rowbtns">
          {isLibrary && id === ME && (
            <button
              className="btn go"
              onClick={() => {
                close();
                changeByHand({ change: 'shuffle', player: ME });
              }}
            >
              Shuffle and close
            </button>
          )}
          <button className="btn quiet" onClick={close}>
            Close
          </button>
        </div>
      </header>
      <div className="grid pick">
        {cards.map((card) => (
          <CardOrBack key={card} hidden={isHidden(card)}>
            <button
              className="cardbtn"
              onClick={(event) => {
                event.stopPropagation();
                close();
                openMenu({ card, x: event.clientX, y: event.clientY });
              }}
            >
              <CardImage def={game.cards[card].def} />
              {game.cards[card].counters.time > 0 && <small>{game.cards[card].counters.time} time</small>}
            </button>
          </CardOrBack>
        ))}
      </div>
      {!cards.length && <p className="dim">Empty.</p>}
    </Dialog>
  );
}
