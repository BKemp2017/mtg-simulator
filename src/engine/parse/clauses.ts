// Reads one clause, such as "draw two cards", into an effect.
import type { Amount, Effect, Filter, Reference, Selector, Who } from '../types.ts';
import type { Ctx } from './amounts.ts';
import { numExpr } from './amounts.ts';
import { TOKEN_TEXT, manaUnits } from './costs.ts';
import { clause } from './effects.ts';
import { parseFilter } from './filters.ts';
import { parseSel, parseTarget, wrapAll } from './targets.ts';
import { COLOR, N, NUMS, cap, kwList, n1, plural, toNum } from './words.ts';

const SUBJ =
  /^(you|target player|target opponent|each opponent|each player|each other player|that player|its controller|that creature's controller|that permanent's controller|they|their controller|defending player) (?:may )?(?=\w)/i;

const whoOf = (text: string): Who => {
  text = text.toLowerCase();
  if (text === 'you') return 'you';
  if (text === 'target player') return 'target';
  if (text === 'target opponent') return 'targetOpponent';
  if (text === 'each opponent' || text === 'each other player') return 'eachOpponent';
  if (text === 'each player') return 'each';
  if (/controller/.test(text)) return 'controller';
  return 'that';
};

const NOOP =
  /^(it can't be regenerated|they can't be regenerated|shuffle|then shuffle|that player shuffles|shuffle your library|activate only as a sorcery|this ability triggers only once each turn_)$/i;

