// Says in a few plain words what a card does, from the same reading of its text that the game plays with.
import { getDef } from '../cards.ts';
import rules from '../../data/rules.json' with { type: 'json' };
import { faceOf, isType, nameOf, statsOf } from '../state.ts';
import type { Amount, Card, Effect, Face, Filter, Game, Trigger } from '../types.ts';

export const capitalize = (text: string) => text && text[0].toUpperCase() + text.slice(1);
export const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`;
/** "a, b and c" */
export const listed = (words: string[]) =>
  words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`;
/** "Bear or Titan", for things you can only have one of. */
export const eitherOf = (words: string[]) =>
  words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} or ${words.at(-1)}`;
/** "Kang, Temporal Tyrant" is plenty as "Kang". */
export const shortName = (name: string) => name.split(/,| \/\/ /)[0];
export const nick = (game: Game, id: number) => shortName(nameOf(game, id));

/** Steps inside "you may", "choose one" and the like count too. */
export function everyEffect(effects: Effect[]): Effect[] {
  return effects.flatMap((effect) => {
    if (effect.op === 'may' || effect.op === 'ifYouControl' || effect.op === 'forEachOpponent')
      return everyEffect(effect.effects);
    if (effect.op === 'modal') return effect.modes.flatMap((mode) => everyEffect(mode.effects));
    if (effect.op === 'sacrificeIt') return [effect, ...everyEffect(effect.after ?? [])];
    return [effect];
  });
}

/** "creature", "nonland permanent" */
function thing({ types, subtypes, notTypes, token, chosenType }: Filter = {}): string {
  if (chosenType)
    return `${(types ?? ['permanent'])[0].toLowerCase()} ${chosenType === 'not' ? 'that isn’t' : 'of'} the type you choose`;
  if (subtypes?.length) return subtypes.join(' or ');
  if (types?.length) {
    const names = types.map((type) => type.toLowerCase());
    const either = names.length > 1 ? `${names.slice(0, -1).join(', ')} or ${names.at(-1)}` : names[0];
    return `${either}${token ? ' token' : ''}`;
  }
  if (notTypes?.length) return `non${notTypes[0].toLowerCase()} permanent`;
  return 'permanent';
}
const some = (amount: Amount, word: string) => {
  if (amount.kind !== 'number') return `${word}s`;
  if (amount.value === 1) return `${/^[aeiou]/i.test(word) ? 'an' : 'a'} ${word}`;
  return `${amount.value} ${word}s`;
};
const howMuch = (amount: Amount) => (amount.kind === 'number' ? String(amount.value) : 'some');

/** One step, as a phrase that fits after "it". Null when it isn't worth mentioning. */
function phrase(effect: Effect): string | null {
  const on = (verb: string, extra = '') => {
    if (!('to' in effect) || !effect.to) return null;
    const { to } = effect;
    if (to.sel === 'target') return `${verb} a ${thing(to.spec.filter)}${extra}`.replace(' a a', ' an a');
    return to.sel === 'all' ? `${verb} every ${thing(to.filter)}${extra}` : `${verb} it${extra}`;
  };
  switch (effect.op) {
    case 'draw':
      if (effect.who === 'you') return `draws you ${some(effect.amount, 'card')}`;
      return effect.who === 'each' ? 'makes everyone draw' : null;
    case 'drawUpTo':
      return `refills your hand to ${effect.cards} cards`;
    case 'becomeMonarch':
      return 'makes you the monarch, which is an extra card every turn';
    case 'handAtEnd':
      return 'turns life into cards, as many as you want to pay for';
    case 'gain':
      return effect.who === 'you' ? `gains you ${howMuch(effect.amount)} life` : null;
    case 'lose':
      if (effect.who === 'you') return null;
      return `costs ${effect.who === 'eachOpponent' ? 'each opponent' : 'an opponent'} ${howMuch(effect.amount)} life`;
    case 'loseUnlessDiscard':
      return 'makes each opponent discard or lose life';
    case 'discard':
      return effect.who === 'you' ? null : 'makes opponents discard';
    case 'damage': {
      const amount = howMuch(effect.amount);
      if (effect.to.sel === 'who')
        return effect.to.who === 'you' ? null : `deals ${amount} damage to each opponent`;
      if (effect.to.sel === 'all') return `deals ${amount} damage to every ${thing(effect.to.filter)}`;
      return `deals ${amount} damage to ${effect.to.sel === 'target' && !effect.to.spec.players ? `a ${thing(effect.to.spec.filter)}` : 'any target'}`;
    }
    case 'destroy':
      return on('destroys');
    case 'exile':
      return on('exiles');
    case 'bounce':
      return on('sends', ' back to its owner’s hand');
    case 'tuck':
    case 'shuffleAway':
      return on('gets rid of');
    case 'steal':
      return on('takes', effect.untilEndOfTurn ? ' for a turn' : ' for good');
    case 'tap':
      return on('taps');
    case 'fight':
      return 'has a creature of yours fight another';
    case 'sacrifice':
      return effect.who === 'you' ? null : `makes opponents sacrifice a ${thing(effect.filter)}`;
    case 'token': {
      const { name, power, toughness } = effect.token;
      return `makes ${some(effect.amount, power === undefined ? `${name}` : `${power}/${toughness} ${name}`)}`;
    }
    case 'copyToken':
      return 'makes a copy of a creature';
    case 'search':
      if (effect.filter.types?.[0] === 'Land' || effect.filter.supertypes?.includes('Basic'))
        return effect.destination === 'battlefield' ? 'puts an extra land into play' : 'finds you a land';
      return Object.keys(effect.filter).length
        ? `finds a ${thing(effect.filter)}`
        : 'finds any card you want';
    case 'searchToExile':
      return "takes the best card out of an opponent's deck for you";
    case 'connive':
      return 'connives, which finds you better cards';
    case 'helpersConnive':
      return 'connives with the creatures that help pay';
    case 'counters':
      if (effect.kind.startsWith('-')) return 'shrinks creatures with -1/-1 counters';
      return effect.kind === '+1/+1' ? 'grows a creature with +1/+1 counters' : null;
    case 'pump':
      return effect.negative?.[1] ? 'shrinks creatures' : 'makes your attack hit harder';
    case 'counter':
      return 'counters a spell';
    case 'extraTurn':
      return effect.count > 1 ? `gives you ${effect.count} extra turns` : 'gives you an extra turn';
    case 'extraCombat':
      return 'gives you another attack';
    case 'castNow':
    case 'mayPlay':
      return 'lets you play extra cards';
    case 'exileUntilNonland':
      return 'digs up a spell for later';
    case 'fromHand':
      return 'puts a big card into play for free';
    case 'returnFromGraveyard':
      return 'brings a card back from the graveyard';
    case 'goad':
      return 'makes opponents’ creatures attack each other';
    case 'cashIn':
      return 'turns discarded cards into Treasures and Rogues';
    case 'proliferate':
      return 'adds to every counter you have';
    case 'win':
      return 'wins the game';
    default:
      return null;
  }
}

/** Different things only, and no more than fit in a sentence. */
export const phrasesFor = (effects: Effect[], most = 2) =>
  [
    ...new Set(
      everyEffect(effects)
        .map(phrase)
        .filter((text) => text !== null),
    ),
  ].slice(0, most);

/** "at the start of each combat", "whenever you discard a card" */
function when({ on, text, subject }: Trigger): string {
  const start = text.match(/^((?:When|Whenever|At) .+?),/)?.[1];
  if (on === 'enters' && subject === 'self') return 'when it arrives';
  if (!start) return '';
  return start
    .replace(/~/g, 'it')
    .replace(/\b(equipped|enchanted) (creature|player)/, 'the $1 $2')
    .replace(/^At the beginning of/, 'at the start of')
    .replace(/^When/, 'when');
}

export const isGameChanger = (card: Card) => {
  const { raw, name } = getDef(card.def);
  return raw.game_changer ?? rules.commander.gameChangers.includes(name);
};

/** "a 4/4 with flying" */
export function body(game: Game, card: Card): string {
  const { power, toughness, keywords } = statsOf(game, card);
  const shown = [...keywords].filter((word) => SHOWN_KEYWORDS.includes(word));
  const size = `${/^(?:8|11|18)/.test(String(power)) ? 'an' : 'a'} ${power}/${toughness}`;
  if (keywords.has('unblockable')) return `${size} that can't be blocked`;
  return shown.length ? `${size} with ${listed(shown.slice(0, 3))}` : size;
}
const SHOWN_KEYWORDS =
  'flying,trample,menace,deathtouch,lifelink,double strike,first strike,indestructible,hexproof,haste,vigilance'.split(
    ',',
  );

