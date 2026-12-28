// The menu for one card: ways to use it, then ways to change it by hand.
import type { ReactNode } from 'react';
import { useState } from 'react';
import { getDef } from '../../engine/cards.ts';
import type { Verdict } from '../../engine/game.ts';
import {
  abilitiesOf,
  canActivate,
  canCast,
  canPlayLand,
  manaCostOf,
  tapMana,
  wayToPlay,
} from '../../engine/game.ts';
import { abilityColors } from '../../engine/mana.ts';
import { faceOf, isType, manaAbilityUsable, nameOf, opponents, permanents } from '../../engine/state.ts';
import type { Card, ManaAbility } from '../../engine/types.ts';
import { CardImage, Pips } from '../Card.tsx';
import { ByHand, Menu } from './Menu.tsx';
import { useTable } from './TableContext.ts';
import { ME } from './useGame.ts';

export function CardMenu({ card: id, x, y }: { card: number; x: number; y: number }) {
  const { game, phone, prompt } = useTable();
  const card = game.cards[id];
  const isUsable =
    card.zone === 'battlefield'
      ? card.controller === ME
      : (card.zone === 'graveyard' && card.owner === ME) || !!wayToPlay(game, ME, card);
  const [byHand, setByHand] = useState(!isUsable || prompt?.kind === 'manual');
  return (
    <Menu x={x} y={y} withCard>
      {phone && <CardImage def={card.def} face={card.face} size="large" />}
      <div className="mlist">
        <b>{nameOf(game, id)}</b>
        {byHand ? <Changes card={card} /> : <Uses card={card} changeByHand={() => setByHand(true)} />}
      </div>
    </Menu>
  );
}

// ---- Using the card ----

/** Grayed out with the reason when it can't be used right now. */
const UseButton = (props: { verdict: Verdict; onClick: () => void; children: ReactNode }) => (
  <button disabled={!props.verdict.ok} onClick={props.onClick}>
    {props.children}
    {!props.verdict.ok && <small>{props.verdict.why}</small>}
  </button>
);

function Uses({ card, changeByHand }: { card: Card; changeByHand: () => void }) {
  const { game, activateAbility } = useTable();
  const withName = (text: string) => text.replace(/~/g, nameOf(game, card.id));
  const { script } = faceOf(card);
  return (
    <>
      {card.zone !== 'battlefield' && <PlayButtons card={card} />}
      {abilitiesOf(game, card).map(({ ability, index }) => (
        <UseButton
          key={index}
          verdict={canActivate(game, ME, card.id, index)}
          onClick={() => activateAbility(card.id, index)}
        >
          {withName(ability.text)}
        </UseButton>
      ))}
      {card.zone === 'battlefield' &&
        script.mana.map((ability, i) => <ManaButtons key={i} card={card} ability={ability} index={i} />)}
      {script.unread.length > 0 && <p className="dim">By hand: {withName(script.unread.join(' '))}</p>}
      <button onClick={changeByHand}>Change by hand…</button>
    </>
  );
}

/** Cards with two playable sides get a button for each. */
function PlayButtons({ card }: { card: Card }) {
  const { game, playCard } = useTable();
  const { faces, layout } = getDef(card.def);
  const sides = layout === 'modal_dfc' ? faces : faces.slice(0, 1);
  const buttons = sides.map((face, side) => {
    const isLand = face.types.includes('Land');
    const check = isLand ? canPlayLand : canCast;
    return (
      <UseButton key={side} verdict={check(game, ME, card.id, side)} onClick={() => playCard(card.id, side)}>
        {isLand ? 'Play' : 'Cast'} {face.name} <Pips cost={isLand ? [] : manaCostOf(game, ME, card, side)} />
      </UseButton>
    );
  });
  if (!faces[0].script.overload) return buttons;
  return [
    ...buttons,
    <UseButton
      key="overload"
      verdict={canCast(game, ME, card.id, 0, 0, true)}
      onClick={() => playCard(card.id, 0, true)}
    >
      Overload it, to hit everything <Pips cost={manaCostOf(game, ME, card, 0, true)} />
    </UseButton>,
  ];
}

/** One button per color this ability could make. */
function ManaButtons({ card, ability, index }: { card: Card; ability: ManaAbility; index: number }) {
  const { game, act } = useTable();
  const { cost, units } = ability;
  if ((cost.tap && card.tapped) || !manaAbilityUsable(game, card, ability)) return null;
  if (ability.onlyFor)
    return <p className="dim">Its other mana has limits, so the game taps it for you when it fits.</p>;
  const colors = new Set(units.flatMap((unit) => abilityColors(game, ME, unit)));
  let verb = 'Tap for';
  if (cost.sacrifice) verb = 'Sacrifice for';
  else if (cost.discard) verb = 'Discard for';
  return [...colors].map((color) => {
    const isAllThisColor = units.every((unit) => unit[0] === color);
    return (
      <button key={color} onClick={() => act((game) => void tapMana(game, card.id, index, color))}>
        {verb} <Pips cost={isAllThisColor ? units.map(() => color) : [color]} />
      </button>
    );
  });
}

