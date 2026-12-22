// The button that says whether the game matches the newest official rules, and the window behind it.
import { useEffect, useState } from 'react';
import { getJson } from './cardServer.ts';
import { Dialog } from './Dialog.tsx';

interface Status {
  checkedAgainst: string;
  commanderDate: string;
  /** How many official rules this game relies on. */
  uses: number;
  /** Null if the official page couldn't be reached. */
  latest: string | null;
  changed: { rule: string; now: string | null }[];
  offline?: boolean;
}

const longDate = (date: string) =>
  new Date(`${date}T12:00:00`).toLocaleDateString('en-US', {
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  });

export function RulesStatus() {
  const [status, setStatus] = useState<Status | null>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    getJson<Status>('/api/rules')
      .then(setStatus)
      .catch(() => {}); // the button just stays hidden
  }, []);
  if (!status) return null;
  const outOfDate = status.changed.length > 0;
  const label = outOfDate
    ? 'New rules are out'
    : status.latest
      ? 'Rules up to date'
      : `Rules from ${longDate(status.checkedAgainst)}`;
  return (
    <>
      <button className={`btn rules ${outOfDate ? 'new' : ''}`} onClick={() => setOpen(true)}>
        {label}
      </button>
      {open && <RulesDialog status={status} close={() => setOpen(false)} />}
    </>
  );
}

function RulesDialog({ status, close }: { status: Status; close: () => void }) {
  return (
    <Dialog label="Rules" close={close}>
      <header>
        <h2>Rules</h2>
        <button className="btn quiet" onClick={close}>
          Close
        </button>
      </header>
      <p>
        This version was checked against the official Comprehensive Rules of{' '}
        <b>{longDate(status.checkedAgainst)}</b> and the Commander update of{' '}
        <b>{longDate(status.commanderDate)}</b>.
      </p>
      <NewerRules status={status} />
      <p>
        <b>Updates by itself:</b> card wording, the banned list and the Game Changers list, at least every two
        days when you load a deck.
      </p>
      <p>
        <b>Needs a new version of the game:</b> changes to how the rules work.
      </p>
      <p>
        <a href="https://magic.wizards.com/en/rules" target="_blank" rel="noreferrer">
          Read the official rules
        </a>
      </p>
    </Dialog>
  );
}

function NewerRules({ status }: { status: Status }) {
  const { latest, checkedAgainst, changed, uses, offline } = status;
  if (!latest) return <p>The official rules page couldn't be reached to look for a newer version.</p>;
  if (latest <= checkedAgainst)
    return <p>That's the newest version.{offline ? ' (From the last successful check.)' : ''}</p>;
  if (!changed.length)
    return (
      <p>
        A newer version came out on <b>{longDate(latest)}</b>, but none of the {uses} rules this game relies
        on changed.
      </p>
    );
  return (
    <>
      <p>
        A newer version came out on <b>{longDate(latest)}</b>. {changed.length} of the {uses} rules this game
        relies on changed, so it may not match until it's updated:
      </p>
      <ul>
        {changed.map(({ rule, now }) => (
          <li key={rule}>
            <b>{rule}</b> {now ?? 'This rule was moved or removed.'}
          </li>
        ))}
      </ul>
    </>
  );
}
