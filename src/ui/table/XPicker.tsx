// Asks how big X should be.
import { useState } from 'react';

interface XPickerProps {
  name: string;
  /** The largest X you can pay for. */
  most: number;
  /** Paid with life instead of mana, as on Toxic Deluge. */
  inLife?: boolean;
  choose: (x: number) => void;
  close: () => void;
}

export function XPicker({ name, most, inLife, choose, close }: XPickerProps) {
  const [x, setX] = useState(inLife ? 0 : most);
  return (
    <div className="modal soft">
      <form
        className="sheet"
        role="dialog"
        aria-label="Choose X"
        onSubmit={(event) => {
          event.preventDefault();
          choose(x);
        }}
      >
        <h2>{name}: choose X</h2>
        <p className="dim">
          {inLife ? `You pay X life, up to ${most}.` : `With your mana, X can be up to ${most}.`}
        </p>
        <input
          type="number"
          min={0}
          max={most}
          value={x}
          autoFocus
          onChange={(event) => setX(Math.max(0, Math.min(most, +event.target.value)))}
        />
        <div className="rowbtns">
          <button className="btn go">Use X = {x}</button>
          <button type="button" className="btn quiet" onClick={close}>
            Cancel
          </button>
        </div>
      </form>
    </div>
  );
}
