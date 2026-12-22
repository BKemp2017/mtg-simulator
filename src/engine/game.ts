// The referee: turn structure, stack, combat, commander rules. Every public action mutates `g`
// and then runs `pump`, which advances the game until somebody has a decision to make.
import type {
  Activated,
  Answer,
  CardInst,
  Cost,
  Effect,
  Filter,
  Game,
  Lki,
  Mode,
  Pending,
  Phase,
  Player,
  Pool,
  Seat,
  Sel,
  Skill,
  StackItem,
  Target,
  TargetSpec,
  TokenSpec,
  Trigger,
  TriggerOn,
  Who,
  Zone,
} from './types.ts';
import { defineToken, getDef } from './cards.ts';
import { abilityColors, planMana } from './mana.ts';
import {
  alive,
  attackers,
  canAttack,
  canBlock,
  countF,
  defenderPlayer,
  faceOf,
  has,
  isType,
  lkiOf,
  manaOn,
  matches,
  nameOf,
  numOf,
  opps,
  permanents,
  sameTarget,
  statics,
  stats,
} from './state.ts';

const emptyPool = (): Pool => ({ W: 0, U: 0, B: 0, R: 0, G: 0, C: 0 });
export function rand(g: Game): number {
  g.rng = (g.rng + 0x6d2b79f5) | 0;
  let t = Math.imul(g.rng ^ (g.rng >>> 15), 1 | g.rng);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
export function shuffle(g: Game, a: number[]) {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand(g) * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
}

export function shuffleLibrary(g: Game, P: Player) {
  shuffle(g, P.library);
  P.shuffles++;
}

export function say(g: Game, p: number, text: string, card?: number, teach?: string) {
  if (g.quiet) return;
  g.log.push({ n: ++g.logN, turn: g.turn, p, text, card, teach });
  if (g.log.length > 400) g.log.splice(0, 100);
}

// ---------- setup ----------
export interface SeatSpec {
  name: string;
  seat: Seat;
  commanders: string[];
  cards: string[];
  first?: boolean;
}
export function newGame(o: {
  mode: Mode;
  seats: SeatSpec[];
  seed?: number;
  hordeSetup?: number;
  start?: number;
  skill?: Skill;
}): Game {
  const g: Game = {
    mode: o.mode,
    players: [],
    cards: {},
    nextId: 1,
    rng: o.seed ?? Math.floor(Math.random() * 2 ** 31),
    active: o.start ?? 0,
    turn: 0,
    phase: 'setup',
    stage: 0,
    stack: [],
    triggers: [],
    pending: null,
    pid: 0,
    blocksLeft: [],
    attacked: false,
    extraCombats: 0,
    extraTurns: 0,
    hordeSetup: Math.max(0, (o.hordeSetup ?? 0) - 1),
    first: o.start ?? 0,
    skill: o.skill ?? 'normal',
    log: [],
    logN: 0,
    winner: null,
    over: false,
    v: 1,
    quiet: false,
    asked: [],
  };
  o.seats.forEach((s, i) => {
    const identity = [...new Set(s.commanders.flatMap((d) => getDef(d).identity))];
    const p: Player = {
      id: i,
      name: s.name,
      seat: s.seat,
      life: s.seat === 'horde' ? 0 : 40,
      lost: false,
      library: [],
      hand: [],
      battlefield: [],
      graveyard: [],
      exile: [],
      command: [],
      pool: emptyPool(),
      lands: 0,
      extraLands: 0,
      cast: {},
      cmdDmg: {},
      identity,
      mulligans: 0,
      drewEmpty: false,
      dealt: 0,
      shuffles: 0,
      counters: {},
    };
    g.players.push(p);
    for (const d of s.cards) p.library.push(make(g, d, i, 'library').id);
    for (const d of s.commanders) {
      const c = make(g, d, i, 'command');
      c.commander = true;
      p.command.push(c.id);
      p.cast[c.id] = 0;
    }
    shuffle(g, p.library);
    if (s.seat === 'human' || s.seat === 'ai') for (let k = 0; k < 7; k++) p.hand.push(draw1(g, p)!);
  });
  g.asked = [];
  pump(g);
  return g;
}
function draw1(g: Game, p: Player): number | null {
  const id = p.library.pop();
  if (id === undefined) return null;
  g.cards[id].zone = 'hand';
  return id;
}
export function make(g: Game, def: string, owner: number, zone: Zone): CardInst {
  const c: CardInst = {
    id: g.nextId++,
    def,
    face: 0,
    owner,
    ctrl: owner,
    zone,
    tapped: false,
    sick: true,
    dmg: 0,
    dt: false,
    counters: {},
    tp: 0,
    tt: 0,
    tkw: [],
    attached: null,
    commander: false,
    token: !!getDef(def).token,
    attacking: null,
    blocking: null,
    blocked: false,
    used: [],
    spent: undefined,
    skipUntap: false,
    crewed: false,
    cz: false,
    shock: 0,
    loose: false,
  };
  g.cards[c.id] = c;
  return c;
}

// ---------- zones ----------
const zoneList = (g: Game, c: CardInst): number[] | null =>
  c.zone === 'stack' || c.zone === 'gone'
    ? null
    : g.players[c.zone === 'battlefield' ? c.ctrl : c.owner][c.zone];
function pluck(g: Game, c: CardInst) {
  const l = zoneList(g, c);
  if (l) {
    const i = l.indexOf(c.id);
    if (i >= 0) l.splice(i, 1);
  }
}
function reset(c: CardInst) {
  Object.assign(c, {
    tapped: false,
    sick: true,
    dmg: 0,
    dt: false,
    counters: {},
    tp: 0,
    tt: 0,
    tkw: [],
    attached: null,
    attacking: null,
    blocking: null,
    blocked: false,
    used: [],
    spent: undefined,
    skipUntap: false,
    crewed: false,
    cz: false,
    shock: 0,
    loose: false,
  });
}

export function move(
  g: Game,
  id: number,
  to: Zone,
  o: { tapped?: boolean; ctrl?: number; bottom?: boolean; face?: number; keep?: boolean } = {},
) {
  const c = g.cards[id];
  if (!c || c.zone === 'gone') return;
  const was = c.zone;
  g.v++;
  if (was === 'battlefield' && to === 'graveyard' && c.counters.finality > 0) to = 'exile'; // 122.1h
  pluck(g, c);
  if (was === 'battlefield')
    for (const x of permanents(g))
      if (x.attached === id) {
        x.attached = null;
        x.loose = true;
      }
  if (c.token && to !== 'battlefield') {
    c.zone = 'gone';
    return;
  }
  reset(c);
  c.zone = to;
  if (
    c.commander &&
    g.phase !== 'setup' &&
    ['graveyard', 'exile', 'hand', 'library'].includes(to) &&
    !(was === 'library' && to === 'hand')
  )
    c.cz = true;
  if (to !== 'battlefield' && to !== 'stack') {
    c.face = 0;
    c.ctrl = c.owner;
  }
  if (to === 'stack' || to === 'gone') return;
  if (to === 'battlefield') {
    c.ctrl = o.ctrl ?? c.ctrl;
    if (o.face !== undefined) c.face = o.face;
    g.players[c.ctrl].battlefield.push(id);
    g.v++;
    const e = faceOf(c).script.enters;
    let tapped = !!o.tapped;
    if (e.tapped) {
      const u = e.unless;
      let ok = false;
      if (u === 'twoOpps') ok = opps(g, c.ctrl).length >= 2;
      else if (u) {
        const n = countF(g, u.count, c.ctrl) - (matches(g, c, u.count, c.ctrl) ? 1 : 0);
        ok = (u.min === undefined || n >= u.min) && (u.max === undefined || n <= u.max);
      }
      if (!ok) tapped = true;
    }
    if (e.shock && !tapped) {
      tapped = true;
      c.shock = e.shock;
    }
    c.tapped = tapped;
    const F = faceOf(c);
    if (F.loyalty) c.counters.loyalty = F.loyalty;
    if (e.counters)
      c.counters[e.counters.kind] = (c.counters[e.counters.kind] ?? 0) + numOf(g, e.counters.n, c.ctrl, c);
    g.v++;
    fire(g, 'etb', { card: c });
  } else {
    const l = g.players[c.owner][to as 'hand'];
    if (o.bottom) l.unshift(id);
    else l.push(id);
  }
}

export const tally = (ns: string[]) => {
  const m = new Map<string, number>();
  for (const n of ns) m.set(n, (m.get(n) ?? 0) + 1);
  return [...m].map(([n, k]) => (k > 1 ? `${k}× ${n}` : n)).join(', ');
};
/** Creatures dying together all see each other die. */
function die(g: Game, ids: number[], verb = 'dies') {
  const cs = ids.map((i) => g.cards[i]).filter((c) => c && c.zone === 'battlefield');
  const l = cs.map((c) => lkiOf(g, c));
  cs.forEach((c, i) => {
    fire(g, 'dies', { card: c, lki: l[i] });
  });
  for (const p of new Set(cs.map((c) => c.ctrl))) {
    const l2 = cs.filter((c) => c.ctrl === p);
    say(
      g,
      p,
      l2.length === 1
        ? `${nameOf(g, l2[0].id)} ${isType(l2[0], 'Creature') ? verb : 'is put into the graveyard'}.`
        : `loses ${tally(l2.map((c) => nameOf(g, c.id)))}.`,
      l2[0].id,
    );
  }
  cs.forEach((c) => move(g, c.id, 'graveyard'));
}

// ---------- triggers ----------
interface Ev {
  card?: CardInst;
  player?: number;
  lki?: Lki;
  def?: Target;
  combat?: boolean;
}
function fire(g: Game, on: TriggerOn, ev: Ev) {
  for (const P of g.players)
    for (const id of P.battlefield) {
      const c = g.cards[id];
      const trs = faceOf(c).script.triggers;
      for (let i = 0; i < trs.length; i++) {
        const t = trs[i];
        if (t.on === on && triggers(g, c, t, ev)) queue(g, c, t, ev);
      }
    }
}
function triggers(g: Game, c: CardInst, t: Trigger, ev: Ev): boolean {
  if (t.turn && ev.player !== undefined) {
    if (t.turn === 'you' && ev.player !== c.ctrl) return false;
    if (t.turn === 'opp' && ev.player === c.ctrl) return false;
  }
  if (t.on === 'youAttack' && ev.player !== c.ctrl) return false;
  if (t.on === 'sacrificed' && ev.player !== c.ctrl) return false;
  if (t.combatOnly && !ev.combat) return false;
  if (t.subj === 'self') {
    if (ev.card?.id !== c.id) return false;
  } else if (t.subj === 'attached') {
    if (!ev.card || c.attached !== ev.card.id) return false;
  } else if (t.subj && ev.card) {
    if (!(t.selfToo && ev.card.id === c.id) && !matches(g, ev.card, t.subj, c.ctrl, c.id)) return false;
  }
  if (t.cond) {
    if ('mostLife' in t.cond) {
      const d = ev.def ? defenderPlayer(g, ev.def) : -1;
      const top = Math.max(
        ...alive(g)
          .filter((p) => p.seat !== 'horde')
          .map((p) => p.life),
      );
      if (d < 0 || g.players[d].life < top) return false;
    } else if (countF(g, t.cond.count, c.ctrl, c.id) < t.cond.min) return false;
  }
  return true;
}
function queue(g: Game, c: CardInst, t: Trigger, ev: Ev) {
  if (t.batch && g.triggers.some((x) => x.card === c.id && x.text === t.text)) return;
  g.triggers.push(
    item(g, 'ability', c, t.effects, t.text, {
      card: ev.card?.id,
      player: ev.player ?? ev.lki?.ctrl,
      lki: ev.lki,
      def: ev.def,
    }),
  );
}
function item(
  g: Game,
  kind: 'spell' | 'ability',
  c: CardInst,
  effects: Effect[],
  text: string,
  trig?: StackItem['trig'],
): StackItem {
  return {
    id: g.nextId++,
    kind,
    card: c.id,
    face: c.face,
    ctrl: c.ctrl,
    text: text.replace(/~/g, faceOf(c).name),
    effects: effects.slice(),
    targets: effects.map(() => null),
    x: 0,
    announced: false,
    asked: [],
    resolving: false,
    i: 0,
    ans: null,
    prev: 0,
    last: [],
    first: [],
    lki: null,
    trig,
  };
}

// ---------- targets ----------
export function specOf(e: Effect): TargetSpec | null {
  if ('to' in e && e.to && (e.to as Sel).sel === 'target') return (e.to as Extract<Sel, { sel: 'target' }>).t;
  if (e.op === 'recur' || e.op === 'counter') return e.t;
  const who = 'who' in e ? e.who : e.op === 'damage' && e.to.sel === 'who' ? e.to.who : null;
  if (who === 'target') return { players: 'any', min: 1, max: 1 };
  if (who === 'targetOpp') return { players: 'opp', min: 1, max: 1 };
  return null;
}
const whoTarget = (e: Effect) =>
  ('who' in e && (e.who === 'target' || e.who === 'targetOpp')) ||
  (e.op === 'damage' && e.to.sel === 'who' && (e.to.who === 'target' || e.to.who === 'targetOpp'));
export function options(g: Game, t: TargetSpec, you: number, src?: number): Target[] {
  const out: Target[] = [];
  const s = src !== undefined ? g.cards[src] : undefined;
  const col = s ? faceOf(s).colors : [];
  if (t.players)
    for (const p of alive(g)) if (t.players === 'any' || p.id !== you) out.push({ t: 'player', id: p.id });
  if (t.f)
    for (const c of permanents(g)) {
      if (!matches(g, c, t.f, you, src)) continue;
      const k = stats(g, c);
      if (k.kw.has('shroud') || (k.kw.has('hexproof') && c.ctrl !== you) || col.some((x) => k.pro.has(x)))
        continue;
      out.push({ t: 'card', id: c.id });
    }
  if (t.gy)
    for (const p of g.players)
      if (t.gy.whose === 'any' || p.id === you)
        for (const id of p.graveyard) if (matches(g, g.cards[id], t.gy.f, you)) out.push({ t: 'card', id });
  if (t.spell)
    for (const i of g.stack)
      if (i.kind === 'spell' && i.card !== src && matches(g, g.cards[i.card], t.spell, you))
        out.push({ t: 'stack', id: i.id });
  return out;
}
const HARM = new Set([
  'damage',
  'destroy',
  'exile',
  'bounce',
  'tap',
  'steal',
  'tuck',
  'lose',
  'discard',
  'mill',
  'sacrifice',
  'exileGy',
  'fight',
  'counter',
]);
export const isHarm = (e: Effect): boolean =>
  HARM.has(e.op) ||
  (e.op === 'pump' && (!!e.neg?.[1] || e.kw.includes('cantblock') || e.kw.includes('pacified'))) ||
  (e.op === 'counters' && e.kind.startsWith('-'));

function ask(g: Game, p: Omit<Pending, 'id'>) {
  g.pending = { ...p, id: ++g.pid };
}

/** Returns false while waiting for the player to choose. */
function chooseTargets(g: Game, it: StackItem, i: number): boolean {
  const e = it.effects[i];
  const spec = specOf(e);
  if (!spec || it.targets[i]) return true;
  if (whoTarget(e)) {
    const j = it.effects.findIndex((x, k) => k < i && whoTarget(x) && it.targets[k]);
    if (j >= 0) {
      it.targets[i] = it.targets[j];
      return true;
    }
  }
  if (it.ans?.targets) {
    let ts = it.ans.targets;
    it.ans = null;
    it.targets[i] = ts;
    for (const t of ts)
      if (t.t === 'card' && g.cards[t.id].ctrl !== it.ctrl && g.cards[t.id].zone === 'battlefield') {
        const w = faceOf(g.cards[t.id]).script.ward;
        if (!w) continue;
        const pl = planMana(g, it.ctrl, [String(w)]);
        if (pl) {
          pay(g, it.ctrl, [String(w)]);
          say(g, it.ctrl, `Paid {${w}} for ward on ${nameOf(g, t.id)}.`, t.id);
        } else {
          say(g, it.ctrl, `Ward: couldn't pay {${w}}, so targeting ${nameOf(g, t.id)} is countered.`, t.id);
          ts = [];
          it.targets[i] = [];
        }
      }
    return true;
  }
  let opt = options(g, spec, it.ctrl, it.card);
  if (it.effects[i - 1]?.op === 'pick' || e.op === 'damage')
    opt = opt.filter(
      (o) =>
        !it.targets.some(
          (ts, k) => k < i && ts?.some((t) => sameTarget(t, o)) && specOf(it.effects[k]) !== null,
        ),
    );
  if (!opt.length) {
    it.targets[i] = [];
    return true;
  }
  const src = faceOf(g.cards[it.card]).name;
  const harm = isHarm(e);
  const div = e.op === 'damage' && e.divided;
  ask(g, {
    player: it.ctrl,
    kind: 'target',
    title:
      spec.max > 1
        ? `${src}: choose up to ${Math.min(spec.max, opt.length)} targets`
        : `${src}: choose a target`,
    text: it.text,
    source: it.card,
    options: opt,
    min: Math.min(spec.min, opt.length),
    max: Math.min(div ? numOf(g, e.n, it.ctrl, g.cards[it.card], it) : spec.max, opt.length),
    intent: harm ? 'harm' : 'help',
    op: e.op,
    amount: e.op === 'damage' ? numOf(g, e.n, it.ctrl, g.cards[it.card], it) : undefined,
  });
  return false;
}

// ---------- paying ----------
export function pay(g: Game, p: number, cost: string[], x = 0, skip?: number): boolean {
  const plan = planMana(g, p, cost, x, skip);
  if (!plan) return false;
  const P = g.players[p];
  g.v++;
  for (const c of plan.pool) P.pool[c as 'C']--;
  P.life -= plan.life;
  const done = new Set<number>();
  for (const u of plan.units) {
    if (!done.has(u.src)) {
      done.add(u.src);
      tapForMana(g, u.src, u.ab);
      if (u.pain) P.life -= u.pain;
    }
  }
  for (const s of plan.spare) P.pool[s.color as 'C']++;
  return true;
}
function tapForMana(g: Game, id: number, ab: number) {
  const c = g.cards[id];
  const a = faceOf(c).script.mana[ab];
  if (a?.cost.tap) c.tapped = true;
  if (a?.cost.sacSelf) {
    fire(g, 'sacrificed', { card: c, player: c.ctrl });
    fire(g, 'dies', { card: c, lki: lkiOf(g, c) });
    move(g, id, 'graveyard');
  }
}
export function tapMana(g: Game, id: number, ab: number, color: string, paid?: number) {
  const c = g.cards[id];
  const a = faceOf(c).script.mana[ab];
  const P = g.players[c.ctrl];
  if (
    !a ||
    g.over ||
    (a.cost.tap && c.tapped) ||
    !manaOn(g, c, a) ||
    (a.pain && P.life <= a.pain && a.cost.life)
  )
    return;
  if (a.cost.tap && isType(c, 'Creature') && c.sick && !has(g, c, 'haste')) return;
  if ((a.cost.sac || a.cost.discard) && paid === undefined) {
    if (g.pending) return;
    const pool = a.cost.sac
      ? P.battlefield.filter((i) => matches(g, g.cards[i], a.cost.sac!, P.id, id))
      : P.hand;
    if (!pool.length) return;
    ask(g, {
      player: P.id,
      kind: 'cards',
      title: `${nameOf(g, id)}: ${a.cost.sac ? 'sacrifice' : 'discard'} what?`,
      text: 'This pays for the mana.',
      options: cardsT(pool),
      min: 1,
      max: 1,
      intent: 'lose',
      source: id,
      op: 'manaCost',
      amount: ab,
      modes: [color],
      optional: true,
    });
    return;
  }
  if (a.cost.mana.length && !pay(g, c.ctrl, a.cost.mana, 0, id)) return;
  if (paid !== undefined) {
    const v = g.cards[paid];
    if (a.cost.sac) {
      fire(g, 'sacrificed', { card: v, player: P.id });
      die(g, [paid], 'is sacrificed');
    } else discard(g, P.id, paid);
  }
  tapForMana(g, id, ab);
  if (a.pain) P.life -= a.pain;
  g.v++;
  for (const u of a.units) {
    const cs = abilityColors(g, c.ctrl, u);
    const pick = cs.includes(color) ? color : cs[0];
    if (pick) P.pool[pick as 'C']++;
  }
}

function nonManaOk(g: Game, p: number, c: Cost, self: CardInst): boolean {
  const P = g.players[p];
  if (c.tap && (self.tapped || (isType(self, 'Creature') && self.sick && !has(g, self, 'haste'))))
    return false;
  if (c.life && P.life <= c.life) return false;
  if (c.discard && c.discard > 0 && P.hand.filter((i) => i !== self.id).length < c.discard) return false;
  if (c.sac && countF(g, { ...c.sac, ctrl: 'you' }, p, self.id) < (c.sacN ?? 1)) return false;
  if (c.loyalty !== undefined && c.loyalty < 0 && (self.counters.loyalty ?? 0) < -c.loyalty) return false;
  return true;
}
function payNonMana(g: Game, p: number, c: Cost, self: CardInst, it: StackItem) {
  if (c.tap) self.tapped = true;
  if (c.life) g.players[p].life -= c.life;
  if (c.loyalty !== undefined) self.counters.loyalty = (self.counters.loyalty ?? 0) + c.loyalty;
  // Sacrifices and discards made as costs are asked for first, as extra steps before targets.
  const pre: Effect[] = [];
  if (c.sac) pre.push({ op: 'sacrifice', n: { k: 'n', v: c.sacN ?? 1 }, who: 'you', f: c.sac });
  if (c.discard && c.discard > 0) pre.push({ op: 'discard', n: { k: 'n', v: c.discard }, who: 'you' });
  if (pre.length) {
    it.effects.unshift(...pre);
    it.targets.unshift(...pre.map(() => null));
  }
  if (c.sacSelf) {
    fire(g, 'sacrificed', { card: self, player: p });
    die(g, [self.id], 'is sacrificed');
  }
  if (c.discard === -1) {
    move(g, self.id, 'graveyard');
    fire(g, 'discards', { player: p, card: self });
  }
  g.v++;
}

// ---------- what can I do? ----------
export const sorceryTime = (g: Game, p: number) =>
  g.active === p && (g.phase === 'main1' || g.phase === 'main2') && !g.stack.length && !g.pending;
export const hasTiming = (g: Game, p: number) =>
  !g.over &&
  (sorceryTime(g, p) ||
    (g.pending?.kind === 'respond' && g.pending.player === p) ||
    (!g.pending && g.active === p && g.phase === 'attackers'));
export function costOf(g: Game, p: number, c: CardInst, face = 0): string[] {
  const F = getDef(c.def).faces[face];
  const cost = F.cost.slice();
  let cut = 0;
  if (c.zone === 'command') cost.push(String(2 * (g.players[p].cast[c.id] ?? 0)));
  for (const { src, st } of statics(g))
    if (st.s === 'reduce' && src.ctrl === p && matches(g, c, st.f, p, src.id, true)) cut += st.n;
  for (const s of F.script.statics) if (s.s === 'selfReduce') cut += s.n * numOf(g, s.per, p, c);
  if (cut)
    for (let i = 0; i < cost.length && cut; i++)
      if (/^\d+$/.test(cost[i])) {
        const k = Math.min(cut, +cost[i]);
        cost[i] = String(+cost[i] - k);
        cut -= k;
      }
  return cost;
}
export const isInstant = (g: Game, c: CardInst, face = 0) => {
  const F = getDef(c.def).faces[face];
  return F.types.includes('Instant') || F.script.keywords.includes('flash');
};
export function landsLeft(g: Game, p: number) {
  let n = 1 + g.players[p].extraLands;
  for (const { src, st } of statics(g)) if (st.s === 'extraLand' && src.ctrl === p) n += st.n;
  return n - g.players[p].lands;
}
export type Why = { ok: true } | { ok: false; why: string };
const no = (why: string): Why => ({ ok: false, why });
export function canPlayLand(g: Game, p: number, id: number, face = 0): Why {
  const c = g.cards[id];
  if (!getDef(c.def).faces[face]?.types.includes('Land')) return no('Not a land.');
  if (c.zone !== 'hand' || c.owner !== p) return no('You can only play lands from your hand.');
  if (!sorceryTime(g, p)) return no('Lands can only be played in your own main phase.');
  if (landsLeft(g, p) <= 0) return no("You've already played a land this turn.");
  return { ok: true };
}
export function hasTargets(g: Game, effs: Effect[], p: number, src: number): boolean {
  return effs.every((e) => {
    if (e.op === 'modal') return e.modes.some((m) => hasTargets(g, m.effects, p, src));
    const s = specOf(e);
    return !s || s.min === 0 || options(g, s, p, src).length >= s.min;
  });
}
export function canCast(g: Game, p: number, id: number, face = 0, x = 0): Why {
  const c = g.cards[id];
  const F = getDef(c.def).faces[face];
  if (!F || F.types.includes('Land')) return no('Lands are played, not cast.');
  if (c.owner !== p || (c.zone !== 'hand' && c.zone !== 'command'))
    return no("You can't cast that from there.");
  if (!hasTiming(g, p))
    return no(
      g.active === p
        ? 'Finish the current step first.'
        : "It's not your turn. Only instants and flash cards can be cast now.",
    );
  if (!sorceryTime(g, p) && !isInstant(g, c, face))
    return no(`${F.types.at(-1)}s can only be cast in your main phase with nothing else happening.`);
  if (!planMana(g, p, costOf(g, p, c, face), x))
    return no(
      `Not enough mana, or not the right colors. It costs ${
        costOf(g, p, c, face)
          .filter((s) => s !== '0')
          .map((s) => `{${s}}`)
          .join('') || '{0}'
      }.`,
    );
  if (F.script.addCost && !nonManaOk(g, p, F.script.addCost, c)) return no("You can't pay its extra cost.");
  if (F.script.enchant && !options(g, F.script.enchant, p, id).length)
    return no("There's nothing it can enchant.");
  if ((F.types.includes('Instant') || F.types.includes('Sorcery')) && !hasTargets(g, F.script.spell, p, id))
    return no('There are no legal targets for it.');
  return { ok: true };
}
export function abilitiesOf(g: Game, c: CardInst): { i: number; a: Activated }[] {
  const z = c.zone === 'hand' ? 'hand' : 'battlefield';
  return faceOf(c)
    .script.activated.map((a, i) => ({ a, i }))
    .filter(({ a }) => (a.zone ?? 'battlefield') === z && c.zone === z);
}
export function canActivate(g: Game, p: number, id: number, i: number, x = 0): Why {
  const c = g.cards[id];
  const a = faceOf(c).script.activated[i];
  if (!a || c.ctrl !== p) return no("You don't control it.");
  if (!hasTiming(g, p)) return no('Finish the current step first.');
  if (a.sorcery && !sorceryTime(g, p)) return no('That ability works only in your main phase.');
  if (a.ever && c.spent?.includes(i)) return no('This can only be used once.');
  if (
    a.once &&
    (a.cost.loyalty !== undefined
      ? c.used.some((u) => faceOf(c).script.activated[u]?.cost.loyalty !== undefined)
      : c.used.includes(i))
  )
    return no('Already used this turn.');
  if (!nonManaOk(g, p, a.cost, c))
    return no(
      a.cost.tap && c.sick && isType(c, 'Creature')
        ? 'It just arrived. Creatures need a turn before using {T} abilities.'
        : "You can't pay the cost.",
    );
  if (!planMana(g, p, a.cost.mana, x, a.cost.tap || a.cost.sacSelf ? id : undefined))
    return no('Not enough mana.');
  if (a.effects[0]?.op === 'crew' && crewWith(g, c, a.effects[0].n) === null)
    return no('Not enough untapped creature power to crew it.');
  if (!hasTargets(g, a.effects, p, id)) return no('There are no legal targets.');
  return { ok: true };
}
function crewWith(g: Game, v: CardInst, n: number): number[] | null {
  const cs = g.players[v.ctrl].battlefield
    .map((i) => g.cards[i])
    .filter((c) => c.id !== v.id && !c.tapped && isType(c, 'Creature'))
    .sort((a, b) => stats(g, a).p - stats(g, b).p);
  const one = cs.find((c) => stats(g, c).p >= n);
  if (one) return [one.id];
  const out: number[] = [];
  let s = 0;
  for (const c of cs) {
    out.push(c.id);
    s += stats(g, c).p;
    if (s >= n) return out;
  }
  return null;
}

// ---------- actions ----------
export function playLand(g: Game, p: number, id: number, face = 0): Why {
  const w = canPlayLand(g, p, id, face);
  if (!w.ok) return w;
  g.players[p].lands++;
  move(g, id, 'battlefield', { ctrl: p, face });
  say(g, p, `plays ${nameOf(g, id)}${g.cards[id].tapped ? ' (tapped)' : ''}.`, id);
  pump(g);
  return { ok: true };
}
export function cast(g: Game, p: number, id: number, o: { face?: number; x?: number } = {}): Why {
  const w = canCast(g, p, id, o.face, o.x);
  if (!w.ok) return w;
  const c = g.cards[id];
  const face = o.face ?? 0;
  const cost = costOf(g, p, c, face);
  if (g.pending?.kind === 'respond') g.pending = null;
  const from = c.zone;
  pay(g, p, cost, o.x ?? 0);
  if (from === 'command') g.players[p].cast[id]++;
  move(g, id, 'stack');
  c.face = face;
  c.ctrl = p;
  const F = faceOf(c);
  const perm = !F.types.includes('Instant') && !F.types.includes('Sorcery');
  const it = item(
    g,
    'spell',
    c,
    perm
      ? F.script.enchant
        ? [{ op: 'attach', to: { sel: 'target', t: F.script.enchant } }]
        : []
      : F.script.spell.length
        ? F.script.spell
        : F.script.unread.length
          ? [{ op: 'manual', text: F.text }]
          : [],
    F.text,
  );
  it.x = o.x ?? 0;
  g.stack.push(it);
  say(g, p, `casts ${F.name}${o.x ? ` with X = ${o.x}` : ''}.`, id);
  if (F.script.addCost) payNonMana(g, p, F.script.addCost, c, it);
  fire(g, 'cast', { card: c, player: p });
  pump(g);
  return { ok: true };
}
export function activate(g: Game, p: number, id: number, i: number, x = 0): Why {
  const w = canActivate(g, p, id, i, x);
  if (!w.ok) return w;
  const c = g.cards[id];
  const a = faceOf(c).script.activated[i];
  if (g.pending?.kind === 'respond') g.pending = null;
  pay(g, p, a.cost.mana, x, a.cost.tap || a.cost.sacSelf ? id : undefined);
  c.used.push(i);
  if (a.ever) (c.spent ??= []).push(i);
  const it = item(g, 'ability', c, a.effects, a.text);
  it.ctrl = p;
  it.x = x;
  if (a.effects[0]?.op === 'crew') for (const k of crewWith(g, c, a.effects[0].n)!) g.cards[k].tapped = true;
  g.stack.push(it);
  say(g, p, `uses ${faceOf(c).name}${a.label ? ` (${a.label})` : ''}.`, id);
  payNonMana(g, p, a.cost, c, it);
  pump(g);
  return { ok: true };
}
/** Leave the current main phase. */
export function next(g: Game) {
  if (g.over || g.pending || g.stack.length) return;
  if (g.phase === 'main1') enter(g, 'combat');
  else if (g.phase === 'main2') enter(g, 'end');
  else return;
  pump(g);
}
export function declareAttack(g: Game, ds: { id: number; def: Target }[]) {
  if (g.phase !== 'attackers' || g.stage) return;
  g.stage = 1;
  const ok = ds.filter((d) => canAttack(g, g.cards[d.id]) && g.cards[d.id].ctrl === g.active);
  for (const id of g.players[g.active].battlefield) {
    const c = g.cards[id];
    const f = opps(g, g.active)[0];
    if (f && has(g, c, 'mustattack') && canAttack(g, c) && !ok.some((d) => d.id === id)) {
      ok.push({ id, def: { t: 'player', id: f.id } });
      say(g, g.active, `has to attack with ${nameOf(g, id)}.`, id);
    }
  } // 508.1d
  for (const d of ok) {
    const c = g.cards[d.id];
    c.attacking = d.def;
    if (!has(g, c, 'vigilance')) c.tapped = true;
  }
  g.v++;
  if (ok.length) {
    g.attacked = true;
    const by = new Map<string, string[]>();
    for (const d of ok) {
      const n = d.def.t === 'player' ? g.players[d.def.id].name : nameOf(g, d.def.id);
      by.set(n, [...(by.get(n) ?? []), nameOf(g, d.id)]);
    }
    for (const [n, l] of by) say(g, g.active, `attacks ${n} with ${tally(l)}.`, ok[0].id);
  }
  for (const d of ok)
    fire(g, 'attacks', { card: g.cards[d.id], player: defenderPlayer(g, d.def), def: d.def });
  if (ok.length) fire(g, 'youAttack', { player: g.active });
  pump(g);
}
export function declareBlocks(g: Game, p: number, bs: { blocker: number; attacker: number }[]) {
  if (g.phase !== 'blockers' || g.blocksLeft[0] !== p) return;
  g.blocksLeft.shift();
  const per = new Map<number, number[]>();
  for (const b of bs) {
    const B = g.cards[b.blocker],
      A = g.cards[b.attacker];
    if (B.ctrl === p && A.attacking && defenderPlayer(g, A.attacking) === p && canBlock(g, B, A))
      per.set(A.id, [...(per.get(A.id) ?? []), B.id]);
  }
  for (const [a, l] of per) {
    const A = g.cards[a];
    if (has(g, A, 'menace') && l.length < 2) continue;
    A.blocked = true;
    for (const b of l) {
      g.cards[b].blocking = a;
      fire(g, 'blocks', { card: g.cards[b] });
    }
    say(g, p, `blocks ${nameOf(g, a)} with ${l.map((x) => nameOf(g, x)).join(' and ')}.`, l[0]);
  }
  g.v++;
  pump(g);
}
/** 103.5c: the first mulligan is free in multiplayer games. Solo practice modes are just as kind. */
const freeMulligans = (g: Game) => (g.mode === 'duel' ? 0 : 1);
export function answer(g: Game, a: Answer) {
  const q = g.pending;
  if (!q) return;
  g.pending = null;
  if (q.op === 'cz') {
    const c = g.cards[q.source!];
    if (a.yes) {
      const cmd = nameOf(g, c.id);
      move(g, c.id, 'command');
      say(
        g,
        c.owner,
        `${cmd} goes back to the command zone.`,
        c.id,
        'You can cast your commander again from the command zone. It costs {2} more each time you do.',
      );
    }
    pump(g);
    return;
  }
  if (q.op === 'shock') {
    const c = g.cards[q.source!];
    if (a.yes) payShock(g, c, q.amount ?? 2);
    pump(g);
    return;
  }
  if (q.op === 'manaCost') {
    const v = a.targets?.[0]?.id;
    if (v !== undefined) tapMana(g, q.source!, q.amount!, q.modes![0], v);
    pump(g);
    return;
  }
  if (q.op === 'legend') {
    const keep = a.targets?.[0]?.id ?? q.options![0].id;
    die(
      g,
      q.options!.map((o) => o.id).filter((id) => id !== keep),
      'is put into the graveyard',
    );
    pump(g);
    return;
  }
  if (q.kind === 'mulligan') {
    const P = g.players[q.player];
    if (a.yes) {
      g.asked.push(q.player);
      const k = Math.min(6, P.mulligans - freeMulligans(g));
      if (k > 0)
        ask(g, {
          player: P.id,
          kind: 'bottom',
          title: `Put ${k} card${k > 1 ? 's' : ''} on the bottom of your library`,
          text: freeMulligans(g)
            ? 'Your first mulligan was free. After that, each one costs you a card.'
            : 'Each mulligan costs you a card in a two-player game.',
          options: P.hand.map((id) => ({ t: 'card', id })),
          min: k,
          max: k,
          intent: 'lose',
        });
    } else {
      P.mulligans++;
      for (const id of P.hand) g.cards[id].zone = 'library';
      P.library.push(...P.hand);
      P.hand = [];
      shuffleLibrary(g, P);
      for (let k = 0; k < 7; k++) P.hand.push(draw1(g, P)!);
      say(g, P.id, 'takes a mulligan.');
    }
    pump(g);
    return;
  }
  if (q.kind === 'bottom') {
    for (const t of a.targets ?? []) move(g, t.id, 'library', { bottom: true });
    pump(g);
    return;
  }
  if (q.op === 'cleanup') {
    for (const t of a.targets ?? []) discard(g, q.player, t.id);
    pump(g);
    return;
  }
  if (q.kind === 'respond') {
    const top = g.stack.at(-1);
    if (top) top.asked.push(q.player);
    else g.asked.push(q.player);
    pump(g);
    return;
  }
  const it = g.stack.at(-1);
  if (it) it.ans = a;
  pump(g);
}

// ---------- effects ----------
function who(g: Game, it: StackItem, w: Who, i: number): number[] {
  if (typeof w === 'object') return [w.p];
  switch (w) {
    case 'you':
      return [it.ctrl];
    case 'eachOpp':
      return opps(g, it.ctrl).map((p) => p.id);
    case 'each':
      return alive(g).map((p) => p.id);
    case 'target':
    case 'targetOpp':
      return (it.targets[i] ?? []).filter((t) => t.t === 'player').map((t) => t.id);
    case 'controller':
      return it.lki ? [it.lki.ctrl] : [];
    case 'that': {
      const t = it.last.find((x) => x.t === 'player');
      return t ? [t.id] : it.trig?.player !== undefined ? [it.trig.player] : it.lki ? [it.lki.ctrl] : [];
    }
  }
}
function refTargets(g: Game, it: StackItem, s: Sel, i: number): Target[] {
  if (s.sel === 'target')
    return (it.targets[i] ?? []).filter((t) => t.t !== 'card' || g.cards[t.id].zone === 'battlefield');
  if (s.sel === 'all')
    return permanents(g)
      .filter((c) => matches(g, c, s.f, it.ctrl, it.card))
      .map((c) => ({ t: 'card', id: c.id }));
  const id =
    s.r === 'self'
      ? it.card
      : s.r === 'attached'
        ? g.cards[it.card].attached
        : s.r === 'trig'
          ? it.trig?.card
          : null;
  if (s.r === 'target' || s.r === 'first')
    return (s.r === 'target' ? it.last : it.first).filter(
      (t) => t.t !== 'card' || g.cards[t.id].zone === 'battlefield',
    );
  return id != null && g.cards[id].zone === 'battlefield' ? [{ t: 'card', id }] : [];
}
const splice = (it: StackItem, i: number, es: Effect[], ts?: (Target[] | null)[]) => {
  it.effects.splice(i, 1, ...es);
  it.targets.splice(i, 1, ...(ts ?? es.map(() => null)));
};
const cardsT = (ids: number[]): Target[] => ids.map((id) => ({ t: 'card', id }));

/** Runs effect i. Returns false when it needs an answer first. */
function exec(g: Game, it: StackItem, i: number): boolean {
  const e = it.effects[i];
  const src = g.cards[it.card];
  const name = faceOf(src).name;
  if (specOf(e) && !it.targets[i] && !chooseTargets(g, it, i)) return false;
  const ans = it.ans;
  it.ans = null;
  const T = it.targets[i];
  if (T?.length) {
    if (!it.first.length) it.first = T;
    it.last = T;
    const t = T[0];
    if (t.t === 'card') it.lki = lkiOf(g, g.cards[t.id]);
  }
  if ('who' in e && typeof e.who !== 'object') {
    const ps = who(g, it, e.who, i);
    if (ps.length !== 1 || ps[0] !== it.ctrl || e.who !== 'you') {
      splice(
        it,
        i,
        ps.map((p) => ({ ...e, who: { p } })),
        ps.map(() => null),
      );
      if (!ps.length) it.i = i - 1;
      else return exec(g, it, i);
      return true;
    }
  }
  const P = 'who' in e ? g.players[typeof e.who === 'object' ? e.who.p : it.ctrl] : g.players[it.ctrl];
  if (
    'who' in e &&
    (P.lost ||
      ((P.seat === 'dummy' || P.seat === 'horde') && ['draw', 'discard', 'search', 'scry'].includes(e.op)))
  )
    return true;
  const n = (x: Parameters<typeof numOf>[1]) => numOf(g, x, it.ctrl, src, it);
  g.v++;
  const each = (s: Sel, f: (c: CardInst) => void) => {
    for (const t of refTargets(g, it, s, i)) if (t.t === 'card') f(g.cards[t.id]);
  };
  switch (e.op) {
    case 'draw':
      drawCards(g, P.id, n(e.n));
      return true;
    case 'gain':
      gain(g, P.id, n(e.n));
      return true;
    case 'lose': {
      const k = n(e.n);
      P.life -= k;
      if (P.seat === 'horde') mill(g, P, k);
      say(g, P.id, `loses ${k} life.`);
      return true;
    }
    case 'mill':
      mill(g, P, n(e.n));
      return true;
    case 'pcounter': {
      const k = n(e.n);
      if (P.seat === 'horde' || !k) return true;
      P.counters[e.kind] = (P.counters[e.kind] ?? 0) + k;
      say(g, P.id, `gets ${k} ${e.kind} counter${k > 1 ? 's' : ''} (${P.counters[e.kind]} now).`, it.card);
      return true;
    }
    case 'scry':
    case 'surveil': {
      const k = Math.min(n(e.n), P.library.length);
      if (!k) return true;
      const top = P.library.slice(-k).reverse();
      if (!ans) {
        ask(g, {
          player: P.id,
          kind: 'scry',
          title:
            e.op === 'scry'
              ? `Scry ${k}: which cards go to the bottom?`
              : `Surveil ${k}: which cards go to the graveyard?`,
          text: "Pick the cards you don't want to draw. The rest stay on top.",
          source: it.card,
          options: cardsT(top),
          min: 0,
          max: k,
          surveil: e.op === 'surveil',
          intent: 'lose',
        });
        return false;
      }
      for (const t of ans.targets ?? [])
        move(g, t.id, e.op === 'scry' ? 'library' : 'graveyard', { bottom: true });
      say(g, P.id, `${e.op === 'scry' ? 'scries' : 'surveils'} ${k}.`);
      return true;
    }
    case 'discard': {
      const k = Math.min(n(e.n), P.hand.length);
      if (!k) return true;
      if (e.hand || k === P.hand.length) {
        it.prev += k;
        for (const id of P.hand.slice()) discard(g, P.id, id);
        return true;
      }
      if (e.random) {
        for (let j = 0; j < k; j++) discard(g, P.id, P.hand[Math.floor(rand(g) * P.hand.length)]);
        it.prev += k;
        return true;
      }
      if (!ans) {
        ask(g, {
          player: P.id,
          kind: 'cards',
          title: `Discard ${k} card${k > 1 ? 's' : ''}`,
          text: it.text,
          source: it.card,
          options: cardsT(P.hand),
          min: k,
          max: k,
          intent: 'lose',
          op: 'discard',
        });
        return false;
      }
      for (const t of ans.targets ?? []) discard(g, P.id, t.id);
      it.prev += k;
      return true;
    }
    case 'sacrifice': {
      let o = P.battlefield.map((id) => g.cards[id]).filter((c) => matches(g, c, e.f, P.id, it.card));
      if (e.greatest && o.length) {
        const m = Math.max(...o.map((c) => stats(g, c).p));
        o = o.filter((c) => stats(g, c).p === m);
      }
      const k = Math.min(n(e.n), o.length);
      if (!k) return true;
      if (!ans && o.length > k) {
        ask(g, {
          player: P.id,
          kind: 'cards',
          title: `Sacrifice ${k === 1 ? 'one' : k}`,
          text: it.text,
          source: it.card,
          options: cardsT(o.map((c) => c.id)),
          min: k,
          max: k,
          intent: 'lose',
          op: 'sacrifice',
        });
        return false;
      }
      const ids = ans?.targets?.map((t) => t.id) ?? o.map((c) => c.id);
      for (const id of ids) fire(g, 'sacrificed', { card: g.cards[id], player: P.id });
      it.lki = lkiOf(g, g.cards[ids[0]]);
      die(g, ids, 'is sacrificed');
      return true;
    }
    case 'damage': {
      const from =
        e.from === 'trig'
          ? it.trig?.card
          : e.from === 'attached'
            ? src.attached
            : e.from === 'first'
              ? it.first[0]?.id
              : e.from === 'target'
                ? it.last[0]?.id
                : it.card;
      const s = g.cards[from ?? it.card] ?? src;
      const k = n(e.n);
      if (e.to.sel === 'who') {
        for (const p of who(g, it, e.to.who, i)) damage(g, s, { t: 'player', id: p }, k);
        return true;
      }
      const ts = refTargets(g, it, e.to, i);
      const q = g.quiet;
      if (ts.length > 4) {
        say(g, it.ctrl, `${nameOf(g, s.id)} deals ${k} to each of ${ts.length} targets.`, s.id);
        g.quiet = true;
      }
      ts.forEach((t, j) =>
        damage(g, s, t, e.divided ? Math.floor(k / ts.length) + (j < k % ts.length ? 1 : 0) : k),
      );
      g.quiet = q;
      return true;
    }
    case 'destroy': {
      const ids: number[] = [];
      each(e.to, (c) => {
        if (has(g, c, 'indestructible'))
          say(g, c.ctrl, `${nameOf(g, c.id)} is indestructible and survives.`, c.id);
        else if (c.counters.shield > 0) {
          c.counters.shield--;
          say(g, c.ctrl, `A shield counter saves ${nameOf(g, c.id)}.`, c.id);
        } else ids.push(c.id);
      });
      die(g, ids, 'is destroyed');
      return true;
    }
    case 'exile':
      each(e.to, (c) => {
        say(g, c.ctrl, `${nameOf(g, c.id)} is exiled.`, c.id);
        move(g, c.id, 'exile');
      });
      return true;
    case 'bounce':
      each(e.to, (c) => {
        say(g, c.ctrl, `${nameOf(g, c.id)} returns to its owner's hand.`, c.id);
        move(g, c.id, 'hand');
      });
      return true;
    case 'tuck':
      each(e.to, (c) => move(g, c.id, 'library'));
      return true;
    case 'tap':
      each(e.to, (c) => {
        c.tapped = true;
      });
      return true;
    case 'untap':
      each(e.to, (c) => {
        c.tapped = false;
      });
      return true;
    case 'exert':
      each(e.to, (c) => {
        c.skipUntap = true;
      });
      return true;
    case 'steal':
      each(e.to, (c) => {
        pluck(g, c);
        c.ctrl = it.ctrl;
        c.sick = true;
        c.attacking = null;
        g.players[it.ctrl].battlefield.push(c.id);
        say(g, it.ctrl, `takes control of ${nameOf(g, c.id)}.`, c.id);
      });
      return true;
    case 'sacIt':
      each(e.to, (c) => {
        fire(g, 'sacrificed', { card: c, player: c.ctrl });
        die(g, [c.id], 'is sacrificed');
      });
      return true;
    case 'pick':
    case 'noop':
      return true;
    case 'counters':
      each(e.to, (c) => {
        const k = n(e.n);
        c.counters[e.kind] = (c.counters[e.kind] ?? 0) + k;
        say(g, c.ctrl, `${nameOf(g, c.id)} gets ${k} ${e.kind} counter${k === 1 ? '' : 's'}.`, c.id);
      });
      return true;
    case 'pump': {
      const a = n(e.p) * (e.neg?.[0] ? -1 : 1),
        t = n(e.t) * (e.neg?.[1] ? -1 : 1);
      each(e.to, (c) => {
        c.tp += a;
        c.tt += t;
        c.tkw.push(...e.kw);
      });
      return true;
    }
    case 'token': {
      const k = Math.min(n(e.n), 60);
      if (!k) return true;
      const att = e.attacking && src.attacking ? src.attacking : null;
      for (let j = 0; j < k; j++) token(g, P.id, e.tok, !!e.tapped, att);
      say(
        g,
        P.id,
        `creates ${k} ${e.tok.p !== undefined ? `${e.tok.p}/${e.tok.t} ` : ''}${e.tok.name} token${k > 1 ? 's' : ''}.`,
      );
      return true;
    }
    case 'search': {
      const o = P.library.filter((id) => matches(g, g.cards[id], e.f, P.id));
      if (!ans && o.length) {
        ask(g, {
          player: P.id,
          kind: 'cards',
          title: `Search your library: choose ${e.n > 1 ? `up to ${e.n}` : 'a card'}`,
          text: it.text,
          source: it.card,
          options: cardsT(uniq(g, o, e.n)),
          min: 0,
          max: Math.min(e.n, o.length),
          intent: 'keep',
          op: 'search',
        });
        return false;
      }
      const got = ans?.targets ?? [];
      for (const t of got) if (e.dest !== 'top') move(g, t.id, e.dest, { tapped: e.tapped, ctrl: P.id });
      shuffleLibrary(g, P);
      if (e.dest === 'top') for (const t of got) move(g, t.id, 'library');
      say(
        g,
        P.id,
        got.length && e.dest === 'battlefield'
          ? `searches for ${got.map((t) => nameOf(g, t.id)).join(', ')} and shuffles.`
          : 'searches their library and shuffles.',
      );
      return true;
    }
    case 'fromHand': {
      const o = P.hand.filter((id) => matches(g, g.cards[id], e.f, P.id));
      if (!o.length) return true;
      if (!ans) {
        ask(g, {
          player: P.id,
          kind: 'cards',
          title: 'Put a card from your hand onto the battlefield',
          text: it.text,
          source: it.card,
          options: cardsT(o),
          min: 0,
          max: 1,
          intent: 'keep',
          op: 'fromHand',
        });
        return false;
      }
      for (const t of ans.targets ?? []) {
        move(g, t.id, 'battlefield', { tapped: e.tapped, ctrl: P.id });
        if (e.attacking && it.trig?.def) g.cards[t.id].attacking = it.trig.def;
        say(
          g,
          P.id,
          `puts ${nameOf(g, t.id)} onto the battlefield${e.attacking ? ', attacking' : ''} for free.`,
          t.id,
        );
      }
      return true;
    }
    case 'recur':
      for (const t of T ?? [])
        if (g.cards[t.id].zone === 'graveyard') {
          say(g, it.ctrl, `returns ${nameOf(g, t.id)} from the graveyard.`, t.id);
          if (e.dest === 'battlefield') move(g, t.id, 'battlefield', { tapped: e.tapped, ctrl: it.ctrl });
          else move(g, t.id, e.dest === 'hand' ? 'hand' : 'library');
        }
      return true;
    case 'exileGy':
      for (const id of P.graveyard.slice()) move(g, id, 'exile');
      return true;
    case 'counter':
      for (const t of T ?? []) {
        const s = g.stack.find((x) => x.id === t.id);
        if (!s) continue;
        const c = g.cards[s.card];
        if (has(g, c, 'uncounterable')) {
          say(g, s.ctrl, `${nameOf(g, c.id)} can't be countered.`);
          continue;
        }
        if (e.unless && pay(g, s.ctrl, [String(e.unless)])) {
          say(g, s.ctrl, `pays {${e.unless}} to save ${nameOf(g, c.id)}.`);
          continue;
        }
        g.stack = g.stack.filter((x) => x !== s);
        say(g, it.ctrl, `counters ${nameOf(g, c.id)}.`, c.id);
        move(g, c.id, 'graveyard');
      }
      return true;
    case 'mana':
      for (const u of e.units) {
        const cs = abilityColors(g, it.ctrl, u);
        g.players[it.ctrl].pool[(cs[0] ?? 'C') as 'C']++;
      }
      return true;
    case 'fight': {
      const a =
        e.a === 'self' ? src : e.a === 'trig' ? g.cards[it.trig?.card ?? 0] : g.cards[it.first[0]?.id ?? 0];
      const b = refTargets(g, it, e.to, i)[0];
      if (a?.zone === 'battlefield' && b) {
        const x = stats(g, a).p,
          y = stats(g, g.cards[b.id]).p;
        damage(g, a, b, x);
        damage(g, g.cards[b.id], { t: 'card', id: a.id }, y);
      }
      return true;
    }
    case 'attach':
      each(e.to, (c) => {
        src.attached = c.id;
        say(g, it.ctrl, `attaches ${name} to ${nameOf(g, c.id)}.`, it.card);
      });
      return true;
    case 'crew':
      if (src.zone === 'battlefield') src.crewed = true;
      return true;
    case 'extraLand':
      g.players[it.ctrl].extraLands++;
      return true;
    case 'extraCombat':
      g.extraCombats++;
      say(g, it.ctrl, 'gets an additional combat phase.');
      return true;
    case 'extraTurn':
      g.extraTurns++;
      say(g, it.ctrl, 'will take an extra turn.');
      return true;
    case 'win':
      for (const p of opps(g, it.ctrl)) lose(g, p, `${g.players[it.ctrl].name} won with ${name}`);
      return true;
    case 'proliferate':
      for (const c of permanents(g))
        for (const k in c.counters)
          if (c.counters[k] > 0 && (c.ctrl === it.ctrl) !== (k.startsWith('-') || k === 'stun'))
            c.counters[k]++;
      for (const q of alive(g))
        for (const k in q.counters)
          if (q.counters[k] > 0 && (q.id === it.ctrl) !== (k === 'poison')) q.counters[k]++;
      return true;
    case 'may': {
      if (
        !e.effects.every(
          (x) => x.op !== 'fromHand' || P.hand.some((id) => matches(g, g.cards[id], x.f, P.id)),
        ) ||
        !hasTargets(g, e.effects, it.ctrl, it.card)
      )
        return true;
      {
        const f = e.effects[0];
        if (
          (f?.op === 'sacrifice' &&
            f.who === 'you' &&
            !P.battlefield.some((id) => matches(g, g.cards[id], f.f, P.id, it.card))) ||
          (f?.op === 'discard' && f.who === 'you' && !P.hand.length)
        )
          return true;
      } // can't pay, so "if you do" can't happen
      if (!ans) {
        ask(g, {
          player: it.ctrl,
          kind: 'yesno',
          title: `${name}: use this?`,
          text: e.text.replace(/~/g, name),
          source: it.card,
          min: 0,
          max: 0,
          intent: e.effects.some((x) => isHarm(x)) ? 'harm' : 'help',
          op: e.effects[0]?.op,
        });
        return false;
      }
      if (!ans.yes) return true;
      splice(it, i, [{ op: 'noop' }, ...e.effects]);
      return true;
    }
    case 'modal':
      return true; // chosen on announcement
    case 'manual': {
      const seat = g.players[it.ctrl].seat;
      if (seat !== 'human') {
        say(
          g,
          it.ctrl,
          `${name}: “${e.text.replace(/~/g, name)}” isn't automated, so it was skipped. Use the card menu if you want to apply it.`,
          it.card,
        );
        return true;
      }
      if (!ans) {
        ask(g, {
          player: it.ctrl,
          kind: 'manual',
          title: `${name}: do this part by hand`,
          text: e.text.replace(/~/g, name).replace(/\n• /g, '\n• '),
          source: it.card,
          min: 0,
          max: 0,
        });
        return false;
      }
      return true;
    }
  }
}
const uniq = (g: Game, ids: number[], n: number) => {
  const seen = new Map<string, number>();
  return ids
    .filter((id) => {
      const d = g.cards[id].def;
      const k = seen.get(d) ?? 0;
      seen.set(d, k + 1);
      return k < n;
    })
    .sort((a, b) => nameOf(g, a).localeCompare(nameOf(g, b)));
};

export function token(g: Game, p: number, t: TokenSpec, tapped = false, att: Target | null = null) {
  const c = make(g, defineToken(t).id, p, 'gone');
  c.zone = 'stack';
  move(g, c.id, 'battlefield', { ctrl: p, tapped });
  if (att) c.attacking = att;
  return c;
}
export function drawCards(g: Game, p: number, k: number) {
  const P = g.players[p];
  let got = 0;
  for (let j = 0; j < k; j++) {
    const id = draw1(g, P);
    if (id === null) {
      P.drewEmpty = true;
      break;
    }
    P.hand.push(id);
    got++;
    fire(g, 'drawCard', { player: p });
  }
  g.v++;
  if (got) say(g, p, `draws ${got === 1 ? 'a card' : `${got} cards`}.`);
}
export function gain(g: Game, p: number, k: number) {
  if (k <= 0) return;
  const P = g.players[p];
  if (P.seat === 'horde') return;
  P.life += k;
  say(g, p, `gains ${k} life.`);
  fire(g, 'gainLife', { player: p });
}
export function mill(g: Game, P: Player, k: number) {
  let m = 0;
  for (let j = 0; j < k && P.library.length; j++, m++) {
    const id = P.library.at(-1)!;
    if (g.cards[id].token) {
      P.library.pop();
      g.cards[id].zone = 'gone';
    } else move(g, id, 'graveyard');
  }
  if (m) say(g, P.id, `mills ${m} card${m > 1 ? 's' : ''}.`);
}
export function discard(g: Game, p: number, id: number) {
  say(g, p, `discards ${nameOf(g, id)}.`, id);
  move(g, id, 'graveyard');
  fire(g, 'discards', { player: p, card: g.cards[id] });
}

export function damage(g: Game, src: CardInst, t: Target, k: number, combat = false) {
  if (k <= 0) return;
  const kw = stats(g, src).kw;
  g.v++;
  if (t.t === 'player') {
    const P = g.players[t.id];
    if (P.lost) return;
    const poison = (kw.has('infect') ? k : 0) + (combat ? (faceOf(src).script.toxic ?? 0) : 0);
    if (poison && P.seat !== 'horde') {
      P.counters.poison = (P.counters.poison ?? 0) + poison;
      say(
        g,
        P.id,
        `gets ${poison} poison counter${poison > 1 ? 's' : ''} (${P.counters.poison} of 10).`,
        src.id,
        'A player with ten poison counters loses, no matter how much life they have.',
      );
    }
    g.players[src.ctrl].dealt += P.id !== src.ctrl ? k : 0;
    if (P.seat === 'horde') {
      if (!combat) say(g, src.ctrl, `${nameOf(g, src.id)} deals ${k} to the horde.`, src.id);
      const q = g.quiet;
      if (combat) g.quiet = true;
      mill(g, P, k);
      g.quiet = q;
    } else {
      if (!kw.has('infect')) P.life -= k;
      if (!combat) say(g, src.ctrl, `${nameOf(g, src.id)} deals ${k} to ${P.name} (${P.life} life).`, src.id);
      if (combat && src.commander) {
        P.cmdDmg[src.id] = (P.cmdDmg[src.id] ?? 0) + k;
      }
    }
    fire(g, 'dmgPlayer', { card: src, player: t.id, combat });
  } else if (t.t === 'card') {
    const c = g.cards[t.id];
    if (c.zone !== 'battlefield' || faceOf(src).colors.some((x) => stats(g, c).pro.has(x))) return;
    if (c.counters.shield > 0) {
      c.counters.shield--;
      say(g, c.ctrl, `A shield counter protects ${nameOf(g, c.id)}.`, c.id);
      return;
    } // 122.1c
    if (isType(c, 'Planeswalker') && !isType(c, 'Creature'))
      c.counters.loyalty = (c.counters.loyalty ?? 0) - k;
    else {
      if (kw.has('infect') || kw.has('wither')) c.counters['-1/-1'] = (c.counters['-1/-1'] ?? 0) + k;
      else c.dmg += k;
      if (kw.has('deathtouch')) c.dt = true;
    }
    if (!combat) say(g, src.ctrl, `${nameOf(g, src.id)} deals ${k} to ${nameOf(g, c.id)}.`, src.id);
  }
  if (kw.has('lifelink')) gain(g, src.ctrl, k);
}

function payShock(g: Game, c: CardInst, n: number) {
  g.players[c.ctrl].life -= n;
  c.tapped = false;
  g.v++;
  say(g, c.ctrl, `pays ${n} life, so ${nameOf(g, c.id)} is untapped.`, c.id);
}

// ---------- state-based actions ----------
export function lose(g: Game, P: Player, why: string) {
  if (P.lost) return;
  P.lost = true;
  P.why = why;
  say(g, P.id, `is out of the game: ${why}.`);
  // 800.4a: everything they own leaves, and anything they had borrowed goes back.
  for (const id of P.battlefield.slice()) {
    const c = g.cards[id];
    if (c.owner !== P.id && !g.players[c.owner].lost) {
      pluck(g, c);
      c.ctrl = c.owner;
      c.attacking = null;
      c.blocking = null;
      c.sick = true;
      g.players[c.owner].battlefield.push(id);
    }
  }
  for (const c of permanents(g))
    if (c.owner === P.id || c.ctrl === P.id) {
      pluck(g, c);
      c.zone = 'gone';
    }
  for (const c of permanents(g)) {
    if (c.attached !== null && g.cards[c.attached].zone !== 'battlefield') {
      c.attached = null;
      c.loose = true;
    }
    if (c.blocking !== null && g.cards[c.blocking].zone !== 'battlefield') c.blocking = null;
  }
  g.stack = g.stack.filter((s) => s.ctrl !== P.id);
  g.triggers = g.triggers.filter((s) => s.ctrl !== P.id);
  g.blocksLeft = g.blocksLeft.filter((x) => x !== P.id);
  for (const c of permanents(g))
    if (c.attacking && defenderPlayer(g, c.attacking) === P.id) c.attacking = null;
  if (g.pending?.player === P.id) g.pending = null;
  g.v++;
}
function sba(g: Game): boolean {
  let did = false;
  for (const P of g.players) {
    if (P.lost || P.seat === 'horde') continue;
    const cmd = Object.entries(P.cmdDmg).find(([, d]) => d >= 21);
    const why =
      P.life <= 0
        ? 'no life left'
        : P.drewEmpty
          ? 'had to draw from an empty library'
          : (P.counters.poison ?? 0) >= 10
            ? 'ten poison counters'
            : cmd
              ? `21 commander damage from ${nameOf(g, +cmd[0])}`
              : '';
    if (why) {
      lose(g, P, why);
      did = true;
    }
  }
  const dead: number[] = [],
    zero: number[] = [];
  for (const c of permanents(g)) {
    const both = Math.min(c.counters['+1/+1'] ?? 0, c.counters['-1/-1'] ?? 0);
    if (both > 0) {
      c.counters['+1/+1'] -= both;
      c.counters['-1/-1'] -= both;
      g.v++;
    } // 704.5q
    if (isType(c, 'Creature')) {
      const s = stats(g, c);
      if (s.t <= 0) zero.push(c.id);
      else if ((c.dmg >= s.t || c.dt) && !s.kw.has('indestructible')) dead.push(c.id);
    } else if (isType(c, 'Planeswalker') && (c.counters.loyalty ?? 0) <= 0) zero.push(c.id);
    if (
      faceOf(c).subs.includes('Aura') &&
      c.attached === null &&
      c.loose &&
      !g.stack.some((s) => s.card === c.id)
    )
      zero.push(c.id);
  }
  if (dead.length || zero.length) {
    die(g, [...zero, ...dead]);
    did = true;
  }
  for (const P of g.players) {
    const seen = new Map<string, number>();
    for (const id of P.battlefield) {
      const F = faceOf(g.cards[id]);
      if (!F.supers.includes('Legendary')) continue;
      const old = seen.get(F.name);
      if (old === undefined) {
        seen.set(F.name, id);
        continue;
      }
      const same = P.battlefield.filter(
        (x) => faceOf(g.cards[x]).name === F.name && faceOf(g.cards[x]).supers.includes('Legendary'),
      );
      did = true; // 704.5j
      if (P.seat === 'human') {
        ask(g, {
          player: P.id,
          kind: 'cards',
          title: `Legend rule: which ${F.name} do you keep?`,
          text: 'You can control only one legendary permanent with the same name. The others go to the graveyard.',
          options: cardsT(same),
          min: 1,
          max: 1,
          intent: 'keep',
          op: 'legend',
        });
        return true;
      }
      say(g, P.id, `Legend rule: only one ${F.name} can stay.`, id);
      die(
        g,
        same.filter((x) => x !== id),
        'is put into the graveyard',
      );
      break;
    }
  }
  for (const P of g.players) {
    if (P.lost) continue;
    for (const id of P.battlefield) {
      const c = g.cards[id];
      if (!c.shock) continue;
      const n = c.shock;
      c.shock = 0;
      if (P.seat === 'human') {
        ask(g, {
          player: P.id,
          kind: 'yesno',
          title: `${nameOf(g, id)}: pay ${n} life?`,
          text: `If you do, it enters untapped and you can use it now. You have ${P.life} life.`,
          source: id,
          min: 0,
          max: 0,
          intent: 'help',
          op: 'shock',
          amount: n,
        });
        return true;
      }
      if (P.life > 12) payShock(g, c, n);
      did = true;
    }
    for (const key in P.cast) {
      const id = +key,
        c = g.cards[id];
      if (!c.cz) continue;
      c.cz = false;
      const z = c.zone;
      if (z === 'gone' || z === 'command' || z === 'stack' || z === 'battlefield') continue;
      if (P.seat === 'human') {
        ask(g, {
          player: P.id,
          kind: 'yesno',
          title: `Put ${nameOf(g, id)} in the command zone?`,
          text: `Otherwise it goes to your ${z}. From the command zone, you can cast it again for {2} more each time.`,
          source: id,
          min: 0,
          max: 0,
          intent: 'help',
          op: 'cz',
        });
        return true;
      }
      const nm = nameOf(g, id);
      move(g, id, 'command');
      say(g, P.id, `${nm} goes back to the command zone.`, id);
      did = true;
    }
  }
  // Results
  const left = alive(g);
  const human = g.players.find((p) => p.seat === 'human');
  const horde = g.players.find((p) => p.seat === 'horde');
  if (
    horde &&
    !horde.lost &&
    !horde.library.length &&
    !horde.battlefield.some((id) => isType(g.cards[id], 'Creature')) &&
    g.phase !== 'setup'
  ) {
    lose(g, horde, 'the horde has run out');
    return true;
  }
  if (!g.over && (left.length <= 1 || (human?.lost && !g.quiet))) {
    g.over = true;
    g.winner = left.length === 1 ? left[0].id : (left.sort((a, b) => b.life - a.life)[0]?.id ?? null);
    g.pending = null;
    g.stack = [];
    g.triggers = [];
    if (left.length === 1) say(g, g.winner!, 'wins the game!');
  }
  return did;
}

// ---------- phases ----------
function enter(g: Game, ph: Phase) {
  g.phase = ph;
  g.stage = 0;
  g.asked = [];
  for (const p of g.players) {
    p.pool.W = p.pool.U = p.pool.B = p.pool.R = p.pool.G = p.pool.C = 0;
  }
}
export function instantsReady(g: Game, p: number): boolean {
  return g.players[p].hand.some((id) => {
    const c = g.cards[id];
    const F = faceOf(c);
    if (!isInstant(g, c) || !planMana(g, p, costOf(g, p, c), 0)) return false;
    return !(F.types.includes('Instant') && !hasTargets(g, F.script.spell, p, id));
  });
}
function offerWindow(g: Game, title: string, text: string, asked: number[], not: number): boolean {
  for (const P of g.players)
    if (P.seat === 'human' && !P.lost && P.id !== not && !asked.includes(P.id) && instantsReady(g, P.id)) {
      ask(g, { player: P.id, kind: 'respond', title, text, min: 0, max: 0 });
      return true;
    }
  return false;
}
function beginTurn(g: Game) {
  g.turn++;
  if (g.turn > 1) {
    if (g.extraTurns > 0) g.extraTurns--;
    else {
      let n = g.active;
      do n = (n + 1) % g.players.length;
      while (g.players[n].lost);
      if (g.players[n].seat === 'horde' && g.hordeSetup > 0) {
        g.hordeSetup--;
      } else g.active = n;
      if (g.players[g.active].seat === 'dummy') {
        let k = g.active;
        do k = (k + 1) % g.players.length;
        while (g.players[k].lost || g.players[k].seat === 'dummy');
        g.active = k;
      }
    }
  }
  const P = g.players[g.active];
  enter(g, 'untap');
  P.lands = 0;
  P.extraLands = 0;
  g.attacked = false;
  say(g, P.id, `Turn ${g.turn}: ${P.name}`);
  for (const id of P.battlefield) {
    const c = g.cards[id];
    c.sick = false;
    if (c.skipUntap) c.skipUntap = false;
    else if (c.counters.stun > 0) c.counters.stun--;
    else if (!has(g, c, 'nountap')) c.tapped = false;
  }
  for (const c of permanents(g)) c.used = [];
  g.v++;
}
function hordeMain(g: Game, P: Player) {
  // Flip until a real card shows up. Tokens arrive together, then that card is cast.
  let toks = 0;
  while (P.library.length) {
    const id = P.library.pop()!;
    const c = g.cards[id];
    c.zone = 'stack';
    if (c.token) {
      move(g, id, 'battlefield', { ctrl: P.id });
      toks++;
      continue;
    }
    const F = faceOf(c);
    if (toks) say(g, P.id, `${toks} creature${toks > 1 ? 's' : ''} join the horde.`);
    say(g, P.id, `casts ${F.name}.`, id);
    const spell = F.types.includes('Instant') || F.types.includes('Sorcery');
    const it = item(g, 'spell', c, spell ? F.script.spell : [], F.text);
    g.stack.push(it);
    return;
  }
  if (toks) say(g, P.id, `${toks} creature${toks > 1 ? 's' : ''} join the horde.`);
}
function combatDamage(g: Game) {
  const as = attackers(g);
  const bl = (a: CardInst) => permanents(g).filter((b) => b.blocking === a.id);
  const firsts = [...as, ...permanents(g).filter((c) => c.blocking !== null)].some(
    (c) => has(g, c, 'first strike') || has(g, c, 'double strike'),
  );
  const hits = (c: CardInst, first: boolean) => {
    const d = has(g, c, 'double strike'),
      f = has(g, c, 'first strike');
    return first ? f || d : !f || d;
  };
  if (g.stage === 0 && !firsts) g.stage = 1;
  const first = g.stage === 0;
  g.stage++;
  const todo: [CardInst, Target, number][] = [];
  for (const a of as) {
    const bs = bl(a);
    if (hits(a, first)) {
      let k = Math.max(0, stats(g, a).p);
      const dt = has(g, a, 'deathtouch');
      if (!a.blocked) todo.push([a, a.attacking!, k]);
      else {
        bs.sort((x, y) => stats(g, x).t - x.dmg - (stats(g, y).t - y.dmg));
        const tr = has(g, a, 'trample');
        bs.forEach((b, i) => {
          const need = dt ? 1 : Math.max(1, stats(g, b).t - b.dmg);
          const d = i === bs.length - 1 && !tr ? k : Math.min(k, need);
          if (d > 0) todo.push([a, { t: 'card', id: b.id }, d]);
          k -= d;
        });
        if (tr && k > 0) todo.push([a, a.attacking!, k]);
      }
    }
    for (const b of bs)
      if (hits(b, first)) todo.push([b, { t: 'card', id: a.id }, Math.max(0, stats(g, b).p)]);
  }
  for (const [s, t, k] of todo) damage(g, s, t, k, true);
  for (const P of g.players) {
    const h = todo.filter(([, t, k]) => t.t === 'player' && t.id === P.id && k > 0);
    if (h.length)
      say(
        g,
        P.id,
        P.seat === 'horde'
          ? `takes ${h.reduce((a, x) => a + x[2], 0)} combat damage, so it loses that many cards (${P.library.length} left).`
          : `takes ${h.reduce((a, x) => a + x[2], 0)} combat damage from ${tally(h.map((x) => nameOf(g, x[0].id)))} (${P.life} life).`,
        h[0][0].id,
      );
  }
}
function endCombat(g: Game) {
  for (const c of permanents(g)) {
    c.attacking = null;
    c.blocking = null;
    c.blocked = false;
  }
  g.v++;
}

/** One automatic step. Returns false when the active phase waits for a player. */
function advance(g: Game): boolean {
  const P = g.players[g.active];
  switch (g.phase) {
    case 'setup': {
      for (const p of g.players)
        if ((p.seat === 'human' || p.seat === 'ai') && !g.asked.includes(p.id)) {
          const lands = p.hand.filter((id) => isType(g.cards[id], 'Land')).length;
          ask(g, {
            player: p.id,
            kind: 'mulligan',
            title: 'Keep this hand?',
            text: `${lands} land${lands === 1 ? '' : 's'} and ${7 - lands} spells.${p.mulligans ? '' : freeMulligans(g) ? ' Your first mulligan is free.' : ' With only two players, every mulligan costs a card.'}`,
            options: cardsT(p.hand),
            min: 0,
            max: 0,
          });
          return true;
        }
      beginTurn(g);
      return true;
    }
    case 'untap':
      enter(g, 'upkeep');
      fire(g, 'upkeep', { player: g.active });
      return true;
    case 'upkeep':
      enter(g, 'draw');
      if (P.seat === 'human' || P.seat === 'ai') {
        if (!(g.turn === 1 && g.mode === 'duel')) drawCards(g, g.active, 1);
        fire(g, 'draw', { player: g.active });
      }
      return true;
    case 'draw':
      enter(g, 'main1');
      fire(g, 'main', { player: g.active });
      if (P.seat === 'horde') {
        g.stage = 1;
        hordeMain(g, P);
      }
      return true;
    case 'main1':
      if (P.seat === 'horde') {
        enter(g, 'combat');
        return true;
      }
      return false;
    case 'main2':
      if (P.seat === 'horde') {
        enter(g, 'end');
        return true;
      }
      return false;
    case 'combat':
      if (g.stage === 0) {
        g.stage = 1;
        fire(g, 'combat', { player: g.active });
        return true;
      }
      enter(g, 'attackers');
      return true;
    case 'attackers':
      if (g.stage === 0) {
        if (P.battlefield.some((id) => canAttack(g, g.cards[id]))) return false;
        enter(g, 'main2');
        return true;
      }
      if (!attackers(g).length) {
        endCombat(g);
        enter(g, 'main2');
        return true;
      }
      if (
        offerWindow(
          g,
          'Attackers are declared',
          'Last chance to act before blocks: kill, tap or bounce an attacker now.',
          g.asked,
          -1,
        )
      )
        return true;
      {
        const ds = new Set(attackers(g).map((a) => defenderPlayer(g, a.attacking!)));
        enter(g, 'blockers');
        g.blocksLeft = [...ds].filter((d) =>
          permanents(g).some(
            (b) =>
              b.ctrl === d &&
              attackers(g).some((a) => defenderPlayer(g, a.attacking!) === d && canBlock(g, b, a)),
          ),
        );
        return true;
      }
    case 'blockers':
      if (g.blocksLeft.length) return false;
      enter(g, 'tricks');
      return true;
    case 'tricks':
      if (
        offerWindow(
          g,
          'Blocks are locked in',
          'Combat tricks work best here: the other player can no longer change their blocks.',
          g.asked,
          -1,
        )
      )
        return true;
      enter(g, 'damage');
      return true;
    case 'damage':
      if (g.stage < 2) {
        combatDamage(g);
        return true;
      }
      endCombat(g);
      if (g.extraCombats > 0) {
        g.extraCombats--;
        enter(g, 'combat');
      } else enter(g, 'main2');
      return true;
    case 'end':
      if (g.stage === 0) {
        g.stage = 1;
        fire(g, 'end', { player: g.active });
        return true;
      }
      if (
        offerWindow(
          g,
          `${P.name}'s turn is ending`,
          'A good time for instants and flash creatures: your own turn is next, so your mana comes right back.',
          g.asked,
          g.active,
        )
      )
        return true;
      enter(g, 'cleanup');
      return true;
    case 'cleanup': {
      const over = P.hand.length - 7;
      if (
        (P.seat === 'human' || P.seat === 'ai') &&
        over > 0 &&
        !statics(g).some(({ src, st }) => st.s === 'noMaxHand' && src.ctrl === P.id)
      ) {
        ask(g, {
          player: P.id,
          kind: 'cards',
          title: `Discard down to 7 cards`,
          text: `You have ${P.hand.length} cards. The maximum hand size is 7 at the end of your turn.`,
          options: cardsT(P.hand),
          min: over,
          max: over,
          intent: 'lose',
          op: 'cleanup',
        });
        return true;
      }
      for (const c of permanents(g)) {
        c.dmg = 0;
        c.dt = false;
        c.tp = c.tt = 0;
        c.tkw = [];
        c.crewed = false;
      }
      g.v++;
      beginTurn(g);
      return true;
    }
  }
}
export type Waiting = { player: number; kind: 'prompt' | 'main' | 'attack' | 'block' } | null;
export function waiting(g: Game): Waiting {
  if (g.over) return null;
  if (g.pending) return { player: g.pending.player, kind: 'prompt' };
  if (g.stack.length || g.triggers.length) return null;
  if (g.phase === 'main1' || g.phase === 'main2')
    return g.players[g.active].seat === 'horde' ? null : { player: g.active, kind: 'main' };
  if (
    g.phase === 'attackers' &&
    g.stage === 0 &&
    g.players[g.active].battlefield.some((id) => canAttack(g, g.cards[id]))
  )
    return { player: g.active, kind: 'attack' };
  if (g.phase === 'blockers' && g.blocksLeft.length) return { player: g.blocksLeft[0], kind: 'block' };
  return null;
}

export function pump(g: Game) {
  for (let guard = 0; guard < 4000; guard++) {
    if (g.over || g.pending) return;
    const top = g.stack.at(-1);
    if (!top?.resolving) {
      let loops = 0;
      while (sba(g) && loops++ < 50) if (g.over) return;
      if (g.over || g.pending) return;
      if (g.players[g.active].lost && g.phase !== 'setup' && !g.stack.length) {
        g.triggers = [];
        endCombat(g);
        for (const c of permanents(g)) {
          c.dmg = 0;
          c.tp = c.tt = 0;
          c.tkw = [];
        }
        beginTurn(g);
        continue;
      }
      // Active player's triggers go on the stack first, so they resolve last.
      if (g.triggers.length && (!top || top.announced)) {
        const ord = (s: StackItem) => (s.ctrl - g.active + g.players.length) % g.players.length;
        const ts = g.triggers.reverse().sort((a, b) => ord(a) - ord(b));
        g.triggers = [];
        g.stack.push(...ts);
        if (g.stack.length > 250) {
          say(g, g.active, 'Too many triggers at once, so the rest were skipped.');
          g.stack.length = 100;
        }
        continue;
      }
    }
    if (top) {
      step(g, top);
      continue;
    }
    if (!advance(g)) return;
  }
}
function step(g: Game, it: StackItem) {
  const c = g.cards[it.card];
  if (!it.announced) {
    // Costs like "sacrifice a creature" are paid up front.
    while (
      it.effects.length &&
      (it.effects[0].op === 'sacrifice' || it.effects[0].op === 'discard') &&
      it.effects[0].who === 'you' &&
      it.kind === 'spell' &&
      faceOf(c).script.addCost &&
      !it.asked.includes(-1)
    ) {
      const n = it.effects.length;
      if (!exec(g, it, 0)) return;
      it.effects.splice(0, 1);
      it.targets.splice(0, 1);
      if (it.effects.length < n) it.asked.push(-1);
    }
    for (let i = 0; i < it.effects.length; i++) {
      const e = it.effects[i];
      if (e.op === 'modal') {
        const ok = e.modes
          .map((m, k) => ({ m, k }))
          .filter(({ m }) => hasTargets(g, m.effects, it.ctrl, it.card));
        if (!ok.length) {
          splice(it, i, []);
          i--;
          continue;
        }
        if (!it.ans) {
          ask(g, {
            player: it.ctrl,
            kind: 'mode',
            title: `${faceOf(c).name}: choose ${e.choose === 1 ? 'one' : e.upTo ? `up to ${e.choose}` : e.choose}`,
            source: it.card,
            modes: ok.map(({ m }) => m.text.replace(/~/g, faceOf(c).name)),
            min: 1,
            max: 1,
          });
          return;
        }
        const pick = ok[it.ans.mode ?? 0];
        it.ans = null;
        const rest = e.modes.filter((_, k) => k !== pick.k);
        const more =
          e.choose > 1 && rest.length
            ? [
                {
                  ...e,
                  choose: e.choose - 1,
                  modes:
                    e.upTo && !e.modes.some((m) => m.text === 'No more')
                      ? [...rest, { text: 'No more', effects: [] }]
                      : rest,
                } as Effect,
              ]
            : [];
        splice(it, i, [...pick.m.effects, ...(pick.m.text === 'No more' ? [] : more)]);
        i--;
        continue;
      }
      if (e.op !== 'may' && !chooseTargets(g, it, i)) return;
    }
    it.announced = true;
    return;
  }
  if (!it.resolving) {
    if (
      it.kind === 'spell' &&
      offerWindow(
        g,
        `${g.players[it.ctrl].name} casts ${faceOf(c).name}`,
        'You can respond before it resolves. The last thing put on the stack happens first.',
        it.asked,
        it.ctrl,
      )
    )
      return;
    it.resolving = true;
    const ts = it.targets.flatMap((t) => t ?? []);
    // 608.2b: check every target again. Illegal ones are ignored; if they're all illegal, nothing happens.
    if (ts.length) {
      it.targets = it.targets.map((t, k) => {
        const spec = t?.length ? specOf(it.effects[k]) : null;
        if (!t || !spec) return t;
        const ok = options(g, spec, it.ctrl, it.card);
        return t.filter((x) => ok.some((o) => sameTarget(o, x)));
      });
      if (!it.targets.some((t) => t?.length)) {
        say(
          g,
          it.ctrl,
          `${faceOf(c).name} does nothing: its target is no longer legal.`,
          c.id,
          'Targets are checked twice: when you choose them, and again when the spell or ability resolves.',
        );
        finish(g, it);
        return;
      }
    }
    const F = faceOf(c);
    if (it.kind === 'spell' && !F.types.includes('Instant') && !F.types.includes('Sorcery')) {
      c.ctrl = it.ctrl;
      const face = c.face;
      move(g, c.id, 'battlefield', { ctrl: it.ctrl, face });
    }
  }
  while (it.i < it.effects.length) {
    if (!exec(g, it, it.i)) return;
    it.i++;
    if (g.over) return;
  }
  finish(g, it);
}
function finish(g: Game, it: StackItem) {
  g.stack = g.stack.filter((s) => s !== it);
  const c = g.cards[it.card];
  if (it.kind === 'spell' && c.zone === 'stack') move(g, c.id, 'graveyard');
}

// ---------- by-hand controls ----------
export type Manual =
  | { m: 'move'; id: number; to: Zone; bottom?: boolean; ctrl?: number; tapped?: boolean }
  | { m: 'tap'; id: number }
  | { m: 'counter'; id: number; kind: string; n: number }
  | { m: 'damage'; id: number; n: number }
  | { m: 'pump'; id: number; p: number; t: number }
  | { m: 'attach'; id: number; to: number | null }
  | { m: 'copy'; id: number }
  | { m: 'flip'; id: number }
  | { m: 'control'; id: number; p: number }
  | { m: 'life'; p: number; n: number }
  | { m: 'setlife'; p: number; n: number }
  | { m: 'draw'; p: number; n: number }
  | { m: 'mill'; p: number; n: number }
  | { m: 'shuffle'; p: number }
  | { m: 'token'; p: number; tok: TokenSpec; n?: number }
  | { m: 'mana'; p: number; c: string }
  | { m: 'pcounter'; p: number; kind: string; n: number }
  | { m: 'cmd'; p: number; id: number; n: number }
  | { m: 'discard'; p: number; id: number }
  | { m: 'destroy'; id: number }
  | { m: 'untapAll'; p: number };
function handText(g: Game, a: Manual, n: string): string {
  const who = 'p' in a ? g.players[a.p].name : '';
  switch (a.m) {
    case 'move':
      return `${n} moved to ${a.to === 'battlefield' ? 'the battlefield' : a.to}`;
    case 'destroy':
      return `${n} put in the graveyard`;
    case 'tap':
      return `${n} ${g.cards[a.id].tapped ? 'tapped' : 'untapped'}`;
    case 'counter':
      return `${n} ${a.n > 0 ? 'gets' : 'loses'} a ${a.kind} counter`;
    case 'damage':
      return `${a.n} damage to ${n}`;
    case 'pump':
      return `${n} gets +${a.p}/+${a.t} this turn`;
    case 'attach':
      return a.to === null ? `${n} unattached` : `${n} attached to ${nameOf(g, a.to)}`;
    case 'copy':
      return `copied ${n}`;
    case 'flip':
      return `${n} turned over`;
    case 'control':
      return `${who} controls ${n}`;
    case 'pcounter':
      return `${who} ${a.n > 0 ? 'gets' : 'loses'} a ${a.kind} counter`;
    case 'life':
      return `${who} ${a.n < 0 ? 'loses' : 'gains'} ${Math.abs(a.n)} life`;
    case 'setlife':
      return `${who} set to ${a.n} life`;
    case 'draw':
      return `${who} draws ${a.n}`;
    case 'mill':
      return `${who} mills ${a.n}`;
    case 'shuffle':
      return `${who}'s library shuffled`;
    case 'token':
      return `${who} gets ${(a.n ?? 1) > 1 ? a.n : 'a'} ${a.tok.p !== undefined ? `${a.tok.p}/${a.tok.t} ` : ''}${a.tok.name} token${(a.n ?? 1) > 1 ? 's' : ''}`;
    case 'mana':
      return `${who} gets one mana`;
    case 'cmd':
      return `${who} takes ${a.n} commander damage from ${n}`;
    case 'discard':
      return `${who} discards ${n}`;
    case 'untapAll':
      return `${who} untaps everything`;
  }
}
export function manual(g: Game, a: Manual) {
  g.v++;
  const n = 'id' in a && g.cards[a.id] ? nameOf(g, a.id) : '';
  switch (a.m) {
    case 'move':
      move(g, a.id, a.to, { bottom: a.bottom, ctrl: a.ctrl, tapped: a.tapped });
      break;
    case 'destroy':
      die(g, [a.id]);
      break;
    case 'tap':
      g.cards[a.id].tapped = !g.cards[a.id].tapped;
      break;
    case 'counter': {
      const c = g.cards[a.id];
      c.counters[a.kind] = Math.max(0, (c.counters[a.kind] ?? 0) + a.n);
      break;
    }
    case 'damage':
      damage(g, g.cards[a.id], { t: 'card', id: a.id }, a.n);
      break;
    case 'pump':
      g.cards[a.id].tp += a.p;
      g.cards[a.id].tt += a.t;
      break;
    case 'attach':
      g.cards[a.id].attached = a.to;
      break;
    case 'flip': {
      const c = g.cards[a.id];
      c.face = c.face ? 0 : getDef(c.def).faces.length > 1 ? 1 : 0;
      break;
    }
    case 'copy': {
      const c = g.cards[a.id];
      const k = make(g, c.def, c.ctrl, 'gone');
      k.token = true;
      k.zone = 'stack';
      k.face = c.face;
      move(g, k.id, 'battlefield', { ctrl: c.ctrl, face: c.face });
      break;
    }
    case 'control': {
      const c = g.cards[a.id];
      pluck(g, c);
      c.ctrl = a.p;
      g.players[a.p].battlefield.push(c.id);
      break;
    }
    case 'life':
      g.players[a.p].life += a.n;
      break;
    case 'setlife':
      g.players[a.p].life = a.n;
      break;
    case 'draw':
      drawCards(g, a.p, a.n);
      break;
    case 'mill':
      mill(g, g.players[a.p], a.n);
      break;
    case 'shuffle':
      shuffleLibrary(g, g.players[a.p]);
      break;
    case 'token':
      for (let i = 0; i < (a.n ?? 1); i++) token(g, a.p, a.tok);
      break;
    case 'mana':
      g.players[a.p].pool[a.c as 'C']++;
      break;
    case 'pcounter': {
      const c = g.players[a.p].counters;
      c[a.kind] = Math.max(0, (c[a.kind] ?? 0) + a.n);
      break;
    }
    case 'cmd':
      g.players[a.p].cmdDmg[a.id] = Math.max(0, (g.players[a.p].cmdDmg[a.id] ?? 0) + a.n);
      break;
    case 'discard':
      discard(g, a.p, a.id);
      break;
    case 'untapAll':
      for (const id of g.players[a.p].battlefield) g.cards[id].tapped = false;
      break;
  }
  g.v++;
  if (a.m !== 'draw' && a.m !== 'mill')
    say(
      g,
      'p' in a ? a.p : (g.cards[(a as { id: number }).id]?.ctrl ?? 0),
      `By hand: ${handText(g, a, n)
        .replace(/^You's/, 'your')
        .replace(/^You (\w+?)s\b/, 'you $1')}.`,
    );
  if (!g.pending) pump(g);
}
export type { Filter };
