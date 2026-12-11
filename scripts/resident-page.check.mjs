// Mechanical check for docs/resident/index.html.
// 1. Every fact inlined in the page (hash, ledger index, RLUSD amount, address, result, time) is looked up
//    at its JSON path in the recorded run and must be equal.
// 2. Every value shown on the page (data-f spans, ledger links) must equal its fact.
// 3. Any 64-hex hash, explorer link, 6-digit ledger-like number or "<n> RLUSD" anywhere in the page
//    must be one of the checked facts.
// 4. The paper-sheet path: hidden banner (ledger from offlineClaim.relay), #claim= handler, link to
//    docs/paper-claim/, and the sheet's link equals the resident URL + offlineClaim.signedClaim.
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

// 4. paper sheet path: #claim=<hex> fills the check box, shows the banner, runs the check
const PAPER_BASE = 'https://driedsandwich.github.io/ReliefWindow/resident/#claim=';
const scan = html.match(/<p class="scan" id="scan" hidden>([\s\S]*?)<\/p>/);
if (!scan) err('no hidden #scan banner');
else {
  for (const k of ['scan0', 'scanA', 'scanB', 'scanC']) if (!scan[1].includes(`data-t="${k}"`)) err(`banner lacks ${k}`);
  const lf = (scan[1].match(/data-f="([^"]+)" data-d="raw"/) || [])[1];
  if (lf !== 'claimLedger' || DATA.facts.claimLedger?.v !== String(run.offlineClaim.relay.ledgerIndex)) err('banner ledger is not offlineClaim.relay.ledgerIndex');
}
const copy = JSON.parse((html.match(/<script type="application\/json" id="rw-copy">([\s\S]*?)<\/script>/) || [])[1] || '{}');
for (const l of ['en', 'ja']) {
  if (!/secret key|秘密鍵/.test(copy[l]?.scanC || '')) err(`${l}.scanC does not say a real paper claim carries no secret key`);
  if (!/already used|使用済み/.test(`${copy[l]?.scanA}${copy[l]?.scanB}`)) err(`${l} banner does not say the claim was already used`);
}
const js = (html.match(/<script>([\s\S]*?)<\/script>/) || [])[1] || '';
if (!/getElementById\('scanused'\)\.hidden = !r\.match;/.test(js) || !/indexOf\('#claim='\) !== 0\) return false;/.test(js) || !/getElementById\('hex'\)\.value = v;/.test(js) || !/fromHash\(\);\s*check\(\);/.test(js)) err('#claim= handler missing (fill box, then run check)');
if (!html.includes('<a class="paper" href="../paper-claim/">')) err('no link to the paper sheet');
// optional live read: one read-only tx request for the recorded claim hash to XRPL Testnet
if (DATA.testnet !== 'wss://s.altnet.rippletest.net:51233') err(`DATA.testnet ${DATA.testnet}`);
if (!html.includes('id="livebtn"') || !/command: 'tx', transaction: expected/.test(js) || /command: '(?!tx')/.test(js)) err('live Testnet button must send only a tx request for the claim hash');
const paperPath = path.join(ROOT, 'docs/paper-claim/index.html');
let paperUrlOk = false;
if (!fs.existsSync(paperPath)) err('docs/paper-claim/index.html missing');
else {
  const sheet = fs.readFileSync(paperPath, 'utf8');
  const want = PAPER_BASE + run.offlineClaim.signedClaim;
  paperUrlOk = sheet.includes(`<a href="${want}">${want}</a>`);
  if (!paperUrlOk) err('paper sheet link is not BASE + offlineClaim.signedClaim');
  const vis = sheet.replace(/<style[\s\S]*?<\/style>/g, ' ').replace(/<svg[\s\S]*?<\/svg>/g, ' ').replace(/<[^>]+>/g, ' ');
  for (const h of vis.matchAll(/(?<![0-9A-Fa-f])[0-9A-F]{64}(?![0-9A-Fa-f])/g)) if (h[0] !== run.offlineClaim.claimHash) err(`paper sheet hash ${h[0]} is not the claim`);
  for (const n of vis.matchAll(/(?<![#0-9A-Za-z])\d{6}(?![0-9A-Za-z])/g)) if (n[0] !== String(run.offlineClaim.relay.ledgerIndex)) err(`paper sheet number ${n[0]} is not the claim ledger`);
  if (!vis.includes('already used') || !vis.includes('never a secret key')) err('paper sheet does not say the claim is used and carries no key');
  if (BANNED.test(sheet)) err('forbidden word on paper sheet');
}

console.log(`facts checked against ${path.relative(ROOT, runPath)}: ${factCount} (hash ${hashes.size}, ledger ${ledgers.size}, amount/sum ${amounts.size})`);
console.log(`shown values matched: ${shownCount}; ledger links matched: ${linkCount}`);
console.log(`page scans: 64-hex ${scanHashes}, explorer links ${scanLinks}, 6-digit numbers ${scanLedgers}, "<n> RLUSD" ${scanAmounts}`);
console.log(`paper path: banner + #claim= handler + sheet link checked; sheet URL = base + signedClaim: ${paperUrlOk}`);
if (errors.length) { for (const e of errors) console.error('MISMATCH', e); console.error(`FAIL ${errors.length} mismatch(es)`); process.exit(1); }
console.log('OK all checks passed');
