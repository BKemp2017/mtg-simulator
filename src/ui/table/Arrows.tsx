// The arrows from attackers to whoever they attack, and from blockers to what they block.
import type { RefObject } from 'react';
import { useEffect, useLayoutEffect, useState } from 'react';
import { permanents } from '../../engine/state.ts';
import type { Game, Target } from '../../engine/types.ts';
import type { Attacks, Blocks } from './useSelection.ts';

type Kind = 'atk' | 'blk';
interface Link {
  from: Target;
  to: Target;
  kind: Kind;
}
interface Arrow {
  path: string;
  kind: Kind;
}

const card = (id: number): Target => ({ kind: 'card', id });

/** Everything declared so far, plus what you're still choosing. */
function combatLinks(game: Game, attacks: Attacks, blocks: Blocks): Link[] {
  const declared = permanents(game).flatMap(({ id, attacking, blocking }): Link[] => [
    ...(attacking ? [{ from: card(id), to: attacking, kind: 'atk' as const }] : []),
    ...(blocking !== null ? [{ from: card(id), to: card(blocking), kind: 'blk' as const }] : []),
  ]);
  const choosing: Link[] = [
    ...Object.entries(attacks).map(([id, to]) => ({ from: card(+id), to, kind: 'atk' as const })),
    ...Object.entries(blocks).map(([id, to]) => ({ from: card(+id), to: card(to), kind: 'blk' as const })),
  ];
  return [...declared, ...choosing];
}

function centerOf(table: HTMLElement, { kind, id }: Target) {
  const selector = kind === 'player' ? `[data-pl="${id}"]` : `[data-ids~="c${id}"]`;
  const box = table.querySelector(selector)?.getBoundingClientRect();
  return box && { x: box.left + box.width / 2, y: box.top + box.height / 2 };
}

/** A gentle curve, so arrows between the same rows don't sit on top of each other. */
function drawArrow(table: HTMLElement, { from, to, kind }: Link): Arrow | null {
  const start = centerOf(table, from);
  const end = centerOf(table, to);
  if (!start || !end) return null;
  const bend = (end.x - start.x) * 0.15;
  const middle = { x: (start.x + end.x) / 2 - bend, y: (start.y + end.y) / 2 };
  const point = ({ x, y }: { x: number; y: number }) => `${Math.trunc(x)} ${Math.trunc(y)}`;
  return { path: `M${point(start)} Q${point(middle)} ${point(end)}`, kind };
}

interface ArrowsProps {
  table: RefObject<HTMLElement | null>;
  game: Game;
  tick: number;
  attacks: Attacks;
  blocks: Blocks;
}

export function Arrows({ table, game, tick, attacks, blocks }: ArrowsProps) {
  const [arrows, setArrows] = useState<Arrow[]>([]);
  const [resizes, setResizes] = useState(0);
  useEffect(() => {
    const onResize = () => setResizes((count) => count + 1);
    addEventListener('resize', onResize);
    // Rows of cards can scroll on a phone.
    addEventListener('scroll', onResize, true);
    return () => {
      removeEventListener('resize', onResize);
      removeEventListener('scroll', onResize, true);
    };
  }, []);
  // Measured after the cards are in place, so the arrows meet them.
  useLayoutEffect(() => {
    if (!table.current) return;
    const byPath = new Map<string, Arrow>();
    for (const link of combatLinks(game, attacks, blocks)) {
      const arrow = drawArrow(table.current, link);
      if (arrow) byPath.set(arrow.path, arrow);
    }
    const next = [...byPath.values()];
    setArrows((now) => (JSON.stringify(now) === JSON.stringify(next) ? now : next));
  }, [tick, attacks, blocks, resizes]);

  return (
    <svg className="arrows" aria-hidden="true">
      <defs>
        {(['atk', 'blk'] as const).map((kind) => (
          <marker
            key={kind}
            id={`h-${kind}`}
            viewBox="0 0 8 8"
            refX="6"
            refY="4"
            markerWidth="4"
            markerHeight="4"
            orient="auto"
          >
            <path d="M0 0L8 4L0 8z" className={kind} />
          </marker>
        ))}
      </defs>
      {arrows.map(({ path, kind }) => (
        <path key={path} d={path} className={`ln ${kind}`} markerEnd={`url(#h-${kind})`} />
      ))}
    </svg>
  );
}
