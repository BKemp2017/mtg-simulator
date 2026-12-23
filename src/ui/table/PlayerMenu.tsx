// "Change by hand" for a player: life, counters, mana and so on.
import { nameOf } from '../../engine/state.ts';
import { Pips } from '../Card.tsx';
import { ByHand, Menu } from './Menu.tsx';
import { useTable } from './TableContext.ts';
import { artifactToken, COLOR_NAMES } from './tokens.ts';

const PLAYER_COUNTERS = ['poison', 'energy', 'experience'];

export function PlayerMenu({ player: id, x, y }: { player: number; x: number; y: number }) {
  const { game, changeByHand, makeTokens } = useTable();
  const player = game.players[id];
  const rivalCommanders = game.players
    .filter((rival) => rival.id !== id)
    .flatMap((rival) =>
      Object.values(game.cards).filter((card) => card.commander && card.owner === rival.id),
    );
  return (
    <Menu x={x} y={y}>
      <b>{player.name}</b>
      <div className="pair">
        <ByHand change="life" player={id} amount={-5}>
          −5 life
        </ByHand>
        <ByHand change="life" player={id} amount={-1}>
          −1 life
        </ByHand>
        <ByHand change="life" player={id} amount={1}>
          +1 life
        </ByHand>
        <ByHand change="life" player={id} amount={5}>
          +5 life
        </ByHand>
      </div>
      <ByHand change="draw" player={id} amount={1}>
        Draw an extra card
      </ByHand>
      <ByHand change="mill" player={id} amount={1}>
        Mill a card
      </ByHand>
      <ByHand change="exileTop" player={id}>
        Exile the top card
      </ByHand>
      {PLAYER_COUNTERS.map((kind) => (
        <div key={kind} className="pair">
          <ByHand change="playerCounter" player={id} kind={kind} amount={1}>
            +1 {kind}
          </ByHand>
          {(player.counters[kind] ?? 0) > 0 && (
            <ByHand change="playerCounter" player={id} kind={kind} amount={-1}>
              −1 {kind}
            </ByHand>
          )}
        </div>
      ))}
      <ByHand change="shuffle" player={id}>
        Shuffle library
      </ByHand>
      <ByHand change="untapAll" player={id}>
        Untap everything
      </ByHand>
      <ByHand change="token" player={id} token={artifactToken('Treasure')}>
        Create a Treasure
      </ByHand>
      <button onClick={() => makeTokens(id)}>Create tokens…</button>
      <div className="pair">
        {Object.entries(COLOR_NAMES).map(([color, colorName]) => (
          <button
            key={color}
            title={`Add one ${colorName} mana`}
            aria-label={`Add one ${colorName} mana`}
            onClick={() => changeByHand({ change: 'mana', player: id, color })}
          >
            <Pips cost={[color]} />
          </button>
        ))}
      </div>
      {rivalCommanders.map((commander) => (
        <ByHand key={commander.id} change="commanderDamage" player={id} id={commander.id} amount={1}>
          +1 commander damage from {nameOf(game, commander.id).split(',')[0]}
        </ByHand>
      ))}
    </Menu>
  );
}
