// What "Test it" found: how each option did over many quick games.
import type { SimResult, SimRow } from '../../engine/sim.ts';
import type { LookAhead } from './useLookAhead.ts';
import { useTable } from './TableContext.ts';

interface Props {
  lookAhead: LookAhead;
  /** The play the hint recommends. */
  suggested?: string;
}

export function LookAheadResults({ lookAhead: { result, done }, suggested }: Props) {
  const { game } = useTable();
  if (!result) return <p className="dim">Playing out quick games…</p>;
  const { rows, turns, close } = result;
  const [best] = rows;
  const worst = Math.min(...rows.map((row) => row.score));
  const spread = Math.max(4, best.score - worst); // tiny differences shouldn't look big
  return (
    <div className="sim">
      <p>
        <b>{verdict(result, suggested)}</b> {best.games} quick games per option, {turns} more turns each
        {done ? '' : ', still running'}.
      </p>
      <ul>
        {rows.map((row) => (
          <li key={row.label} className={row === best && !close ? 'top' : ''}>
            <span>{row.label}</span>
            <i style={{ width: `${12 + 88 * ((row.score - worst) / spread)}%` }} />
            <small>{describeRow(row, game.mode === 'goldfish')}</small>
          </li>
        ))}
      </ul>
      <p className="dim">
        Longer bars mean a better position on average. The computer plays both sides simply, so treat this as
        a guide.
      </p>
    </div>
  );
}

function verdict({ rows: [best], close }: SimResult, suggested?: string): string {
  if (close) return 'These come out about the same, so the order matters less here.';
  if (best.label === suggested) return 'The look-ahead agrees.';
  return `The look-ahead prefers: ${best.label}.`;
}

function describeRow({ dealt, life, lost }: SimRow, isGoldfish: boolean): string {
  const damage = `${dealt.toFixed(1)} damage dealt`;
  if (isGoldfish) return damage; // nobody fights back, so your life doesn't change
  const losses = lost > 0.01 ? `, lost ${Math.round(lost * 100)}%` : '';
  return `${damage}, you end near ${Math.round(life)} life${losses}`;
}
