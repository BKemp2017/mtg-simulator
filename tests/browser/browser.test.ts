// Plays the built app in a real browser. Run with `npm run test:browser`.
// It uses your installed Chrome. Set CHROME_PATH if it lives somewhere unusual.
import type { Browser, BrowserContextOptions, Page } from 'playwright-core';
import { chromium } from 'playwright-core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
// @ts-expect-error plain JavaScript module
import { startFakeServer } from './fakeServer.mjs';

let browser: Browser;
let server: { url: string; close: () => void };
const DESKTOP: BrowserContextOptions = { viewport: { width: 1600, height: 1000 } };
const PHONE: BrowserContextOptions = {
  viewport: { width: 915, height: 412 },
  hasTouch: true,
  isMobile: true,
};

beforeAll(async () => {
  server = await startFakeServer();
  const executablePath = process.env.CHROME_PATH;
  browser = await chromium.launch(executablePath ? { executablePath } : { channel: 'chrome' });
});
afterAll(async () => {
  await browser?.close();
  server?.close();
});

/** Runs a test in a fresh browser profile, and fails it if the page threw an error. */
async function withPage(options: BrowserContextOptions, test: (page: Page) => Promise<void>) {
  const context = await browser.newContext(options);
  const page = await context.newPage();
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(server.url);
  await test(page);
  expect(errors).toEqual([]);
  await context.close();
}
const button = (page: Page, name: string | RegExp) =>
  page.getByRole('button', typeof name === 'string' ? { name, exact: true } : { name });
const life = async (page: Page, seat = '.mine') => Number(await page.locator(`${seat} .life b`).innerText());

async function startGame(page: Page, mode: RegExp = /^Goldfish/) {
  await button(page, /^New game/).click();
  await page.getByRole('radio', { name: mode }).click();
  await button(page, 'Start game').click();
  await button(page, 'Keep').click();
  await page.waitForSelector('.seat.mine');
}

/** Ends the turn, and discards down to seven cards if the game asks for it. */
async function endTurn(page: Page) {
  await button(page, 'End turn').first().click();
  const discard = page.getByRole('dialog', { name: /^Discard down/ });
  if (!(await discard.count())) return;
  await discard.locator('.cardbtn').first().click();
  await button(page, 'Confirm 1').click();
}

