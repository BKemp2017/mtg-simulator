// Under a hint's answer: what else you could do, and what speaks against it.
import type { Other } from '../../engine/coach/plays.ts';

export function OtherOptions({ others }: { others: Other[] }) {
  if (!others.length) return null;
  return (
    <ul className="others" aria-label="Other options">
      {others.map(({ label, why }) => (
        <li key={label}>
          <b>{label}:</b> {why.replace(/\.$/, '')}.
        </li>
      ))}
    </ul>
  );
}