export function clauseOf(src: string, context: Ctx): Effect[] | null {
  let text = src
    .trim()
    .replace(/\.$/, '')
    .replace(/^then /i, '');
  let match: RegExpMatchArray | null;
  if (!text) return [];
  if (NOOP.test(text)) return [];
  const setIt = (sel: Selector | null) => {
    if (sel?.sel === 'target') context.it = 'target';
    return sel;
  };

  // Player-subject clauses
  const subj = text.match(SUBJ);
  let who = context.who;
  let body = text;
  if (subj) {
    who = whoOf(subj[1]);
    body = text.slice(subj[0].length);
    context.who = who;
  }
  const opt = subj && /may $/i.test(subj[0]);
  const wrap = (effect: Effect): Effect[] =>
    opt && who === 'you' ? [{ op: 'may', effects: [effect], text }] : [effect];
  const v = body.replace(
    /^(draw|discard|lose|gain|mill|sacrifice|create|put|search|scrie|surveil|exile|return|get)s\b/i,
    '$1',
  );
  if ((match = v.match(/^get ((?:\{E\})+)$/)))
    return wrap({ op: 'playerCounter', kind: 'energy', amount: n1(match[1].length / 3), who });
  if ((match = v.match(new RegExp(`^get (${N}) (poison|experience|rad|energy) counters?$`, 'i'))))
    return wrap({ op: 'playerCounter', kind: match[2].toLowerCase(), amount: toNum(match[1]), who });

  if ((match = v.match(new RegExp(`^draw (${N}) (?:additional )?cards?$`, 'i'))))
    return wrap({ op: 'draw', amount: toNum(match[1]), who });
  if ((match = v.match(/^draw a card for each (.+)$/i))) {
    if (/^card discarded this way$/i.test(match[1]))
      return wrap({ op: 'draw', amount: { kind: 'previous' }, who });
    const filter = parseFilter(match[1]);
    if (filter) return wrap({ op: 'draw', amount: { kind: 'count', filter }, who });
  }
  if ((match = v.match(/^draw cards equal to (.+)$/i))) {
    const amount = numExpr(match[1], context);
    if (amount) return wrap({ op: 'draw', amount, who });
  }
  if ((match = v.match(new RegExp(`^mill (${N}) cards?$`, 'i'))))
    return wrap({ op: 'mill', amount: toNum(match[1]), who });
  if ((match = v.match(new RegExp(`^(scry|surveil) (${N})$`, 'i'))))
    return [{ op: match[1].toLowerCase() as 'scry', amount: toNum(match[2]), who: 'you' }];
  if ((match = v.match(new RegExp(`^(gain|lose) (${N}) life(?: for each (.+))?$`, 'i')))) {
    const op = match[1].toLowerCase() as 'gain';
    if (!match[3]) return wrap({ op, amount: toNum(match[2]), who });
    const filter = parseFilter(match[3]);
    if ((filter && NUMS[match[2].toLowerCase()] !== undefined) || (filter && /^\d+$/.test(match[2])))
      return wrap({
        op,
        amount: { kind: 'count', filter, times: NUMS[match[2].toLowerCase()] ?? +match[2] },
        who,
      });
  }
  if ((match = v.match(/^(gain|lose) life equal to (.+)$/i))) {
    const amount = numExpr(match[2], context);
    if (amount) return wrap({ op: match[1].toLowerCase() as 'gain', amount, who });
  }
  if ((match = v.match(new RegExp(`^discard (${N}) cards?( at random)?$`, 'i'))))
    return wrap({ op: 'discard', amount: toNum(match[1]), who, random: !!match[2] });
  if (/^discard (?:their|your) hand$/i.test(v))
    return wrap({ op: 'discard', amount: n1(99), who, hand: true });
  if (/^sacrifice (it|~)$/i.test(v) && who === 'you')
    return wrap({ op: 'sacrificeIt', to: { sel: 'ref', ref: /~/.test(v) ? 'self' : context.it } });
  if (
    (match = v.match(
      new RegExp(
        `^sacrifice (${N}) (.+?)(?: of (?:their|his or her|your) choice)?( with the greatest power among creatures (?:they control|that player controls|he or she controls))?$`,
        'i',
      ),
    ))
  ) {
    const filter = parseFilter(match[2]);
    if (filter) return wrap({ op: 'sacrifice', amount: toNum(match[1]), who, filter, greatest: !!match[3] });
  }
  if (
    (match = v.match(
      /^exile (?:all cards from )?(target player|target opponent|each player|each opponent)'s graveyard$/i,
    ))
  )
    return [{ op: 'exileGraveyard', who: whoOf(match[1]) }];
  if (/^exile all graveyards$/i.test(v)) return [{ op: 'exileGraveyard', who: 'each' }];
  if (
    (match = v.match(
      new RegExp(
        `^search (?:your|their) library for (?:up to )?(${N}) (.*?)(?:, reveal (?:it|them|that card|those cards),?)?(?:,| and) (?:and )?(?:put (?:it|them|that card|those cards) )(onto the battlefield|into your hand|into their hand|into your graveyard|on top of your library)( tapped)?$`,
        'i',
      ),
    ))
  ) {
    const filter = match[2].trim() === 'card' || match[2].trim() === 'cards' ? {} : parseFilter(match[2]);
    if (
      filter &&
      (filter.subtypes || filter.types || filter.supertypes || !match[2].replace(/cards?/, '').trim())
    )
      return wrap({
        op: 'search',
        filter,
        amount: NUMS[match[1].toLowerCase()] ?? +match[1],
        destination: /battlefield/.test(match[3])
          ? 'battlefield'
          : /hand/.test(match[3])
            ? 'hand'
            : /top/.test(match[3])
              ? 'top'
              : 'graveyard',
        tapped: !!match[4],
        who,
      });
  }
  if (
    (match = text.match(
      /^(?:you may )?search your library for (an?) (.*?)(?:, reveal it)?, then shuffle and put (?:it|that card) on top$/i,
    ))
  ) {
    const filter = parseFilter(match[2]);
    if (filter) return [{ op: 'search', filter, amount: 1, destination: 'top', who: 'you' }];
  }
  if (
    (match = v.match(
      /^put an? (.+?) card from your hand onto the battlefield( tapped)?( and attacking(?: that (?:opponent|player))?)?$/i,
    ))
  ) {
    const filter = parseFilter(match[1]);
    if (filter) return [{ op: 'fromHand', filter, tapped: !!match[2], attacking: !!match[3] }];
  }
  if (
    /^search your library for up to two basic land cards, reveal (?:those cards|them), put one onto the battlefield tapped and the other into your hand$/i.test(
      v,
    )
  ) {
    const filter: Filter = { supertypes: ['Basic'], types: ['Land'] };
    return [
      { op: 'search', filter, amount: 1, destination: 'battlefield', tapped: true, who: 'you' },
      { op: 'search', filter, amount: 1, destination: 'hand', who: 'you' },
    ];
  }
  // Graveyard recursion
  if (
    (match = v.match(
      new RegExp(
        `^return (?:(up to) (${N}) )?target (.+?) cards? from your graveyard to (your hand|the battlefield|the top of your library)( tapped)?(?: under your control)?$`,
        'i',
      ),
    )) ||
    (match = v.match(
      /^put ()()target (.+?) card from (?:a|your|any) graveyard onto (the battlefield)( tapped)?(?: under your control)?$/i,
    ))
  ) {
    const filter = match[3] === 'permanent' ? { notTypes: ['Instant', 'Sorcery'] } : parseFilter(match[3]);
    const max = match[2] ? (NUMS[match[2].toLowerCase()] ?? +match[2]) : 1;
    if (filter) {
      context.it = 'target';
      return wrap({
        op: 'returnFromGraveyard',
        spec: {
          graveyard: { filter, whose: / a graveyard| any graveyard/.test(v) ? 'any' : 'you' },
          min: match[1] ? 0 : 1,
          max,
        },
        destination: /hand/.test(match[4]) ? 'hand' : /top/.test(match[4]) ? 'top' : 'battlefield',
        tapped: !!match[5],
      });
    }
  }
  if (/^return target card from your graveyard to your hand$/i.test(v))
    return wrap({
      op: 'returnFromGraveyard',
      spec: { graveyard: { filter: {}, whose: 'you' }, min: 1, max: 1 },
      destination: 'hand',
    });

  // Tokens
  if (
    (match = v.match(
      new RegExp(
        `^create (${N}) (tapped )?(Treasure|Food|Clue|Blood|Map|Gold|Powerstone|Junk) tokens?$`,
        'i',
      ),
    ))
  ) {
    const name = cap(match[3].toLowerCase());
    return wrap({
      op: 'token',
      amount: toNum(match[1]),
      token: {
        name,
        colors: [],
        types: ['Artifact'],
        subtypes: [name],
        keywords: [],
        text: TOKEN_TEXT[name],
      },
      tapped: !!match[2] || name === 'Powerstone',
      who,
    });
  }
  if (/^investigate$/i.test(v))
    return [
      {
        op: 'token',
        amount: n1(1),
        token: {
          name: 'Clue',
          colors: [],
          types: ['Artifact'],
          subtypes: ['Clue'],
          keywords: [],
          text: TOKEN_TEXT.Clue,
        },
        who: 'you',
      },
    ];
  if (
    (match = v.match(
      new RegExp(
        `^create (${N}|a number of) (tapped )?(\\d+|X)\\/(\\d+|X) ((?:(?:white|blue|black|red|green|colorless)(?:, | and |,? and )?)+) ((?:[A-Z][\\w'-]+ ?)+)((?:artifact |enchantment )*)creature tokens?(?: with ([a-z, ]+?))?( that(?:'s| are) (?:tapped and )?attacking)?(?: for each (.+)| equal to (.+)|, where X is (.+))?$`,
        'i',
      ),
    ))
  ) {
    const kw = match[8] ? kwList(match[8]) : [];
    let amount: Amount | null = match[1] === 'a number of' ? null : toNum(match[1]);
    if (match[10]) {
      const filter = parseFilter(match[10]);
      amount = filter && { kind: 'count', filter };
    }
    if (match[11]) amount = numExpr(match[11], context);
    if (match[12]) amount = match[1].toLowerCase() === 'x' ? numExpr(match[12], context) : null;
    if (kw && amount && !/x/i.test(match[3] + match[4])) {
      const words = match[6].trim().split(/\s+/);
      const subs = words.filter((w) => /^[A-Z]/.test(w));
      const extra = [...words.filter((w) => /^[a-z]/.test(w)), ...match[7].trim().split(/\s+/)]
        .filter(Boolean)
        .map(cap);
      return wrap({
        op: 'token',
        amount,
        token: {
          name: subs.join(' '),
          power: +match[3],
          toughness: +match[4],
          colors: Object.keys(COLOR)
            .filter((k) => match![5].toLowerCase().includes(k))
            .map((k) => COLOR[k]),
          types: [...extra, 'Creature'],
          subtypes: subs,
          keywords: kw,
        },
        tapped: !!match[2] || !!match[9],
        attacking: !!match[9],
        who,
      });
    }
  }

  // Damage
  if (
    (match = text.match(
      new RegExp(
        `^(?:(~|it|that creature|this creature) )?deals? (${N}) damage divided as you choose among (?:any number of|one, two, or three|one or two|up to ${N}) targets?(?: creatures?)?$`,
        'i',
      ),
    ))
  ) {
    const cr = /creatures?$/i.test(text);
    return [
      {
        op: 'damage',
        amount: toNum(match[2]),
        divided: true,
        to: {
          sel: 'target',
          spec: {
            filter: { types: cr ? ['Creature'] : ['Creature', 'Planeswalker'] },
            players: cr ? undefined : 'any',
            min: 1,
            max: 9,
          },
        },
      },
    ];
  }
  if (
    (match = text.match(
      new RegExp(
        `^(?:(~|it|that creature|enchanted creature|equipped creature) )?deals? (?:(${N}) damage|damage equal to (.+?)) to (.+?)(?:, where X is (.+)| for each (.+))?$`,
        'i',
      ),
    ))
  ) {
    const src = match[1]?.toLowerCase();
    const from: Reference =
      !src || src === '~'
        ? 'self'
        : src === 'it'
          ? context.it === 'target'
            ? 'first'
            : context.it
          : /enchanted|equipped/.test(src)
            ? 'attached'
            : context.it === 'target'
              ? 'first'
              : context.it;
    let amount: Amount | null = match[2] ? toNum(match[2]) : numExpr(match[3], { ...context, it: from });
    if (match[5]) amount = numExpr(match[5], { ...context, it: from });
    if (match[6]) {
      const filter = parseFilter(match[6]);
      amount =
        filter && match[2]
          ? { kind: 'count', filter, times: NUMS[match[2].toLowerCase()] ?? +match[2] }
          : null;
    }
    const to = match[4];
    if (amount) {
      if (
        /^(each opponent|each player|you|that player|each other player|its controller|that creature's controller|defending player)$/i.test(
          to,
        )
      )
        return [{ op: 'damage', amount, from, to: { sel: 'who', who: whoOf(to) } }];
      const both = to.match(/^each (.+?) and each (opponent|player)$/i);
      if (both) {
        const filter = parseFilter(both[1]);
        if (filter)
          return [
            { op: 'damage', amount, from, to: { sel: 'all', filter } },
            {
              op: 'damage',
              amount,
              from,
              to: { sel: 'who', who: both[2] === 'player' ? 'each' : 'eachOpponent' },
            },
          ];
      }
      const split = to.match(new RegExp(`^(.+?) and (${N}) damage to (.+)$`, 'i'));
      if (split) {
        const a = parseSel(split[1], context) ?? null,
          b = clause(`deals ${split[2]} damage to ${split[3]}`, context);
        if (a && b) {
          setIt(a);
          return [{ op: 'damage', amount, from, to: a }, ...b];
        }
      }
      const sel = setIt(parseSel(to, context));
      if (sel) return [{ op: 'damage', amount, from, to: sel }];
    }
  }
  if ((match = text.match(/^target creature you control deals damage equal to its power to (target .+)$/i))) {
    const spec = parseTarget(match[1]);
    if (spec)
      return [
        {
          op: 'pick',
          to: { sel: 'target', spec: { filter: { types: ['Creature'], controller: 'you' }, min: 1, max: 1 } },
        },
        {
          op: 'damage',
          amount: { kind: 'stat', stat: 'power', of: 'first' },
          from: 'first',
          to: { sel: 'target', spec },
        },
      ];
  }
  if ((match = text.match(/^(~|it|target creature you control) fights (.+)$/i))) {
    const spec = parseTarget(match[2]);
    if (spec) {
      if (/^target/i.test(match[1]))
        return [
          {
            op: 'pick',
            to: {
              sel: 'target',
              spec: { filter: { types: ['Creature'], controller: 'you' }, min: 1, max: 1 },
            },
          },
          { op: 'fight', fighter: 'first', to: { sel: 'target', spec } },
        ];
      return [
        { op: 'fight', fighter: context.it === 'target' ? 'first' : context.it, to: { sel: 'target', spec } },
      ];
    }
  }

  // Permanents
  if ((match = v.match(/^(destroy|exile|tap|untap|gain control of) (.+)$/i)) && (!subj || who === 'you')) {
    const op = match[1].toLowerCase();
    const sel = parseSel(match[2], context);
    if (sel && !(op === 'gain control of' && sel.sel !== 'target')) {
      setIt(sel);
      return wrap({ op: op === 'gain control of' ? 'steal' : (op as 'destroy'), to: sel });
    }
  }
  if ((match = v.match(/^return (.+?) to (?:its owner's hand|their owners' hands|their owner's hand)$/i))) {
    const sel = setIt(parseSel(match[1], context));
    if (sel) return wrap({ op: 'bounce', to: sel });
  }
  if ((match = v.match(/^put (target .+?) on (?:top|the bottom) of its owner's library$/i))) {
    const sel = setIt(parseSel(match[1], context));
    if (sel) return [{ op: 'tuck', to: sel }];
  }
  if (
    (match = v.match(
      new RegExp(
        `^put (${N}) ([+-]\\d\\/[+-]\\d|loyalty|charge|[a-z]+) counters? on (.+?)(?: for each (.+))?$`,
        'i',
      ),
    ))
  ) {
    const sel = setIt(parseSel(match[3], context));
    let amount: Amount | null = toNum(match[1]);
    if (match[4]) {
      const filter = parseFilter(match[4]);
      amount = filter && { kind: 'count', filter };
    }
    if (sel && amount) return wrap({ op: 'counters', amount, kind: match[2].toLowerCase(), to: sel });
  }
  if (
    (match = text.match(
      /^(.+?) (?:gets?|get) ([+-])(\d+|X)\/([+-])(\d+|X)(?: and (?:gains?|gain) ([a-z, ]+?))? until end of turn(?:, where X is (.+)| for each (.+))?$/i,
    ))
  ) {
    const sel = setIt(parseSel(match[1], context) ?? wrapAll(plural(match[1])));
    let amount: Amount | null = toNum(match[3]),
      t: Amount | null = toNum(match[5]);
    const kw = match[6] ? kwList(match[6]) : [];
    if (match[7]) {
      const x = numExpr(match[7], context);
      if (amount.kind === 'x') amount = x;
      if (t && t.kind === 'x') t = x;
    }
    if (match[8]) {
      const filter = parseFilter(match[8]);
      const g = (q: Amount | null): Amount | null =>
        filter && q?.kind === 'number' ? (q.value ? { kind: 'count', filter, times: q.value } : q) : null;
      amount = g(amount);
      t = g(t);
    }
    if (sel && kw && amount && t)
      return [
        {
          op: 'pump',
          power: amount,
          toughness: t,
          negative: [match[2] === '-', match[4] === '-'],
          keywords: kw,
          to: sel,
        },
      ];
  }
  if ((match = text.match(/^(.+?) (?:gains?|gain) ([a-z, ]+?) until end of turn$/i))) {
    const kw = kwList(match[2]);
    const sel = kw && setIt(parseSel(match[1], context) ?? wrapAll(plural(match[1])));
    if (sel && kw) return [{ op: 'pump', power: n1(0), toughness: n1(0), keywords: kw, to: sel }];
  }
  if ((match = text.match(/^(.+?) can't be blocked this turn$/i))) {
    const sel = setIt(parseSel(match[1], context));
    if (sel) return [{ op: 'pump', power: n1(0), toughness: n1(0), keywords: ['unblockable'], to: sel }];
  }
  if ((match = text.match(/^(target .+?|up to one target .+?) can't block this turn$/i))) {
    const sel = setIt(parseSel(match[1], context));
    if (sel) return [{ op: 'pump', power: n1(0), toughness: n1(0), keywords: ['cantblock'], to: sel }];
  }
  if (
    (match = text.match(
      new RegExp(`^counter target (.*?)spell(?: unless its controller pays \\{(\\d+)\\})?$`, 'i'),
    ))
  ) {
    const filter = match[1].trim() ? parseFilter(match[1]) : {};
    if (filter)
      return [
        { op: 'counter', spec: { spell: filter, min: 1, max: 1 }, unless: match[2] ? +match[2] : undefined },
      ];
  }
  if ((match = text.match(/^monstrosity (\d+)$/i)))
    return [{ op: 'counters', amount: n1(+match[1]), kind: '+1/+1', to: { sel: 'ref', ref: 'self' } }];
  if ((match = v.match(/^add (.+)$/i))) {
    const u = manaUnits(match[1]);
    if (u) return [{ op: 'mana', units: u }];
  }
  if (/^proliferate$/i.test(v)) return [{ op: 'proliferate' }];
  if (/^you win the game$/i.test(text)) return [{ op: 'win' }];
  if (/^(?:you )?take an extra turn after this one$/i.test(text)) return [{ op: 'extraTurn' }];
  if (
    /^after this (?:main )?phase, there is an additional combat phase(?: followed by an additional main phase)?$/i.test(
      text,
    )
  )
    return [{ op: 'extraCombat' }];
  if (/^play an additional land this turn$/i.test(v)) return [{ op: 'extraLand' }];
  return null;
}
