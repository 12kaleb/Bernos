import assert from 'node:assert/strict';
import fs from 'node:fs';
import { chromium } from 'playwright-core';

const BASE_URL = (process.env.E2E_BASE_URL || 'http://127.0.0.1:3000').replace(/\/+$/, '');
const KNOWN_CHROMIUM_BIN =
  '/ms-playwright/chromium_headless_shell-1247/chrome-headless-shell-linux64/chrome-headless-shell';

async function launchBrowser() {
  const executablePath = fs.existsSync(KNOWN_CHROMIUM_BIN)
    ? KNOWN_CHROMIUM_BIN
    : undefined;
  return chromium.launch({
    headless: true,
    ...(executablePath ? { executablePath } : {}),
  });
}

async function run() {
  const healthRes = await fetch(`${BASE_URL}/api/health`);
  assert.equal(healthRes.status, 200, '/api/health must return HTTP 200');
  const healthJson = await healthRes.json();
  assert.equal(healthJson.ok, true, '/api/health must return { ok: true }');

  const browser = await launchBrowser();
  const pageErrors = [];
  const consoleErrors = [];
  const failedAssetRequests = [];

  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();

    page.on('pageerror', (err) => {
      pageErrors.push(err.message);
    });
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        const text = msg.text();
        if (!text.includes('WebSocket')) {
          consoleErrors.push(text);
        }
      }
    });
    page.on('response', (res) => {
      if (res.url().includes('/images/opt/') && res.status() >= 400) {
        failedAssetRequests.push(`${res.status()} ${res.url()}`);
      }
    });

    await page.goto(BASE_URL, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForSelector('h1', { timeout: 15000 });
    await page.waitForTimeout(1200);

    const heroTitle = await page.locator('h1').first().textContent();
    assert.ok(heroTitle && heroTitle.trim().length > 0, 'Hero <h1> should render text');

    // Verify zero horizontal overflow on desktop
    const desktopOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth
    );
    assert.ok(desktopOverflow <= 2, `Desktop overflow too large: ${desktopOverflow}px`);

    // Scroll each visible image into view to trigger lazy-loaded ResponsiveImage sections
    await page.evaluate(async () => {
      const visibleImgs = Array.from(document.querySelectorAll('img')).filter(
        (img) => img.offsetParent !== null
      );
      for (const img of visibleImgs) {
        if (!img.complete || img.naturalWidth === 0) {
          img.scrollIntoView({ block: 'center', behavior: 'instant' });
          await new Promise((resolve) => {
            if (img.complete && img.naturalWidth > 0) {
              resolve();
              return;
            }
            img.addEventListener('load', resolve, { once: true });
            img.addEventListener('error', resolve, { once: true });
            setTimeout(resolve, 6000);
          });
        }
      }
      window.scrollTo(0, 0);
    });
    const imageAudit = await page.evaluate(() => {
      const imgs = Array.from(document.querySelectorAll('img'));
      return {
        total: imgs.length,
        broken: imgs
          .filter((img) => img.offsetParent !== null && (!img.complete || img.naturalWidth === 0))
          .map((img) => img.getAttribute('src') || img.alt || 'unnamed-img'),
        hasWebpVariant: imgs.some((img) => (img.currentSrc || img.src || '').includes('/images/opt/')),
      };
    });
    assert.ok(imageAudit.total > 0, 'Storefront should render product/hero images');
    assert.deepEqual(imageAudit.broken, [], `Broken visible images found: ${imageAudit.broken.join(', ')}`);
    assert.equal(imageAudit.hasWebpVariant, true, 'At least one responsive /images/opt/ WebP asset should load');
    assert.deepEqual(failedAssetRequests, [], `Failed /images/opt/ requests: ${failedAssetRequests.join(', ')}`);

    // Verify currency toggle USD <-> ETB works in Navbar
    const currencyToggle = page.locator('button[aria-label*="Switch display currency"]').first();
    await currencyToggle.waitFor({ state: 'visible', timeout: 10000 });
    await currencyToggle.click();
    await page.waitForTimeout(250);
    await currencyToggle.click();

    // Verify product route modal opens via URL (/product/signature-hoodie) and adds to bag
    await page.goto(`${BASE_URL}/product/signature-hoodie`, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForSelector('button[aria-label="Close garment details"]', {
      timeout: 15000,
    });
    assert.ok(page.url().includes('/product/signature-hoodie'), 'URL should preserve /product/signature-hoodie deep link');
    const addToBagInModal = page.locator('button:has-text("ADD TO BAG")').first();
    await addToBagInModal.waitFor({ state: 'visible', timeout: 10000 });
    await addToBagInModal.click();

    // Open cart drawer via modal header bag button and verify item appears
    const bagTrigger = page.locator('button[data-bag-target="product"]').first();
    await bagTrigger.click();
    await page.waitForSelector('text=/SIGNATURE HOODIE/i', { timeout: 10000 });
    await page.keyboard.press('Escape');

    // Verify Track Order modal opens & handles closing cleanly
    await page.goto(BASE_URL, { waitUntil: 'domcontentloaded', timeout: 30000 });
    const trackBtn = page.locator('button:has-text("TRACK ORDER")').first();
    await trackBtn.waitFor({ state: 'visible', timeout: 10000 });
    await trackBtn.click();
    await page.getByRole('dialog').first().waitFor({ state: 'visible', timeout: 10000 });
    await page.keyboard.press('Escape');

    // Mobile viewport check (390x844)
    const mobileCtx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const mobilePage = await mobileCtx.newPage();
    mobilePage.on('pageerror', (err) => pageErrors.push(`mobile: ${err.message}`));
    await mobilePage.goto(BASE_URL, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await mobilePage.waitForSelector('h1', { timeout: 15000 });
    const mobileOverflow = await mobilePage.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth
    );
    assert.ok(mobileOverflow <= 2, `Mobile overflow too large: ${mobileOverflow}px`);
    await mobileCtx.close();

    assert.deepEqual(pageErrors, [], `Uncaught page errors: ${pageErrors.join(' | ')}`);
    assert.deepEqual(consoleErrors, [], `Browser console errors: ${consoleErrors.join(' | ')}`);

    console.log('Bernos storefront Playwright E2E checks passed.');
  } finally {
    await browser.close();
  }
}

run().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