// ---- Changing the card by hand ----

function Changes({ card }: { card: Card }) {
  const { id, zone } = card;
  return (
    <>
      {zone === 'battlefield' ? (
        <PermanentChanges card={card} />
      ) : (
        <ByHand change="move" id={id} to="battlefield" controller={ME}>
          Put onto the battlefield
        </ByHand>
      )}
      {zone === 'exile' && (
        <div className="pair">
          <ByHand change="timeCounter" id={id} amount={1}>
            +1 time counter
          </ByHand>
          {card.counters.time > 0 && (
            <ByHand change="timeCounter" id={id} amount={-1}>
              Remove one
            </ByHand>
          )}
        </div>
      )}
      <MoveButtons card={card} />
      {zone === 'battlefield' && <OwnershipChanges card={card} />}
    </>
  );
}

function PermanentChanges({ card }: { card: Card }) {
  const { id } = card;
  return (
    <>
      <ByHand change="tap" id={id}>
        {card.tapped ? 'Untap' : 'Tap'}
      </ByHand>
      <div className="pair">
        <ByHand change="counter" id={id} kind="+1/+1" amount={1}>
          +1/+1 counter
        </ByHand>
        <ByHand change="counter" id={id} kind="+1/+1" amount={-1}>
          Remove one
        </ByHand>
      </div>
      {isType(card, 'Creature') && (
        <div className="pair">
          <ByHand change="pump" id={id} power={1} toughness={1}>
            +1/+1 this turn
          </ByHand>
          <ByHand change="pump" id={id} power={1} toughness={0}>
            +1/+0 this turn
          </ByHand>
        </div>
      )}
      {isType(card, 'Creature') && (
        <div className="pair">
          <ByHand change="pump" id={id} power={-1} toughness={-1}>
            −1/−1 this turn
          </ByHand>
          <ByHand change="damage" id={id} amount={1}>
            1 damage
          </ByHand>
        </div>
      )}
      {isType(card, 'Creature') && (
        <ByHand change="keyword" id={id} keyword="haste">
          Haste this turn
        </ByHand>
      )}
      {faceOf(card).loyalty !== undefined && (
        <div className="pair">
          <ByHand change="counter" id={id} kind="loyalty" amount={1}>
            +1 loyalty
          </ByHand>
          <ByHand change="counter" id={id} kind="loyalty" amount={-1}>
            −1 loyalty
          </ByHand>
        </div>
      )}
      <ByHand change="destroy" id={id}>
        Destroy or sacrifice
      </ByHand>
    </>
  );
}

function MoveButtons({ card: { id, zone } }: { card: Card }) {
  return (
    <>
      {zone !== 'hand' && (
        <ByHand change="move" id={id} to="hand">
          {zone === 'library' ? 'Put into hand' : "Return to owner's hand"}
        </ByHand>
      )}
      {zone !== 'battlefield' && zone !== 'graveyard' && (
        <ByHand change="move" id={id} to="graveyard">
          Put in the graveyard
        </ByHand>
      )}
      {zone !== 'exile' && (
        <ByHand change="move" id={id} to="exile">
          Exile
        </ByHand>
      )}
      <ByHand change="move" id={id} to="library">
        Top of library
      </ByHand>
      <ByHand change="move" id={id} to="library" bottom>
        Bottom of library
      </ByHand>
    </>
  );
}

function OwnershipChanges({ card }: { card: Card }) {
  const { game } = useTable();
  const { id } = card;
  const isMine = card.controller === ME;
  return (
    <>
      <ByHand change="copy" id={id}>
        Create a token copy
      </ByHand>
      {isMine ? (
        opponents(game, ME).map((rival) => (
          <ByHand key={rival.id} change="control" id={id} player={rival.id}>
            Give to {rival.name}
          </ByHand>
        ))
      ) : (
        <ByHand change="control" id={id} player={ME}>
          Take control
        </ByHand>
      )}
      {getDef(card.def).faces.length > 1 && (
        <ByHand change="flip" id={id}>
          Turn over
        </ByHand>
      )}
      {!isType(card, 'Creature') && <AttachTo card={card} />}
    </>
  );
}

function AttachTo({ card: { id, attached } }: { card: Card }) {
  const { game, changeByHand } = useTable();
  const creatures = permanents(game).filter((other) => isType(other, 'Creature') && other.id !== id);
  if (!creatures.length) return null;
  return (
    <label>
      Attach to
      <select
        value={attached ?? ''}
        onChange={({ target: { value } }) =>
          changeByHand({ change: 'attach', id, to: value ? +value : null })
        }
      >
        <option value="">Nothing</option>
        {creatures.map((creature) => (
          <option key={creature.id} value={creature.id}>
            {nameOf(game, creature.id)} ({game.players[creature.controller].name})
          </option>
        ))}
      </select>
    </label>
  );
}
