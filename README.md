# Commander trainer

Learn Commander by playing it. Paste your deck, see the real cards, and play against a practice target, a zombie horde, or up to three computer opponents. A hint button coaches you as you go.

It runs entirely on your computer.

## Run it

You need [Node.js](https://nodejs.org) 22.12 or newer (`node -v` shows yours). Pop!_OS 22.04 ships an older one, so use [nvm](https://github.com/nvm-sh/nvm): `nvm install 22`.

```sh
git clone https://github.com/BKemp2017/mtg-simulator.git
cd mtg-simulator
npm install
npm start
```

Then open <http://localhost:5180>. Set `PORT` to use a different port.

The first time you load a deck, its cards are downloaded from Scryfall into `.card-cache/`. After that, those cards also work offline.

## Add your deck

Choose **Add a deck** and paste a list, with your commander first. These all work:

```
1 Kaalia of the Vast
1 Sol Ring [CMM]
1 Arcane Signet (Extended Art)
1 Terminate (CMR) 473 *F*
8 Swamp
```

That covers TCGplayer Mass Entry and exports from Moxfield, Archidekt and Arena. A set code picks that printing. You can also click any card in the deck view to choose different art.

## Ways to play

| Mode | What it teaches |
| --- | --- |
| Goldfish | Opening hands, mana, and what your deck does when nobody stops you |
| Horde | Blocking, board wipes and racing. Damage you deal removes cards from the horde's deck |
| One opponent | Combat and removal against a computer deck |
| Four-player table | Threat assessment. Your saved decks can be the opponents |

## Controls

- **Click or drag** a card to play it. Cards you can play right now have a teal outline. Clicking one you can't play tells you why.
- **Right-click** any card for its abilities, tapping for mana, and changes by hand.
- **Life, library and tokens** sit next to your life total: `+` and `−`, Shuffle, Draw, + Treasure, and Tokens. Click the deck to look through it and take a card. Most cards do all of this for you.
- **Hint** (or `H`) gives a nudge first, then the play and the reason. **Test it** plays out quick games from your position and compares your options.
- **Undo** (or `Ctrl+Z`) goes back up to 60 decisions.
- **Space** presses the main button.

## What it handles, and what it doesn't

Handled: the stack, commander tax, commander damage, color identity, the command zone, mulligans, combat with the common keywords, triggers, activated abilities, equipment, auras, tokens, planeswalkers and board wipes.

The game reads each card's text and runs the patterns it knows. When it meets something it doesn't know, it stops, shows you the exact words, and you apply them with the by-hand controls. The deck view lists those cards before you start.

Simplified for now:

- You're offered a chance to respond when an opponent casts a spell, after attacks, after blocks, and as each opponent's turn ends. You need an instant or flash card you can afford.
- Attacks go at players, not at planeswalkers.
- Kicker, flashback and similar alternative ways to cast are done by hand. Split and adventure cards use their first half. Double-faced lands and spells let you choose a side.
- "Spend this mana only on…" limits aren't enforced.
- When several of your triggers happen at once, the game picks the order.
- Computer opponents play simply, don't bluff, and skip card text the game can't automate.

## How it's put together

- `src/engine/` is the rules engine. It has no UI code, and a game is plain data, which is what makes undo and look-ahead possible.
  - `parse.ts` turns card text into effects, `game.ts` is the referee, `ai.ts` makes decisions, `sim.ts` plays ahead, `teach.ts` holds the coach's words.
- `src/ui/` is the React app.
- `server/` is a small local server that fetches from Scryfall within its rate limits and caches everything. It only listens on this computer.

`npm run dev` starts a live-reloading version and `npm test` runs the tests.

## Credits

Card data and images come from [Scryfall](https://scryfall.com). No card images are stored in this repository.

This is unofficial Fan Content permitted under the Wizards of the Coast Fan Content Policy. It is not approved or endorsed by Wizards. Portions of the materials used are property of Wizards of the Coast. ©Wizards of the Coast LLC.
