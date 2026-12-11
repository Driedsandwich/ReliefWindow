// Mechanical check for docs/resident/index.html.
// 1. Every fact inlined in the page (hash, ledger index, RLUSD amount, address, result, time) is looked up
//    at its JSON path in the recorded run and must be equal.
// 2. Every value shown on the page (data-f spans, ledger links) must equal its fact.
// 3. Any 64-hex hash, explorer link, 6-digit ledger-like number or "<n> RLUSD" anywhere in the page
//    must be one of the checked facts.
// Usage: node scripts/resident-page.check.mjs [page.html] [run.json]   (exit 1 on any mismatch)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Words the page must not contain, assembled so this file does not contain them itself.
const BANNED = new RegExp(['fict' + 'ional', 'mo' + 'ck', '\u67b6\u7a7a'].join('|'), 'i');

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const htmlPath = process.argv[2] || path.join(ROOT, 'docs/resident/index.html');
const html = fs.readFileSync(htmlPath, 'utf8');
const m = html.match(/<script type="application\/json" id="rw-data">([\s\S]*?)<\/script>/);
if (!m) { console.error('FAIL no rw-data block'); process.exit(1); }
const DATA = JSON.parse(m[1]);
const runPath = process.argv[3] || path.join(ROOT, DATA.source);
const run = JSON.parse(fs.readFileSync(runPath, 'utf8'));
const EXPLORER = 'https://testnet.xrpl.org/transactions/';
const RIPPLE_EPOCH = 946684800;

const errors = [];
const err = (s) => errors.push(s);
if (DATA.explorer !== EXPLORER) err(`DATA.explorer ${DATA.explorer} != ${EXPLORER}`);
const get = (p) => p.split(/\.|\[(\d+)\]/).filter((s) => s !== undefined && s !== '').reduce((o, k) => (o == null ? undefined : o[k]), run);
const rippleIso = (t) => new Date((Number(t) + RIPPLE_EPOCH) * 1000).toISOString().replace('.000Z', 'Z');
const byKind = {};
let factCount = 0;

// 1. facts against the run JSON
for (const [id, f] of Object.entries(DATA.facts)) {
  factCount++;
  (byKind[f.k] ||= new Set()).add(f.v);
  if (f.k === 'sum') {
    const parts = f.parts.map((pid) => DATA.facts[pid]);
    if (parts.some((x) => !x || x.k !== 'amount')) { err(`${id}: sum parts must be amount facts`); continue; }
    const s = parts.reduce((a, x) => a + Number(get(x.p)), 0);
    if (Number(f.v) !== s) err(`${id}: shown ${f.v} != sum ${s} of ${f.parts.map((pid) => DATA.facts[pid].p).join(' + ')}`);
    continue;
  }
  const raw = get(f.p);
  if (raw === undefined) { err(`${id}: path ${f.p} not in run JSON`); continue; }
  const want = f.k === 'rtime' ? rippleIso(raw) : String(raw);
  if (f.v !== want) err(`${id}: shown ${f.v} != ${f.p} = ${want}`);
  if (f.k === 'amount' && Number(f.v) !== Number(raw)) err(`${id}: amount mismatch`);
}
const hashes = byKind.hash || new Set();
const ledgers = byKind.ledger || new Set();
const amounts = new Set([...(byKind.amount || []), ...(byKind.sum || [])].map((x) => String(Number(x))));

