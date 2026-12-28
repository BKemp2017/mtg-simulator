# Commander trainer

A local game for learning Magic: The Gathering's Commander format by playing it. Paste your own deck, see the real cards, and play against a practice target, a zombie horde, or up to three computer opponents, with a coach that explains the rules and suggests plays.

> **This project is purely vibe coded with Claude.** Every line was written by Claude, Anthropic's AI, from plain-English requests. It exists to simulate gameplay and help people learn. It isn't an official rules engine, so if the game and the official rules disagree, trust the rules.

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

### Keep it running in the background

On Linux with systemd, this builds the game, runs it all the time, and starts and updates it after every reboot:

```sh
npm run service
```

You only need to run it once. After a reboot the game starts right away, before you log in. Then it checks GitHub, and if there's a new version it rebuilds and restarts. If you're offline or something fails, you keep the version you have.

- To update without rebooting: `npm run update`
- To see what the last update did: `journalctl --user -u commander-trainer-update`
- To remove it: `systemctl --user disable --now commander-trainer commander-trainer-update`

Updates only happen on the `main` branch, and never overwrite files you've changed.

## Play on your phone

The game has a phone layout with touch controls. It never changes how the game looks on a computer. The game keeps running on your computer, and [Tailscale](https://tailscale.com) gives your phone a private way to reach it.

1. Set up the background service above, so the game is always there.
2. On the computer, give it a private address. Run `tailscale serve status` first and pick a port that isn't listed, such as 8445:

   ```sh
   sudo tailscale serve --bg --https=8445 5180
   ```

3. With Tailscale connected on your phone, open the address it prints in Chrome, then choose **Add to Home screen** from the menu.

Only devices on your Tailscale network can open it. Anyone on that network can also see and change your saved decks, because there is no login. Decks are shared between devices. A game in progress stays on the device where you started it, and you can resume it there.

On the phone: tap a card to see it large with everything you can do. Hold a card to look closer when choosing. **Hint** and **Log** slide in from the side.

It works upright and sideways. Cards show their name, art, cost and size in letters you can read, and one line always says what the game is waiting for. Opponents' lands are shown as a count, such as `Lands 2/5` for 2 untapped of 5; tap it to see them. Starting a game hides the browser's bars. If they come back, tap the full screen button, the one with four corners.

## Main menu

- **Continue** picks up your unfinished game.
- **Quick play** starts right away with your last deck, mode and opponents.
- **New game** lets you choose everything first.
- **Decks** is for adding, editing and browsing decks.

In a game, **Back** returns to the screen you came from and **Home** goes to the main menu. Your browser's Back button and your phone's Back gesture work too. The game is saved, so **Continue** picks it up again.

The background is your commander's art, from the last deck you played or your newest one. Until you've played or added a deck, it shows the Magic card back.

## Add your deck

Choose **Add a deck** and paste a list, with your commander first. These all work:

```
1 Kaalia of the Vast
1 Sol Ring [CMM]
1 Arcane Signet (Extended Art)
1 Terminate (CMR) 473 *F*
8 Swamp
```

That covers TCGplayer Mass Entry and exports from Moxfield, Archidekt and Arena. If your commander sits alone at the top or bottom of the list, as in Moxfield's exports, it's recognized there and counted once. A set code picks that printing. You can also click any card in the deck view to choose different art.

### Edit a deck, or keep it in step with Moxfield

**Edit deck** opens the list, where you can type changes or replace it. Before you save, it shows which cards you're adding and removing. Your commander stays chosen as long as it's still in the list.

Add the deck's Moxfield link to keep it with the deck. When the deck changes there, press **Edit deck**, then **Open**, copy the list on Moxfield, come back and press **Paste list**.

Moxfield only lets approved apps load a deck straight from its link. To turn that on, ask support@moxfield.com for permission and a User-Agent, and save it on one line in `.data/moxfield-user-agent.txt`. A **Get list** button then appears next to the link. Until then the game never contacts Moxfield. The deck has to be public or unlisted.

## Ways to play

| Mode | What it teaches |
| --- | --- |
| Goldfish | Opening hands, mana, and what your deck does when nobody stops you |
| Horde | Blocking, board wipes and racing. Damage you deal removes cards from the horde's deck |
| One opponent | Combat and removal against a computer deck |
| Four-player table | Threat assessment. Choose each opponent's deck |

### Choose who you play against

Next to each opponent, pick any saved or starter deck, or press **Precons** to search every official Commander precon. The first group in that list is the decks the computer plays best. **Surprise me** picks one for you, and **Browse precons** on the left lets you play one yourself.

## Difficulty and coaching

Pick a difficulty for the horde and the computer opponents:

| | Computer opponents | Horde |
| --- | --- | --- |
| Easy | Wastes mana, attacks timidly, forgets to block | 40 cards, 5 turns to set up |
| Medium | Plays a solid game | 60 cards, 4 turns to set up |
| Hard | Tests its options before each move. It never looks at your hand | 80 cards, 3 turns to set up |

Turn the coaching down as you improve. You can change it mid-game:

- **Full:** rules tips, hints, answers and the look-ahead.
- **Nudges only:** Hint gives you a clue but never the answer.
- **Off:** no hints, no tips, and no outline on the cards you can play.

### Review after each game

When a game ends, the window shows how it went and up to four turns where a different play would have helped: a missed knockout, a land or mana you didn't use, an attack, a block, or a strong card you discarded. Each one says why the other play was better in that exact position. Each tip is tested by playing both choices many times, and ones that didn't hold up are left out. **Go back and try it** returns you to that turn, if it's within your last 60 decisions. With coaching off, press **Review the game** to see it.

## Controls

- **Click or drag** a card to play it. Cards you can play right now have a teal outline, unless coaching is off. Clicking one you can't play tells you why.
- **Right-click** any card for its abilities, tapping for mana, and changes by hand.
- **Life, library and tokens** sit next to your life total: `+` and `−`, Shuffle, + Treasure, and Tokens. Click the deck to look through it and take a card. To draw an extra card, use **Change by hand**. These ignore the rules, and the game does all of it for you when a card says to, so you only need them for cards it can't read.
- **Hint** (or `H`) gives a nudge first, then the play, the reasons in this exact position (mana, life totals, who can block, what a card does), and what speaks against your other options. **Test it** plays out quick games from your position and compares your options.
- **Undo** (or `Ctrl+Z`) goes back up to 60 decisions.
- **Space** presses the main button.

## What it handles, and what it doesn't

Handled: the stack, commander tax, commander damage, color identity, the command zone, mulligans, combat with the common keywords, triggers, activated abilities, equipment, auras (on players too), tokens, planeswalkers, board wipes, the monarch, Class levels, convoke, overload, extra turns, and creatures that enter as a copy.

The game reads each card's text and runs the patterns it knows. When it meets something it doesn't know, it stops, shows you the exact words, and you apply them with the by-hand controls. The deck view lists those cards before you start.

If it can't tell for certain what a card means, it asks you instead of guessing.

### What it keeps track of for you

Life, commander damage, commander tax, poison, energy and experience, +1/+1, -1/-1, loyalty, shield, stun and other counters, creature sizes, damage, tokens and Treasures. Treasures are spent for mana when you need them, after your lands. When a card has to be done by hand, use **Change by hand** (**More** on a phone) or right-click the card to change any of these.

### Keeping up with the rules

This version was checked against the Comprehensive Rules of November 6, 2026 and the Commander update of December 14, 2026.

- **Updates by itself:** card wording, the banned list and the Game Changers list, from Scryfall. They're refreshed when you load a deck, if the saved copy is more than two days old.
- **Tells you:** once a day it looks for a new edition of the Comprehensive Rules. If one is out, it compares the rules this game relies on, and the button on the main menu shows you exactly which ones changed.
- **Needs new code:** a program can't safely rewrite its own referee, so changes to how the rules work need an update to this repository. After updating the engine, run `node scripts/rules-snapshot.mjs "MagicCompRules YYYYMMDD.txt" YYYY-MM-DD` to record the edition it was checked against. The bracket limits, fast mana and mass land denial lists are in `src/data/rules.json`.

The deck view also estimates your deck's bracket from its Game Changers, fast mana and mass land denial. It can't spot two-card combos.

### Simplified for now

- You're offered a chance to respond when an opponent casts a spell, after attacks, after blocks, and as each opponent's turn ends. You need an instant or flash card you can afford.
- Battles can't be attacked.
- When an effect like Propaganda makes attackers pay, the game pays for as many as it can, strongest first. The horde has no mana, so it can't attack through one.
- Kicker, flashback and similar alternative ways to cast are done by hand. Split and adventure cards use their first half. Double-faced lands and spells let you choose a side.
- "Spend this mana only on…" limits aren't enforced.
- Some keywords with rules of their own, such as Max speed, Boast and Companion, are done by hand.
- When several of your triggers happen at once, the game picks the order.
- Computer opponents don't bluff or make deals, and skip card text the game can't automate.

## How it's put together

Every file starts with what it's for, and files stay short enough to read in one sitting.

| Folder | What's in it |
| --- | --- |
| `src/engine/` | The rules engine. It has no UI code. A game is plain data, which is what makes undo and look-ahead possible |
| `src/engine/parse/` | Reads a card's text and turns it into effects |
| `src/engine/game/` | The referee: turns, casting, combat, triggers, and changes by hand |
| `src/engine/coach/` | Hints: which play, and why it beats the others here |
| `src/engine/ai/` | How the computer decides. `worth.ts` judges what a card in your hand is worth. The coach's hints use the same code |
| `src/ui/` | The React app. `table/` is the game itself and `home/` is where you pick decks and opponents |
| `server/` | A small local server. It gets cards from Scryfall and precons from MTGJSON, saves what it downloads, and keeps your decks in `.data/decks.json`. It only listens on this computer; Tailscale forwards to it |
| `tests/` | Rules, whole games, the server, and the app in a real browser |

`parse.ts`, `game.ts` and `ai.ts` in `src/engine/` are the front doors to the folders with the same names. Three more files there are worth knowing: `sim.ts` plays ahead to test options, `teach.ts` explains keywords and phases, and `review.ts` looks back over a finished game.

### Good places to start

- **What a card can be told to do:** `src/engine/types.ts` lists every effect.
- **Teaching the game a new sentence:** add a line to the matching file in `src/engine/parse/clauses/`. Each line is a pattern and the effect it means. If it needs a new effect, add that to `types.ts` and to the table in `src/engine/game/effects.ts`.
- **Changing how the computer plays:** `src/engine/ai/`.
- **Changing the table:** `src/ui/table/Table.tsx` shows how the pieces fit together.

### Commands

| Command | What it does |
| --- | --- |
| `npm run dev` | Runs a version that reloads as you edit |
| `npm test` | Runs the tests |
| `npm run test:browser` | Builds the app and plays it in your installed Chrome. Set `CHROME_PATH` if Chrome is somewhere unusual |
| `npm run test:coverage` | Shows what the tests cover |
| `npm run lint` | Looks for mistakes and untidy formatting |
| `npm run format` | Fixes the formatting |

`tests/current-rules.test.ts` names the official rule behind each test, and `tests/legal.test.ts` plays whole games checking that everything the computer or the coach suggests is legal.

## Credits

Card data and images come from [Scryfall](https://scryfall.com). Precon lists come from [MTGJSON](https://mtgjson.com). No card images are stored in this repository.

This is unofficial Fan Content permitted under the Wizards of the Coast Fan Content Policy. It is not approved or endorsed by Wizards. Portions of the materials used are property of Wizards of the Coast. ©Wizards of the Coast LLC.
