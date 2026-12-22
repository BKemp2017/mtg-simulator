// Looking through a graveyard, exile or your library.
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

export function ZoneSheet({ player: id, zone, close }: ZoneSheetProps) {
  const { game, changeByHand, openMenu } = useTable();
  const player = game.players[id];
  const isLibrary = zone === 'library';
  const cards = [...player[zone]];
  if (isLibrary) cards.sort((a, b) => nameOf(game, a).localeCompare(nameOf(game, b)));
  return (
    <Dialog label={zone} close={close} wide>
      <header>
        <div>
          <h2>
            {player.name}: {zone}
          </h2>
          {isLibrary && (
            <p className="dim">
              Sorted by name, so this doesn't show what you'll draw. Click a card to move it.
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
          <button
            key={card}
            className="cardbtn"
            onClick={(event) => {
              event.stopPropagation();
              close();
              openMenu({ card, x: event.clientX, y: event.clientY });
            }}
          >
            <CardImage def={game.cards[card].def} />
          </button>
        ))}
      </div>
      {!cards.length && <p className="dim">Empty.</p>}
    </Dialog>
  );
}