// 2. shown values against facts
const short = (a) => `${a.slice(0, 6)}…${a.slice(-4)}`;
function display(f, d) {
  if (d === 'raw') return f.v;
  if (d === 'short') return short(f.v);
  if (d === 'hhmm') return `${f.v.slice(11, 16)} UTC`;
  if (d === 'run') return `${f.v.slice(0, 10)} ${f.v.slice(11, 16)} UTC`;
  return null;
}
let shownCount = 0;
for (const s of html.matchAll(/<span class="v" data-f="([^"]+)" data-d="([^"]+)">([^<]*)<\/span>/g)) {
  shownCount++;
  const f = DATA.facts[s[1]];
  if (!f) { err(`shown value references unknown fact ${s[1]}`); continue; }
  if (s[3] !== display(f, s[2])) err(`shown "${s[3]}" for ${s[1]} != expected "${display(f, s[2])}"`);
}
const spanTotal = (html.match(/class="v"/g) || []).length;
if (spanTotal !== shownCount) err(`${spanTotal} value spans but only ${shownCount} parsed`);
let linkCount = 0;
for (const a of html.matchAll(/<a class="lg" href="([^"]+)" data-href-f="([^"]+)"[^>]*>[\s\S]*?<\/a>/g)) {
  linkCount++;
  const f = DATA.facts[a[2]];
  if (!f || f.k !== 'hash' || a[1] !== EXPLORER + f.v) err(`link ${a[1]} != fact ${a[2]}`);
  // the ledger number in the link text must be the ledger of that same transaction in the run
  const ledgerId = (a[0].match(/data-f="([^"]+)" data-d="raw"/) || [])[1];
  const lf = DATA.facts[ledgerId];
  const tx = run.transactions.find((t) => t.hash === f?.v);
  if (!lf || !tx || String(tx.ledgerIndex) !== lf.v) err(`link ${a[2]}: ledger ${lf?.v} is not the ledger of tx ${f?.v} (${tx?.ledgerIndex})`);
}

// 3. scans over the whole page
const textarea = (html.match(/<textarea[^>]*>([^<]*)<\/textarea>/) || [])[1];
if (textarea !== DATA.facts.signedClaim?.v || textarea !== run.offlineClaim.signedClaim) err('textarea is not offlineClaim.signedClaim');
let scanHashes = 0;
for (const h of html.matchAll(/(?<![0-9A-Fa-f])[0-9A-F]{64}(?![0-9A-Fa-f])/g)) { scanHashes++; if (!hashes.has(h[0])) err(`unchecked hash ${h[0]}`); }
let scanLinks = 0;
for (const h of html.matchAll(/testnet\.xrpl\.org\/transactions\/([^"'\s<]*)/g)) { scanLinks++; if (h[1] !== '' && !hashes.has(h[1])) err(`unchecked explorer link ${h[1]}`); }
let scanLedgers = 0;
for (const n of html.matchAll(/(?<![#0-9A-Za-z])\d{6}(?![0-9A-Za-z])/g)) { scanLedgers++; if (!ledgers.has(n[0])) err(`unchecked 6-digit number ${n[0]}`); }
const visible = html.replace(/<script[\s\S]*?<\/script>/g, ' ').replace(/<style[\s\S]*?<\/style>/g, ' ').replace(/<textarea[\s\S]*?<\/textarea>/g, ' ').replace(/<[^>]+>/g, ' ');
let scanAmounts = 0;
for (const a of visible.matchAll(/(\d+(?:\.\d+)?)\s*RLUSD/g)) { scanAmounts++; if (!amounts.has(String(Number(a[1])))) err(`unchecked RLUSD amount ${a[1]}`); }
if (BANNED.test(html)) err('forbidden word present');

console.log(`facts checked against ${path.relative(ROOT, runPath)}: ${factCount} (hash ${hashes.size}, ledger ${ledgers.size}, amount/sum ${amounts.size})`);
console.log(`shown values matched: ${shownCount}; ledger links matched: ${linkCount}`);
console.log(`page scans: 64-hex ${scanHashes}, explorer links ${scanLinks}, 6-digit numbers ${scanLedgers}, "<n> RLUSD" ${scanAmounts}`);
if (errors.length) { for (const e of errors) console.error('MISMATCH', e); console.error(`FAIL ${errors.length} mismatch(es)`); process.exit(1); }
console.log('OK all checks passed');
