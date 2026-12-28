# Commander trainer

A local game for learning Magic: The Gathering's Commander format by playing it. Paste your own deck, see the real cards, and play against a practice target, a zombie horde, or up to three computer opponents, with a coach that explains the rules and suggests plays.

> **This project is purely vibe coded with Claude.** Every line was written by Claude, Anthropic's AI, from plain-English requests. It exists to simulate gameplay and help people learn. It isn't an official rules engine, so if the game and the official rules disagree, trust the rules.

It runs on your own computer. It only needs the internet to download cards and precons, look for new rules, and update itself. No AI runs while you play: the hints and computer opponents are ordinary code.

## Set it up

### On your computer

**1. Install [Node.js](https://nodejs.org) 22.12 or newer.** To see which version you have, run `node -v`. If your Linux version comes with an older one, as Pop!_OS 22.04 does, install [nvm](https://github.com/nvm-sh/nvm), then run `nvm install 22`.

**2. Clone the repo.** You need [Git](https://git-scm.com/downloads) for this.

```sh
git clone https://github.com/BKemp2017/mtg-simulator.git
cd mtg-simulator
```

**3. Start it.**

On Linux with systemd (most versions have it), this installs everything and keeps the game running in the background, even after a reboot:

```sh
npm run service
```

On Windows, a Mac, or Linux without systemd, run this instead. The game runs until you close that window, and you start it again with `npm start`:

```sh
npm install
npm start
```

**4. Open <http://localhost:5180>** in your browser. That's it. The first time you load a deck, its cards take a moment to download.

### On your phone (optional)

The game keeps running on your computer, and [Tailscale](https://tailscale.com), a free private network, lets your phone reach it. Do the steps above first.

**1. Install Tailscale** on [your computer and your phone](https://tailscale.com/download), and sign in to the same account on both.

**2. Share the game with your phone.** On the computer, run:

```sh
sudo tailscale serve --bg --https=8445 5180
```

On Windows or a Mac, leave out `sudo`. If it asks you to turn on HTTPS, open the link it shows and approve it, then run the command again. If you already use Tailscale to share other things, run `tailscale serve status` first and pick a port that isn't listed instead of 8445.

**3. Open the address it prints** in Chrome on your phone, with Tailscale connected.

**4. Add it to your home screen** from Chrome's menu, so it opens like an app.

### Update to the newest version

With the background service, it updates by itself after every reboot. To update right now:

```sh
npm run update
```

Without the service, run this in the `mtg-simulator` folder:

```sh
git pull
npm install
npm start
```

### Good to know

- **Offline:** cards are saved in `.card-cache/`, so decks you've loaded also work offline, and so do the pictures you've already seen.
- **If an update fails** or you're offline, you keep the version you have. Updates only happen on the `main` branch, and never overwrite files you've changed.
- **If the service says it couldn't turn on start-at-boot,** run the command it shows.
- **See what the last update did:** `journalctl --user -u commander-trainer-update`
- **Remove the service:** `systemctl --user disable --now commander-trainer commander-trainer-update`
- **Use a different port:** `PORT=5190 npm run service`, and put the same `PORT=5190` in front of `npm run update`. Use that number in the Tailscale command too.
- **Who can open it:** only devices on your Tailscale network. Anyone on that network can also see and change your saved decks, because there is no login.

## Playing on a phone

The phone has its own layout with touch controls. It never changes how the game looks on a computer. Decks are shared between devices. A game in progress stays on the device where you started it, and you can resume it there.

On the phone: tap a card to see it large with everything you can do. Hold a card to look closer when choosing. **Hint** and **Log** slide in from the side.

It works upright and sideways. Cards show their name, art, cost and size in letters you can read, and one line always says what the game is waiting for. Opponents' lands are shown as a count, such as `Lands 2/5` for 2 untapped of 5; tap it to see them. Starting a game hides the browser's bars where the browser allows it (iPhones don't). If they come back, tap the full screen button, the one with four corners.

## Main menu

- **Continue** picks up your unfinished game.
- **Quick play** starts right away with your last deck, mode, opponents and difficulty.
- **New game** lets you choose everything first.
- **Decks** is for adding, editing and browsing decks.

In a game, **Back** returns to the screen you came from and **Home** goes to the main menu. Your browser's Back button and your phone's Back gesture work too. The game is saved, so **Continue** picks it up again.

The background is your commander's art, from the last deck you played, or one of your own that you opened since. Until then, it shows the Magic card back.

## Add your deck

Choose **Add a deck** and paste a list, with your commander first. These all work:

```
1 Kaalia of the Vast
1 Sol Ring [CMM]
1 Arcane Signet (Extended Art)
1 Terminate (CMR) 473 *F*
8 Swamp
```

That covers TCGplayer Mass Entry and exports from Moxfield, Archidekt and Arena. If your commander sits alone at the top or bottom of the list, as in Moxfield's exports, it's recognized there and counted once. A set code picks a printing from that set. Collector numbers are ignored. You can also click any card in the deck view to choose different art.

### Edit a deck, or keep it in step with Moxfield

**Edit deck** opens the list, where you can type changes or replace it. Before you save, it shows which cards you're adding and removing. Your commander stays chosen as long as it's still in the list.

Add the deck's Moxfield link to keep it with the deck. When the deck changes there, press **Edit deck**, then **Open**, copy the list on Moxfield, come back, press **Paste list** and save. It doesn't update by itself.

Moxfield only lets approved apps load a deck straight from its link. To turn that on, ask support@moxfield.com for permission and a User-Agent, and save it on one line in `.data/moxfield-user-agent.txt`. A **Get list** button then appears next to the link. Until then the game never contacts Moxfield. The deck has to be public or unlisted.

## Ways to play

| Mode | What it teaches |
| --- | --- |
| Goldfish | Opening hands, mana, and what your deck does when nobody stops you |
| Horde | Blocking, board wipes and racing. Damage you deal removes cards from the horde's deck |
| One opponent | Combat and removal against a computer deck |
| Four-player table | Threat assessment. Choose each opponent's deck |

### Choose who you play against

Next to each opponent, pick any saved or starter deck, or press **Precons** to search every official Commander precon. The first group in that list is precons the computer plays well, and **Surprise me** picks one of those. In the deck list on the left, **Browse precons** lets you play one yourself.

How well an opponent plays depends on its deck, because the computer skips any part of a card the game can't automate, and says so in the log. Of the four starter decks, only Goreclaw is fully automated. Kaalia, Krenko and Lyra are mostly automated, and in many precons about half the cards are. Open a deck to see its count.

## Difficulty and coaching

Pick a difficulty for the horde and the computer opponents:

| | Computer opponents | Horde |
| --- | --- | --- |
| Easy | Wastes mana, attacks timidly, forgets to block | 40 cards, 5 turns to set up |
| Medium | Plays a solid game | 60 cards, 4 turns to set up |
| Hard | Tests its options before it plays, attacks or blocks, without looking at your hand | 80 cards, 3 turns to set up |

Turn the coaching down as you improve. You can change it mid-game:

- **Full:** rules tips, hints, answers and the look-ahead.
- **Nudges only:** Hint gives you a clue but never the answer. No rules tips or look-ahead.
- **Off:** no hints, no tips, and no outline on the cards you can play.

### Review after each game

When a game ends, the window shows how it went and up to four moments where a different play would have helped: an opening hand you should have sent back, a missed knockout, a land or mana you didn't use, a weaker spell cast first, an attack, a block, or a strong card you discarded. Each one says why the other play was better in that exact position.

Most tips are tested by playing both choices many times, and ones that didn't hold up are left out. Two kinds are shown without that proof: a missed knockout, because it's certain, and discarding a much stronger card than you had to, even if the test games came out even, because a few quick turns can't show its full value.

**Go back and try it** returns you to that moment, if it's within your last 60 moves and you haven't closed or reloaded the game since. With coaching off, press **Review the game** to see the review.

## Controls

- **Click or drag** a card in your hand to play it. Cards you can play right now have a teal outline, unless coaching is off. Clicking one you can't play tells you why.
- **Right-click** any card for its abilities, tapping for mana, and changes by hand.
- **Life, library and tokens** sit next to your life total: `+` and `−`, Shuffle, + Treasure, and Tokens. Click the deck to look through it and take a card. To draw an extra card, use **Change by hand**. These ignore the rules, and the game does it for you when it can read the card, so you only need them for cards it can't.
- **Hint** (or `H`) gives a nudge first, then the play, the reasons in this exact position (mana, life totals, who can block, what a card does), and what speaks against your other options. **Test it** plays out quick games from your position and compares your options.
- **Undo** (or `Ctrl+Z`) goes back up to 60 moves. That history is lost if you reload the page.
- **Space** presses the main button.

## What it handles, and what it doesn't

Handled: the stack, commander tax, commander damage, color identity, the command zone, mulligans, combat with the common keywords, triggers, activated abilities, equipment, auras (on players too), tokens, planeswalkers, board wipes, the monarch, Class levels, convoke, overload, flashback, unearth, suspend, mayhem, extra turns, and creatures that enter as a copy. Unusual wording on any of these can still need your help.

The game reads each card's text and runs the patterns it knows. When it meets something it doesn't know, it stops, shows you the exact words, and you apply them with the by-hand controls. The deck view lists those cards before you start. Computer opponents skip those parts instead.

If it can't tell for certain what a card means, it asks you instead of guessing.

### What it keeps track of for you

Life, commander damage, commander tax, poison, energy and experience, +1/+1, -1/-1, loyalty, shield, stun and other counters, creature sizes, damage, tokens and Treasures. Treasures are spent for mana when you need them, after your lands.

When a card has to be done by hand:

- **Change by hand** (**More** on a phone) changes a player: life, drawing and milling, poison, energy, experience, commander damage, mana and tokens.
- **Right-click a card** (tap it on a phone, then **Change by hand…**) to tap it, add or remove +1/+1 or loyalty counters, change its size for the turn, deal damage to it, copy it, attach it, move it, or change who controls it. Cards in exile can get time counters.

There are no by-hand buttons for commander tax, or for -1/-1, shield, stun and other kinds of counters.

### Keeping up with the rules

This version was checked against the Comprehensive Rules of November 6, 2026 and the Commander update of December 14, 2026.

- **Updates by itself:** card wording, the banned list and the Game Changers list, from Scryfall. They're refreshed when you load a deck, if the saved copy is more than two days old.
- **Tells you:** once a day it looks for a new edition of the Comprehensive Rules. If one is out, it compares the 128 rules this game relies on, and the button on the main menu shows you which of those changed.
- **Needs new code:** a program can't safely rewrite its own referee, so changes to how the rules work need an update to this repository. After updating the engine, run `node scripts/rules-snapshot.mjs "MagicCompRules YYYYMMDD.txt" YYYY-MM-DD` to record the edition it was checked against. The bracket limits and the fast mana, mass land denial and combo lists are in `src/data/rules.json`.

### Your deck's bracket

The deck view shows your deck's Commander bracket, why it's there, and what to take out to get one lower. It updates whenever the deck changes, and while you edit a list you see what the bracket would be before you save.

It checks the official limits of December 14, 2026: Game Changers, permanent fast mana, mass land denial, two-card combos and more than one extra turn. The result is the lowest bracket that fits, because a list can't show how you plan to play:

- Brackets 1 and 2 have the same limits, so it says "Bracket 1 or 2".
- It knows about 60 common two-card combos, not every one. The official rules have no list of mass land denial cards, so that list is this project's own.
- One card that gives you two extra turns, such as Time Stretch, counts as more than one extra turn. The official article doesn't mention that case.
- New Game Changers arrive by themselves. New limits need an update to this game, and the deck view says so once the next official update is due.

### Simplified for now

- You're offered a chance to respond when an opponent casts a spell, after attacks, after blocks, and as each opponent's turn ends. You're only asked if you have something to use, such as an instant or flash card you can afford. You can't respond to abilities.
- Battles can't be attacked.
- When an effect like Propaganda makes attackers pay, the game pays for as many as it can, strongest first. The horde has no mana, so it can't attack through one.
- These are done by hand: kicker, foretell, escape, cascade, storm, affinity, delve, improvise, madness, buyback, evoke, dash, bestow, morph, ninjutsu and disturb. Split and adventure cards use their first half. Double-faced lands and spells let you choose a side.
- "Spend this mana only on…" limits are followed for the common wordings. The deck view lists the cards where they aren't.
- Some other keywords, such as Max speed, Boast, Companion, Annihilator and Extort, are done by hand too.
- When several of your triggers happen at once, the game picks the order.
- Computer opponents don't bluff or make deals, and skip card text the game can't automate.

## How it's put together

Every source file starts with what it's for. Code files are kept under about 550 lines; the two style sheets in `src/ui/` are longer.

| Folder | What's in it |
| --- | --- |
| `src/engine/` | The rules engine. It has no UI code. A game is plain data, which is what makes undo and look-ahead possible |
| `src/engine/parse/` | Reads a card's text and turns it into effects |
| `src/engine/game/` | The referee: turns, casting, combat, triggers, and changes by hand |
| `src/engine/coach/` | Hints: which play, and why it beats the others here |
| `src/engine/ai/` | How the computer decides. `worth.ts` judges what a card in your hand is worth. The coach's hints use the same code |
| `src/ui/` | The React app. `table/` is the game itself and `home/` is where you pick decks and opponents |
| `server/` | A small local server. It gets cards from Scryfall, precons from MTGJSON and rules editions from Wizards, saves what it downloads in `.card-cache/`, and keeps your decks in `.data/decks.json`. It only listens on this computer; Tailscale forwards to it |
| `src/data/` | The four starter decks, and which rules the game was checked against |
| `scripts/` | The background service, updates, and recording a rules edition |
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
| `npm start` | Builds the game and runs it |
| `npm run service` | Runs it in the background and after every reboot |
| `npm run update` | Gets the latest version, rebuilds and restarts the background service |
| `npm run build` | Checks the types and builds the app |
| `npm run typecheck` | Only checks the types |
| `npm run dev` | Runs a version that reloads as you edit |
| `npm test` | Runs every test except the browser ones |
| `npm run test:browser` | Builds the app and plays it in your installed Chrome. Set `CHROME_PATH` if Chrome is somewhere unusual |
| `npm run test:coverage` | Shows what the tests cover |
| `npm run lint` | Looks for mistakes and untidy formatting |
| `npm run format` | Fixes the formatting |

`tests/current-rules.test.ts` names the official rule behind most of its tests, and `tests/legal.test.ts` plays whole computer games checking that every move is legal and the coach always has a hint.

## Credits

Card data and images come from [Scryfall](https://scryfall.com). Precon lists come from [MTGJSON](https://mtgjson.com). No card images are stored in this repository.

This is unofficial Fan Content permitted under the Wizards of the Coast Fan Content Policy. It is not approved or endorsed by Wizards. Portions of the materials used are property of Wizards of the Coast. ©Wizards of the Coast LLC.
