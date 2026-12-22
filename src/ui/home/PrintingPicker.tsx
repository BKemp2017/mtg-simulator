// The window for choosing different art for a card.
import { useEffect, useState } from 'react';
import { define } from '../../engine/cards.ts';
import type { RawCard } from '../../engine/types.ts';
import { CardImage } from '../Card.tsx';
import { fetchPrintings } from '../cardServer.ts';
import { Dialog } from '../Dialog.tsx';

interface PrintingPickerProps {
  name: string;
  choose: (card: RawCard) => void;
  close: () => void;
}

/** Every version of a card, so you can pick the art you own. */
export function PrintingPicker({ name, choose, close }: PrintingPickerProps) {
  const [printings, setPrintings] = useState<RawCard[]>([]);
  const [message, setMessage] = useState('Finding every version…');
  useEffect(() => {
    let cancelled = false;
    fetchPrintings(name)
      .then((cards) => {
        if (cancelled) return;
        cards.forEach(define);
        setPrintings(cards);
        setMessage(cards.length ? '' : 'No other versions found.');
      })
      .catch(() => {
        if (!cancelled) setMessage("Couldn't reach Scryfall for other versions.");
      });
    return () => {
      cancelled = true;
    };
  }, [name]);
  return (
    <Dialog label={`Versions of ${name}`} close={close} wide>
      <header>
        <h2>{name}</h2>
        <button className="btn quiet" onClick={close}>
          Close
        </button>
      </header>
      {message ? (
        <p className="dim">{message}</p>
      ) : (
        <div className="grid arts">
          {printings.map((card) => (
            <button key={card.id} className="cardbtn" onClick={() => choose(card)}>
              <CardImage def={card.id} />
              <small>
                {card.set?.toUpperCase()} · {card.artist}
              </small>
            </button>
          ))}
        </div>
      )}
    </Dialog>
  );
}
