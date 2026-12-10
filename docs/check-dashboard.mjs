import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { attackCheck } from '../src/attack-results.ts';

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const origin = process.env.DASHBOARD_URL ?? 'http://127.0.0.1:3000';
const screenshotDir = process.argv.includes('--screenshots') ? resolve('docs/screens') : null;
const live = process.argv.includes('--live-replays');
const committedReplays = process.argv.includes('--committed-replays');
const axePath = process.env.AXE_SCRIPT;
assert(!(live && committedReplays), 'Choose one replay source.');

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
      const orphan = [...segmenter.segment(content)].length <= 2 && content !== text.trim();
      if (/^[ー、。」）]|[「（]$/u.test(content) || orphan) {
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
let committed;

async function newPage(options) {
  const page = await browser.newPage(options);
  if (committed) {
    await page.route((url) => url.origin === origin && committed.has(url.pathname), (route) =>
      route.fulfill({ json: committed.get(new URL(route.request().url()).pathname) }));
  }
  return page;
}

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
  if (width === 1280 && await page.locator('.public-inputs').count()) {
    const inputs = await page.locator('.evidence-card').evaluate((card) => {
      const box = card.getBoundingClientRect();
      return [...card.querySelectorAll('h3 .block-id, .public-inputs dt, .public-inputs dd, .public-inputs small')]
        .map((element) => {
          const range = new Range();
          range.selectNodeContents(element);
          const clipped = [...range.getClientRects()].some((rect) =>
            rect.left < box.left || rect.right > box.right || rect.top < box.top || rect.bottom > box.bottom ||
            rect.right > innerWidth || rect.bottom > innerHeight);
          return { text: element.textContent, clipped };
        });
    });
    assert.equal(inputs.length, 6);
    assert.match(inputs[0].text, /^\d{12}$/);
    assert(inputs.every(({ clipped }) => !clipped), JSON.stringify(inputs));
    console.log(`JA public inputs ${scenario} | 0 clipped | ${inputs.map(({ text }) => text).join(' | ')}`);
  }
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
  const stateResponse = await fetch(origin + '/state');
  assert.equal(stateResponse.status, 200);
  const state = await stateResponse.json();
  const { blocks, evidenceCards } = state;
  const closed = evidenceCards.find(({ reason }) => reason === 'single-source');
  assert(closed, 'Expected a block closed for lack of quorum.');
  let attempts;
  if (committedReplays) {
    const read = async (name) => JSON.parse(await readFile(new URL(`../${name}`, import.meta.url), 'utf8'));
    const [report, attacks, evidence, rolesResponse] = await Promise.all([
      read('demo_report.json'), read('attacks_report.json'), read('evidence/tokyo.json'), fetch(origin + '/roles'),
    ]);
    assert.equal(attacks.gate, evidence.addresses.gate);
    assert.equal(report.addresses.gate, evidence.addresses.gate);
    assert.equal(rolesResponse.status, 200);
    const roles = await rolesResponse.json();
    assert.equal(roles.operator, evidence.addresses.operator);
    const anchors = (cards) => cards.map(({ cellId, inputs }) => [cellId, ...inputs.map(({ anchor }) => anchor)]);
    assert.deepEqual(anchors(state.evidenceCards), anchors(report.audit.blockCards));
    const { snapshot, perDonor, claims, claimAttempts, blockCards } = report.audit;
    committed = new Map([
      ['/state', { ...state, snapshot, donors: perDonor, claims, claimAttempts, evidenceCards: blockCards }],
      ['/trust', trust], ['/roles', roles], ['/tx', { snapshot, transactions: report.transactions }],
      ...blockCards.map((card) => [`/block/${card.cellId}`, { snapshot, ...card }]),
    ]);
    attempts = attacks.attacks;
    console.log(`Committed dashboard snapshot ${snapshot.index} | ${report.startedAt}`);
  }

  for (const size of sizes) {
    const page = await newPage({ viewport: { width: size.width, height: size.height }, reducedMotion: 'reduce' });
    await open(page);
    for (const result of trust.ledgerEnforced) await assertResult(page, result);
    await capture(page, size.en);
    if (size.width === 1600) {
      await page.locator(`[data-cell="${closed.cellId}"]`).click();
      await page.locator('.why-closed').waitFor();
      assert.equal(await page.locator('.evidence-signers a').count(), 0);
      await capture(page, '02-closed-block.png');
    }

    await open(page, '?lang=ja');
    for (const result of trust.ledgerEnforced) await assertResult(page, result);
    await inspectJapanese(page, 'default');
    await capture(page, size.ja);
    const selected = await page.locator('.map-cell[aria-pressed="true"]').getAttribute('data-cell');
    for (const { cellId: id } of blocks.filter(({ cellId }) => cellId !== selected)) {
      await page.locator(`[data-cell="${id}"]`).click();
      await page.locator(`.evidence-card h3:has-text("${id}")`).waitFor();
      await inspectJapanese(page, id);
    }

    await page.close();
  }

  const contrastPage = await newPage({ viewport: { width: 1600, height: 1000 } });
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
  if (committedReplays) {
    const page = await newPage({ viewport: { width: 1600, height: 1000 }, reducedMotion: 'reduce' });
    const cases = [
      ['single-source-approval', 'single source approval', 'tefBAD_QUORUM'],
      ['redirect-escrow', 'redirect escrow by supplying Destination', 'invalidTransaction'],
    ];
    await page.route(`${origin}/attack/**`, async (route) => {
      const attack = new URL(route.request().url()).pathname.split('/').at(-1);
      const [, label, result] = cases.find(([name]) => name === attack);
      const { transaction } = attempts.find(({ attack: name }) => name === label);
      assert.equal(transaction.result, result);
      assert.equal(transaction.validated, false);
      await route.fulfill({ json: { attack, result, transaction, check: attackCheck(attack, transaction, true) } });
    });
    await open(page);
    for (const [attack] of cases) await replay(page, attack);
    await capture(page, '03-try-result.png');
    await page.close();
  }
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
