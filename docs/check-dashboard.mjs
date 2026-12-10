import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const origin = process.env.DASHBOARD_URL ?? 'http://127.0.0.1:3000';
const screenshotDir = process.argv.includes('--screenshots') ? resolve('docs/screens') : null;
const live = process.argv.includes('--live-replays');
const axePath = process.env.AXE_SCRIPT;

function japaneseLines() {
  const japanese = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー、。「」（）]/u;
  const segmenter = new Intl.Segmenter('ja', { granularity: 'grapheme' });
  const root = document.body;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const findings = [];
  const range = document.createRange();
  let nodes = 0;
  let lines = 0;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node.textContent;
    const parent = node.parentElement;
    if (!japanese.test(text) || !parent || parent.closest('.sr-only, script, style, template') ||
        getComputedStyle(parent).visibility !== 'visible' || !parent.getClientRects().length) continue;
    const fragments = new Map();
    const tolerance = parseFloat(getComputedStyle(parent).fontSize) * 0.45;
    for (const { segment, index } of segmenter.segment(text)) {
      range.setStart(node, index);
      range.setEnd(node, index + segment.length);
      for (const rect of range.getClientRects()) {
        if (rect.width === 0 || rect.height === 0) continue;
        const key = [...fragments.keys()].find((top) => Math.abs(top - rect.top) < tolerance) ?? rect.top;
        fragments.set(key, (fragments.get(key) ?? '') + segment);
      }
    }
    if (!fragments.size) continue;
    nodes++;
    for (const line of fragments.values()) {
      const content = line.trim();
      if (!content) continue;
      lines++;
      if (/^[ー、。」）]|[「（]$/u.test(content) || [...segmenter.segment(content)].length <= 2) {
        findings.push({ parent: parent.className || parent.tagName, text, line: content });
      }
    }
  }
  return { nodes, lines, findings };
}

function textContrast() {
  const cssColor = /rgba?\(([^)]+)\)/g;
  const colors = (value) => [...value.matchAll(cssColor)].map(([, raw]) => raw.split(/[, /]+/).map(Number));
  const composite = ([r, g, b, a = 1], under) => [r, g, b].map((channel, i) => channel * a + under[i] * (1 - a));
  const luminance = (color) => color.reduce((total, rgb, i) => {
    const sRGB = rgb / 255;
    return total + [0.2126, 0.7152, 0.0722][i] * (sRGB <= 0.04045 ? sRGB / 12.92 : ((sRGB + 0.055) / 1.055) ** 2.4);
  }, 0);
  function backgrounds(element) {
    if (!element) return [[255, 255, 255]];
    if (element.matches('.seal strong')) {
      return colors(getComputedStyle(element.closest('.seal').querySelector('.seal-border')).fill);
    }
    const style = getComputedStyle(element);
    const stops = colors(style.backgroundImage);
    if (stops.length && stops.every((stop) => (stop[3] ?? 1) === 1)) return stops;
    const base = colors(style.backgroundColor)[0];
    if ((base[3] ?? 1) === 1 && stops.length === 0) return [base];
    const under = backgrounds(element.parentElement).map((color) => composite(base, color));
    return [...under, ...stops.flatMap((stop) => under.map((color) => composite(stop, color)))];
  }

  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const entries = [];
  const range = document.createRange();
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const element = node.parentElement;
    if (!element || !node.textContent.trim() || element.closest('.sr-only, script, style, template') ||
        getComputedStyle(element).visibility !== 'visible') continue;
    range.selectNodeContents(node);
    if (!range.getBoundingClientRect().width) continue;
    const foreground = colors(getComputedStyle(element).color)[0];
    for (const background of backgrounds(element)) {
      const ls = [luminance(composite(foreground, background)), luminance(background)];
      entries.push({ text: node.textContent.trim(), ratio: (Math.max(...ls) + 0.05) / (Math.min(...ls) + 0.05) });
    }
  }
  entries.sort((a, b) => a.ratio - b.ratio);
  return { checks: entries.length, minimum: entries[0], failures: entries.filter(({ ratio }) => ratio < 4.5) };
}

