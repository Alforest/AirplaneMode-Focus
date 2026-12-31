// Offline browser regression checks. Use only a dummy key and a reserved test host.
import { chromium } from '../brainfm-review.local/node_modules/playwright/index.mjs';
import assert from 'node:assert/strict';

const browser = await chromium.launch({ channel: 'chrome' });
const origin = 'http://localhost:5190';
try {
  const page = await browser.newPage({ serviceWorkers: 'block' });
  await page.context().route('**/*', route =>
    new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  await page.addInitScript(() => {
    Object.defineProperty(document, 'hidden', { value: true, configurable: true });
  });
  const impressions = [];
  page.on('console', m => {
    if (m.text().includes('[analytics] brainfm_impression')) impressions.push(m.text());
  });
  await page.goto(origin);
  const link = page.locator('a[href*="brain.fm"]');
  await link.waitFor();
  await page.waitForTimeout(1800);
  assert.equal(impressions.length, 0);
  const hidden = value => page.evaluate(value => {
    Object.defineProperty(document, 'hidden', { value, configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  }, value);
  await hidden(false);
  await page.waitForTimeout(350);
  await hidden(true);
  await page.waitForTimeout(1200);
  assert.equal(impressions.length, 0);
  await hidden(false);
  await page.waitForTimeout(1300);
  await hidden(true);
  await hidden(false);
  await page.waitForTimeout(1300);
  assert.equal(impressions.length, 1);

  // Exercise the real SDK's opt-out gate without contacting an analytics service.
  await page.route('**/src/lib/analytics.ts', async route => {
    const response = await route.fetch();
    const body = (await response.text())
      .replace('import.meta.env.VITE_POSTHOG_KEY', '"phc_offline"')
      .replace('import.meta.env.PROD', 'true')
      .replace('import.meta.env.VITE_POSTHOG_HOST', '"https://offline.invalid"')
      .replace('enabled = true;', 'enabled = true; posthog.set_config({opt_out_useragent_filter:true}); window.testSDK = posthog; posthog.opt_out_capturing();');
    await route.fulfill({ response, body });
  });
  await page.reload();
  await page.waitForFunction(() => window.testSDK?.has_opted_out_capturing());
  await page.evaluate(() => {
    window.recorded = [];
    window.testSDK.on('eventCaptured', event => window.recorded.push(event.event));
    document.addEventListener('click', event => event.preventDefault(), true);
  });
  await hidden(false);
  await page.waitForTimeout(1800);
  await link.click();
  assert.deepEqual(await page.evaluate(() => window.recorded.filter(e => e.startsWith('brainfm_'))), []);
  await page.evaluate(() => window.testSDK.opt_in_capturing());
  await link.click();
  assert.deepEqual(await page.evaluate(() => window.recorded.filter(e => e.startsWith('brainfm_'))), ['brainfm_clicked']);
  console.log('Visibility, deduplication and SDK opt-out passed');
} finally {
  await browser.close();
}
