// The window for making any token by hand.
import { useState } from 'react';
import type { TokenSpec } from '../../engine/types.ts';
import { COLOR_NAMES, TOKEN_PRESETS } from './tokens.ts';

const MOST_AT_ONCE = 40;

interface TokenMakerProps {
  create: (token: TokenSpec, amount: number) => void;
  close: () => void;
}

export function TokenMaker({ create, close }: TokenMakerProps) {
  const [form, setForm] = useState({
    name: 'Zombie',
    power: 2,
    toughness: 2,
    color: 'B',
    keywords: '',
    amount: 1,
  });
  const change = (changes: Partial<typeof form>) => setForm({ ...form, ...changes });
  const amount = Math.max(1, Math.min(MOST_AT_ONCE, form.amount));
  const customToken = (): TokenSpec => {
    const name = form.name.trim() || 'Token';
    const keywords = form.keywords.toLowerCase().split(',');
    return {
      name,
      power: form.power,
      toughness: form.toughness,
      colors: form.color === 'C' ? [] : [form.color],
      types: ['Creature'],
      subtypes: name.split(' '),
      keywords: keywords.map((keyword) => keyword.trim()).filter(Boolean),
    };
  };
  return (
    <div className="modal soft">
      <form
        className="sheet"
        role="dialog"
        aria-label="Create tokens"
        onSubmit={(event) => {
          event.preventDefault();
          create(customToken(), amount);
        }}
      >
        <h2>Create tokens</h2>
        <div className="rowbtns">
          {TOKEN_PRESETS.map((token) => (
            <button type="button" key={token.name} className="btn" onClick={() => create(token, amount)}>
              {token.power !== undefined && `${token.power}/${token.toughness} `}
              {token.name}
            </button>
          ))}
        </div>
        <h3>Or make your own</h3>
        <label className="field">
          Name
          <input value={form.name} onChange={(event) => change({ name: event.target.value })} />
        </label>
        <div className="three">
          <label className="field">
            Power
            <input
              type="number"
              value={form.power}
              onChange={(event) => change({ power: +event.target.value })}
            />
          </label>
          <label className="field">
            Toughness
            <input
              type="number"
              value={form.toughness}
              onChange={(event) => change({ toughness: +event.target.value })}
            />
          </label>
          <label className="field">
            How many
            <input
              type="number"
              min={1}
              max={MOST_AT_ONCE}
              value={form.amount}
              onChange={(event) => change({ amount: +event.target.value })}
            />
          </label>
        </div>
        <label className="field">
          Color
          <select value={form.color} onChange={(event) => change({ color: event.target.value })}>
            {Object.entries(COLOR_NAMES).map(([color, name]) => (
              <option key={color} value={color}>
                {name}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          Keywords, separated by commas
          <input
            value={form.keywords}
            onChange={(event) => change({ keywords: event.target.value })}
            placeholder="flying, haste"
          />
        </label>
        <div className="rowbtns">
          <button className="btn go">Create</button>
          <button type="button" className="btn quiet" onClick={close}>
            Cancel
          </button>
        </div>
      </form>
    </div>
  );
}
