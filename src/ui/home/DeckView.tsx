// The middle of the setup screen: everything about the selected deck.
import { getDef } from '../../engine/cards.ts';
import type { Deck, DeckRow } from '../../engine/deck.ts';
import { canCommand } from '../../engine/deck.ts';
import { sum } from '../../engine/state.ts';
import { CardImage } from '../Card.tsx';
import type { LoadedDeck, SavedDeck } from '../decks.ts';
import { BracketBox } from './BracketBox.tsx';
import { DeckNotes } from './DeckNotes.tsx';
import { ManaCurve } from './ManaCurve.tsx';
import { moxfieldLink } from './moxfield.ts';

export const deckSize = (deck: Deck) => deck.commanders.length + sum(deck.rows, (row) => row.count);

interface DeckViewProps {
  saved: SavedDeck;
  /** Null until its cards have loaded. */
  deck: LoadedDeck | null;
  busy: boolean;
  error: string;
  onRetry: () => void;
  onEdit: () => void;
  onDelete: () => void;
  /** Only when the play panel is hidden. */
  onPlay?: () => void;
  onChooseCommander: (name: string) => void;
  onChoosePrinting: (name: string) => void;
}

export function DeckView(props: DeckViewProps) {
  const { saved, deck, busy, error, onRetry, onEdit, onDelete, onPlay } = props;
  let status = busy ? 'Getting your cards…' : '';
  if (deck) status = `${deckSize(deck)} cards${busy ? ' · updating…' : ''}`;
  const confirmDelete = () => {
    if (confirm(`Delete “${saved.name}”?`)) onDelete();
  };
  return (
    <main className="deckview">
      <header>
        <div>
          <h2 className="big">{saved.name}</h2>
          <p className="dim">{status}</p>
        </div>
        <div className="rowbtns">
          {onPlay && (
            <button className="btn main" onClick={onPlay}>
              Play this deck
            </button>
          )}
          <button className="btn" onClick={onEdit}>
            Edit deck
          </button>
          {saved.moxfield && (
            <a className="btn quiet" href={moxfieldLink(saved.moxfield)} target="_blank" rel="noreferrer">
              Moxfield
            </a>
          )}
          {!saved.builtin && (
            <button className="btn quiet" onClick={confirmDelete}>
              Delete
            </button>
          )}
        </div>
      </header>
      {error && (
        <p className="alert" role="alert">
          {error}
        </p>
      )}
      {busy && !deck && (
        <p className="dim">
          The first load downloads each card from Scryfall and saves it on this computer. After that it's
          instant.
        </p>
      )}
      {deck && (
        <>
          <BracketBox deck={deck} />
          <DeckNotes deck={deck} onRetry={onRetry} />
          <CommanderSection {...props} deck={deck} />
          <CardSections rows={deck.rows} onChoosePrinting={props.onChoosePrinting} />
          <p className="dim credit">
            Card data and images from Scryfall. Unofficial fan content, not approved or endorsed by Wizards.
            Magic: The Gathering is property of Wizards of the Coast.
          </p>
        </>
      )}
    </main>
  );
}

type CommanderSectionProps = Pick<DeckViewProps, 'onChooseCommander' | 'onChoosePrinting'> & { deck: Deck };

function CommanderSection({ deck, onChooseCommander, onChoosePrinting }: CommanderSectionProps) {
  const { commanders, rows } = deck;
  const nameOf = (id: string) => getDef(id).name;
  const legends = [...commanders, ...rows.map((row) => row.def)].filter((id) => canCommand(getDef(id)));
  return (
    <section className="cmdr">
      <div className="cmdcards">
        {commanders.map((id) => (
          <button key={id} className="cardbtn" onClick={() => onChoosePrinting(nameOf(id))}>
            <CardImage def={id} size="large" />
          </button>
        ))}
        {!commanders.length && <div className="noc">No commander yet</div>}
      </div>
      <div>
        <h3>Commander</h3>
        {legends.length > 0 ? (
          <select
            aria-label="Commander"
            value={commanders[0] ?? ''}
            onChange={(event) => onChooseCommander(nameOf(event.target.value))}
          >
            {!commanders.length && <option value="">Choose one</option>}
            {legends.map((id) => (
              <option key={id} value={id}>
                {nameOf(id)}
              </option>
            ))}
          </select>
        ) : (
          <p className="dim">This list has no card that can be a commander.</p>
        )}
        <p className="dim">Click any card to choose a different printing.</p>
        <ManaCurve deck={deck} />
      </div>
    </section>
  );
}

/** A card with several types goes under the first one here, so an artifact creature is a creature. */
const SECTIONS = [
  { type: 'Creature', title: 'Creatures' },
  { type: 'Planeswalker', title: 'Planeswalkers' },
  { type: 'Instant', title: 'Instants' },
  { type: 'Sorcery', title: 'Sorceries' },
  { type: 'Artifact', title: 'Artifacts' },
  { type: 'Enchantment', title: 'Enchantments' },
  { type: 'Land', title: 'Lands' },
];
const sectionOf = ({ def }: DeckRow) => {
  const { types } = getDef(def).faces[0];
  return SECTIONS.find(({ type }) => types.includes(type));
};
const byCostThenName = (a: DeckRow, b: DeckRow) => {
  const [cardA, cardB] = [getDef(a.def), getDef(b.def)];
  return cardA.manaValue - cardB.manaValue || cardA.name.localeCompare(cardB.name);
};

interface CardSectionsProps {
  rows: DeckRow[];
  onChoosePrinting: (name: string) => void;
}

function CardSections({ rows, onChoosePrinting }: CardSectionsProps) {
  return SECTIONS.map((section) => {
    const cards = rows.filter((row) => sectionOf(row) === section).sort(byCostThenName);
    if (!cards.length) return null;
    return (
      <section key={section.type}>
        <h3>
          {section.title} <span className="dim">{sum(cards, (row) => row.count)}</span>
        </h3>
        <div className="grid">
          {cards.map(({ def, count }) => {
            const { name } = getDef(def);
            return (
              <button key={def} className="cardbtn" title={name} onClick={() => onChoosePrinting(name)}>
                <CardImage def={def} />
                {count > 1 && <em>×{count}</em>}
              </button>
            );
          })}
        </div>
      </section>
    );
  });
}