const browser = await chromium.launch({
  ...(process.env.CHROMIUM_EXECUTABLE ? { executablePath: process.env.CHROMIUM_EXECUTABLE } : {}),
});
const sizes = [
  { width: 1600, height: 1000, en: '01-default-navy.png', ja: '04-japanese.png' },
  { width: 1280, height: 800, en: '07-default-1280x800.png', ja: '08-japanese-1280x800.png' },
];
let failures = 0;

async function open(page, params = '') {
  await page.goto(origin + '/' + params);
  await page.locator('.cell-selection').first().waitFor();
  await page.locator('[data-case="weather-missing-preimage"] code').waitFor();
  await page.locator('.keeper-row a').waitFor();
  await page.locator('.audit-mark').waitFor();
  await page.locator('.ribbon-heading strong').waitFor();
  await page.evaluate(() => document.fonts.ready);
  assert.equal(await page.locator('.read-error').count(), 0);
}

async function capture(page, file) {
  if (!screenshotDir) return;
  const { width, height } = page.viewportSize();
  const documentSize = await page.evaluate(() => ({ width: document.documentElement.scrollWidth, height: document.documentElement.scrollHeight }));
  assert.deepEqual(documentSize, { width, height }, `Dashboard overflow for ${file}`);
  await page.screenshot({ path: resolve(screenshotDir, file), animations: 'disabled' });
  console.log(`Screenshot ${file} (${width}×${height})`);
}

async function inspectJapanese(page, scenario) {
  const { nodes, lines, findings } = await page.evaluate(japaneseLines);
  const { width, height } = page.viewportSize();
  console.log(`JA ${width}×${height} ${scenario} | ${nodes} nodes | ${lines} lines | ${findings.length} violations`);
  findings.forEach((item) => console.log(JSON.stringify(item)));
  failures += findings.length;
}

async function assertResult(page, result) {
  const row = page.locator(`[data-case="${result.attack}"]`);
  assert.equal(await row.locator('code').textContent(), result.result);
  assert.equal(await row.locator('a.explorer').count(), Number(result.validated));
  const lang = await page.locator('html').getAttribute('lang');
  const location = await row.locator('.result-location').textContent();
  if (result.validated) {
    assert.match(location, new RegExp(` ${result.ledgerIndex}$`));
    assert.equal(await row.locator('a.explorer').getAttribute('href'), result.txLink ?? result.explorer);
  } else {
    assert.equal(location, lang === 'ja' ? '台帳に未記録' : 'not in any ledger');
  }
  if (result.outcome) assert.equal(await row.locator('h3').textContent(), result.outcome[lang]);
}

async function replay(page, attack) {
  const path = `/attack/${attack}`;
  const [response] = await Promise.all([
    page.waitForResponse((response) => response.url() === origin + path && response.request().method() === 'POST',
      { timeout: 60_000 }),
    page.locator(`[data-case="${attack}"] button`).click(),
  ]);
  assert.equal(response.status(), 200, `POST ${path}`);
  const { transaction, check } = await response.json();
  assert.equal(check.validated, transaction.validated);
  assert.equal(check.ledgerIndex, transaction.ledgerIndex ?? null);
  await page.locator(`[data-case="${attack}"].replayed`).waitFor();
  await assertResult(page, check);
  console.log(`POST ${path} | HTTP 200 | ${transaction.result} | validated=${transaction.validated} | ledger=${transaction.ledgerIndex ?? '—'} | explorer=${Boolean(transaction.explorer)}`);
  return transaction;
}

