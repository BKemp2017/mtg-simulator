// Clauses that move cards: searching a library, returning things from a graveyard, putting cards into play.
import type { Filter } from '../../types.ts';
import { parseFilter } from '../filters.ts';
import { NUMBER, fixed, pattern, readNumber, toCount } from '../words.ts';
import type { ClauseRule } from './rules.ts';
import { action, whole } from './rules.ts';
import { whoOf } from './who.ts';

function searchDestination(text: string) {
  if (/battlefield/.test(text)) return 'battlefield';
  if (/hand/.test(text)) return 'hand';
  return /top/.test(text) ? 'top' : 'graveyard';
}

export const cardRules: ClauseRule[] = [
  action(
    pattern`^search (?:your|their) library for (?:up to )?(${NUMBER}) (.*?)(?:, reveal (?:it|them|that card|those cards),?)?(?:,| and) (?:and )?(?:put (?:it|them|that card|those cards) )(onto the battlefield|into your hand|into their hand|into your graveyard|on top of your library)( tapped)?$`,
    ([, count, what, where, tapped], { asChoice, who }) => {
      const anyCard = /^cards?$/.test(what.trim());
      const filter = anyCard ? {} : parseFilter(what);
      const isSpecific = filter && (filter.subtypes || filter.types || filter.supertypes);
      if (!filter || !(isSpecific || anyCard)) return null;
      return asChoice({
        op: 'search',
        filter,
        amount: toCount(count),
        destination: searchDestination(where),
        tapped: !!tapped,
        who,
      });
    },
  ),
  whole(
    /^(?:you may )?search your library for (an?) (.*?)(?:, reveal it)?, then shuffle and put (?:it|that card) on top$/i,
    ([, , what]) => {
      const filter = parseFilter(what);
      return filter && [{ op: 'search', filter, amount: 1, destination: 'top', who: 'you' }];
    },
  ),
  action(
    /^put an? (.+?) card from your hand onto the battlefield( tapped)?( and attacking(?: that (?:opponent|player))?)?$/i,
    ([, what, tapped, attacking]) => {
      const filter = parseFilter(what);
      return filter && [{ op: 'fromHand', filter, tapped: !!tapped, attacking: !!attacking }];
    },
  ),
  // Exile, and coming back from the graveyard
  action(
    pattern`^exile the top (?:(${NUMBER}) )?cards? of (?:your|their) library( face down)?$`,
    ([, count = 'one', faceDown], { asChoice, who, context }) => {
      context.lost = true;
      return asChoice({ op: 'exileTop', amount: readNumber(count), who, faceDown: !!faceDown });
    },
  ),
  whole(
    /^(?:look at the top card of (each player|that player|target opponent|each opponent)'s library, then exile (?:it|those cards)|exile the top card of (each player|that player|target opponent|each opponent)'s library)( face down)?$/i,
    ([, looked, taken, faceDown], { context }) => {
      context.lost = true;
      return [{ op: 'exileTop', amount: fixed(1), who: whoOf(looked ?? taken), faceDown: !!faceDown }];
    },
  ),
  whole(/^exile cards from the top of your library until you exile a nonland card$/i, (_, { context }) => {
    context.lost = true;
    return [{ op: 'exileUntilNonland' }];
  }),
  whole(pattern`^exile ~ with (${NUMBER}) time counters? on it$`, ([, count]) => [
    { op: 'suspend', amount: toCount(count), self: true },
  ]),
  whole(/^search target opponent's library for a card and exile it face down$/i, (_, { context }) => {
    context.lost = true;
    return [{ op: 'searchToExile', who: 'targetOpponent' }];
  }),
  action(/^exile that card from your graveyard$/i, (_, { context, who }) => {
    if (!context.trigger || who !== 'you') return null;
    context.lost = true;
    return [{ op: 'exileCause' }];
  }),
  action(
    /^return (?:this card|~) from your graveyard to (your hand|the battlefield)( tapped)?( with a finality counter on it)?$/i,
    ([, where, tapped, finality]) => [
      {
        op: 'returnSelf',
        destination: /hand/i.test(where) ? 'hand' : 'battlefield',
        tapped: !!tapped,
        finality: !!finality,
      },
    ],
  ),
  // Cultivate, Kodama's Reach and friends
  action(
    /^search your library for up to two basic land cards, reveal (?:those cards|them), put one onto the battlefield tapped and the other into your hand$/i,
    () => {
      const filter: Filter = { supertypes: ['Basic'], types: ['Land'] };
      return [
        { op: 'search', filter, amount: 1, destination: 'battlefield', tapped: true, who: 'you' },
        { op: 'search', filter, amount: 1, destination: 'hand', who: 'you' },
      ];
    },
  ),
  action(
    pattern`^return (?:(up to) (${NUMBER}) )?target (.+?) cards? from your graveyard to (your hand|the battlefield|the top of your library)( tapped)?(?: under your control)?$`,
    ([, upTo, count, what, where, tapped], { asChoice, context }) => {
      const filter = graveyardFilter(what);
      if (!filter) return null;
      context.it = 'target';
      return asChoice({
        op: 'returnFromGraveyard',
        spec: {
          graveyard: { filter, whose: 'you' },
          min: upTo ? 0 : 1,
          max: count ? toCount(count) : 1,
        },
        destination: /hand/.test(where) ? 'hand' : /top/.test(where) ? 'top' : 'battlefield',
        tapped: !!tapped,
      });
    },
  ),
  action(
    /^put target (.+?) card from (a|your|any) graveyard onto the battlefield( tapped)?(?: under your control)?$/i,
    ([, what, whose, tapped], { asChoice, context }) => {
      const filter = graveyardFilter(what);
      if (!filter) return null;
      context.it = 'target';
      return asChoice({
        op: 'returnFromGraveyard',
        spec: { graveyard: { filter, whose: whose === 'your' ? 'you' : 'any' }, min: 1, max: 1 },
        destination: 'battlefield',
        tapped: !!tapped,
      });
    },
  ),
  action(/^return target card from your graveyard to your hand$/i, (_, { asChoice }) =>
    asChoice({
      op: 'returnFromGraveyard',
      spec: { graveyard: { filter: {}, whose: 'you' }, min: 1, max: 1 },
      destination: 'hand',
    }),
  ),
];

/** A "permanent card" in a graveyard is any card that isn't an instant or sorcery. */
const graveyardFilter = (what: string): Filter | null =>
  what === 'permanent' ? { notTypes: ['Instant', 'Sorcery'] } : parseFilter(what);
