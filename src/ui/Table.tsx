import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { CardInst, Game, Player, Target, TokenSpec } from '../engine/types.ts';
import { allRaw, getDef } from '../engine/cards.ts';
import type { Manual, Why } from '../engine/game.ts';
import {
  abilitiesOf,
  activate,
  answer,
  canActivate,
  canCast,
  canPlayLand,
  cast,
  costOf,
  declareAttack,
  declareBlocks,
  manual,
  newGame,
  next,
  playLand,
  tapMana,
  waiting,
} from '../engine/game.ts';
import { needsThought, smartAct } from '../engine/sim.ts';
import { usePhone } from './phone.ts';
import { clearGame, saveGame } from './resume.ts';
import { COACHING, getCoaching, getPref, setPref } from './prefs.ts';
import type { Coaching } from './prefs.ts';
import { abilityColors, manaAvailable, planMana } from '../engine/mana.ts';
import {
  canAttack,
  canBlock,
  cloneGame,
  defenderPlayer,
  faceOf,
  manaOn,
  isType,
  nameOf,
  opps,
  permanents,
  sameTarget,
  stats,
} from '../engine/state.ts';
import type { SimResult } from '../engine/sim.ts';
import { hintFor, keywordsIn, PHASES, rightNow } from '../engine/teach.ts';
import { CardImage, Pips } from './Card.tsx';
import type { Setup } from './Home.tsx';
import { useFx } from './fx.ts';
import type { Fx } from './fx.ts';
import { TOKEN_TEXT } from '../engine/parse.ts';

type Menu = { x: number; y: number; id?: number; p?: number };
type Zoom = { def: string; face: number; id?: number; left: boolean };
const SPEEDS = { slow: 1500, normal: 750, fast: 180 } as const;
const COLOR_NAME: Record<string, string> = {
  W: 'white',
  U: 'blue',
  B: 'black',
  R: 'red',
  G: 'green',
  C: 'colorless',
};