try {
  const trustResponse = await fetch(origin + '/trust');
  assert.equal(trustResponse.status, 200);
  const trust = await trustResponse.json();
  for (const item of trust.ledgerEnforced) {
    assert.equal(Boolean(item.txLink), item.validated);
    assert.equal(Number.isInteger(item.ledgerIndex), item.validated);
  }

  for (const size of sizes) {
    const page = await browser.newPage({ viewport: { width: size.width, height: size.height }, reducedMotion: 'reduce' });
    await open(page);
    for (const result of trust.ledgerEnforced) await assertResult(page, result);
    await capture(page, size.en);
    if (size.width === 1600) {
      await page.locator('[data-cell="E003N000"]').click();
      await page.locator('.why-closed').waitFor();
      assert.equal(await page.locator('.evidence-signers a').count(), 0);
      await capture(page, '02-closed-block.png');
    }

    await open(page, '?lang=ja');
    for (const result of trust.ledgerEnforced) await assertResult(page, result);
    await inspectJapanese(page, 'default');
    await capture(page, size.ja);
    for (const id of ['E001N000', 'E002N000', 'E003N000']) {
      await page.locator(`[data-cell="${id}"]`).click();
      await page.locator(`.evidence-card h3:has-text("${id}")`).waitFor();
      await inspectJapanese(page, id);
    }

    await page.close();
  }

  const contrastPage = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
  for (const theme of ['navy', 'dark', 'ink']) {
    for (const lang of ['en', 'ja']) {
      await open(contrastPage, `?theme=${theme}&lang=${lang}`);
      const contrast = await contrastPage.evaluate(textContrast);
      console.log(`Contrast ${theme} ${lang.toUpperCase()} | ${contrast.checks} color pairs | `
        + `minimum ${contrast.minimum.ratio.toFixed(2)}:1 | ${contrast.failures.length} below 4.5:1`);
      contrast.failures.forEach((entry) => console.log(JSON.stringify(entry)));
      failures += contrast.failures.length;
      if (axePath && lang === 'en') {
        await contrastPage.addScriptTag({ path: axePath });
        const { violations, passes, incomplete } = await contrastPage.evaluate(() => axe.run({
          runOnly: { type: 'rule', values: ['color-contrast'] },
        }));
        console.log(`axe ${theme} EN | ${passes.flatMap(({ nodes }) => nodes).length} passes | `
          + `${violations.flatMap(({ nodes }) => nodes).length} violations | ${incomplete.flatMap(({ nodes }) => nodes).length} inconclusive nodes covered by the CSS check`);
        failures += violations.length;
      }
      if (lang === 'en' && theme === 'dark') await capture(contrastPage, '05-dark.png');
      if (lang === 'en' && theme === 'ink') await capture(contrastPage, '06-ink.png');
    }
  }
  await contrastPage.close();
  if (live) {
    const page = await browser.newPage({ viewport: { width: 1600, height: 1000 }, reducedMotion: 'reduce' });
    await open(page);
    const quorum = await replay(page, 'single-source-approval');
    assert.equal(quorum.result, 'tefBAD_QUORUM');
    assert.equal(quorum.validated, false);
    const redirect = await replay(page, 'redirect-escrow');
    assert.equal(redirect.result, 'invalidTransaction');
    assert.equal(redirect.validated, false);
    await capture(page, '03-try-result.png');
    const refreshed = await fetch(origin + '/trust').then((response) => response.json());
    for (const item of refreshed.ledgerEnforced.filter(({ attack }) =>
      attack === 'single-source-approval' || attack === 'redirect-escrow')) {
      assert.equal(item.replay, true);
      await assertResult(page, item);
    }
    await page.locator('.language-control button[lang="ja"]').click();
    await page.waitForFunction(() => document.documentElement.lang === 'ja');
    await inspectJapanese(page, 'submit-only replays');
    const ineligible = await replay(page, 'ineligible-claimant');
    assert.equal(ineligible.result, 'tecNO_PERMISSION');
    assert.equal(ineligible.validated, true);
    await inspectJapanese(page, 'validated replay');
    const duplicate = trust.ledgerEnforced.find(({ attack }) => attack === 'duplicate-claim');
    if (duplicate) {
      const retry = await replay(page, duplicate.attack);
      assert.equal(retry.result, 'tecBAD_CREDENTIALS');
      assert.equal(retry.validated, true);
      await inspectJapanese(page, 'repeat claim replay');
    }
    await page.setViewportSize({ width: 1280, height: 800 });
    await inspectJapanese(page, 'live replay results');
    await page.close();
  }
  assert.equal(failures, 0);
} finally {
  await browser.close();
}