describe('on a computer', () => {
  it('starts, resumes and quits a game', () =>
    withPage(DESKTOP, async (page) => {
      expect(await button(page, /^Continue/).count()).toBe(0);
      await startGame(page);
      expect(await page.locator('.hand .hc').count()).toBeGreaterThanOrEqual(7);
      await button(page, 'Home').click();
      await button(page, /^Continue/).click();
      expect(await page.locator('.seat.mine').count()).toBe(1);
    }));

  it('shows the whole of every card in your hand', () =>
    withPage(DESKTOP, async (page) => {
      await startGame(page);
      for (const height of [1000, 867, 650]) {
        await page.setViewportSize({ width: 1600, height });
        const hidden = await page.evaluate(() => {
          const cards = [...document.querySelectorAll('.hand .hc > .ci')];
          return Math.max(...cards.map((card) => card.getBoundingClientRect().bottom)) - innerHeight;
        });
        expect(hidden).toBeLessThanOrEqual(0);
      }
    }));

  it('changes life, draws by hand, makes tokens, and undoes all of it', () =>
    withPage(DESKTOP, async (page) => {
      await startGame(page);
      const cardsBefore = await page.locator('.hand .hc').count();
      await button(page, 'Gain 1 life').click();
      expect(await life(page)).toBe(41);
      // Drawing extra cards isn't a normal move, so there's no button for it on the table.
      expect(await button(page, 'Draw').count()).toBe(0);
      await page.locator('.mine .more').click();
      await button(page, 'Draw an extra card').click();
      expect(await page.locator('.log').innerText()).toContain('By hand: you draw an extra card.');
      expect(await page.locator('.hand .hc').count()).toBe(cardsBefore + 1);
      await button(page, '+ Treasure').click();
      expect(await page.locator('.mine .pc[aria-label^="Treasure"]').count()).toBe(1);
      for (let i = 0; i < 3; i++) await button(page, 'Undo').click();
      expect(await life(page)).toBe(40);
      expect(await page.locator('.hand .hc').count()).toBe(cardsBefore);
      expect(await page.locator('.mine .pc').count()).toBe(0);
    }));

  it('explains why a card can’t be played', () =>
    withPage(DESKTOP, async (page) => {
      await startGame(page);
      await page.locator('.mine .cz .hc').click();
      expect(await page.getByRole('alert').innerText()).toMatch(/Not enough mana/);
    }));

  it('gives a nudge, then the play, and turns coaching off', () =>
    withPage(DESKTOP, async (page) => {
      await startGame(page);
      await button(page, 'Hint').click();
      expect(await page.locator('.hintbox p b').count()).toBe(0);
      await button(page, 'Show me the play').click();
      expect(await page.locator('.hintbox p b').count()).toBe(1);
      await page.locator('.side footer select').first().selectOption('off');
      expect(await page.locator('.hintb, .hintbox, .hc.can').count()).toBe(0);
    }));

  it('changes a card by hand from its menu', () =>
    withPage(DESKTOP, async (page) => {
      await startGame(page);
      await button(page, 'Tokens').click();
      await button(page, /Zombie$/).click();
      await page.locator('.mine .pc[aria-label^="Zombie"]').click({ button: 'right' });
      await button(page, 'Change by hand…').click();
      await button(page, '+1/+1 counter').click();
      expect(await page.locator('.mine .pc[aria-label^="Zombie, 3/3"]').count()).toBe(1);
    }));

  it('attacks and deals damage', () =>
    withPage(DESKTOP, async (page) => {
      await startGame(page);
      await button(page, 'Tokens').click();
      await page
        .getByRole('dialog')
        .getByRole('button', { name: /Dragon$/ })
        .click();
      await endTurn(page);
      await button(page, 'Go to combat').click();
      await page.locator('.mine .pc[aria-label^="Dragon"]').click();
      await button(page, 'Attack with 1').click();
      expect(await life(page, '.foes')).toBe(35);
    }));

  it('reviews the game at the end, and goes back to the turn that mattered', () =>
    withPage(DESKTOP, async (page) => {
      await startGame(page);
      await button(page, 'Tokens').click();
      await page.getByLabel('Name').fill('Ogre');
      await page.getByLabel('Power').fill('9');
      await page.getByLabel('How many').fill('6');
      await button(page, 'Create').click();
      await endTurn(page); // they just arrived, so they can't attack yet
      await endTurn(page); // but this turn they could have won the game
      await button(page, 'Go to combat').click();
      await button(page, 'Select all').click();
      await button(page, 'Attack with 6').click();

      const review = page.getByRole('region', { name: 'Game review' });
      expect(await review.innerText()).toContain('You could have knocked out');
      await review.getByRole('status').waitFor({ state: 'detached' });
      await review.getByRole('button', { name: 'Go back and try it' }).first().click();
      expect(await page.getByRole('dialog').count()).toBe(0);
      expect(await page.locator('.side header').innerText()).toContain('Turn 2');
    }));

  it('makes a new token from scratch', () =>
    withPage(DESKTOP, async (page) => {
      await startGame(page);
      await button(page, 'Tokens').click();
      await page.getByLabel('Name').fill('Otter');
      await page.getByLabel('Power').fill('4');
      await page.getByLabel('How many').fill('2');
      await button(page, 'Create').click();
      expect(await page.locator('.mine .pc[aria-label^="Otter, 2 copies, 4/2"]').count()).toBe(1);
    }));

  it('looks through the library and takes a card', () =>
    withPage(DESKTOP, async (page) => {
      await startGame(page);
      const before = await page.locator('.hand .hc').count();
      await page.locator('.mine .pile').click();
      await page.locator('.sheet .cardbtn').first().click();
      await button(page, 'Put into hand').click();
      expect(await page.locator('.hand .hc').count()).toBe(before + 1);
    }));

  it('plays a full table against three computers', () =>
    withPage(DESKTOP, async (page) => {
      await startGame(page, /^Four-player/);
      expect(await page.locator('.foes .seat').count()).toBe(3);
      await page.locator('.side footer select').nth(1).selectOption('fast');
      await endTurn(page);
      await page.waitForFunction(() =>
        /Turn [2-9]/.test(document.querySelector('.side header')!.textContent!),
      );
    }));

  it('adds a deck and changes its commander', () =>
    withPage(DESKTOP, async (page) => {
      await button(page, /^Decks/).click();
      await button(page, 'Add a deck').click();
      await page.getByLabel('Name').fill('Krenko test');
      await page.locator('textarea').fill('1 Krenko, Mob Boss\n1 Kaalia of the Vast\n98 Mountain');
      await button(page, 'Save deck').click();
      await page.getByRole('heading', { name: 'Krenko test' }).waitFor();
      await page.getByLabel('Commander', { exact: true }).selectOption({ label: 'Kaalia of the Vast' });
      await page.waitForSelector('.cmdcards .ci >> text=Kaalia of the Vast');
      expect(await page.locator('.bracket').innerText()).toContain('Bracket 1 or 2');

      // The bracket follows the list while you edit it, and again once it's saved.
      await button(page, 'Edit deck').click();
      const live = page.locator('.bracket.live');
      await live.getByText('Bracket 1 or 2').waitFor();
      await page.locator('textarea').fill('1 Kaalia of the Vast\n1 Armageddon\n98 Mountain');
      await live.getByText('Bracket 5, Unlimited').waitFor();
      expect(await live.innerText()).toContain('was Bracket 1 or 2');
      await button(page, 'Save deck').click();
      await page.locator('.bracket h3').getByText('Bracket 5, Unlimited').waitFor();
      expect(await page.locator('.bracket').innerText()).toContain('take out Armageddon');
    }));

  it('picks a precon as the opponent', () =>
    withPage(DESKTOP, async (page) => {
      await button(page, /^New game/).click();
      await page.getByRole('radio', { name: /^One opponent/ }).click();
      await button(page, 'Choose a precon for opponent 1').click();
      await button(page, /^Test Precon/).click();
      await page.getByRole('dialog').waitFor({ state: 'detached' });
      expect(await page.locator('#foe0 option:checked').innerText()).toContain('Test Precon');
    }));
});

