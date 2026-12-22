import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { Card, Game, Player, Target, TokenSpec } from '../engine/types.ts';
import { allRaw, getDef } from '../engine/cards.ts';
import type { HandChange, Verdict } from '../engine/game.ts';
import {
  abilitiesOf,
  activate,
  answer,
  canActivate,
  canCast,
  canPlayLand,
  cast,
  manaCostOf,
  declareAttack,
  declareBlocks,
  changeByHand,
  newGame,
  endMainPhase,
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
  manaAbilityUsable,
  isType,
  nameOf,
  opponents,
  permanents,
  sameTarget,
  statsOf,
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
  const [state] = useState(() => saved ?? newGame(setup));
  const phone = usePhone();
  const [panel, setPanel] = useState(false);
  const game = useRef<Game>(state);
  const current = game.current;
  const [tick, setTick] = useState(0);
  const history = useRef<Game[]>([]);
  const me = 0;
  const player = current.players[me];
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
  const w = waiting(current);
  const mine = w?.player === me;
  const prompt = mine && w?.kind === 'prompt' ? current.pending : null;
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
  const act = useCallback((fn: (g: Game) => Verdict | void) => {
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
  const fx = useFx(current, tick, still);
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
    else if (mine || current.turn === 0) saveGame(setup, game.current);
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

  const foes = current.players.filter((rival) => rival.id !== me);
  const living = opponents(current, me);
  const aimAt: Target =
    aim &&
    (aim.kind === 'player'
      ? living.some((rival) => rival.id === aim.id)
      : current.cards[aim.id]?.zone === 'battlefield')
      ? aim
      : { kind: 'player', id: living[0]?.id ?? 1 };
  const aimTo = (target: Target) => {
    setAim(target);
    setAtk(Object.fromEntries(Object.keys(atk).map((k) => [k, target])));
  };
  const hint = useMemo(() => (level ? hintFor(current, me) : null), [level, tick]);
  const now = rightNow(current, me);
  const opts = prompt?.options ?? [];
  const onTable =
    prompt?.kind === 'target' &&
    opts.every((target) => target.kind !== 'card' || current.cards[target.id].zone === 'battlefield');
  const isOpt = (target: Target) => onTable && opts.some((option) => sameTarget(option, target));
  const submit = (targets: Target[]) => act((game) => answer(game, { targets }));
  const toggle = (target: Target) => {
    if (!prompt) return;
    if (prompt.max === 1) {
      if (onTable) return submit([target]);
      return setPicked(picked.some((option) => sameTarget(option, target)) ? [] : [target]);
    }
    setPicked(
      picked.some((option) => sameTarget(option, target))
        ? picked.filter((option) => !sameTarget(option, target))
        : picked.length < prompt.max
          ? [...picked, target]
          : picked,
    );
  };

  // ---- acting on a card ----
  const maxX = (id: number, face: number, cost?: string[]) => {
    const c = cost ?? manaCostOf(current, me, current.cards[id], face);
    let x = 0;
    while (x < 50 && planMana(current, me, c, x + 1)) x++;
    return x;
  };
  const play = (id: number, face = 0) => {
    const cardFace = getDef(current.cards[id].def).faces[face];
    if (cardFace.types.includes('Land')) return act((game) => playLand(game, me, id, face));
    const ok = canCast(current, me, id, face);
    if (!ok.ok) {
      setToast(ok.why);
      setMenu(null);
      return;
    }
    if (cardFace.cost.includes('X')) {
      setMenu(null);
      setXAsk({ id, face, max: maxX(id, face) });
      return;
    }
    act((game) => cast(game, me, id, { face }));
  };
  const use = (id: number, i: number) => {
    const a = faceOf(current.cards[id]).script.activated[i];
    if (a.cost.mana.includes('X')) {
      setMenu(null);
      setXAsk({ id, face: 0, i, max: maxX(id, 0, a.cost.mana) });
      return;
    }
    act((game) => activate(game, me, id, i));
  };
  const click = (id: number, e: React.MouseEvent) => {
    const card = current.cards[id];
    const target: Target = { kind: 'card', id };
    if (isOpt(target)) return toggle(target);
    if (
      mine &&
      w!.kind === 'attack' &&
      card.controller !== me &&
      card.zone === 'battlefield' &&
      isType(card, 'Planeswalker') &&
      !current.players[card.controller].lost
    )
      return aimTo(target);
    if (mine && w!.kind === 'attack' && card.controller === me) {
      if (atk[id]) {
        const { [id]: _, ...r } = atk;
        return setAtk(r);
      }
      if (canAttack(current, card)) return setAtk({ ...atk, [id]: aimAt });
      if (isType(card, 'Creature')) {
        setToast(
          card.tapped
            ? `${nameOf(current, id)} is tapped.`
            : card.summoningSick
              ? `${nameOf(current, id)} just arrived. Creatures can't attack until your next turn unless they have haste.`
              : `${nameOf(current, id)} can't attack.`,
        );
        return;
      }
    }
    if (mine && w!.kind === 'block') {
      if (card.controller === me && isType(card, 'Creature')) {
        if (blk[id] !== undefined) {
          const { [id]: _, ...r } = blk;
          return setBlk(r);
        }
        if (card.tapped) return setToast(`${nameOf(current, id)} is tapped, so it can't block.`);
        return setHolding(holding === id ? null : id);
      }
      if (card.attacking && holding !== null) {
        if (!canBlock(current, current.cards[holding], card))
          return setToast(`${nameOf(current, holding)} can't block ${nameOf(current, id)}.`);
        setBlk({ ...blk, [holding]: id });
        return setHolding(null);
      }
    }
    if (phone) return setMenu({ id, x: 0, y: 0 });
    if (
      (card.zone === 'hand' || card.zone === 'command') &&
      card.owner === me &&
      getDef(card.def).layout !== 'modal_dfc' &&
      !(card.zone === 'hand' && abilitiesOf(current, card).length)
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
    const card = current.cards[id];
    setZoom({ def: card.def, face: card.face, id, left: e.clientX > innerWidth * 0.55 });
  };
  const endTurn = () =>
    act((game) => {
      for (let i = 0; i < 8; i++) {
        const x = waiting(game);
        if (!x || x.player !== me || game.active !== me || x.kind === 'prompt' || x.kind === 'block') break;
        if (x.kind === 'attack') declareAttack(game, []);
        else endMainPhase(game);
      }
    });

  const primary: { label: string; go: () => void; tone?: string } | null = !mine
    ? null
    : w!.kind === 'main'
      ? current.phase === 'main1'
        ? { label: 'Go to combat', go: () => act(endMainPhase) }
        : { label: 'End turn', go: () => act(endMainPhase) }
      : w!.kind === 'attack'
        ? {
            label: Object.keys(atk).length ? `Attack with ${Object.keys(atk).length}` : 'Skip attack',
            tone: Object.keys(atk).length ? 'red' : '',
            go: () =>
              act((game) =>
                declareAttack(
                  game,
                  Object.entries(atk).map(([id, def]) => ({ id: +id, def })),
                ),
              ),
          }
        : w!.kind === 'block'
          ? {
              label: Object.keys(blk).length ? 'Confirm blocks' : 'No blocks',
              go: () =>
                act((game) =>
                  declareBlocks(
                    game,
                    me,
                    Object.entries(blk).map(([b, a]) => ({ blocker: +b, attacker: a })),
                  ),
                ),
            }
          : prompt?.kind === 'respond'
            ? { label: 'Let it happen', go: () => act((game) => answer(game, {})) }
            : prompt?.kind === 'manual'
              ? { label: 'Done', go: () => act((game) => answer(game, {})) }
              : onTable && prompt && (prompt.max > 1 || prompt.min === 0) && opts.length > 0
                ? {
                    label: picked.length ? `Choose ${picked.length}` : 'Choose none',
                    go: () =>
                      picked.length >= prompt.min
                        ? submit(picked)
                        : setToast(`Choose at least ${prompt.min}.`),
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
    const copy = cloneGame(current);
    copy.log = [];
    wk.postMessage({ raws: allRaw(), game: copy, me, turns: current.mode === 'pod' ? 2 : 3, games: 60 });
  };
  const hintClick = () => {
    if (!mine || coach === 'off') return;
    setLevel(Math.min(top, level + 1));
  };
  const keys = useRef<(e: KeyboardEvent) => void>(() => {});
  keys.current = (event) => {
    if ((event.target as HTMLElement).closest('input,textarea,select')) return;
    if (event.key === 'Escape') {
      setMenu(null);
      setView(null);
      setHolding(null);
      setXAsk(null);
      setTokenFor(null);
    } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') {
      event.preventDefault();
      undo();
    } else if (event.key === ' ' && primary && !(event.target as HTMLElement).closest('button')) {
      event.preventDefault();
      primary.go();
    } else if (event.key.toLowerCase() === 'h' && !event.ctrlKey && !event.metaKey) hintClick();
  };
  useEffect(() => {
    const f = (event: KeyboardEvent) => keys.current(event);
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
    for (const card of permanents(current)) {
      if (card.attacking) list.push([{ kind: 'card', id: card.id }, card.attacking, 'atk']);
      if (card.blocking !== null)
        list.push([{ kind: 'card', id: card.id }, { kind: 'card', id: card.blocking }, 'blk']);
    }
    for (const [id, target] of Object.entries(atk)) list.push([{ kind: 'card', id: +id }, target, 'atk']);
    for (const [b, a] of Object.entries(blk))
      list.push([{ kind: 'card', id: +b }, { kind: 'card', id: a }, 'blk']);
    const box = (target: Target) => {
      const el = R.querySelector(
        target.kind === 'player' ? `[data-pl="${target.id}"]` : `[data-ids~="c${target.id}"]`,
      );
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

  const hand0 = (change: HandChange) => act((game) => changeByHand(game, change));
  const big = (id: number) => {
    const card = current.cards[id];
    setZoom({ def: card.def, face: card.face, id, left: true });
  };
  const cardProps = {
    aim: mine && w!.kind === 'attack' && aimAt.kind === 'card' ? aimAt.id : -1,
    g: current,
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
  const last = current.log.findLast((line) => line.card !== undefined && line.player !== me) ?? null;
  const lesson = current.log.findLast((line) => line.teach);
  const showing = PHASES.findIndex((x) => x.phases.includes(current.phase));
  const outline = (id: number) => coach !== 'off' && playable(id);
  const playable = (id: number) =>
    canPlayLand(current, me, id).ok ||
    canCast(current, me, id).ok ||
    (getDef(current.cards[id].def).layout === 'modal_dfc' &&
      (canPlayLand(current, me, id, 1).ok || canCast(current, me, id, 1).ok));

  const promptBox = prompt &&
    (onTable ||
      prompt.kind === 'respond' ||
      prompt.kind === 'manual' ||
      prompt.kind === 'yesno' ||
      prompt.kind === 'mode') && (
      <div className="prompt" role="status">
        <div>
          {prompt.source !== undefined && (
            <span
              className="mini"
              onMouseEnter={(e) => over(prompt.source!, e)}
              onMouseLeave={() => setZoom(null)}
            >
              <CardImage def={current.cards[prompt.source].def} face={current.cards[prompt.source].face} />
            </span>
          )}
          <div>
            <b>{prompt.title}</b>
            {prompt.text && <p>{prompt.text}</p>}
            {prompt.kind === 'respond' && (
              <p className="dim">
                {coach === 'off'
                  ? 'Click an instant or flash card in your hand to use it now.'
                  : 'Click an outlined card in your hand to use it now.'}
              </p>
            )}
            {prompt.kind === 'manual' && (
              <p className="dim">
                {phone
                  ? 'Tap a card, or a player’s “More”, to make the changes.'
                  : "Right-click a card, or open a player's menu, to make the changes."}
              </p>
            )}
          </div>
        </div>
        {prompt.kind === 'yesno' && (
          <div className="rowbtns">
            <button className="btn go" onClick={() => act((game) => answer(game, { yes: true }))}>
              Yes
            </button>
            <button className="btn" onClick={() => act((game) => answer(game, { yes: false }))}>
              No
            </button>
          </div>
        )}
        {prompt.kind === 'mode' && (
          <div className="modes">
            {prompt.modes!.map((m, i) => (
              <button key={i} className="btn" onClick={() => act((game) => answer(game, { mode: i }))}>
                {m}
              </button>
            ))}
          </div>
        )}
      </div>
    );
  const hintArea = mine && !current.over && coach !== 'off';

  return (
    <div
      className={`table ${current.mode} ${phone ? 'phone' : ''}`}
      ref={root}
      data-turn={current.active === me ? 'me' : 'them'}
      onClick={() => menu && setMenu(null)}
    >
      <section className={`foes n${foes.length}`}>
        {foes.map((rival) => (
          <Seat
            key={rival.id}
            p={rival}
            {...cardProps}
            aimed={
              mine && w!.kind === 'attack' && aimAt.kind === 'player' && aimAt.id === rival.id && !rival.lost
            }
            onHead={() => {
              const target: Target = { kind: 'player', id: rival.id };
              if (isOpt(target)) toggle(target);
              else if (mine && w!.kind === 'attack' && !rival.lost) aimTo(target);
            }}
            onMenu={(e) => {
              e.stopPropagation();
              setMenu({ p: rival.id, x: e.clientX, y: e.clientY });
            }}
            view={(z) => setView({ p: rival.id, z })}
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
          {current.stack.length > 0 ? (
            <>
              <b>Waiting to happen</b>
              {current.stack
                .slice(-3)
                .reverse()
                .map((item) => (
                  <span
                    key={item.id}
                    className="mini"
                    onMouseEnter={(e) => over(item.card, e)}
                    onMouseLeave={() => setZoom(null)}
                  >
                    <CardImage def={current.cards[item.card].def} face={item.face} />
                  </span>
                ))}
              <span className="tt">{nameOf(current, current.stack.at(-1)!.card)}</span>
            </>
          ) : (
            last && (
              <>
                <span
                  className="mini"
                  onMouseEnter={(e) => over(last.card!, e)}
                  onMouseLeave={() => setZoom(null)}
                >
                  <CardImage def={current.cards[last.card!].def} />
                </span>
                <span className="tt">
                  <b>{current.players[last.player].name}</b> {last.text}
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
                    player.battlefield
                      .filter((id) => canAttack(current, current.cards[id]))
                      .map((id) => [id, aimAt]),
                  ),
                )
              }
            >
              Select all
            </button>
          )}
          {mine && w!.kind === 'main' && current.phase === 'main1' && !panel && (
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
              {current.over
                ? ''
                : mine
                  ? phone
                    ? 'Your choice'
                    : 'Choose in the panel on the right'
                  : `${current.players[w?.player ?? current.active].name} is thinking…`}
            </span>
          )}
        </div>
      </section>

      <Seat
        p={player}
        {...cardProps}
        mineSeat
        onHead={() => {
          const target: Target = { kind: 'player', id: me };
          if (isOpt(target)) toggle(target);
        }}
        onMenu={(e) => {
          e.stopPropagation();
          setMenu({ p: me, x: e.clientX, y: e.clientY });
        }}
        view={(z) => setView({ p: me, z })}
        drop={(id) => play(id)}
        canPlay={outline}
      />
      <section className="hand" style={{ '--n': player.hand.length } as React.CSSProperties}>
        {phone &&
          player.command.length > 0 &&
          !player.lost &&
          player.command.map((id) => (
            <button
              key={id}
              data-ids={`c${id}`}
              className={`hc cmdh ${outline(id) ? 'can' : ''} ${cardProps.glow.has(id) ? 'hint' : ''}`}
              onClick={(e) => {
                e.stopPropagation();
                click(id, e);
              }}
              aria-label={`Commander: ${nameOf(current, id)}`}
            >
              <CardImage def={current.cards[id].def} />
              <em>Commander{(player.timesCast[id] ?? 0) > 0 ? ` +${2 * player.timesCast[id]}` : ''}</em>
            </button>
          ))}
        {player.hand.map((id) => {
          const card = current.cards[id];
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
              aria-label={`${nameOf(current, id)}${playable(id) ? ', playable' : ''}`}
            >
              <CardImage def={card.def} />
            </button>
          );
        })}
        {!player.hand.length && <p className="dim">Your hand is empty.</p>}
      </section>

      {phone && promptBox && !panel && (
        <div className={`pbar ${prompt!.kind === 'respond' ? 'topbar' : ''}`}>{promptBox}</div>
      )}
      {phone && panel && <div className="scrim" onClick={() => setPanel(false)} />}
      <aside className={`side ${panel ? 'open' : ''}`}>
        <header>
          <button className="btn quiet" onClick={onTitle} title="Your game is saved">
            Menu
          </button>
          <span className="dim">Turn {current.turn}</span>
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
          {mine && !current.over && coach !== 'off' && (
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
              {sim && (
                <Sim r={sim.r} done={sim.done} pick={hint?.answer.replace(/\.$/, '')} mode={current.mode} />
              )}
            </>
          )}
          {coach === 'full' && lesson && current.turn - lesson.turn <= 1 && (
            <p className="lesson">{lesson.teach}</p>
          )}
        </section>
        <Log g={current} over={over} out={() => setZoom(null)} />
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
      {zoom && !menu && <ZoomCard z={zoom} g={current} close={phone ? () => setZoom(null) : undefined} />}
      {phone && menu && <div className="scrim" onClick={() => setMenu(null)} />}
      {menu && (
        <Popup
          phone={phone}
          m={menu}
          g={current}
          me={me}
          play={play}
          use={use}
          act={act}
          token={(playerId) => {
            setMenu(null);
            setTokenFor(playerId);
          }}
        />
      )}
      {prompt &&
        !onTable &&
        ['mulligan', 'bottom', 'cards', 'scry', 'target'].includes(prompt.kind) &&
        (peek ? (
          <button className="btn go peekb" onClick={() => setPeek(false)}>
            Back to your choice
          </button>
        ) : (
          <div className="modal soft">
            <div className="sheet wide" role="dialog" aria-label={prompt.title}>
              <header>
                <div>
                  <h2>{prompt.title}</h2>
                  {prompt.text && <p>{prompt.text}</p>}
                </div>
                <button className="btn quiet" onClick={() => setPeek(true)}>
                  Look at the table
                </button>
              </header>
              <div className={`grid pick ${prompt.kind === 'mulligan' ? 'mull' : ''}`}>
                {opts.map((target) => (
                  <button
                    key={target.id}
                    className={`cardbtn ${picked.some((option) => sameTarget(option, target)) ? 'sel' : ''} ${cardProps.glow.has(target.id) ? 'hint' : ''}`}
                    disabled={prompt.kind === 'mulligan' && !phone}
                    aria-pressed={picked.some((option) => sameTarget(option, target))}
                    onClick={() => (prompt.kind === 'mulligan' ? big(target.id) : toggle(target))}
                    onContextMenu={(e) => {
                      if (phone && target.kind === 'card') {
                        e.preventDefault();
                        big(target.id);
                      }
                    }}
                  >
                    {target.kind === 'card' ? (
                      <CardImage def={current.cards[target.id].def} />
                    ) : (
                      <span className="plopt">{current.players[target.id]?.name}</span>
                    )}
                    {target.kind === 'card' && current.cards[target.id].zone === 'graveyard' && (
                      <small>{current.players[current.cards[target.id].owner].name}</small>
                    )}
                  </button>
                ))}
              </div>
              <div className="rowbtns">
                {prompt.kind === 'mulligan' ? (
                  <>
                    <button className="btn go" onClick={() => act((game) => answer(game, { yes: true }))}>
                      Keep
                    </button>
                    <button className="btn" onClick={() => act((game) => answer(game, { yes: false }))}>
                      Mulligan
                    </button>
                  </>
                ) : (
                  <button
                    className="btn go"
                    disabled={picked.length < prompt.min}
                    onClick={() => submit(picked)}
                  >
                    {picked.length
                      ? prompt.kind === 'scry'
                        ? `Send ${picked.length} away`
                        : `Confirm ${picked.length}`
                      : prompt.min
                        ? `Choose ${prompt.min}`
                        : prompt.kind === 'scry'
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
                  {current.players[view.p].name}: {view.z}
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
                      act((game) => changeByHand(game, { change: 'shuffle', player: me }));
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
              {[...current.players[view.p][view.z]]
                .sort((a, b) =>
                  view.z === 'library' ? nameOf(current, a).localeCompare(nameOf(current, b)) : 0,
                )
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
                    <CardImage def={current.cards[id].def} />
                  </button>
                ))}
            </div>
            {!current.players[view.p][view.z].length && <p className="dim">Empty.</p>}
          </div>
        </div>
      )}
      {xAsk && (
        <XBox
          a={xAsk}
          name={nameOf(current, xAsk.id)}
          close={() => setXAsk(null)}
          go={(x) =>
            act((game) =>
              xAsk.i !== undefined
                ? activate(game, me, xAsk.id, xAsk.i, x)
                : cast(game, me, xAsk.id, { face: xAsk.face, x }),
            )
          }
        />
      )}
      {tokenFor !== null && (
        <TokenBox
          close={() => setTokenFor(null)}
          go={(tok, n) => {
            act((game) => changeByHand(game, { change: 'token', player: tokenFor, token: tok, amount: n }));
            setTokenFor(null);
          }}
        />
      )}
      {current.over && (
        <div className="modal soft">
          <div className="sheet end" role="dialog" aria-label="Game over">
            <h2>
              {current.winner === me
                ? 'You win'
                : current.winner === null
                  ? 'Draw'
                  : `${current.players[current.winner].name} wins`}
            </h2>
            <p>
              {current.winner === me
                ? `It took ${current.turn} turns and ${player.damageDealt} damage.`
                : player.lostBecause
                  ? `You're out: ${player.lostBecause}.`
                  : ''}
            </p>
            <ul>
              {current.players
                .filter((rival) => rival.id !== me && rival.lostBecause)
                .map((rival) => (
                  <li key={rival.id}>
                    {rival.name}: {rival.lostBecause}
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
  byHand: (a: HandChange) => void;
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
  p: player,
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
  const { g: game } = cp;
  const cards = player.battlefield.map((id) => game.cards[id]);
  const front = cards.filter((card) => isType(card, 'Creature') || isType(card, 'Planeswalker'));
  const lands = cards.filter((card) => isType(card, 'Land') && !isType(card, 'Creature'));
  const rest = cards.filter((card) => !front.includes(card) && !lands.includes(card));
  const opt = cp.isOpt({ kind: 'player', id: player.id });
  const [hot, setHot] = useState(false);
  const pool = Object.entries(player.manaPool).filter(([, n]) => n > 0);
  const dmg = Object.entries(player.commanderDamage).filter(([, n]) => n > 0);
  return (
    <section
      className={`seat ${mineSeat ? 'mine' : ''} ${player.lost ? 'lost' : ''} ${game.active === player.id && !game.over ? 'active' : ''} ${hot ? 'hot' : ''}`}
      data-id={player.identity.join('')}
      style={{ '--mat': mat(player) } as React.CSSProperties}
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
          if (player.hand.includes(id) || player.command.includes(id)) drop(id);
        })
      }
    >
      <div className="info">
        <div className="lifebox">
          <button
            className={`life ${opt ? 'opt' : ''} ${aimed ? 'aim' : ''} ${cp.picked.some((target) => target.kind === 'player' && target.id === player.id) ? 'sel' : ''}`}
            data-pl={player.id}
            onClick={(e) => {
              e.stopPropagation();
              onHead();
            }}
            aria-label={`${player.name}, ${player.seat === 'horde' ? `${player.library.length} cards left` : `${player.life} life`}`}
          >
            <span>{player.name}</span>
            <b>{player.lost ? 'Out' : player.seat === 'horde' ? player.library.length : player.life}</b>
            <small>
              {player.lost
                ? player.lostBecause
                : player.seat === 'horde'
                  ? 'cards left'
                  : aimed
                    ? 'attacking this player'
                    : 'life'}
            </small>
          </button>
          {cp.fx.floats
            .filter((f) => f.p === player.id)
            .map((f) => (
              <span key={f.key} className={`float ${f.n > 0 ? 'up' : 'down'}`} aria-hidden="true">
                {f.n > 0 ? '+' : '−'}
                {Math.abs(f.n)}
              </span>
            ))}
          {mineSeat && !player.lost && (
            <span className="lifebtns">
              <button
                aria-label="Gain 1 life"
                onClick={() => cp.byHand({ change: 'life', player: player.id, amount: 1 })}
              >
                +
              </button>
              <button
                aria-label="Lose 1 life"
                onClick={() => cp.byHand({ change: 'life', player: player.id, amount: -1 })}
              >
                −
              </button>
            </span>
          )}
        </div>
        {mineSeat && (
          <div className="lib">
            <button
              className={`pile ${cp.fx.shuffled.has(player.id) ? 'shuffling' : ''}`}
              key={player.shuffles}
              onClick={() => view('library')}
              aria-label={`Look through your library, ${player.library.length} cards`}
            >
              {[0, 1, 2, 3, 4].map((i) => (
                <i key={i} style={{ '--k': i } as React.CSSProperties} />
              ))}
              <b>{player.library.length}</b>
            </button>
            <div>
              <button className="btn" onClick={() => cp.byHand({ change: 'shuffle', player: player.id })}>
                Shuffle
              </button>
              <button
                className="btn"
                onClick={() => cp.byHand({ change: 'draw', player: player.id, amount: 1 })}
              >
                Draw
              </button>
              <button
                className="btn"
                onClick={() => cp.byHand({ change: 'token', player: player.id, token: thing('Treasure') })}
              >
                + Treasure
              </button>
              <button className="btn" onClick={() => cp.tokens(player.id)}>
                Tokens
              </button>
            </div>
          </div>
        )}
        {player.seat !== 'dummy' && (
          <div className="zones">
            {player.seat !== 'horde' && (
              <span>
                Hand <b>{player.hand.length}</b>
              </span>
            )}
            {player.seat !== 'horde' && !mineSeat && (
              <span>
                Library <b>{player.library.length}</b>
              </span>
            )}
            <button onClick={() => view('graveyard')}>
              Graveyard <b>{player.graveyard.length}</b>
            </button>
            {player.exile.length > 0 && (
              <button onClick={() => view('exile')}>
                Exile <b>{player.exile.length}</b>
              </button>
            )}
            <button className="more" onClick={onMenu} aria-label={`More for ${player.name}`}>
              {cp.phone ? 'More' : 'Change by hand'}
            </button>
          </div>
        )}
        {mineSeat && (
          <div className="mana">
            <span>
              Mana <b>{manaAvailable(game, player.id)}</b>
            </span>
            {pool.map(([c, n]) => (
              <Pips key={c} cost={Array(n).fill(c)} />
            ))}
          </div>
        )}
        {Object.entries(player.counters)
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
            {nameOf(game, +id).split(',')[0]} {n}/21
          </span>
        ))}
        {player.command.length > 0 && (
          <div className="cz">
            {player.command.map((id) => (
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
                aria-label={`Commander: ${nameOf(game, id)}`}
              >
                <CardImage def={game.cards[id].def} />
                {(player.timesCast[id] ?? 0) > 0 && <em>+{2 * player.timesCast[id]}</em>}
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
const share = (cards: Card[]) => Math.max(2, new Set(cards.map((card) => `${card.def}${card.tapped}`)).size);
const MAT: Record<string, string> = { W: '#8d8462', U: '#2f5d83', B: '#4b3f55', R: '#8a3b2c', G: '#2f6446' };
const mat = (player: Player) =>
  player.identity.length
    ? `linear-gradient(100deg, ${(player.identity.length > 1 ? player.identity : [player.identity[0], player.identity[0]]).map((c) => MAT[c]).join(', ')})`
    : player.seat === 'horde'
      ? 'linear-gradient(100deg, #45503a, #3d3346)'
      : 'linear-gradient(100deg, #44474a, #44474a)';

function Row({ cs: cards, ...cp }: CP & { cs: Card[] }) {
  const { g: game } = cp;
  const ref = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = ref.current!;
    const o = new ResizeObserver(([e]) => setBox({ w: e.contentRect.width, h: e.contentRect.height }));
    o.observe(el);
    return () => o.disconnect();
  }, []);
  // Identical cards share one pile, so a goblin swarm stays readable.
  const worn = new Map<number, Card[]>();
  for (const card of permanents(game))
    if (card.attached !== null) worn.set(card.attached, [...(worn.get(card.attached) ?? []), card]);
  const groups = new Map<string, Card[]>();
  for (const card of cards) {
    const k = [
      card.def,
      card.face,
      card.tapped,
      isType(card, 'Creature') && card.summoningSick,
      JSON.stringify(card.counters),
      card.damage,
      card.tempPower,
      card.tempToughness,
      card.tempKeywords.join(),
      card.attached,
      card.commander,
      JSON.stringify(card.attacking),
      card.blocking,
      cp.atk[card.id]?.id,
      cp.blk[card.id],
      cp.holding === card.id,
      cp.aim === card.id,
      cp.glow.has(card.id),
      cp.picked.some((target) => target.kind === 'card' && target.id === card.id),
      worn.has(card.id) ? card.id : '',
    ].join('|');
    groups.set(k, [...(groups.get(k) ?? []), card]);
  }
  const gs = [...groups.values()];
  const units = gs.reduce((a, group) => a + (group[0].tapped ? 1.36 : 1), 0);
  const gap = 8;
  const cw = Math.max(
    26,
    Math.min((box.h - 8) / 1.395, (box.w - gap * Math.max(0, gs.length - 1)) / Math.max(1, units)),
  );
  return (
    <div className="row" ref={ref} style={{ '--cw': `${cw}px` } as React.CSSProperties}>
      {gs.map((group) => {
        const card = group[0];
        const face = faceOf(card);
        const cr = isType(card, 'Creature');
        const stats = cr ? statsOf(game, card) : null;
        const other = group.find((permanent) => cp.isOpt({ kind: 'card', id: permanent.id }));
        const on = other ?? card;
        const up =
          stats && (stats.power !== face.power || stats.toughness !== face.toughness || card.damage > 0);
        const others = worn.get(card.id);
        const cls = [
          other && 'opt',
          cp.picked.some((target) => target.kind === 'card' && target.id === card.id) && 'sel',
          cp.atk[card.id] || card.attacking ? 'atk' : '',
          cp.blk[card.id] !== undefined || card.blocking !== null ? 'blk' : '',
          cp.holding === card.id && 'sel',
          cp.aim === card.id && 'atk',
          cp.glow.has(card.id) && 'hint',
          card.tapped && 'tapped',
          ((v) => v && `arrive${v.stamp % 2} ${card.token && !cr ? 'coin' : ''}`)(
            group.map((permanent) => cp.fx.arrive.get(permanent.id)).findLast(Boolean),
          ),
        ]
          .filter(Boolean)
          .join(' ');
        return (
          <button
            key={card.id}
            className={`pc ${cls}`}
            data-ids={group.map((permanent) => `c${permanent.id}`).join(' ')}
            onClick={(e) => {
              e.stopPropagation();
              cp.click(on.id, e);
            }}
            onContextMenu={(e) => cp.context(card.id, e)}
            onMouseEnter={(e) => cp.over(card.id, e)}
            onMouseLeave={cp.out}
            aria-label={`${face.name}${group.length > 1 ? `, ${group.length} copies` : ''}${stats ? `, ${stats.power}/${stats.toughness}` : ''}${card.tapped ? ', tapped' : ''}`}
          >
            <span className="face">
              <CardImage def={card.def} face={card.face} />
            </span>
            {group.length > 1 && <em className="qty">×{group.length}</em>}
            {stats && (
              <em className={`ptb ${up ? 'up' : ''}`}>
                {stats.power}/{stats.toughness - card.damage}
              </em>
            )}
            {face.loyalty !== undefined && !cr && <em className="ptb">{card.counters.loyalty ?? 0}</em>}
            {cr &&
              card.summoningSick &&
              card.controller === game.active &&
              !statsOf(game, card).keywords.has('haste') && <em className="tag">New</em>}
            {card.commander && <em className="tag cmd">Commander</em>}
            {Object.entries(card.counters)
              .filter(([k, n]) => n > 0 && k !== 'loyalty')
              .map(([k, n]) => (
                <em key={k} className="ctr">
                  {n} {k}
                </em>
              ))}
            {others && (
              <em className="ctr">{others.map((permanent) => nameOf(game, permanent.id)).join(', ')}</em>
            )}
          </button>
        );
      })}
    </div>
  );
}

// ---------- small pieces ----------
function ZoomCard({ z, g: game, close }: { z: Zoom; g: Game; close?: () => void }) {
  const definition = getDef(z.def);
  const face = definition.faces[z.face] ?? definition.faces[0];
  const card = z.id !== undefined ? game.cards[z.id] : undefined;
  const stats = card && card.zone === 'battlefield' && isType(card, 'Creature') ? statsOf(game, card) : null;
  const kws = stats
    ? [...new Set([...keywordsIn(face.text).map(([k]) => k), ...stats.keywords])]
    : keywordsIn(face.text).map(([k]) => k);
  const help = kws.flatMap((k) => {
    const h = keywordsIn(k)[0];
    return h ? [h] : [];
  });
  const hand = [...face.script.unread];
  JSON.stringify(face.script, (k, v) => {
    if (v && v.op === 'manual') hand.push(v.text);
    return v;
  });
  return (
    <div className={`zoom ${z.left ? 'l' : 'r'}`} onClick={close}>
      <CardImage def={definition} face={z.face} size="large" />
      {(stats || help.length > 0 || hand.length > 0) && (
        <div className="zinfo">
          {stats && card && (
            <p>
              <b>
                Now {stats.power}/{stats.toughness}
              </b>
              {card.damage ? `, ${card.damage} damage this turn` : ''}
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
  g: game,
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
  act: (f: (g: Game) => Verdict | void) => void;
  token: (p: number) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: m.x, top: m.y });
  const [byHand, setByHand] = useState(
    m.p !== undefined ||
      (m.id !== undefined &&
        (game.cards[m.id].controller !== me ||
          !['hand', 'command', 'battlefield'].includes(game.cards[m.id].zone))),
  );
  useLayoutEffect(() => {
    const r = ref.current!.getBoundingClientRect();
    setPos({
      left: Math.max(8, Math.min(m.x, innerWidth - r.width - 8)),
      top: Math.max(8, Math.min(m.y, innerHeight - r.height - 8)),
    });
  }, [m, byHand]);
  const H = (label: string, change: HandChange) => (
    <button key={label} onClick={() => act((state) => changeByHand(state, change))}>
      {label}
    </button>
  );
  if (m.p !== undefined) {
    const player = game.players[m.p];
    const cmds = game.players.flatMap((rival) =>
      rival.id === player.id
        ? []
        : Object.values(game.cards).filter((other) => other.commander && other.owner === rival.id),
    );
    return (
      <div className="menu" ref={ref} style={phone ? undefined : pos} onClick={(e) => e.stopPropagation()}>
        <b>{player.name}</b>
        <div className="pair">
          {H('−5 life', { change: 'life', player: player.id, amount: -5 })}
          {H('−1 life', { change: 'life', player: player.id, amount: -1 })}
          {H('+1 life', { change: 'life', player: player.id, amount: 1 })}
          {H('+5 life', { change: 'life', player: player.id, amount: 5 })}
        </div>
        {H('Draw a card', { change: 'draw', player: player.id, amount: 1 })}
        {H('Mill a card', { change: 'mill', player: player.id, amount: 1 })}
        {(['poison', 'energy', 'experience'] as const).map((k) => (
          <div key={k} className="pair">
            {H(`+1 ${k}`, { change: 'playerCounter', player: player.id, kind: k, amount: 1 })}
            {(player.counters[k] ?? 0) > 0 &&
              H(`−1 ${k}`, { change: 'playerCounter', player: player.id, kind: k, amount: -1 })}
          </div>
        ))}
        {H('Shuffle library', { change: 'shuffle', player: player.id })}
        {H('Untap everything', { change: 'untapAll', player: player.id })}
        {H('Create a Treasure', { change: 'token', player: player.id, token: thing('Treasure') })}
        <button onClick={() => token(player.id)}>Create tokens…</button>
        <div className="pair">
          {['W', 'U', 'B', 'R', 'G', 'C'].map((c) => (
            <button
              key={c}
              title={`Add one ${COLOR_NAME[c]} mana`}
              aria-label={`Add one ${COLOR_NAME[c]} mana`}
              onClick={() =>
                act((state) => changeByHand(state, { change: 'mana', player: player.id, color: c }))
              }
            >
              <Pips cost={[c]} />
            </button>
          ))}
        </div>
        {cmds.map((other) => (
          <Fragment key={other.id}>
            {H(`+1 commander damage from ${nameOf(game, other.id).split(',')[0]}`, {
              change: 'commanderDamage',
              player: player.id,
              id: other.id,
              amount: 1,
            })}
          </Fragment>
        ))}
      </div>
    );
  }
  const id = m.id!;
  const card = game.cards[id];
  const definition = getDef(card.def);
  const mineC = card.controller === me;
  const Btn = ({ t, w: verdict, go }: { t: React.ReactNode; w: Verdict; go: () => void }) => (
    <button disabled={!verdict.ok} onClick={go}>
      {t}
      {!verdict.ok && <small>{verdict.why}</small>}
    </button>
  );
  const cr = isType(card, 'Creature');
  const bf = card.zone === 'battlefield';
  const hosts = permanents(game).filter((other) => isType(other, 'Creature') && other.id !== id);
  return (
    <div
      className={`menu ${phone ? 'withcard' : ''}`}
      ref={ref}
      style={phone ? undefined : pos}
      onClick={(e) => e.stopPropagation()}
    >
      {phone && <CardImage def={card.def} face={card.face} size="large" />}
      <div className="mlist">
        <b>{nameOf(game, id)}</b>
        {!byHand && (
          <>
            {mineC &&
              (card.zone === 'hand' || card.zone === 'command') &&
              (definition.layout === 'modal_dfc' ? definition.faces : definition.faces.slice(0, 1)).map(
                (face, f) => (
                  <Btn
                    key={f}
                    t={
                      <>
                        {face.types.includes('Land') ? 'Play' : 'Cast'} {face.name}{' '}
                        <Pips cost={face.types.includes('Land') ? [] : manaCostOf(game, me, card, f)} />
                      </>
                    }
                    w={face.types.includes('Land') ? canPlayLand(game, me, id, f) : canCast(game, me, id, f)}
                    go={() => play(id, f)}
                  />
                ),
              )}
            {mineC &&
              abilitiesOf(game, card).map(({ ability: a, index: i }) => (
                <Btn
                  key={i}
                  t={a.text.replace(/~/g, nameOf(game, id))}
                  w={canActivate(game, me, id, i)}
                  go={() => use(id, i)}
                />
              ))}
            {mineC &&
              bf &&
              faceOf(card).script.mana.flatMap((a, i) =>
                (a.cost.tap && card.tapped) || !manaAbilityUsable(game, card, a)
                  ? []
                  : [...new Set(a.units.flatMap((u) => abilityColors(game, me, u)))].map((col) => (
                      <button
                        key={`${i}${col}`}
                        onClick={() =>
                          act((state) => {
                            tapMana(state, id, i, col);
                          })
                        }
                      >
                        {a.cost.sacrifice ? 'Sacrifice for' : a.cost.discard ? 'Discard for' : 'Tap for'}{' '}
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
            {faceOf(card).script.unread.length > 0 && (
              <p className="dim">
                By hand: {faceOf(card).script.unread.join(' ').replace(/~/g, nameOf(game, id))}
              </p>
            )}
            <button onClick={() => setByHand(true)}>Change by hand…</button>
          </>
        )}
        {byHand && (
          <>
            {bf && H(card.tapped ? 'Untap' : 'Tap', { change: 'tap', id })}
            {bf && (
              <div className="pair">
                {H('+1/+1 counter', { change: 'counter', id, kind: '+1/+1', amount: 1 })}
                {H('Remove one', { change: 'counter', id, kind: '+1/+1', amount: -1 })}
              </div>
            )}
            {bf && cr && (
              <div className="pair">
                {H('+1/+1 this turn', { change: 'pump', id, power: 1, toughness: 1 })}
                {H('1 damage', { change: 'damage', id, amount: 1 })}
              </div>
            )}
            {bf && faceOf(card).loyalty !== undefined && (
              <div className="pair">
                {H('+1 loyalty', { change: 'counter', id, kind: 'loyalty', amount: 1 })}
                {H('−1 loyalty', { change: 'counter', id, kind: 'loyalty', amount: -1 })}
              </div>
            )}
            {bf && H('Destroy or sacrifice', { change: 'destroy', id })}
            {!bf && H('Put onto the battlefield', { change: 'move', id, to: 'battlefield', controller: me })}
            {card.zone !== 'hand' &&
              H(card.zone === 'library' ? 'Put into hand' : "Return to owner's hand", {
                change: 'move',
                id,
                to: 'hand',
              })}
            {!bf &&
              card.zone !== 'graveyard' &&
              H('Put in the graveyard', { change: 'move', id, to: 'graveyard' })}
            {card.zone !== 'exile' && H('Exile', { change: 'move', id, to: 'exile' })}
            {H('Top of library', { change: 'move', id, to: 'library' })}
            {H('Bottom of library', { change: 'move', id, to: 'library', bottom: true })}
            {bf && H('Create a token copy', { change: 'copy', id })}
            {bf && card.controller !== me && H('Take control', { change: 'control', id, player: me })}
            {bf &&
              card.controller === me &&
              opponents(game, me).map((player) => (
                <Fragment key={player.id}>
                  {H(`Give to ${player.name}`, { change: 'control', id, player: player.id })}
                </Fragment>
              ))}
            {definition.faces.length > 1 && bf && H('Turn over', { change: 'flip', id })}
            {bf && !cr && hosts.length > 0 && (
              <label>
                Attach to
                <select
                  value={card.attached ?? ''}
                  onChange={(e) =>
                    act((state) =>
                      changeByHand(state, {
                        change: 'attach',
                        id,
                        to: e.target.value ? +e.target.value : null,
                      }),
                    )
                  }
                >
                  <option value="">Nothing</option>
                  {hosts.map((other) => (
                    <option key={other.id} value={other.id}>
                      {nameOf(game, other.id)} ({game.players[other.controller].name})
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
        {r.rows[0].games} quick games per option, {r.turns} more turns each{done ? '' : ', still running'}.
      </p>
      <ul>
        {r.rows.map((x, i) => (
          <li key={x.label} className={i === 0 && !r.close ? 'top' : ''}>
            <span>{x.label}</span>
            <i style={{ width: `${12 + 88 * ((x.score - lo) / span)}%` }} />
            <small>
              {mode === 'goldfish'
                ? `${x.dealt.toFixed(1)} damage dealt`
                : `${x.dealt.toFixed(1)} damage dealt, you end near ${Math.round(x.life)} life${x.lost > 0.01 ? `, lost ${Math.round(x.lost * 100)}%` : ''}`}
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
  g: game,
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
  }, [game.log.at(-1)?.number]);
  return (
    <ol className="log" ref={ref} tabIndex={0} aria-label="Game log">
      {game.log.slice(-160).map((line) => (
        <li
          key={line.number}
          className={/^Turn \d+:/.test(line.text) ? 'turn' : ''}
          data-p={line.player}
          onMouseEnter={
            line.card !== undefined && game.cards[line.card] ? (e) => over(line.card!, e) : undefined
          }
          onMouseLeave={out}
        >
          {/^Turn \d+:/.test(line.text) ? (
            line.text
          ) : /^(plays|casts|draws|uses|attacks|blocks|gains|loses|mills|takes|creates|discards|puts|returns|searches|scries|surveils|counters|attaches|pays|wins|gets|will|is) /.test(
              line.text,
            ) ? (
            <>
              <b>{game.players[line.player].name}</b>{' '}
              {game.players[line.player].name === 'You' ? you(line.text) : line.text}
            </>
          ) : (
            line.text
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
  subtypes: [name],
  keywords: [],
  text: TOKEN_TEXT[name],
});
const beast = (name: string, playerId: number, t: number, c: string, kw: string[] = []): TokenSpec => ({
  name,
  power: playerId,
  toughness: t,
  colors: [c],
  types: ['Creature'],
  subtypes: [name],
  keywords: kw,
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
              power: f.p,
              toughness: f.t,
              colors: f.c === 'C' ? [] : [f.c],
              types: ['Creature'],
              subtypes: n.split(' '),
              keywords: f.kw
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
          {PRESETS.map((spec) => (
            <button
              type="button"
              key={spec.name}
              className="btn"
              onClick={() => go(spec, Math.max(1, Math.min(40, f.n)))}
            >
              {spec.power !== undefined && `${spec.power}/${spec.toughness} `}
              {spec.name}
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
