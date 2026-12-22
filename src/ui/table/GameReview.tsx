// The review at the end of a game: how it went, and what to try next time.
import type { Check, GameRecord, Moment } from '../../engine/review.ts';
import { habitsToBuild, summarize } from '../../engine/review.ts';
import { useTable } from './TableContext.ts';
import { ME } from './useGame.ts';
import type { CheckedMoment } from './useReview.ts';
import { useReview } from './useReview.ts';

const MOST_TIPS = 3;

interface GameReviewProps {
  record: GameRecord;
  canReplay: (moment: Moment) => boolean;
  replay: (moment: Moment) => void;
}

export function GameReview({ record, canReplay, replay }: GameReviewProps) {
  const { game } = useTable();
  const checked = useReview(record);
  const { turns, damage, missedLands, unspent, worst } = summarize(record, game, ME);
  const waitingFor = checked.filter(({ check }) => check === undefined).length;
  // Tips the look-ahead disagreed with aren't tips. They're good calls you made.
  const tips = checked.filter(({ check }) => check === null || check?.verdict === 'better');
  const goodCalls = checked.filter(({ check }) => check?.verdict === 'yoursWasBetter');
  // A habit only counts the moments that held up.
  const dismissed = checked.filter(({ check }) => check && check.verdict !== 'better');
  const habits = habitsToBuild(
    record.moments.filter((moment) => !dismissed.some((other) => other.moment === moment)),
  );
  return (
    <section className="review" aria-label="Game review">
      <dl>
        <Stat label="turns you took" value={turns} />
        <Stat label="damage you dealt" value={damage} />
        <Stat label="missed land drops" value={missedLands.length} />
        <Stat label="mana left unspent" value={unspent} />
      </dl>
      {worst && (
        <p>
          Your roughest stretch was from turn {worst.from} to turn {worst.to}, when you lost {worst.lost}{' '}
          life.
        </p>
      )}
      <h3>{game.winner === ME ? 'How to win faster' : 'What to try next time'}</h3>
      {waitingFor > 0 && (
        <p className="dim" role="status">
          Replaying your key turns to check them, {waitingFor} to go…
        </p>
      )}
      {tips.length > 0 && (
        <ol>
          {tips.slice(0, MOST_TIPS).map((tip) => (
            <Tip
              key={tip.moment.id}
              tip={tip}
              replay={canReplay(tip.moment) ? () => replay(tip.moment) : undefined}
            />
          ))}
        </ol>
      )}
      {!waitingFor && !tips.length && (
        <p>Nothing stood out. At every key moment, your play did about as well as the coach's.</p>
      )}
      {habits.map((habit) => (
        <p key={habit}>{habit}</p>
      ))}
      {goodCalls.length > 0 && (
        <p>
          <b>Good call:</b> on turn {goodCalls[0].moment.turn}, your play tested better than the coach's idea
          ({goodCalls[0].moment.instead.replace(/\.$/, '')}).
        </p>
      )}
      {tips.some(({ check }) => check) && (
        <p className="dim">
          Each tip was tested by playing both choices many times. The computer plays both sides simply, so
          treat these as a guide.
        </p>
      )}
    </section>
  );
}

const Stat = ({ label, value }: { label: string; value: number }) => (
  <div>
    <dt>{label}</dt>
    <dd>{value}</dd>
  </div>
);

function Tip({ tip: { moment, check }, replay }: { tip: CheckedMoment; replay?: () => void }) {
  const effect = check && describeEffect(check);
  return (
    <li>
      <span>
        <b>Turn {moment.turn}.</b> {moment.happened}
      </span>
      <span>
        <b>Better:</b> {moment.instead} {moment.why}
      </span>
      {effect && <span className="effect">{effect}</span>}
      {replay && (
        <button className="btn" onClick={replay}>
          Go back and try it
        </button>
      )}
    </li>
  );
}

/** Differences smaller than this are too small to mention. */
const NOTICEABLE = { wins: 5, sooner: 0.3, damage: 1, life: 1.5 };

function describeEffect({ wins, sooner, damage, life }: Check): string {
  const effects: string[] = [];
  if (wins >= NOTICEABLE.wins) effects.push(`won within a few turns ${Math.round(wins)}% more often`);
  if (sooner >= NOTICEABLE.sooner)
    effects.push(sooner >= 0.8 ? 'won about a turn sooner' : 'often won a turn sooner');
  if (damage >= NOTICEABLE.damage) effects.push(`dealt ${Math.round(damage)} more damage`);
  if (life >= NOTICEABLE.life) effects.push(`kept you ${Math.round(life)} life higher`);
  return effects.length
    ? `In test games it ${effects.join(' and ')}.`
    : 'In test games it left you with a stronger board.';
}
