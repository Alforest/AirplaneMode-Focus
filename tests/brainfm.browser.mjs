// Run from the repo root with the isolated review server. No external traffic.
import assert from 'node:assert/strict';
import { chromium } from '../brainfm-review.local/node_modules/playwright/index.mjs';
import { readFile } from 'node:fs/promises';

const browser = await chromium.launch({ channel: 'chrome' });
const origin = 'http://localhost:5190';
const url = 'https://www.brain.fm/focusflight';
const forbidden = [];
const errors = [];

async function review(design, width, height) {
  const context = await browser.newContext({ viewport: { width, height }, hasTouch: width < 1000, serviceWorkers: 'block' });
  let opening = false;
  await context.route('**/*', route => {
    const target = new URL(route.request().url());
    if (target.origin === origin) return route.continue();
    if (opening && target.href === url) return route.fulfill({ contentType: 'text/html', body: 'Offline link test' });
    if (/posthog|brain\.fm|supabase/.test(target.host) || route.request().resourceType() === 'script') forbidden.push(target.href);
    return route.abort();
  });
  const page = await context.newPage();
  const events = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', async m => {
    if (m.text().includes('[analytics] brainfm_')) {
      const [, name, props] = await Promise.all(m.args().map(arg => arg.jsonValue()));
      events.push([name, props.placement, props.design]);
    }
  });
  page.setDefaultTimeout(20000);
  const wait = ms => page.waitForTimeout(ms);
  const link = page.locator('a[href*="brain.fm"]');
  const input = page.getByLabel('Departure airport IATA code');
  const state = () => page.evaluate(async () => {
    const { useFlightStore } = await import('/src/store/flightStore.ts');
    return JSON.stringify(useFlightStore.getState());
  });
  async function check(placement) {
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    if (design === 'original') return assert.equal(await link.count(), 0);
    assert.equal(await link.count(), 1);
    assert.equal(await link.getAttribute('href'), url);
    assert.equal(await link.getAttribute('target'), '_blank');
    assert.equal(await link.getAttribute('rel'), 'sponsored noopener noreferrer');
    assert.match(await link.innerText(), /Partner link · We may earn a commission/);
    const box = await link.boundingBox();
    assert(box.height >= 44 && box.x >= 0 && box.x + box.width <= width);
    if (height > 400) assert(box.y >= 0 && box.y + box.height <= height);
    if (box.y >= height) assert.equal(events.filter(e => e[1] === placement).length, 0);
    await link.scrollIntoViewIfNeeded();
    await link.focus();
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Tab');
    assert(await link.evaluate(a => a === document.activeElement && getComputedStyle(a).outlineStyle !== 'none'));
    await wait(1400);
    const before = await state();
    opening = true;
    const popup = page.waitForEvent('popup');
    if (width === 1440) await page.keyboard.press('Enter');
    else await link.click();
    const tab = await popup;
    assert.equal(tab.url(), url);
    assert.equal(await tab.evaluate(() => window.opener), null);
    await tab.close();
    opening = false;
    await wait(1100);
    assert.equal(await state(), before);
    assert.deepEqual(events.filter(e => e[1] === placement), [
      ['brainfm_impression', placement, design], ['brainfm_clicked', placement, design],
    ]);
  }
  await page.goto(origin);
  await input.fill('JFK');
  await input.blur();
  await page.keyboard.press('Backquote');
  await wait(2400);
  await check('homepage');
  assert.equal(await input.inputValue(), 'JFK');
  await input.press('Enter');
  const row = page.locator('div[role=button]').first();
  await row.waitFor();
  await wait(900);
  assert.equal(await link.count(), 0);
  await row.click();
  await page.locator('.boarding-pass').waitFor();
  await wait(2000);
  await check('boarding_pass');
  const board = page.getByRole('button', { name: width < 640 ? /Board & start/ : /Board This Flight/i });
  if (width < 640) {
    const box = await board.boundingBox();
    assert(box.y + box.height <= height);
  }
  await board.click();
  await wait(2600);
  assert.equal(JSON.parse(await state()).phase, 'tracker');
  assert.equal(await link.count(), 0);
  await page.evaluate(async () => (await import('/src/store/flightStore.ts')).useFlightStore.getState().landFlight());
  await page.getByText(/Welcome to/i).first().waitFor();
  await wait(1400);
  assert.equal(JSON.parse(await state()).phase, 'landed');
  assert.equal(await link.count(), 0);
  await context.close();
  console.log('Passed', design, width);
}

async function hydration() {
  const page = await browser.newPage();
  page.on('pageerror', e => errors.push(e.message));
  const html = await readFile('dist/index.html', 'utf8');
  assert.match(html, /id="landing-content"[^>]*><div><section/);
  await page.route('**/*', async route => {
    const target = new URL(route.request().url());
    if (target.origin !== origin) return route.abort();
    return route.fulfill({ path: 'dist' + (target.pathname === '/' ? '/index.html' : target.pathname) });
  });
  await page.goto(origin);
  await page.locator('a[href*="brain.fm"]').waitFor();
  assert.equal(await page.locator('a[href*="brain.fm"]').count(), 1);
  assert.equal(await page.getByText(/I may test a banner/).count(), 0);
  assert.equal(await page.locator('a[href="blog/keeping-focusflight-online/"]').count(), 1);
  await page.waitForTimeout(1400);
  await page.close();
}

try {
  await hydration();
  {
    const sizes = [[375,812],[1440,900],[844,390],[390,844],[430,932],[768,1024],[1280,800],[1920,1080]];
    for (let i = 0; i < sizes.length; i += 3) {
      await Promise.all(sizes.slice(i,i+3).map(size => review('minimal', ...size)));
    }
  }
  assert.deepEqual(forbidden, []);
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
