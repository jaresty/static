// Behavior checks for the Unspoken page (unspoken/index.html), run in Chromium.
// Usage: node --test tests/unspoken-behavior.test.mjs
// Needs Playwright from ls-clock/: `npm ci && npx playwright install chromium` there.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { extname, join, normalize } from 'node:path';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const { chromium } = createRequire(join(ROOT, 'ls-clock/package.json'))('playwright');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };

let server, browser, base;
before(async () => {
  server = createServer(async (req, res) => {
    const path = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/\/$/, '/index.html');
    try { res.writeHead(200, { 'content-type': TYPES[extname(path)] || 'application/octet-stream' }).end(await readFile(join(ROOT, path))); }
    catch { res.writeHead(404).end(); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}/unspoken/`;
  browser = await chromium.launch();
});
after(async () => { await browser?.close(); server?.close(); });

const NAMES = ['Ana', 'Ben', 'Cy', 'Dee'];
const gameUrl = (seed = 'k7f2', names = NAMES) => `${base}#g=${seed}&p=${names.map(encodeURIComponent).join(',')}`;

// Each call is a fresh browser profile, like a separate player on their own machine.
async function open(url) {
  const page = await (await browser.newContext()).newPage();
  await page.goto(url);
  return page;
}
async function seat(name, url = gameUrl()) {
  const page = await open(url);
  await page.getByRole('button', { name, exact: true }).click();
  return page;
}
const hand = page => page.locator('#hand .card').evaluateAll(cards => cards.map(c => Number(c.dataset.n)));
async function goToLevel(page, level) {
  while (Number(await page.locator('#level').textContent()) < level) await page.click('#next');
}

test('setup makes one link that lists every name as a seat button', async () => {
  const page = await open(base);
  await page.fill('#names', 'Ana\nBen\nCy');
  await page.click('#make');
  const link = await page.inputValue('#link');
  assert.match(link, /#g=[^&]+&p=Ana,Ben,Cy$/);
  const player = await open(link);
  assert.deepEqual(await player.locator('#seats button').allTextContents(), ['Ana', 'Ben', 'Cy']);
});

test('tapping a name shows who you are and a one-card hand on level 1', async () => {
  const page = await seat('Ben');
  assert.match(await page.locator('#you').textContent(), /You are Ben/);
  assert.equal((await hand(page)).length, 1);
});

test('every seat gets a disjoint hand of level-many cards from 1 to 100', async () => {
  const hands = [];
  for (const name of NAMES) {
    const page = await seat(name);
    await goToLevel(page, 12);
    hands.push(await hand(page));
  }
  const all = hands.flat();
  assert.ok(hands.every(h => h.length === 12));
  assert.equal(new Set(all).size, all.length);
  assert.ok(all.every(n => Number.isInteger(n) && n >= 1 && n <= 100));
});

test('two browsers opening the same link and seat see the same hand', async () => {
  const [a, b] = [await seat('Cy'), await seat('Cy')];
  await goToLevel(a, 5); await goToLevel(b, 5);
  assert.deepEqual(await hand(a), await hand(b));
  const other = await seat('Cy', gameUrl('different'));
  await goToLevel(other, 5);
  assert.notDeepEqual(await hand(other), await hand(a));
});

test('hand is ascending; playing removes a card and discard-below removes lower ones', async () => {
  const page = await seat('Ana');
  await goToLevel(page, 6);
  const start = await hand(page);
  assert.deepEqual(start, [...start].sort((x, y) => x - y));
  await page.locator(`#hand .card[data-n="${start[0]}"]`).click();
  assert.deepEqual(await hand(page), start.slice(1));
  await page.fill('#below', String(start[3]));
  await page.click('#misplay');
  assert.deepEqual(await hand(page), start.slice(3));
});

test('next level deals a fresh hand, and a reload keeps your seat and level', async () => {
  const page = await seat('Dee');
  const first = await hand(page);
  await page.locator('#hand .card').first().click();
  await page.click('#next');
  assert.equal(await page.locator('#level').textContent(), '2');
  assert.equal((await hand(page)).length, 2);
  const level2 = await hand(page);
  await page.reload();
  assert.match(await page.locator('#you').textContent(), /You are Dee/);
  assert.equal(await page.locator('#level').textContent(), '2');
  assert.deepEqual(await hand(page), level2);
  await page.click('#prev');
  assert.deepEqual(await hand(page), first);
});

test('the page is titled Unspoken and states the one speaking rule', async () => {
  const page = await open(base);
  assert.match(await page.title(), /Unspoken/);
  assert.match(await page.locator('body').textContent(), /Say your number/);
});

const count = async (page, id) => Number(await page.locator(id).textContent());

test('lives start at the player count and hushes at one', async () => {
  const page = await seat('Ana', gameUrl('k7f2', ['Ana', 'Ben', 'Cy']));
  assert.equal(await count(page, '#lives'), 3);
  assert.equal(await count(page, '#hushes'), 1);
  const pair = await seat('Ana', gameUrl('k7f2', ['Ana', 'Ben']));
  assert.equal(await count(pair, '#lives'), 2);
});

test('clearing bonus levels adds a hush after 2 and a life after 3', async () => {
  const page = await seat('Ana', gameUrl('k7f2', ['Ana', 'Ben', 'Cy']));
  await goToLevel(page, 3);
  assert.equal(await count(page, '#hushes'), 2);
  assert.equal(await count(page, '#lives'), 3);
  await goToLevel(page, 4);
  assert.equal(await count(page, '#lives'), 4);
});

test('losing a life and adjusting it carry across levels and reloads', async () => {
  const page = await seat('Ben');
  await page.click('#misplay');
  assert.equal(await count(page, '#lives'), 3);
  await page.click('#fix summary');
  await page.click('#livesPlus');
  await page.click('#livesMinus');
  await page.click('#livesMinus');
  await page.click('#next');
  await page.reload();
  assert.equal(await count(page, '#lives'), 2);
});

test('using a hush discards only your lowest card and is disabled with none left', async () => {
  const page = await seat('Cy');
  await goToLevel(page, 4);
  const start = await hand(page);
  await page.click('#useHush');
  assert.deepEqual(await hand(page), start.slice(1));
  assert.equal(await count(page, '#hushes'), 1);
  await page.click('#useHush');
  assert.equal(await count(page, '#hushes'), 0);
  assert.equal(await page.locator('#useHush').isDisabled(), true);
});

test('running out of lives offers a restart from level 1 with fresh counts', async () => {
  const page = await seat('Ana', gameUrl('k7f2', ['Ana', 'Ben']));
  await goToLevel(page, 2);
  assert.equal(await page.locator('#out').isVisible(), false);
  await page.click('#misplay');
  await page.click('#misplay');
  assert.equal(await page.locator('#out').isVisible(), true);
  await page.click('#restart');
  assert.equal(await page.locator('#level').textContent(), '1');
  assert.equal(await count(page, '#lives'), 2);
  assert.equal(await count(page, '#hushes'), 1);
});

test('undo reverses the last play, hush, or lost life, one step at a time', async () => {
  const page = await seat('Dee');
  await goToLevel(page, 4);
  const start = await hand(page);
  assert.equal(await page.locator('#undo').isDisabled(), true);
  await page.locator(`#hand .card[data-n="${start[0]}"]`).click();
  await page.click('#useHush');
  await page.click('#misplay');
  await page.click('#undo');
  assert.equal(await count(page, '#lives'), 5);
  await page.click('#undo');
  assert.equal(await count(page, '#hushes'), 2);
  assert.deepEqual(await hand(page), start.slice(1));
  await page.click('#undo');
  assert.deepEqual(await hand(page), start);
  assert.equal(await page.locator('#undo').isDisabled(), true);
});

test('a misplay is one tap: lose a life and discard below, undone together', async () => {
  const page = await seat('Ben');
  await goToLevel(page, 6);
  const start = await hand(page), lives = await count(page, '#lives');
  await page.fill('#below', String(start[2]));
  await page.click('#misplay');
  assert.deepEqual(await hand(page), start.slice(2));
  assert.equal(await count(page, '#lives'), lives - 1);
  await page.click('#undo');
  assert.deepEqual(await hand(page), start);
  assert.equal(await count(page, '#lives'), lives);
});

test('play screen runs status, hand, played line, team moments, then fixes', async () => {
  const page = await seat('Ana');
  await page.locator('#hand .card').first().click();
  const top = id => page.locator(id).evaluate(el => el.getBoundingClientRect().top);
  const order = [await top('#status'), await top('#hand'), await top('#pile'), await top('#team'), await top('#fix')];
  assert.deepEqual(order, [...order].sort((a, b) => a - b));
  assert.match(await page.locator('#status').textContent(), /4[\s\S]*1/);
});

test('count fixes, bonus schedule, seat change and new game stay tucked away until opened', async () => {
  const page = await seat('Cy');
  const tucked = ['#livesPlus', '#hushMinus', '#bonus', '#reseat', '#newGame'];
  for (const id of tucked) assert.equal(await page.locator(id).isVisible(), false, id);
  await page.click('#fix summary');
  for (const id of tucked) assert.equal(await page.locator(id).isVisible(), true, id);
});