export function Table({
  setup,
  saved,
  onTitle,
  onExit,
  onAgain,
}: {
  setup: Setup;
  saved?: Game;
  onTitle: () => void;
  onExit: () => void;
  onAgain: () => void;
}) {
  const [g0] = useState(() => saved ?? newGame(setup));
  const phone = usePhone();
  const [panel, setPanel] = useState(false);
  const game = useRef<Game>(g0);
  const g = game.current;
  const [tick, setTick] = useState(0);
  const history = useRef<Game[]>([]);
  const me = 0;
  const P = g.players[me];
  const [menu, setMenu] = useState<Menu | null>(null);
  const [zoom, setZoom] = useState<Zoom | null>(null);
  const [toast, setToast] = useState('');
  const [picked, setPicked] = useState<Target[]>([]);
  const [atk, setAtk] = useState<Record<number, Target>>({});
  const [aim, setAim] = useState<Target | null>(null);
  const [blk, setBlk] = useState<Record<number, number>>({});
  const [holding, setHolding] = useState<number | null>(null);
  const [level, setLevel] = useState(0);
  const [coach, setCoach] = useState<Coaching>(getCoaching);
  const top = coach === 'nudge' ? 1 : 2;
  const [sim, setSim] = useState<{ r: SimResult | null; done: boolean } | null>(null);
  const worker = useRef<Worker | null>(null);
  const [speed, setSpeed] = useState<keyof typeof SPEEDS>(() =>
    getPref('speed', ['slow', 'normal', 'fast'] as const, 'normal'),
  );
  const [view, setView] = useState<{ p: number; z: 'graveyard' | 'exile' | 'library' } | null>(null);
  const [xAsk, setXAsk] = useState<{ id: number; face: number; i?: number; max: number } | null>(null);
  const [tokenFor, setTokenFor] = useState<number | null>(null);
  const [peek, setPeek] = useState(false);
  const w = waiting(g);
  const mine = w?.player === me;
  const q = mine && w?.kind === 'prompt' ? g.pending : null;
  const canUndo = history.current.length > 0;

  const stopSim = () => {
    worker.current?.terminate();
    worker.current = null;
  };
  const fresh = () => {
    stopSim();
    setSim(null);
    setLevel(0);
    setPicked([]);
    setAtk({});
    setBlk({});
    setHolding(null);
    setMenu(null);
    setPeek(false);
    setXAsk(null);
    setZoom(null);
    setTick((t) => t + 1);
  };
  const act = useCallback((fn: (g: Game) => Why | void) => {
    const before = cloneGame(game.current);
    const r = fn(game.current);
    if (r && !r.ok) {
      setToast(r.why);
      setMenu(null);
      return;
    }
    history.current.push(before);
    if (history.current.length > 60) history.current.shift();
    setToast('');
    setPanel(false);
    fresh();
  }, []);
  const still = useRef(false);
  const fx = useFx(g, tick, still);
  const undo = () => {
    const b = history.current.pop();
    if (b) {
      still.current = true;
      game.current = b;
      setToast('');
      fresh();
    }
  };
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(''), 5000);
    return () => clearTimeout(t);
  }, [toast]);
  useEffect(() => stopSim, []);
  // Everyone except you is played by the computer, one decision at a time.
  const thinker = useRef<Worker | null>(null);
  const known = useRef(0);
  useEffect(
    () => () => {
      thinker.current?.terminate();
      thinker.current = null;
      known.current = 0;
    },
    [],
  );
  useEffect(() => {
    const x = waiting(game.current);
    if (!x || game.current.players[x.player].seat === 'human') return;
    let live = true;
    const now = game.current;
    const done = (a?: Parameters<typeof smartAct>[1]) => {
      if (!live) return;
      smartAct(now, a ?? null);
      fresh();
    };
    const t = setTimeout(
      () => {
        if (!needsThought(now)) return done();
        // Hard opponents think in the background, so the table never freezes.
        thinker.current ??= new Worker(new URL('./sim.worker.ts', import.meta.url), { type: 'module' });
        const wk = thinker.current;
        const raws = allRaw();
        wk.onmessage = (e) => {
          if (e.data.think === tick) done(e.data.action);
        };
        wk.onerror = () => done();
        wk.postMessage({ think: tick, raws: raws.slice(known.current), game: { ...now, log: [] } });
        known.current = raws.length;
      },
      now.phase === 'setup' ? 0 : SPEEDS[speed],
    );
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [tick, speed]);
  useEffect(() => {
    if (game.current.over) clearGame();
    else if (mine || g.turn === 0) saveGame(setup, game.current);
  }, [tick]);
  useEffect(() => {
    if (!phone || !navigator.wakeLock) return;
    let lock: WakeLockSentinel | null = null;
    const on = () => {
      if (document.visibilityState === 'visible')
        navigator.wakeLock
          .request('screen')
          .then((l) => {
            lock = l;
          })
          .catch(() => {});
    };
    on();
    document.addEventListener('visibilitychange', on);
    return () => {
      document.removeEventListener('visibilitychange', on);
      void lock?.release();
    };
  }, [phone]);

  const foes = g.players.filter((p) => p.id !== me);
  const living = opps(g, me);
  const aimAt: Target =
    aim &&
    (aim.t === 'player' ? living.some((p) => p.id === aim.id) : g.cards[aim.id]?.zone === 'battlefield')
      ? aim
      : { t: 'player', id: living[0]?.id ?? 1 };
  const aimTo = (t: Target) => {
    setAim(t);
    setAtk(Object.fromEntries(Object.keys(atk).map((k) => [k, t])));
  };
  const hint = useMemo(() => (level ? hintFor(g, me) : null), [level, tick]);
  const now = rightNow(g, me);
  const opts = q?.options ?? [];
  const onTable =
    q?.kind === 'target' && opts.every((o) => o.t !== 'card' || g.cards[o.id].zone === 'battlefield');
  const isOpt = (t: Target) => onTable && opts.some((o) => sameTarget(o, t));
  const submit = (ts: Target[]) => act((s) => answer(s, { targets: ts }));
  const toggle = (t: Target) => {
    if (!q) return;
    if (q.max === 1) {
      if (onTable) return submit([t]);
      return setPicked(picked.some((p) => sameTarget(p, t)) ? [] : [t]);
    }
    setPicked(
      picked.some((p) => sameTarget(p, t))
        ? picked.filter((p) => !sameTarget(p, t))
        : picked.length < q.max
          ? [...picked, t]
          : picked,
    );
  };

  // ---- acting on a card ----
  const maxX = (id: number, face: number, cost?: string[]) => {
    const c = cost ?? costOf(g, me, g.cards[id], face);
    let x = 0;
    while (x < 50 && planMana(g, me, c, x + 1)) x++;
    return x;
  };
  const play = (id: number, face = 0) => {
    const F = getDef(g.cards[id].def).faces[face];
    if (F.types.includes('Land')) return act((s) => playLand(s, me, id, face));
    const ok = canCast(g, me, id, face);
    if (!ok.ok) {
      setToast(ok.why);
      setMenu(null);
      return;
    }
    if (F.cost.includes('X')) {
      setMenu(null);
      setXAsk({ id, face, max: maxX(id, face) });
      return;
    }
    act((s) => cast(s, me, id, { face }));
  };
  const use = (id: number, i: number) => {
    const a = faceOf(g.cards[id]).script.activated[i];
    if (a.cost.mana.includes('X')) {
      setMenu(null);
      setXAsk({ id, face: 0, i, max: maxX(id, 0, a.cost.mana) });
      return;
    }
    act((s) => activate(s, me, id, i));
  };
  const click = (id: number, e: React.MouseEvent) => {
    const c = g.cards[id];
    const t: Target = { t: 'card', id };
    if (isOpt(t)) return toggle(t);
    if (
      mine &&
      w!.kind === 'attack' &&
      c.ctrl !== me &&
      c.zone === 'battlefield' &&
      isType(c, 'Planeswalker') &&
      !g.players[c.ctrl].lost
    )
      return aimTo(t);
    if (mine && w!.kind === 'attack' && c.ctrl === me) {
      if (atk[id]) {
        const { [id]: _, ...r } = atk;
        return setAtk(r);
      }
      if (canAttack(g, c)) return setAtk({ ...atk, [id]: aimAt });
      if (isType(c, 'Creature')) {
        setToast(
          c.tapped
            ? `${nameOf(g, id)} is tapped.`
            : c.sick
              ? `${nameOf(g, id)} just arrived. Creatures can't attack until your next turn unless they have haste.`
              : `${nameOf(g, id)} can't attack.`,
        );
        return;
      }
    }
    if (mine && w!.kind === 'block') {
      if (c.ctrl === me && isType(c, 'Creature')) {
        if (blk[id] !== undefined) {
          const { [id]: _, ...r } = blk;
          return setBlk(r);
        }
        if (c.tapped) return setToast(`${nameOf(g, id)} is tapped, so it can't block.`);
        return setHolding(holding === id ? null : id);
      }
      if (c.attacking && holding !== null) {
        if (!canBlock(g, g.cards[holding], c))
          return setToast(`${nameOf(g, holding)} can't block ${nameOf(g, id)}.`);
        setBlk({ ...blk, [holding]: id });
        return setHolding(null);
      }
    }
    if (phone) return setMenu({ id, x: 0, y: 0 });
    if (
      (c.zone === 'hand' || c.zone === 'command') &&
      c.owner === me &&
      getDef(c.def).layout !== 'modal_dfc' &&
      !(c.zone === 'hand' && abilitiesOf(g, c).length)
    )
      return play(id);
    setMenu({ id, x: e.clientX, y: e.clientY });
  };
  const context = (id: number, e: React.MouseEvent) => {
    e.preventDefault();
    setMenu({ id, x: e.clientX, y: e.clientY });
  };
  const over = (id: number, e: React.MouseEvent) => {
    if (phone) return;
    const c = g.cards[id];
    setZoom({ def: c.def, face: c.face, id, left: e.clientX > innerWidth * 0.55 });
  };
  const endTurn = () =>
    act((s) => {
      for (let i = 0; i < 8; i++) {
        const x = waiting(s);
        if (!x || x.player !== me || s.active !== me || x.kind === 'prompt' || x.kind === 'block') break;
        if (x.kind === 'attack') declareAttack(s, []);
        else next(s);
      }
    });

  const primary: { label: string; go: () => void; tone?: string } | null = !mine
    ? null
    : w!.kind === 'main'
      ? g.phase === 'main1'
        ? { label: 'Go to combat', go: () => act(next) }
        : { label: 'End turn', go: () => act(next) }
      : w!.kind === 'attack'
        ? {
            label: Object.keys(atk).length ? `Attack with ${Object.keys(atk).length}` : 'Skip attack',
            tone: Object.keys(atk).length ? 'red' : '',
            go: () =>
              act((s) =>
                declareAttack(
                  s,
                  Object.entries(atk).map(([id, def]) => ({ id: +id, def })),
                ),
              ),
          }
        : w!.kind === 'block'
          ? {
              label: Object.keys(blk).length ? 'Confirm blocks' : 'No blocks',
              go: () =>
                act((s) =>
                  declareBlocks(
                    s,
                    me,
                    Object.entries(blk).map(([b, a]) => ({ blocker: +b, attacker: a })),
                  ),
                ),
            }
          : q?.kind === 'respond'
            ? { label: 'Let it happen', go: () => act((s) => answer(s, {})) }
            : q?.kind === 'manual'
              ? { label: 'Done', go: () => act((s) => answer(s, {})) }
              : onTable && q && (q.max > 1 || q.min === 0) && opts.length > 0
                ? {
                    label: picked.length ? `Choose ${picked.length}` : 'Choose none',
                    go: () =>
                      picked.length >= q.min ? submit(picked) : setToast(`Choose at least ${q.min}.`),
                  }
                : null;

  const runSim = () => {
    stopSim();
    setLevel(3);
    setSim({ r: null, done: false });
    const wk = new Worker(new URL('./sim.worker.ts', import.meta.url), { type: 'module' });
    worker.current = wk;
    wk.onmessage = (e) => {
      setSim({ r: e.data.result, done: e.data.done });
      if (e.data.done) stopSim();
    };
    wk.onerror = () => {
      setSim(null);
      setToast("The look-ahead didn't run. Try again.");
      stopSim();
    };
    const copy = cloneGame(g);
    copy.log = [];
    wk.postMessage({ raws: allRaw(), game: copy, me, turns: g.mode === 'pod' ? 2 : 3, games: 60 });
  };
  const hintClick = () => {
    if (!mine || coach === 'off') return;
    setLevel(Math.min(top, level + 1));
  };
  const keys = useRef<(e: KeyboardEvent) => void>(() => {});
  keys.current = (e) => {
    if ((e.target as HTMLElement).closest('input,textarea,select')) return;
    if (e.key === 'Escape') {
      setMenu(null);
      setView(null);
      setHolding(null);
      setXAsk(null);
      setTokenFor(null);
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      undo();
    } else if (e.key === ' ' && primary && !(e.target as HTMLElement).closest('button')) {
      e.preventDefault();
      primary.go();
    } else if (e.key.toLowerCase() === 'h' && !e.ctrlKey && !e.metaKey) hintClick();
  };
  useEffect(() => {
    const f = (e: KeyboardEvent) => keys.current(e);
    addEventListener('keydown', f);
    return () => removeEventListener('keydown', f);
  }, []);

  // ---- arrows ----
  const root = useRef<HTMLDivElement>(null);
  const [arrows, setArrows] = useState<{ d: string; k: string }[]>([]);
  const [size, setSize] = useState(0);
  useEffect(() => {
    const f = () => setSize((s) => s + 1);
    addEventListener('resize', f);
    return () => removeEventListener('resize', f);
  }, []);
  useLayoutEffect(() => {
    const R = root.current;
    if (!R) return;
    const list: [Target, Target, string][] = [];
    for (const c of permanents(g)) {
      if (c.attacking) list.push([{ t: 'card', id: c.id }, c.attacking, 'atk']);
      if (c.blocking !== null) list.push([{ t: 'card', id: c.id }, { t: 'card', id: c.blocking }, 'blk']);
    }
    for (const [id, d] of Object.entries(atk)) list.push([{ t: 'card', id: +id }, d, 'atk']);
    for (const [b, a] of Object.entries(blk)) list.push([{ t: 'card', id: +b }, { t: 'card', id: a }, 'blk']);
    const box = (t: Target) => {
      const el = R.querySelector(t.t === 'player' ? `[data-pl="${t.id}"]` : `[data-ids~="c${t.id}"]`);
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    };
    const out = new Map<string, string>();
    for (const [a, b, k] of list) {
      const s = box(a),
        t = box(b);
      if (!s || !t) continue;
      const my = (s.y + t.y) / 2,
        bend = (t.x - s.x) * 0.15;
      out.set(`M${s.x | 0} ${s.y | 0} Q${((s.x + t.x) / 2 - bend) | 0} ${my | 0} ${t.x | 0} ${t.y | 0}`, k);
    }
    const next = [...out].map(([d, k]) => ({ d, k }));
    setArrows((o) => (JSON.stringify(o) === JSON.stringify(next) ? o : next));
  }, [tick, atk, blk, size]);

  const hand0 = (a: Manual) => act((s) => manual(s, a));
  const big = (id: number) => {
    const c = g.cards[id];
    setZoom({ def: c.def, face: c.face, id, left: true });
  };
  const cardProps = {
    aim: mine && w!.kind === 'attack' && aimAt.t === 'card' ? aimAt.id : -1,
    g,
    me,
    fx,
    phone,
    byHand: hand0,
    tokens: setTokenFor,
    click,
    context,
    over,
    out: () => setZoom(null),
    glow: new Set(level >= 2 && hint ? hint.ids : []),
    isOpt,
    picked,
    atk,
    blk,
    holding,
  };
  const last = g.log.findLast((l) => l.card !== undefined && l.p !== me) ?? null;
  const lesson = g.log.findLast((l) => l.teach);
  const showing = PHASES.findIndex((x) => x.phases.includes(g.phase));
  const outline = (id: number) => coach !== 'off' && playable(id);
  const playable = (id: number) =>
    canPlayLand(g, me, id).ok ||
    canCast(g, me, id).ok ||
    (getDef(g.cards[id].def).layout === 'modal_dfc' &&
      (canPlayLand(g, me, id, 1).ok || canCast(g, me, id, 1).ok));

  const promptBox = q &&
    (onTable || q.kind === 'respond' || q.kind === 'manual' || q.kind === 'yesno' || q.kind === 'mode') && (
      <div className="prompt" role="status">
        <div>
          {q.source !== undefined && (
            <span
              className="mini"
              onMouseEnter={(e) => over(q.source!, e)}
              onMouseLeave={() => setZoom(null)}
            >
              <CardImage def={g.cards[q.source].def} face={g.cards[q.source].face} />
            </span>
          )}
          <div>
            <b>{q.title}</b>
            {q.text && <p>{q.text}</p>}
            {q.kind === 'respond' && (
              <p className="dim">
                {coach === 'off'
                  ? 'Click an instant or flash card in your hand to use it now.'
                  : 'Click an outlined card in your hand to use it now.'}
              </p>
            )}
            {q.kind === 'manual' && (
              <p className="dim">
                {phone
                  ? 'Tap a card, or a player’s “More”, to make the changes.'
                  : "Right-click a card, or open a player's menu, to make the changes."}
              </p>
            )}
          </div>
        </div>
        {q.kind === 'yesno' && (
          <div className="rowbtns">
            <button className="btn go" onClick={() => act((s) => answer(s, { yes: true }))}>
              Yes
            </button>
            <button className="btn" onClick={() => act((s) => answer(s, { yes: false }))}>
              No
            </button>
          </div>
        )}
        {q.kind === 'mode' && (
          <div className="modes">
            {q.modes!.map((m, i) => (
              <button key={i} className="btn" onClick={() => act((s) => answer(s, { mode: i }))}>
                {m}
              </button>
            ))}
          </div>
        )}
      </div>
    );
  const hintArea = mine && !g.over && coach !== 'off';

  return (
    <div
      className={`table ${g.mode} ${phone ? 'phone' : ''}`}
      ref={root}
      data-turn={g.active === me ? 'me' : 'them'}
      onClick={() => menu && setMenu(null)}
    >
      <section className={`foes n${foes.length}`}>
        {foes.map((p) => (
          <Seat
            key={p.id}
            p={p}
            {...cardProps}
            aimed={mine && w!.kind === 'attack' && aimAt.t === 'player' && aimAt.id === p.id && !p.lost}
            onHead={() => {
              const t: Target = { t: 'player', id: p.id };
              if (isOpt(t)) toggle(t);
              else if (mine && w!.kind === 'attack' && !p.lost) aimTo(t);
            }}
            onMenu={(e) => {
              e.stopPropagation();
              setMenu({ p: p.id, x: e.clientX, y: e.clientY });
            }}
            view={(z) => setView({ p: p.id, z })}
          />
        ))}
      </section>

      <section className="mid">
        <ol className="track">
          {PHASES.map((x, i) => (
            <li key={x.id} className={i === showing ? 'on' : ''} title={x.help}>
              {x.label}
            </li>
          ))}
        </ol>
        <div className="ticker" aria-live="polite">
          {g.stack.length > 0 ? (
            <>
              <b>Waiting to happen</b>
              {g.stack
                .slice(-3)
                .reverse()
                .map((s) => (
                  <span
                    key={s.id}
                    className="mini"
                    onMouseEnter={(e) => over(s.card, e)}
                    onMouseLeave={() => setZoom(null)}
                  >
                    <CardImage def={g.cards[s.card].def} face={s.face} />
                  </span>
                ))}
              <span className="tt">{nameOf(g, g.stack.at(-1)!.card)}</span>
            </>
          ) : (
            last && (
              <>
                <span
                  className="mini"
                  onMouseEnter={(e) => over(last.card!, e)}
                  onMouseLeave={() => setZoom(null)}
                >
                  <CardImage def={g.cards[last.card!].def} />
                </span>
                <span className="tt">
                  <b>{g.players[last.p].name}</b> {last.text}
                </span>
              </>
            )
          )}
        </div>
        <div className="acts">
          {phone && (
            <>
              <button className="btn quiet" disabled={!canUndo} onClick={undo}>
                Undo
              </button>
              {hintArea && (
                <button
                  className="btn hintb"
                  onClick={() => {
                    setPanel(true);
                    if (!level) hintClick();
                  }}
                >
                  Hint
                </button>
              )}
              <button className="btn" onClick={() => setPanel(!panel)}>
                {panel ? 'Close' : 'Log'}
              </button>
            </>
          )}
          {mine && w!.kind === 'attack' && (
            <button
              className="btn"
              onClick={() =>
                setAtk(
                  Object.fromEntries(
                    P.battlefield.filter((id) => canAttack(g, g.cards[id])).map((id) => [id, aimAt]),
                  ),
                )
              }
            >
              Select all
            </button>
          )}
          {mine && w!.kind === 'main' && g.phase === 'main1' && !panel && (
            <button className="btn" onClick={endTurn}>
              End turn
            </button>
          )}
          {primary ? (
            <button className={`btn go ${primary.tone ?? ''}`} onClick={primary.go}>
              {primary.label}
            </button>
          ) : (
            <span className="dim">
              {g.over
                ? ''
                : mine
                  ? phone
                    ? 'Your choice'
                    : 'Choose in the panel on the right'
                  : `${g.players[w?.player ?? g.active].name} is thinking…`}
            </span>
          )}
        </div>
      </section>

      <Seat
        p={P}
        {...cardProps}
        mineSeat
        onHead={() => {
          const t: Target = { t: 'player', id: me };
          if (isOpt(t)) toggle(t);
        }}
        onMenu={(e) => {
          e.stopPropagation();
          setMenu({ p: me, x: e.clientX, y: e.clientY });
        }}
        view={(z) => setView({ p: me, z })}
        drop={(id) => play(id)}
        canPlay={outline}
      />
      <section className="hand" style={{ '--n': P.hand.length } as React.CSSProperties}>
        {phone &&
          P.command.length > 0 &&
          !P.lost &&
          P.command.map((id) => (
            <button
              key={id}
              data-ids={`c${id}`}
              className={`hc cmdh ${outline(id) ? 'can' : ''} ${cardProps.glow.has(id) ? 'hint' : ''}`}
              onClick={(e) => {
                e.stopPropagation();
                click(id, e);
              }}
              aria-label={`Commander: ${nameOf(g, id)}`}
            >
              <CardImage def={g.cards[id].def} />
              <em>Commander{(P.cast[id] ?? 0) > 0 ? ` +${2 * P.cast[id]}` : ''}</em>
            </button>
          ))}
        {P.hand.map((id) => {
          const c = g.cards[id];
          return (
            <button
              key={id}
              data-ids={`c${id}`}
              style={{ '--i': fx.arrive.get(id)?.i ?? 0 } as React.CSSProperties}
              className={`hc ${outline(id) ? 'can' : ''} ${cardProps.glow.has(id) ? 'hint' : ''} ${fx.arrive.has(id) ? 'drawn' : ''}`}
              draggable={!phone}
              onDragStart={(e) => {
                e.dataTransfer.setData('text/plain', String(id));
                setZoom(null);
              }}
              onClick={(e) => {
                e.stopPropagation();
                click(id, e);
              }}
              onContextMenu={(e) => context(id, e)}
              onMouseEnter={(e) => over(id, e)}
              onMouseLeave={() => setZoom(null)}
              onFocus={() => {}}
              aria-label={`${nameOf(g, id)}${playable(id) ? ', playable' : ''}`}
            >
              <CardImage def={c.def} />
            </button>
          );
        })}
        {!P.hand.length && <p className="dim">Your hand is empty.</p>}
      </section>

      {phone && promptBox && !panel && (
        <div className={`pbar ${q!.kind === 'respond' ? 'topbar' : ''}`}>{promptBox}</div>
      )}
      {phone && panel && <div className="scrim" onClick={() => setPanel(false)} />}
      <aside className={`side ${panel ? 'open' : ''}`}>
        <header>
          <button className="btn quiet" onClick={onTitle} title="Your game is saved">
            Menu
          </button>
          <span className="dim">Turn {g.turn}</span>
          <button className="btn" disabled={!canUndo} onClick={undo}>
            Undo
          </button>
        </header>
        <section className="coach">
          {promptBox && !phone ? (
            promptBox
          ) : (
            <>
              <h2>{now.title}</h2>
              {coach === 'full' && now.text && <p>{now.text}</p>}
            </>
          )}
          {mine && !g.over && coach !== 'off' && (
            <>
              <div className="rowbtns">
                <button className="btn hintb" onClick={hintClick} disabled={level >= top}>
                  {level === 0 ? 'Hint' : level < top ? 'Show me the play' : 'Hint shown'}
                </button>
                {level >= 2 && hint?.canSim && !sim && (
                  <button className="btn" onClick={runSim}>
                    Test it
                  </button>
                )}
              </div>
              {hint && (
                <div className="hintbox">
                  <p>
                    {level === 1 ? (
                      hint.nudge
                    ) : (
                      <>
                        <b>{hint.answer}</b> {hint.why}
                      </>
                    )}
                  </p>
                </div>
              )}
              {sim && <Sim r={sim.r} done={sim.done} pick={hint?.answer.replace(/\.$/, '')} mode={g.mode} />}
            </>
          )}
          {coach === 'full' && lesson && g.turn - lesson.turn <= 1 && (
            <p className="lesson">{lesson.teach}</p>
          )}
        </section>
        <Log g={g} over={over} out={() => setZoom(null)} />
        <footer>
          <label>
            Coaching
            <select
              value={coach}
              onChange={(e) => {
                setCoach(e.target.value as Coaching);
                setPref('coaching', e.target.value);
                setLevel(0);
                setSim(null);
                stopSim();
              }}
            >
              {COACHING.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Opponent speed
            <select
              value={speed}
              onChange={(e) => {
                setSpeed(e.target.value as 'slow');
                setPref('speed', e.target.value);
              }}
            >
              <option value="slow">Slow</option>
              <option value="normal">Normal</option>
              <option value="fast">Fast</option>
            </select>
          </label>
        </footer>
      </aside>

      {phone && (
        <div className="sideways">
          <h2>Turn your phone sideways</h2>
          <p className="dim">The table needs the wide view.</p>
        </div>
      )}
      <svg className="arrows" aria-hidden="true">
        <defs>
          {['atk', 'blk'].map((k) => (
            <marker
              key={k}
              id={`h-${k}`}
              viewBox="0 0 8 8"
              refX="6"
              refY="4"
              markerWidth="4"
              markerHeight="4"
              orient="auto"
            >
              <path d="M0 0L8 4L0 8z" className={k} />
            </marker>
          ))}
        </defs>
        {arrows.map((a) => (
          <path key={a.d} d={a.d} className={`ln ${a.k}`} markerEnd={`url(#h-${a.k})`} />
        ))}
      </svg>
      {toast && (
        <div className="toast" role="alert">
          {toast}
        </div>
      )}
      {zoom && !menu && <ZoomCard z={zoom} g={g} close={phone ? () => setZoom(null) : undefined} />}
      {phone && menu && <div className="scrim" onClick={() => setMenu(null)} />}
      {menu && (
        <Popup
          phone={phone}
          m={menu}
          g={g}
          me={me}
          play={play}
          use={use}
          act={act}
          token={(p) => {
            setMenu(null);
            setTokenFor(p);
          }}
        />
      )}
      {q &&
        !onTable &&
        ['mulligan', 'bottom', 'cards', 'scry', 'target'].includes(q.kind) &&
        (peek ? (
          <button className="btn go peekb" onClick={() => setPeek(false)}>
            Back to your choice
          </button>
        ) : (
          <div className="modal soft">
            <div className="sheet wide" role="dialog" aria-label={q.title}>
              <header>
                <div>
                  <h2>{q.title}</h2>
                  {q.text && <p>{q.text}</p>}
                </div>
                <button className="btn quiet" onClick={() => setPeek(true)}>
                  Look at the table
                </button>
              </header>
              <div className={`grid pick ${q.kind === 'mulligan' ? 'mull' : ''}`}>
                {opts.map((o) => (
                  <button
                    key={o.id}
                    className={`cardbtn ${picked.some((p) => sameTarget(p, o)) ? 'sel' : ''} ${cardProps.glow.has(o.id) ? 'hint' : ''}`}
                    disabled={q.kind === 'mulligan' && !phone}
                    aria-pressed={picked.some((p) => sameTarget(p, o))}
                    onClick={() => (q.kind === 'mulligan' ? big(o.id) : toggle(o))}
                    onContextMenu={(e) => {
                      if (phone && o.t === 'card') {
                        e.preventDefault();
                        big(o.id);
                      }
                    }}
                  >
                    {o.t === 'card' ? (
                      <CardImage def={g.cards[o.id].def} />
                    ) : (
                      <span className="plopt">{g.players[o.id]?.name}</span>
                    )}
                    {o.t === 'card' && g.cards[o.id].zone === 'graveyard' && (
                      <small>{g.players[g.cards[o.id].owner].name}</small>
                    )}
                  </button>
                ))}
              </div>
              <div className="rowbtns">
                {q.kind === 'mulligan' ? (
                  <>
                    <button className="btn go" onClick={() => act((s) => answer(s, { yes: true }))}>
                      Keep
                    </button>
                    <button className="btn" onClick={() => act((s) => answer(s, { yes: false }))}>
                      Mulligan
                    </button>
                  </>
                ) : (
                  <button className="btn go" disabled={picked.length < q.min} onClick={() => submit(picked)}>
                    {picked.length
                      ? q.kind === 'scry'
                        ? `Send ${picked.length} away`
                        : `Confirm ${picked.length}`
                      : q.min
                        ? `Choose ${q.min}`
                        : q.kind === 'scry'
                          ? 'Keep all on top'
                          : 'Choose none'}
                  </button>
                )}
                {hint ? (
                  <span className="inhint">{level === 1 ? hint.nudge : `${hint.answer} ${hint.why}`}</span>
                ) : null}
                {coach !== 'off' && level < top && (
                  <button className="btn hintb" onClick={hintClick}>
                    {level ? 'Show me' : 'Hint'}
                  </button>
                )}
              </div>
            </div>
          </div>
        ))}
      {view && (
        <div className="modal" onClick={() => setView(null)}>
          <div className="sheet wide" role="dialog" aria-label={view.z} onClick={(e) => e.stopPropagation()}>
            <header>
              <div>
                <h2>
                  {g.players[view.p].name}: {view.z}
                </h2>
                {view.z === 'library' && (
                  <p className="dim">
                    Sorted by name, so this doesn't show what you'll draw. Click a card to move it.
                  </p>
                )}
              </div>
              <div className="rowbtns">
                {view.z === 'library' && view.p === me && (
                  <button
                    className="btn go"
                    onClick={() => {
                      setView(null);
                      act((s) => manual(s, { m: 'shuffle', p: me }));
                    }}
                  >
                    Shuffle and close
                  </button>
                )}
                <button className="btn quiet" onClick={() => setView(null)}>
                  Close
                </button>
              </div>
            </header>
            <div className="grid pick">
              {[...g.players[view.p][view.z]]
                .sort((a, b) => (view.z === 'library' ? nameOf(g, a).localeCompare(nameOf(g, b)) : 0))
                .map((id) => (
                  <button
                    key={id}
                    className="cardbtn"
                    onClick={(e) => {
                      e.stopPropagation();
                      setView(null);
                      setMenu({ id, x: e.clientX, y: e.clientY });
                    }}
                  >
                    <CardImage def={g.cards[id].def} />
                  </button>
                ))}
            </div>
            {!g.players[view.p][view.z].length && <p className="dim">Empty.</p>}
          </div>
        </div>
      )}
      {xAsk && (
        <XBox
          a={xAsk}
          name={nameOf(g, xAsk.id)}
          close={() => setXAsk(null)}
          go={(x) =>
            act((s) =>
              xAsk.i !== undefined
                ? activate(s, me, xAsk.id, xAsk.i, x)
                : cast(s, me, xAsk.id, { face: xAsk.face, x }),
            )
          }
        />
      )}
      {tokenFor !== null && (
        <TokenBox
          close={() => setTokenFor(null)}
          go={(tok, n) => {
            act((s) => manual(s, { m: 'token', p: tokenFor, tok, n }));
            setTokenFor(null);
          }}
        />
      )}
      {g.over && (
        <div className="modal soft">
          <div className="sheet end" role="dialog" aria-label="Game over">
            <h2>
              {g.winner === me ? 'You win' : g.winner === null ? 'Draw' : `${g.players[g.winner].name} wins`}
            </h2>
            <p>
              {g.winner === me
                ? `It took ${g.turn} turns and ${P.dealt} damage.`
                : P.why
                  ? `You're out: ${P.why}.`
                  : ''}
            </p>
            <ul>
              {g.players
                .filter((p) => p.id !== me && p.why)
                .map((p) => (
                  <li key={p.id}>
                    {p.name}: {p.why}
                  </li>
                ))}
            </ul>
            <div className="rowbtns">
              <button className="btn go" onClick={onAgain}>
                Play again
              </button>
              <button className="btn" onClick={undo} disabled={!canUndo}>
                Undo and try another line
              </button>
              <button className="btn quiet" onClick={onExit}>
                New game
              </button>
              <button className="btn quiet" onClick={onTitle}>
                Main menu
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ---------- seats and rows ----------
interface CP {
  aim: number;
  g: Game;
  me: number;
  fx: Fx;
  phone: boolean;
  byHand: (a: Manual) => void;
  tokens: (p: number) => void;
  click: (id: number, e: React.MouseEvent) => void;
  context: (id: number, e: React.MouseEvent) => void;
  over: (id: number, e: React.MouseEvent) => void;
  out: () => void;
  glow: Set<number>;
  isOpt: (t: Target) => boolean;
  picked: Target[];
  atk: Record<number, Target>;
  blk: Record<number, number>;
  holding: number | null;
}
function Seat({
  p,
  mineSeat,
  aimed,
  onHead,
  onMenu,
  view,
  drop,
  canPlay,
  ...cp
}: CP & {
  p: Player;
  mineSeat?: boolean;
  aimed?: boolean;
  onHead: () => void;
  onMenu: (e: React.MouseEvent) => void;
  view: (z: 'graveyard' | 'exile' | 'library') => void;
  drop?: (id: number) => void;
  canPlay?: (id: number) => boolean;
}) {
  const { g } = cp;
  const cs = p.battlefield.map((id) => g.cards[id]);
  const front = cs.filter((c) => isType(c, 'Creature') || isType(c, 'Planeswalker'));
  const lands = cs.filter((c) => isType(c, 'Land') && !isType(c, 'Creature'));
  const rest = cs.filter((c) => !front.includes(c) && !lands.includes(c));
  const opt = cp.isOpt({ t: 'player', id: p.id });
  const [hot, setHot] = useState(false);
  const pool = Object.entries(p.pool).filter(([, n]) => n > 0);
  const dmg = Object.entries(p.cmdDmg).filter(([, n]) => n > 0);
  return (
    <section
      className={`seat ${mineSeat ? 'mine' : ''} ${p.lost ? 'lost' : ''} ${g.active === p.id && !g.over ? 'active' : ''} ${hot ? 'hot' : ''}`}
      data-id={p.identity.join('')}
      style={{ '--mat': mat(p) } as React.CSSProperties}
      onDragOver={
        drop &&
        ((e) => {
          e.preventDefault();
          setHot(true);
        })
      }
      onDragLeave={() => setHot(false)}
      onDrop={
        drop &&
        ((e) => {
          e.preventDefault();
          setHot(false);
          const id = +e.dataTransfer.getData('text/plain');
          if (p.hand.includes(id) || p.command.includes(id)) drop(id);
        })
      }
    >
      <div className="info">
        <div className="lifebox">
          <button
            className={`life ${opt ? 'opt' : ''} ${aimed ? 'aim' : ''} ${cp.picked.some((t) => t.t === 'player' && t.id === p.id) ? 'sel' : ''}`}
            data-pl={p.id}
            onClick={(e) => {
              e.stopPropagation();
              onHead();
            }}
            aria-label={`${p.name}, ${p.seat === 'horde' ? `${p.library.length} cards left` : `${p.life} life`}`}
          >
            <span>{p.name}</span>
            <b>{p.lost ? 'Out' : p.seat === 'horde' ? p.library.length : p.life}</b>
            <small>
              {p.lost ? p.why : p.seat === 'horde' ? 'cards left' : aimed ? 'attacking this player' : 'life'}
            </small>
          </button>
          {cp.fx.floats
            .filter((f) => f.p === p.id)
            .map((f) => (
              <span key={f.key} className={`float ${f.n > 0 ? 'up' : 'down'}`} aria-hidden="true">
                {f.n > 0 ? '+' : '−'}
                {Math.abs(f.n)}
              </span>
            ))}
          {mineSeat && !p.lost && (
            <span className="lifebtns">
              <button aria-label="Gain 1 life" onClick={() => cp.byHand({ m: 'life', p: p.id, n: 1 })}>
                +
              </button>
              <button aria-label="Lose 1 life" onClick={() => cp.byHand({ m: 'life', p: p.id, n: -1 })}>
                −
              </button>
            </span>
          )}
        </div>
        {mineSeat && (
          <div className="lib">
            <button
              className={`pile ${cp.fx.shuffled.has(p.id) ? 'shuffling' : ''}`}
              key={p.shuffles}
              onClick={() => view('library')}
              aria-label={`Look through your library, ${p.library.length} cards`}
            >
              {[0, 1, 2, 3, 4].map((i) => (
                <i key={i} style={{ '--k': i } as React.CSSProperties} />
              ))}
              <b>{p.library.length}</b>
            </button>
            <div>
              <button className="btn" onClick={() => cp.byHand({ m: 'shuffle', p: p.id })}>
                Shuffle
              </button>
              <button className="btn" onClick={() => cp.byHand({ m: 'draw', p: p.id, n: 1 })}>
                Draw
              </button>
              <button
                className="btn"
                onClick={() => cp.byHand({ m: 'token', p: p.id, tok: thing('Treasure') })}
              >
                + Treasure
              </button>
              <button className="btn" onClick={() => cp.tokens(p.id)}>
                Tokens
              </button>
            </div>
          </div>
        )}
        {p.seat !== 'dummy' && (
          <div className="zones">
            {p.seat !== 'horde' && (
              <span>
                Hand <b>{p.hand.length}</b>
              </span>
            )}
            {p.seat !== 'horde' && !mineSeat && (
              <span>
                Library <b>{p.library.length}</b>
              </span>
            )}
            <button onClick={() => view('graveyard')}>
              Graveyard <b>{p.graveyard.length}</b>
            </button>
            {p.exile.length > 0 && (
              <button onClick={() => view('exile')}>
                Exile <b>{p.exile.length}</b>
              </button>
            )}
            <button className="more" onClick={onMenu} aria-label={`More for ${p.name}`}>
              {cp.phone ? 'More' : 'Change by hand'}
            </button>
          </div>
        )}
        {mineSeat && (
          <div className="mana">
            <span>
              Mana <b>{manaAvailable(g, p.id)}</b>
            </span>
            {pool.map(([c, n]) => (
              <Pips key={c} cost={Array(n).fill(c)} />
            ))}
          </div>
        )}
        {Object.entries(p.counters)
          .filter(([, n]) => n > 0)
          .map(([k, n]) => (
            <span
              key={k}
              className="cd"
              title={k === 'poison' ? 'Ten poison counters knock a player out' : undefined}
            >
              {k[0].toUpperCase() + k.slice(1)} {n}
              {k === 'poison' ? '/10' : ''}
            </span>
          ))}
        {dmg.map(([id, n]) => (
          <span key={id} className="cd" title="21 commander damage from one commander knocks a player out">
            {nameOf(g, +id).split(',')[0]} {n}/21
          </span>
        ))}
        {p.command.length > 0 && (
          <div className="cz">
            {p.command.map((id) => (
              <button
                key={id}
                data-ids={`c${id}`}
                className={`hc ${canPlay?.(id) ? 'can' : ''} ${cp.glow.has(id) ? 'hint' : ''}`}
                draggable={!!mineSeat && !cp.phone}
                onDragStart={(e) => e.dataTransfer.setData('text/plain', String(id))}
                onClick={(e) => {
                  e.stopPropagation();
                  if (mineSeat) cp.click(id, e);
                }}
                onContextMenu={(e) => cp.context(id, e)}
                onMouseEnter={(e) => cp.over(id, e)}
                onMouseLeave={cp.out}
                aria-label={`Commander: ${nameOf(g, id)}`}
              >
                <CardImage def={g.cards[id].def} />
                {(p.cast[id] ?? 0) > 0 && <em>+{2 * p.cast[id]}</em>}
              </button>
            ))}
          </div>
        )}
      </div>
      <div className="field2">
        <Row cs={front} {...cp} />
        <div className="back" style={{ gridTemplateColumns: `${share(lands)}fr ${share(rest)}fr` }}>
          <Row cs={lands} {...cp} />
          <Row cs={rest} {...cp} />
        </div>
      </div>
    </section>
  );
}
/** Room for a row, by how many different piles it holds. */
const share = (cs: CardInst[]) => Math.max(2, new Set(cs.map((c) => `${c.def}${c.tapped}`)).size);
const MAT: Record<string, string> = { W: '#8d8462', U: '#2f5d83', B: '#4b3f55', R: '#8a3b2c', G: '#2f6446' };
const mat = (p: Player) =>
  p.identity.length
    ? `linear-gradient(100deg, ${(p.identity.length > 1 ? p.identity : [p.identity[0], p.identity[0]]).map((c) => MAT[c]).join(', ')})`
    : p.seat === 'horde'
      ? 'linear-gradient(100deg, #45503a, #3d3346)'
      : 'linear-gradient(100deg, #44474a, #44474a)';

function Row({ cs, ...cp }: CP & { cs: CardInst[] }) {
  const { g } = cp;
  const ref = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = ref.current!;
    const o = new ResizeObserver(([e]) => setBox({ w: e.contentRect.width, h: e.contentRect.height }));
    o.observe(el);
    return () => o.disconnect();
  }, []);
  // Identical cards share one pile, so a goblin swarm stays readable.
  const worn = new Map<number, CardInst[]>();
  for (const c of permanents(g))
    if (c.attached !== null) worn.set(c.attached, [...(worn.get(c.attached) ?? []), c]);
  const groups = new Map<string, CardInst[]>();
  for (const c of cs) {
    const k = [
      c.def,
      c.face,
      c.tapped,
      isType(c, 'Creature') && c.sick,
      JSON.stringify(c.counters),
      c.dmg,
      c.tp,
      c.tt,
      c.tkw.join(),
      c.attached,
      c.commander,
      JSON.stringify(c.attacking),
      c.blocking,
      cp.atk[c.id]?.id,
      cp.blk[c.id],
      cp.holding === c.id,
      cp.aim === c.id,
      cp.glow.has(c.id),
      cp.picked.some((t) => t.t === 'card' && t.id === c.id),
      worn.has(c.id) ? c.id : '',
    ].join('|');
    groups.set(k, [...(groups.get(k) ?? []), c]);
  }
  const gs = [...groups.values()];
  const units = gs.reduce((a, x) => a + (x[0].tapped ? 1.36 : 1), 0);
  const gap = 8;
  const cw = Math.max(
    26,
    Math.min((box.h - 8) / 1.395, (box.w - gap * Math.max(0, gs.length - 1)) / Math.max(1, units)),
  );
  return (
    <div className="row" ref={ref} style={{ '--cw': `${cw}px` } as React.CSSProperties}>
      {gs.map((x) => {
        const c = x[0];
        const F = faceOf(c);
        const cr = isType(c, 'Creature');
        const s = cr ? stats(g, c) : null;
        const opt = x.find((y) => cp.isOpt({ t: 'card', id: y.id }));
        const on = opt ?? c;
        const up = s && (s.p !== F.p || s.t !== F.t || c.dmg > 0);
        const wr = worn.get(c.id);
        const cls = [
          opt && 'opt',
          cp.picked.some((t) => t.t === 'card' && t.id === c.id) && 'sel',
          cp.atk[c.id] || c.attacking ? 'atk' : '',
          cp.blk[c.id] !== undefined || c.blocking !== null ? 'blk' : '',
          cp.holding === c.id && 'sel',
          cp.aim === c.id && 'atk',
          cp.glow.has(c.id) && 'hint',
          c.tapped && 'tapped',
          ((v) => v && `arrive${v.stamp % 2} ${c.token && !cr ? 'coin' : ''}`)(
            x.map((y) => cp.fx.arrive.get(y.id)).findLast(Boolean),
          ),
        ]
          .filter(Boolean)
          .join(' ');
        return (
          <button
            key={c.id}
            className={`pc ${cls}`}
            data-ids={x.map((y) => `c${y.id}`).join(' ')}
            onClick={(e) => {
              e.stopPropagation();
              cp.click(on.id, e);
            }}
            onContextMenu={(e) => cp.context(c.id, e)}
            onMouseEnter={(e) => cp.over(c.id, e)}
            onMouseLeave={cp.out}
            aria-label={`${F.name}${x.length > 1 ? `, ${x.length} copies` : ''}${s ? `, ${s.p}/${s.t}` : ''}${c.tapped ? ', tapped' : ''}`}
          >
            <span className="face">
              <CardImage def={c.def} face={c.face} />
            </span>
            {x.length > 1 && <em className="qty">×{x.length}</em>}
            {s && (
              <em className={`ptb ${up ? 'up' : ''}`}>
                {s.p}/{s.t - c.dmg}
              </em>
            )}
            {F.loyalty !== undefined && !cr && <em className="ptb">{c.counters.loyalty ?? 0}</em>}
            {cr && c.sick && c.ctrl === g.active && !stats(g, c).kw.has('haste') && (
              <em className="tag">New</em>
            )}
            {c.commander && <em className="tag cmd">Commander</em>}
            {Object.entries(c.counters)
              .filter(([k, n]) => n > 0 && k !== 'loyalty')
              .map(([k, n]) => (
                <em key={k} className="ctr">
                  {n} {k}
                </em>
              ))}
            {wr && <em className="ctr">{wr.map((z) => nameOf(g, z.id)).join(', ')}</em>}
          </button>
        );
      })}
    </div>
  );
}

// ---------- small pieces ----------
function ZoomCard({ z, g, close }: { z: Zoom; g: Game; close?: () => void }) {
  const d = getDef(z.def);
  const F = d.faces[z.face] ?? d.faces[0];
  const c = z.id !== undefined ? g.cards[z.id] : undefined;
  const s = c && c.zone === 'battlefield' && isType(c, 'Creature') ? stats(g, c) : null;
  const kws = s
    ? [...new Set([...keywordsIn(F.text).map(([k]) => k), ...s.kw])]
    : keywordsIn(F.text).map(([k]) => k);
  const help = kws.flatMap((k) => {
    const h = keywordsIn(k)[0];
    return h ? [h] : [];
  });
  const hand = [...F.script.unread];
  JSON.stringify(F.script, (k, v) => {
    if (v && v.op === 'manual') hand.push(v.text);
    return v;
  });
  return (
    <div className={`zoom ${z.left ? 'l' : 'r'}`} onClick={close}>
      <CardImage def={d} face={z.face} size="large" />
      {(s || help.length > 0 || hand.length > 0) && (
        <div className="zinfo">
          {s && c && (
            <p>
              <b>
                Now {s.p}/{s.t}
              </b>
              {c.dmg ? `, ${c.dmg} damage this turn` : ''}
            </p>
          )}
          {help.slice(0, 5).map(([k, t]) => (
            <p key={k}>
              <b>{k[0].toUpperCase() + k.slice(1)}:</b> {t}
            </p>
          ))}
          {hand.length > 0 && <p className="dim">Part of this card is applied by hand.</p>}
        </div>
      )}
    </div>
  );
}
function Popup({
  phone,
  m,
  g,
  me,
  play,
  use,
  act,
  token,
}: {
  phone: boolean;
  m: Menu;
  g: Game;
  me: number;
  play: (id: number, f?: number) => void;
  use: (id: number, i: number) => void;
  act: (f: (g: Game) => Why | void) => void;
  token: (p: number) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: m.x, top: m.y });
  const [byHand, setByHand] = useState(
    m.p !== undefined ||
      (m.id !== undefined &&
        (g.cards[m.id].ctrl !== me || !['hand', 'command', 'battlefield'].includes(g.cards[m.id].zone))),
  );
  useLayoutEffect(() => {
    const r = ref.current!.getBoundingClientRect();
    setPos({
      left: Math.max(8, Math.min(m.x, innerWidth - r.width - 8)),
      top: Math.max(8, Math.min(m.y, innerHeight - r.height - 8)),
    });
  }, [m, byHand]);
  const H = (label: string, a: Manual) => (
    <button key={label} onClick={() => act((s) => manual(s, a))}>
      {label}
    </button>
  );
  if (m.p !== undefined) {
    const p = g.players[m.p];
    const cmds = g.players.flatMap((o) =>
      o.id === p.id ? [] : Object.values(g.cards).filter((c) => c.commander && c.owner === o.id),
    );
    return (
      <div className="menu" ref={ref} style={phone ? undefined : pos} onClick={(e) => e.stopPropagation()}>
        <b>{p.name}</b>
        <div className="pair">
          {H('−5 life', { m: 'life', p: p.id, n: -5 })}
          {H('−1 life', { m: 'life', p: p.id, n: -1 })}
          {H('+1 life', { m: 'life', p: p.id, n: 1 })}
          {H('+5 life', { m: 'life', p: p.id, n: 5 })}
        </div>
        {H('Draw a card', { m: 'draw', p: p.id, n: 1 })}
        {H('Mill a card', { m: 'mill', p: p.id, n: 1 })}
        {(['poison', 'energy', 'experience'] as const).map((k) => (
          <div key={k} className="pair">
            {H(`+1 ${k}`, { m: 'pcounter', p: p.id, kind: k, n: 1 })}
            {(p.counters[k] ?? 0) > 0 && H(`−1 ${k}`, { m: 'pcounter', p: p.id, kind: k, n: -1 })}
          </div>
        ))}
        {H('Shuffle library', { m: 'shuffle', p: p.id })}
        {H('Untap everything', { m: 'untapAll', p: p.id })}
        {H('Create a Treasure', { m: 'token', p: p.id, tok: thing('Treasure') })}
        <button onClick={() => token(p.id)}>Create tokens…</button>
        <div className="pair">
          {['W', 'U', 'B', 'R', 'G', 'C'].map((c) => (
            <button
              key={c}
              title={`Add one ${COLOR_NAME[c]} mana`}
              aria-label={`Add one ${COLOR_NAME[c]} mana`}
              onClick={() => act((s) => manual(s, { m: 'mana', p: p.id, c }))}
            >
              <Pips cost={[c]} />
            </button>
          ))}
        </div>
        {cmds.map((c) => (
          <Fragment key={c.id}>
            {H(`+1 commander damage from ${nameOf(g, c.id).split(',')[0]}`, {
              m: 'cmd',
              p: p.id,
              id: c.id,
              n: 1,
            })}
          </Fragment>
        ))}
      </div>
    );
  }
  const id = m.id!;
  const c = g.cards[id];
  const d = getDef(c.def);
  const mineC = c.ctrl === me;
  const Btn = ({ t, w, go }: { t: React.ReactNode; w: Why; go: () => void }) => (
    <button disabled={!w.ok} onClick={go}>
      {t}
      {!w.ok && <small>{w.why}</small>}
    </button>
  );
  const cr = isType(c, 'Creature');
  const bf = c.zone === 'battlefield';
  const hosts = permanents(g).filter((x) => isType(x, 'Creature') && x.id !== id);
  return (
    <div
      className={`menu ${phone ? 'withcard' : ''}`}
      ref={ref}
      style={phone ? undefined : pos}
      onClick={(e) => e.stopPropagation()}
    >
      {phone && <CardImage def={c.def} face={c.face} size="large" />}
      <div className="mlist">
        <b>{nameOf(g, id)}</b>
        {!byHand && (
          <>
            {mineC &&
              (c.zone === 'hand' || c.zone === 'command') &&
              (d.layout === 'modal_dfc' ? d.faces : d.faces.slice(0, 1)).map((F, f) => (
                <Btn
                  key={f}
                  t={
                    <>
                      {F.types.includes('Land') ? 'Play' : 'Cast'} {F.name}{' '}
                      <Pips cost={F.types.includes('Land') ? [] : costOf(g, me, c, f)} />
                    </>
                  }
                  w={F.types.includes('Land') ? canPlayLand(g, me, id, f) : canCast(g, me, id, f)}
                  go={() => play(id, f)}
                />
              ))}
            {mineC &&
              abilitiesOf(g, c).map(({ a, i }) => (
                <Btn
                  key={i}
                  t={a.text.replace(/~/g, nameOf(g, id))}
                  w={canActivate(g, me, id, i)}
                  go={() => use(id, i)}
                />
              ))}
            {mineC &&
              bf &&
              faceOf(c).script.mana.flatMap((a, i) =>
                (a.cost.tap && c.tapped) || !manaOn(g, c, a)
                  ? []
                  : [...new Set(a.units.flatMap((u) => abilityColors(g, me, u)))].map((col) => (
                      <button
                        key={`${i}${col}`}
                        onClick={() =>
                          act((s) => {
                            tapMana(s, id, i, col);
                          })
                        }
                      >
                        {a.cost.sac ? 'Sacrifice for' : a.cost.discard ? 'Discard for' : 'Tap for'}{' '}
                        <Pips
                          cost={
                            a.units.length > 1 && a.units.every((u) => u[0] === col)
                              ? a.units.map(() => col)
                              : [col]
                          }
                        />
                      </button>
                    )),
              )}
            {faceOf(c).script.unread.length > 0 && (
              <p className="dim">By hand: {faceOf(c).script.unread.join(' ').replace(/~/g, nameOf(g, id))}</p>
            )}
            <button onClick={() => setByHand(true)}>Change by hand…</button>
          </>
        )}
        {byHand && (
          <>
            {bf && H(c.tapped ? 'Untap' : 'Tap', { m: 'tap', id })}
            {bf && (
              <div className="pair">
                {H('+1/+1 counter', { m: 'counter', id, kind: '+1/+1', n: 1 })}
                {H('Remove one', { m: 'counter', id, kind: '+1/+1', n: -1 })}
              </div>
            )}
            {bf && cr && (
              <div className="pair">
                {H('+1/+1 this turn', { m: 'pump', id, p: 1, t: 1 })}
                {H('1 damage', { m: 'damage', id, n: 1 })}
              </div>
            )}
            {bf && faceOf(c).loyalty !== undefined && (
              <div className="pair">
                {H('+1 loyalty', { m: 'counter', id, kind: 'loyalty', n: 1 })}
                {H('−1 loyalty', { m: 'counter', id, kind: 'loyalty', n: -1 })}
              </div>
            )}
            {bf && H('Destroy or sacrifice', { m: 'destroy', id })}
            {!bf && H('Put onto the battlefield', { m: 'move', id, to: 'battlefield', ctrl: me })}
            {c.zone !== 'hand' &&
              H(c.zone === 'library' ? 'Put into hand' : "Return to owner's hand", {
                m: 'move',
                id,
                to: 'hand',
              })}
            {!bf && c.zone !== 'graveyard' && H('Put in the graveyard', { m: 'move', id, to: 'graveyard' })}
            {c.zone !== 'exile' && H('Exile', { m: 'move', id, to: 'exile' })}
            {H('Top of library', { m: 'move', id, to: 'library' })}
            {H('Bottom of library', { m: 'move', id, to: 'library', bottom: true })}
            {bf && H('Create a token copy', { m: 'copy', id })}
            {bf && c.ctrl !== me && H('Take control', { m: 'control', id, p: me })}
            {bf &&
              c.ctrl === me &&
              opps(g, me).map((o) => (
                <Fragment key={o.id}>{H(`Give to ${o.name}`, { m: 'control', id, p: o.id })}</Fragment>
              ))}
            {d.faces.length > 1 && bf && H('Turn over', { m: 'flip', id })}
            {bf && !cr && hosts.length > 0 && (
              <label>
                Attach to
                <select
                  value={c.attached ?? ''}
                  onChange={(e) =>
                    act((s) => manual(s, { m: 'attach', id, to: e.target.value ? +e.target.value : null }))
                  }
                >
                  <option value="">Nothing</option>
                  {hosts.map((h) => (
                    <option key={h.id} value={h.id}>
                      {nameOf(g, h.id)} ({g.players[h.ctrl].name})
                    </option>
                  ))}
                </select>
              </label>
            )}
          </>
        )}
      </div>
    </div>
  );
}
function Sim({ r, done, pick, mode }: { r: SimResult | null; done: boolean; pick?: string; mode: string }) {
  if (!r) return <p className="dim">Playing out quick games…</p>;
  const hi = r.rows[0].score,
    lo = Math.min(...r.rows.map((x) => x.score));
  const span = Math.max(4, hi - lo);
  return (
    <div className="sim">
      <p>
        <b>
          {r.close
            ? 'These come out about the same, so the order matters less here.'
            : pick === r.rows[0].label
              ? 'The look-ahead agrees.'
              : `The look-ahead prefers: ${r.rows[0].label}.`}
        </b>{' '}
        {r.rows[0].n} quick games per option, {r.turns} more turns each{done ? '' : ', still running'}.
      </p>
      <ul>
        {r.rows.map((x, i) => (
          <li key={x.label} className={i === 0 && !r.close ? 'top' : ''}>
            <span>{x.label}</span>
            <i style={{ width: `${12 + 88 * ((x.score - lo) / span)}%` }} />
            <small>
              {mode === 'goldfish'
                ? `${x.dealt.toFixed(1)} damage dealt`
                : `${x.dealt.toFixed(1)} damage dealt, you end near ${Math.round(x.life)} life${x.dead > 0.01 ? `, lost ${Math.round(x.dead * 100)}%` : ''}`}
            </small>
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
function Log({
  g,
  over,
  out,
}: {
  g: Game;
  over: (id: number, e: React.MouseEvent) => void;
  out: () => void;
}) {
  const ref = useRef<HTMLOListElement>(null);
  useEffect(() => {
    const e = ref.current;
    if (e) e.scrollTop = e.scrollHeight;
  }, [g.log.at(-1)?.n]);
  return (
    <ol className="log" ref={ref} tabIndex={0} aria-label="Game log">
      {g.log.slice(-160).map((l) => (
        <li
          key={l.n}
          className={/^Turn \d+:/.test(l.text) ? 'turn' : ''}
          data-p={l.p}
          onMouseEnter={l.card !== undefined && g.cards[l.card] ? (e) => over(l.card!, e) : undefined}
          onMouseLeave={out}
        >
          {/^Turn \d+:/.test(l.text) ? (
            l.text
          ) : /^(plays|casts|draws|uses|attacks|blocks|gains|loses|mills|takes|creates|discards|puts|returns|searches|scries|surveils|counters|attaches|pays|wins|gets|will|is) /.test(
              l.text,
            ) ? (
            <>
              <b>{g.players[l.p].name}</b> {g.players[l.p].name === 'You' ? you(l.text) : l.text}
            </>
          ) : (
            l.text
          )}
        </li>
      ))}
    </ol>
  );
}
const you = (t: string) =>
  t
    .replace(
      /^(\w+)/,
      (v) =>
        ({ is: 'are', discards: 'discard', searches: 'search', scries: 'scry', attaches: 'attach' })[v] ??
        v.replace(/s$/, ''),
    )
    .replace('their library', 'your library');
function XBox({
  a,
  name,
  close,
  go,
}: {
  a: { max: number };
  name: string;
  close: () => void;
  go: (x: number) => void;
}) {
  const [x, setX] = useState(a.max);
  return (
    <div className="modal soft">
      <form
        className="sheet"
        role="dialog"
        aria-label="Choose X"
        onSubmit={(e) => {
          e.preventDefault();
          go(x);
        }}
      >
        <h2>{name}: choose X</h2>
        <p className="dim">With your mana, X can be up to {a.max}.</p>
        <input
          type="number"
          min={0}
          max={a.max}
          value={x}
          autoFocus
          onChange={(e) => setX(Math.max(0, Math.min(a.max, +e.target.value)))}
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
const thing = (name: string): TokenSpec => ({
  name,
  colors: [],
  types: ['Artifact'],
  subs: [name],
  kw: [],
  text: TOKEN_TEXT[name],
});
const beast = (name: string, p: number, t: number, c: string, kw: string[] = []): TokenSpec => ({
  name,
  p,
  t,
  colors: [c],
  types: ['Creature'],
  subs: [name],
  kw,
});
const PRESETS: TokenSpec[] = [
  thing('Treasure'),
  thing('Food'),
  thing('Clue'),
  thing('Blood'),
  beast('Zombie', 2, 2, 'B'),
  beast('Goblin', 1, 1, 'R'),
  beast('Soldier', 1, 1, 'W'),
  beast('Angel', 4, 4, 'W', ['flying']),
  beast('Dragon', 5, 5, 'R', ['flying']),
  beast('Demon', 5, 5, 'B', ['flying']),
];
function TokenBox({
  close,
  go,
}: {
  close: () => void;
  go: (t: import('../engine/types.ts').TokenSpec, n: number) => void;
}) {
  const [f, setF] = useState({ name: 'Zombie', p: 2, t: 2, c: 'B', kw: '', n: 1 });
  const set = (k: string, v: string | number) => setF({ ...f, [k]: v });
  return (
    <div className="modal soft">
      <form
        className="sheet"
        role="dialog"
        aria-label="Create tokens"
        onSubmit={(e) => {
          e.preventDefault();
          const n = f.name.trim() || 'Token';
          go(
            {
              name: n,
              p: f.p,
              t: f.t,
              colors: f.c === 'C' ? [] : [f.c],
              types: ['Creature'],
              subs: n.split(' '),
              kw: f.kw
                .toLowerCase()
                .split(',')
                .map((x) => x.trim())
                .filter(Boolean),
            },
            Math.max(1, Math.min(40, f.n)),
          );
        }}
      >
        <h2>Create tokens</h2>
        <div className="rowbtns">
          {PRESETS.map((t) => (
            <button
              type="button"
              key={t.name}
              className="btn"
              onClick={() => go(t, Math.max(1, Math.min(40, f.n)))}
            >
              {t.p !== undefined && `${t.p}/${t.t} `}
              {t.name}
            </button>
          ))}
        </div>
        <h3>Or make your own</h3>
        <label className="field">
          Name
          <input value={f.name} onChange={(e) => set('name', e.target.value)} />
        </label>
        <div className="three">
          <label className="field">
            Power
            <input type="number" value={f.p} onChange={(e) => set('p', +e.target.value)} />
          </label>
          <label className="field">
            Toughness
            <input type="number" value={f.t} onChange={(e) => set('t', +e.target.value)} />
          </label>
          <label className="field">
            How many
            <input type="number" min={1} max={40} value={f.n} onChange={(e) => set('n', +e.target.value)} />
          </label>
        </div>
        <label className="field">
          Color
          <select value={f.c} onChange={(e) => set('c', e.target.value)}>
            {Object.entries(COLOR_NAME).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          Keywords, separated by commas
          <input value={f.kw} onChange={(e) => set('kw', e.target.value)} placeholder="flying, haste" />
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
export { defenderPlayer };