/** What the card does for whoever has it, best part first. Each one fits after "it". */
export function abilitiesInWords(face: Face): string[] {
  const { script, types } = face;
  const found: string[] = [];
  if (types.includes('Instant') || types.includes('Sorcery')) return phrasesFor(script.spell);
  if (script.entersAs) found.push('enters as a copy of your best creature');
  if (script.mana.length && !types.includes('Land')) found.push('makes extra mana every turn');
  for (const trigger of script.triggers) {
    const does = phrasesFor(trigger.effects);
    if (does.length) found.push(`${listed(does)} ${when(trigger)}`.trim());
  }
  for (const { effects, label } of script.activated) {
    const does =
      label === 'Equip' || label === 'Cycle' || label?.startsWith('Level') ? [] : phrasesFor(effects, 1);
    if (does.length) found.push(does[0]);
  }
  for (const ability of script.statics) {
    if (ability.kind === 'anthem' && ability.filter === 'attached') found.push('makes one creature stronger');
    else if (ability.kind === 'anthem' && typeof ability.filter === 'object')
      found.push(`strengthens your ${thing(ability.filter)}s`);
    else if (ability.kind === 'reduce') found.push('makes your spells cheaper');
    else if (ability.kind === 'attackTax') found.push('makes attacking you cost mana');
    else if (ability.kind === 'drawBeforeConnive') found.push('adds a card to every connive');
  }
  return [...new Set(found)];
}

/** One sentence, such as "It destroys a creature." Empty if there's nothing special to say. */
export function whatItDoes(game: Game, card: Card, most = 2): string {
  const face = faceOf(card);
  const does = abilitiesInWords(face).slice(0, most);
  const size = isType(card, 'Creature') && !face.script.entersAs ? `It's ${body(game, card)}` : '';
  if (!does.length) return size && `${size}.`;
  const text = size ? `${size}, and it ${does.join('. It also ')}.` : `It ${does.join('. It also ')}.`;
  const isTheirs = card.zone === 'battlefield' || card.zone === 'stack' ? card.controller : card.owner;
  return game.players[isTheirs].seat === 'human' ? text : aboutThem(text);
}

/** On somebody else's card, "you" is that player, and "each opponent" includes you. */
const aboutThem = (text: string) =>
  text
    .replace(/\bmakes you\b/g, 'makes them')
    .replace(/\b(draws|gains|gives|finds|lets) you\b/g, '$1 them')
    .replace(/\bfor you\b/g, 'for them')
    .replace(/\bif you draw\b/g, 'if they draw')
    .replace(/\byou\b/g, 'they')
    .replace(/\byour\b/g, 'their')
    .replace(/\beach opponent\b/g, 'you and their other opponents')
    .replace(/\ban opponent\b/g, 'one of their opponents');