describe('on a phone', () => {
  it('opens a card, plays it, and fits the screen', () =>
    withPage(PHONE, async (page) => {
      await startGame(page);
      const land = page.locator('.hand .hc.can').first();
      await land.tap();
      await button(page, /^Play /).tap();
      expect(await page.locator('.mine .pc').count()).toBe(1);
      const fits = await page.evaluate(
        () =>
          document.documentElement.scrollWidth <= innerWidth &&
          document.documentElement.scrollHeight <= innerHeight,
      );
      expect(fits).toBe(true);
    }));

  // Upright, sideways with the browser's bars showing, and sideways in full screen.
  for (const [view, width, height] of [
    ['upright', 412, 780],
    ['sideways with bars', 803, 259],
    ['sideways', 915, 412],
  ] as const)
    it(`shows readable cards and every button ${view}`, () =>
      withPage({ ...PHONE, viewport: { width, height } }, async (page) => {
        await startGame(page);
        await page.locator('.hand .hc.can').first().tap();
        await button(page, /^Play /).tap();
        await page.locator('.mine .pc').waitFor();
        expect(await page.locator('.todo').innerText()).not.toBe('');
        const card = (await page.locator('.mine .pc').boundingBox())!;
        expect(Math.min(card.width, card.height)).toBeGreaterThanOrEqual(55);
        const outside = await page.evaluate(() =>
          [...document.querySelectorAll('.acts .btn, .seat.mine .info button, .mine .pc')]
            .filter((element) => {
              const { left, top, right, bottom } = element.getBoundingClientRect();
              return left < 0 || top < 0 || right > innerWidth + 1 || bottom > innerHeight + 1;
            })
            .map((element) => element.textContent),
        );
        expect(outside).toEqual([]);
      }));

  it('goes full screen when a game starts', () =>
    withPage(PHONE, async (page) => {
      await startGame(page);
      expect(await page.evaluate(() => document.fullscreenElement !== null)).toBe(true);
    }));

  it('slides the hint panel in and out', () =>
    withPage(PHONE, async (page) => {
      await startGame(page);
      await button(page, 'Hint').first().tap();
      expect(await page.locator('.side.open .hintbox').count()).toBe(1);
      await page.locator('.scrim').tap({ position: { x: 40, y: 200 } });
      expect(await page.locator('.side.open').count()).toBe(0);
    }));
});

describe('cards you can play from exile', () => {
  for (const [device, options] of [
    ['computer', DESKTOP],
    ['phone', PHONE],
  ] as const)
    it(`sit next to your hand on a ${device}, and open with a way to play them`, () =>
      withPage(options, async (page) => {
        await startGame(page);
        // Change the saved game: exile a card from hand and allow it to be played, then carry on.
        const name = await page.evaluate(() => {
          const key = Object.keys(localStorage).find((each) => each.includes('game.v3'))!;
          const saved = JSON.parse(localStorage.getItem(key)!);
          const me = saved.game.players[0];
          const id = me.hand.pop();
          me.exile.push(id);
          const card = saved.game.cards[id];
          card.zone = 'exile';
          card.playable = { player: 0, until: 'always', since: 1, source: id };
          const hiddenId = me.library.pop();
          me.exile.push(hiddenId);
          Object.assign(saved.game.cards[hiddenId], { zone: 'exile', faceDown: true });
          addEventListener('pagehide', () => localStorage.setItem(key, JSON.stringify(saved)));
          localStorage.setItem(key, JSON.stringify(saved));
          return id as number;
        });
        await page.reload();
        await button(page, /^Continue/).click();
        const exiled = page.locator('.hand .elsewhere');
        expect(await exiled.count()).toBe(1);
        expect(await exiled.innerText()).toContain('Exile');
        await exiled.click();
        const menu = page.locator('.menu');
        expect(await menu.getByRole('button', { name: /^(Play|Cast) / }).count()).toBe(1);
        await page.keyboard.press('Escape');
        await page
          .locator('.seat.mine')
          .getByRole('button', { name: /^Exile/ })
          .click();
        expect(await page.locator('.facedown').count()).toBe(1);
        expect(name).toBeGreaterThan(0);
      }));
});

describe('choosing a creature type', () => {
  for (const [device, options] of [
    ['computer', DESKTOP],
    ['phone', PHONE],
  ] as const)
    it(`offers the types as buttons on a ${device}, and shows the choice on the card`, () =>
      withPage(options, async (page) => {
        await startGame(page);
        await page.evaluate(() => {
          const key = Object.keys(localStorage).find((each) => each.includes('game.v3'))!;
          const saved = JSON.parse(localStorage.getItem(key)!);
          const me = saved.game.players[0];
          const id = me.hand.pop();
          me.battlefield.push(id);
          const types = ['Villain', 'Human', 'Robot', 'Scientist', 'Warrior', 'Rogue', 'Goblin', 'Demon'];
          const more = ['Sorcerer', 'God', 'Berserker', 'Shapeshifter', 'Artificer', 'Elemental', 'Noble'];
          Object.assign(saved.game.cards[id], { zone: 'battlefield', askType: true });
          saved.game.pending = {
            id: 999,
            player: 0,
            kind: 'mode',
            op: 'creatureType',
            title: 'Patchwork Banner: choose a creature type',
            text: 'The best choice for this card is probably the first one.',
            source: id,
            modes: [...types, ...more],
            min: 1,
            max: 1,
          };
          addEventListener('pagehide', () => localStorage.setItem(key, JSON.stringify(saved)));
        });
        await page.reload();
        await button(page, /^Continue/).click();
        await button(page, 'Robot').click();
        await page.locator('.seat.mine .pc', { hasText: 'Robot' }).waitFor();
      }));
});

describe('getting around', () => {
  for (const [device, options] of [
    ['computer', DESKTOP],
    ['phone', PHONE],
  ] as const)
    it(`goes back and home from a game on a ${device}, and keeps the game`, () =>
      withPage(options, async (page) => {
        const isAtSetup = () => button(page, 'Start game').waitFor();
        const isAtHome = () => button(page, /^Quick play/).waitFor();
        await button(page, /^New game/).click();
        await button(page, 'Start game').click();
        // From the opening hand, with the button there.
        await page.getByRole('dialog').getByRole('button', { name: '‹ Back' }).click();
        await isAtSetup();
        await button(page, /^Continue/).click();
        await button(page, 'Keep').click();
        // The browser's own Back, or a phone's gesture.
        await page.goBack();
        await isAtSetup();
        await button(page, /^Continue/).click();
        await page.locator('.acts, .side').getByRole('button', { name: 'Home', exact: true }).first().click();
        await isAtHome();
        await button(page, /^Continue/).click();
        await page.locator('.acts, .side').getByRole('button', { name: '‹ Back' }).first().click();
        await isAtHome();
      }));

  it('still works after a reload', () =>
    withPage(DESKTOP, async (page) => {
      await startGame(page);
      await page.reload();
      await button(page, /^Continue/).click();
      await button(page, '‹ Back').click();
      await button(page, /^Quick play/).waitFor();
      expect(await page.locator('.table').count()).toBe(0);
    }));
});

describe('editing a deck', () => {
  it('keeps the Moxfield link and shows what a pasted list changes', () =>
    withPage({ ...DESKTOP, permissions: ['clipboard-read', 'clipboard-write'] }, async (page) => {
      const copy = (text: string) => page.evaluate((text) => navigator.clipboard.writeText(text), text);
      await button(page, /^Decks/).click();
      await button(page, 'Add a deck').click();
      // A link pasted as the list ends up in the link box.
      await copy('https://www.moxfield.com/decks/abc123XYZ');
      await button(page, 'Paste list').click();
      await page.getByRole('link', { name: 'Open' }).waitFor();
      await copy('1 Kaalia of the Vast\n1 Sol Ring\n98 Swamp');
      await button(page, 'Paste list').click();
      await button(page, 'Save deck').click();
      const link = page.getByRole('link', { name: 'Moxfield' });
      expect(await link.getAttribute('href')).toBe('https://moxfield.com/decks/abc123XYZ');
      await page.getByText('100 cards', { exact: true }).waitFor();

      await button(page, 'Edit deck').click();
      await copy('1 Arcane Signet\n1 Kaalia of the Vast\n98 Swamp');
      await button(page, 'Paste list').click();
      await page.getByText('Adding', { exact: true }).waitFor();
      const changes = await page.locator('.changes').innerText();
      expect(changes).toContain('Adding Arcane Signet');
      expect(changes).toContain('Removing Sol Ring');
      await button(page, 'Save deck').click();
      await button(page, /Arcane Signet/).waitFor();
      expect(await page.getByLabel('Commander').innerText()).toContain('Kaalia of the Vast');
    }));
});
