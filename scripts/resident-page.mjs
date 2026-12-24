// Builds docs/resident/index.html: one resident's aid, replayed from a recorded XRPL Testnet run.
// Node built-ins only. Every number, hash and address on the page is stored with the JSON path it came from
// (see scripts/resident-page.check.mjs).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Words the page must not contain, assembled so this file does not contain them itself.
const BANNED = new RegExp(['fict' + 'ional', 'mo' + 'ck', '\u67b6\u7a7a'].join('|'), 'i');

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const RUN_REL = 'docs/offline-claim/run/demo_report.json';
const OUT_REL = 'docs/resident/index.html';
const run = JSON.parse(fs.readFileSync(path.join(ROOT, RUN_REL), 'utf8'));
const EXPLORER = 'https://testnet.xrpl.org/transactions/';
const TESTNET_WSS = 'wss://s.altnet.rippletest.net:51233';
const RIPPLE_EPOCH = 946684800;

// ---------- facts: value + JSON path ----------
const facts = {};
function get(p) {
  return p.split(/\.|\[(\d+)\]/).filter((s) => s !== undefined && s !== '').reduce((o, k) => (o == null ? undefined : o[k]), run);
}
function fact(id, kind, p) {
  const v = get(p);
  if (v === undefined || v === null) throw new Error(`missing ${p}`);
  facts[id] = { k: kind, v: kind === 'rtime' ? rippleIso(v) : String(v), p };
  return facts[id].v;
}
function sum(id, parts) {
  const v = parts.reduce((a, pid) => a + Number(facts[pid].v), 0);
  facts[id] = { k: 'sum', v: String(v), parts };
  return facts[id].v;
}
function rippleIso(t) {
  return new Date((Number(t) + RIPPLE_EPOCH) * 1000).toISOString().replace('.000Z', 'Z');
}
const txIndex = (hash) => run.transactions.findIndex((t) => t.hash === hash);
const fail = (msg) => { console.error('FAIL', msg); process.exit(1); };

// ---------- the resident ----------
const resident = run.addresses.resident2;
if (run.offlineClaim.resident !== resident) fail('offlineClaim.resident is not addresses.resident2');
fact('resident', 'address', 'offlineClaim.resident');

// Step 1: Ticket
fact('ticketHash', 'hash', 'offlineClaim.ticketCreate.hash');
fact('ticketLedger', 'ledger', 'offlineClaim.ticketCreate.ledgerIndex');
const ticketTx = txIndex(run.offlineClaim.ticketCreate.hash);
if (ticketTx < 0 || run.transactions[ticketTx].result !== 'tesSUCCESS' || run.transactions[ticketTx].type !== 'TicketCreate') fail('ticket tx');
fact('ticketResult', 'result', `transactions[${ticketTx}].result`);
// No ledger deadline: canonical field order puts LastLedgerSequence (UInt32 field 27, 0x201B) between
// Sequence (0x24) and TicketSequence (0x2029). The signed bytes go straight from Sequence to TicketSequence.
const blob = run.offlineClaim.signedClaim.toUpperCase();
if (!blob.startsWith('120000' + '24' + '00000000' + '2029')) fail('signed claim layout: cannot show it has no LastLedgerSequence');
const relayTx = txIndex(run.offlineClaim.relay.hash);
if (relayTx < 0) fail('relay tx');
if ('lastLedger' in run.transactions[relayTx]) fail('relay tx has lastLedger');

// Step 2: relay
fact('claimHash', 'hash', 'offlineClaim.relay.hash');
fact('claimLedger', 'ledger', 'offlineClaim.relay.ledgerIndex');
fact('claimResult', 'result', 'offlineClaim.relay.result');
fact('claimSender', 'address', `transactions[${relayTx}].account`);
if (facts.claimSender.v !== resident) fail('ledger sender of the claim is not the resident');
if (run.offlineClaim.claimHash !== run.offlineClaim.relay.hash) fail('claimHash != relay.hash');
fact('signedClaim', 'blob', 'offlineClaim.signedClaim');
fact('recordedClaimHash', 'hash', 'offlineClaim.claimHash');

// Step 3: Pay
fact('payHash', 'hash', 'offlineClaim.pay.hash');
fact('payLedger', 'ledger', 'offlineClaim.pay.ledgerIndex');
fact('paySubmitter', 'address', 'offlineClaim.pay.submittedBy');
fact('payOwner', 'address', 'offlineClaim.pay.owner');
const payTx = txIndex(run.offlineClaim.pay.hash);
if (payTx < 0 || run.transactions[payTx].type !== 'EscrowFinish' || run.transactions[payTx].result !== 'tesSUCCESS') fail('pay tx');
fact('payResult', 'result', `transactions[${payTx}].result`);
if (Object.values(run.addresses).includes(run.offlineClaim.pay.submittedBy)) fail('pay submitter has a role in this run');
if (run.offlineClaim.pay.submittedBy !== run.offlineClaim.helper) fail('pay submitter is not the helper wallet');

// ---------- grants for this resident: final state from data only ----------
const grants = [];
const omitted = [];
let weatherReason = null;
run.audit.perDonor.forEach((donor, di) => {
  donor.escrows.forEach((e, ei) => {
    if (e.destination !== resident) return;
    const base = `audit.perDonor[${di}].escrows[${ei}]`;
    const tag = `${e.ruleId} ${e.amount}`;
    const s = e.settlement;
    if (!s) { omitted.push(`${tag}: no settlement`); return; }
    const ti = txIndex(s.hash);
    const tx = run.transactions[ti];
    if (!tx || tx.validated !== true || tx.result !== 'tesSUCCESS' || tx.ledgerIndex !== s.ledgerIndex) { omitted.push(`${tag}: settlement not a validated tesSUCCESS tx`); return; }
    const ci = txIndex(e.hash);
    const ctx = run.transactions[ci];
    if (!ctx || ctx.type !== 'EscrowCreate' || ctx.result !== 'tesSUCCESS') { omitted.push(`${tag}: no EscrowCreate`); return; }
    let state = null;
    let extra = null;
    if (e.state === 'paid' && tx.type === 'EscrowFinish') {
      state = 'paid';
    } else if (e.state === 'returned' && tx.type === 'EscrowCancel' && e.condition) {
      const wi = run.weatherReturns.findIndex((w) => w.hash === s.hash && w.returned === e.amount && w.owner === e.owner);
      // The reason shown ("weather not confirmed for this block") must come from the data:
      // the resident's claim cell (audit.claims[].cellId) has weather[].confirmed === false.
      const claim = run.audit.claims.find((c) => c.resident === resident);
      const wx = claim && run.weather.findIndex((w) => w.cellId === claim.cellId);
      if (wi >= 0 && wx >= 0 && run.weather[wx].confirmed === false) {
        state = 'weather'; extra = `weatherReturns[${wi}]`;
        weatherReason = { claimPath: `audit.claims[${run.audit.claims.indexOf(claim)}].cellId`, weatherPath: `weather[${wx}].confirmed` };
      }
    } else if (e.state === 'returned' && tx.type === 'EscrowCancel' && !e.condition) {
      if (run.keeper.hash === s.hash && run.keeper.returned === e.amount && run.keeper.donor === e.owner) { state = 'returned'; extra = 'keeper'; }
    }
    if (!state) { omitted.push(`${tag}: state ${e.state} could not be cross-checked`); return; }
    const id = `g${grants.length}`;
    fact(`${id}Amount`, 'amount', `${base}.amount`);
    fact(`${id}Hash`, 'hash', `${base}.settlement.hash`);
    fact(`${id}Ledger`, 'ledger', `${base}.settlement.ledgerIndex`);
    fact(`${id}Result`, 'result', `transactions[${ti}].result`);
    fact(`${id}Submitter`, 'address', `${base}.settlement.submittedBy`);
    fact(`${id}CreateHash`, 'hash', `${base}.hash`);
    fact(`${id}CreateLedger`, 'ledger', `transactions[${ci}].ledgerIndex`);
    if (state !== 'paid') {
      fact(`${id}ReturnDate`, 'rtime', `${base}.cancelAfter`);
      fact(`${id}Returned`, 'amount', `${extra}.returned`);
      if (facts[`${id}Returned`].v !== facts[`${id}Amount`].v) fail(`${tag}: returned amount mismatch`);
      if (tx.ledgerCloseTime && new Date(tx.ledgerCloseTime) <= new Date(facts[`${id}ReturnDate`].v)) fail(`${tag}: cancelled before its return date`);
    }
    grants.push({ id, state, donor: donor.role, rule: e.ruleId, base, settlementTx: ti, createTx: ci });
  });
});
const order = { paid: 0, returned: 1, weather: 2 };
grants.sort((a, b) => order[a.state] - order[b.state]);
const paid = grants.filter((g) => g.state === 'paid');
const back = grants.filter((g) => g.state !== 'paid');
sum('received', paid.map((g) => `${g.id}Amount`));
sum('backToDonors', back.map((g) => `${g.id}Amount`));
const payGrant = paid.find((g) => facts[`${g.id}Hash`].v === run.offlineClaim.pay.hash);
if (!payGrant) fail('the helper Pay does not settle a grant of this resident');
if (run.audit.perDonor.find((d) => d.role === payGrant.donor)?.owner !== run.offlineClaim.pay.owner) fail('pay owner is not the donor of the paid grant');

fact('snapshotLedger', 'ledger', 'audit.snapshot.index');
fact('startedAt', 'iso', 'startedAt');

// ---------- copy (digit-free; numbers come from facts) ----------
const COPY = {
  en: {
    title: 'ReliefWindow · one resident',
    context: 'One resident · XRPL Testnet · recorded run',
    hero: 'Signed in advance. Paid only to the resident.',
    sub: 'A shelter helper carried the signed claim. A wallet with no role pressed Pay. The ledger decided where the money went.',
    phoneWho: 'Resident',
    received: 'RLUSD received',
    grants: 'This household’s grants',
    donor_gov: 'Government',
    donor_prefecture: 'Prefecture',
    donor_ngo: 'NGO',
    rule_weather: 'weather top-up',
    rule_base: 'grant',
    chip_paid: 'Paid',
    chip_returned: 'Returned to donor',
    chip_weather: 'Weather top-up returned',
    why_paid: 'To this resident’s wallet',
    why_returned: 'After its return date',
    why_weather: 'Weather not confirmed for this block; after its return date',
    backLabel: 'RLUSD went back to donors',
    ledger: 'Ledger',
    helperPath: 'How it reached the resident',
    s1t: 'Signed in advance',
    s1who: 'Resident',
    s1b: 'The resident signed the claim on a Ticket. The claim has no ledger deadline (no LastLedgerSequence).',
    s1link: 'Ticket created · Ledger',
    s2t: 'Shelter helper sent the signed claim',
    s2who: 'Shelter helper',
    s2b: 'The ledger shows the resident as the sender. Who carried it is not on the ledger.',
    s2sender: 'Sender on ledger',
    s3t: 'A wallet with no role pressed Pay',
    s3who: 'Wallet with no role',
    s3b: 'Pay (EscrowFinish) has no recipient field. The money can only go to the resident fixed in the escrow.',
    s3pressed: 'Pressed by',
    s3owner: 'Grant from',
    s3locked: 'Locked',
    s4t: 'What the ledger shows now',
    s4as: 'as of ledger',
    s4paid: 'EscrowFinish → resident',
    s4cancel: 'EscrowCancel →',
    returnDate: 'return date',
    checkT: 'Check a carried claim',
    checkB: 'Paste the claim hex a helper carried. Your browser computes its transaction ID.',
    checkBtn: 'Check',
    checkMatch: 'Matches the claim on the ledger',
    checkNo: 'Does not match',
    checkBad: 'Does not match (not valid hex)',
    checkOpen: 'Open ledger record',
    note1: 'In this run our demo script played the shelter helper.',
    note2: 'The private key stays in the resident’s wallet and is never shown.',
    note3: 'If the resident’s own wallet first sends another transaction on that Ticket, the pre-signed claim can no longer be used.',
    note4: 'This screen replays a recorded Testnet run and sends no new transactions. Run started',
    paper: 'Paper claim sheet',
    scan0: 'Scanned from paper.',
    scanA: ' This replays the check of a claim already used on ledger',
    scanB: '.',
    scanC: 'A real paper claim would carry an unused signed claim and never a secret key.',
    liveBtn: 'Check on Testnet now',
    liveWait: 'Asking XRPL Testnet…',
    liveNow: 'Testnet now:',
    liveValidated: 'validated',
    liveNotValidated: 'not validated',
    liveLedger: 'ledger',
    liveNotFound: 'Testnet did not return this transaction',
    liveFail: 'Could not reach XRPL Testnet',
  },
  ja: {
    title: 'ReliefWindow · 住民ひとり',
    context: '住民ひとり · XRPL Testnet · 記録した実行',
    hero: '署名は前もって。支払先は住民だけ。',
    sub: '避難所の手伝いが署名済みの請求を運び、役割のないウォレットが支払いを押した。お金の行き先は台帳が決めた。',
    phoneWho: '住民',
    received: 'RLUSD 受け取り',
    grants: 'この世帯への支援',
    donor_gov: '中央政府',
    donor_prefecture: '都道府県',
    donor_ngo: 'NGO',
    rule_weather: '気象の上乗せ',
    rule_base: '支援金',
    chip_paid: '支払済み',
    chip_returned: '寄付者へ返還',
    chip_weather: '上乗せは返還',
    why_paid: 'この住民のウォレットへ',
    why_returned: '返還日を過ぎた後',
    why_weather: 'この区画は気象が確認されず、返還日を過ぎた後',
    backLabel: 'RLUSD は寄付者へ戻った',
    ledger: '台帳',
    helperPath: '住民に届くまで',
    s1t: '前もって署名',
    s1who: '住民',
    s1b: '住民がチケットの上で請求に署名した。請求に台帳の期限はない（LastLedgerSequence なし）。',
    s1link: 'チケット作成 · 台帳',
    s2t: '避難所の手伝いが署名済みの請求を送った',
    s2who: '避難所の手伝い',
    s2b: '台帳には住民が送り手として残る。誰が運んだかは台帳に残らない。',
    s2sender: '台帳上の送り手',
    s3t: '役割のないウォレットが支払いを押した',
    s3who: '役割のないウォレット',
    s3b: '支払い（EscrowFinish）に受取先の欄はない。お金は供託で固定した住民にしか行かない。',
    s3pressed: '押したウォレット',
    s3owner: '出し手',
    s3locked: '供託',
    s4t: 'いま台帳が示すこと',
    s4as: '台帳',
    s4paid: 'EscrowFinish → 住民',
    s4cancel: 'EscrowCancel →',
    returnDate: '返還日',
    checkT: '運ばれた請求を確かめる',
    checkB: '手伝いが運んだ請求の十六進数の文字列を貼ると、ブラウザが取引IDを計算する。',
    checkBtn: '確かめる',
    checkMatch: '台帳の請求と一致',
    checkNo: '一致しない',
    checkBad: '一致しない（十六進ではない）',
    checkOpen: '台帳の記録を開く',
    note1: 'この実行では、避難所の手伝いの役をデモのスクリプトが務めた。',
    note2: '秘密鍵は住民のウォレットの中に留まり、画面に出ない。',
    note3: '住民自身のウォレットが先にそのチケットで別の取引を送ると、署名済みの請求は使えなくなる。',
    note4: 'この画面は記録した Testnet の実行を再生し、新しい取引は送らない。実行の開始',
    paper: '紙の請求シート',
    scan0: '紙から読み取った。',
    scanA: 'これは台帳',
    scanB: ' で使用済みの請求の確認を再生している。',
    scanC: '実際の紙の請求は未使用の署名済み請求を載せ、秘密鍵は決して載せない。',
    liveBtn: 'いま Testnet で確かめる',
    liveWait: 'XRPL Testnet に問い合わせ中…',
    liveNow: 'いまの Testnet',
    liveValidated: '検証済み',
    liveNotValidated: '未検証',
    liveLedger: '台帳',
    liveNotFound: 'Testnet はこの取引を返さなかった',
    liveFail: 'XRPL Testnet に接続できなかった',
  },
};
for (const lang of Object.keys(COPY)) for (const [k, s] of Object.entries(COPY[lang])) if (/\d/.test(s)) fail(`copy ${lang}.${k} has a digit`);
if (JSON.stringify(COPY).match(BANNED)) fail('forbidden word in copy');

// ---------- rendering helpers ----------
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const t = (k) => `<span data-t="${k}">${esc(COPY.en[k])}</span>`;
const short = (a) => `${a.slice(0, 6)}…${a.slice(-4)}`;
const val = (id, display) => `<span class="v" data-f="${id}" data-d="${display}">${esc(show(id, display))}</span>`;
function show(id, display) {
  const f = facts[id];
  if (!f) throw new Error(`no fact ${id}`);
  switch (display) {
    case 'raw': return f.v;
    case 'short': return short(f.v);
    case 'hhmm': return `${f.v.slice(11, 16)} UTC`;
    case 'run': return `${f.v.slice(0, 10)} ${f.v.slice(11, 16)} UTC`;
    default: throw new Error(display);
  }
}
const link = (hashId, ledgerId, label = 'ledger') =>
  `<a class="lg" href="${EXPLORER}${esc(facts[hashId].v)}" data-href-f="${hashId}" target="_blank" rel="noopener">${t(label)} ${val(ledgerId, 'raw')}<i aria-hidden="true">↗</i></a>`;
const addr = (id) => `<code class="ad" title="${esc(facts[id].v)}">${val(id, 'short')}</code>`;

const chip = { paid: 'chip_paid', returned: 'chip_returned', weather: 'chip_weather' };
const why = { paid: 'why_paid', returned: 'why_returned', weather: 'why_weather' };

const phoneRows = grants.map((g) => `
        <li class="gr gr-${g.state}">
          <div class="gr-top"><span class="gr-amt">${val(`${g.id}Amount`, 'raw')}<small>RLUSD</small></span><span class="chip chip-${g.state}">${t(chip[g.state])}</span></div>
          <div class="gr-src">${t(`donor_${g.donor}`)} · ${t(g.state === 'weather' ? 'rule_weather' : 'rule_base')}</div>
          <div class="gr-bot"><span class="why">${t(why[g.state])}</span>${link(`${g.id}Hash`, `${g.id}Ledger`)}</div>
        </li>`).join('');

const s4Rows = grants.map((g) => `
            <li class="s4 s4-${g.state}">
              <span class="s4-amt">${val(`${g.id}Amount`, 'raw')} <small>RLUSD</small></span>
              <span class="s4-what">${g.state === 'paid' ? t('s4paid') : `${t('s4cancel')} ${t(`donor_${g.donor}`)}`}${g.state !== 'paid' ? ` <small>· ${t('returnDate')} ${val(`${g.id}ReturnDate`, 'hhmm')}</small>` : ''}</span>
              <span class="s4-res">${val(`${g.id}Result`, 'raw')}</span>
              ${link(`${g.id}Hash`, `${g.id}Ledger`)}
            </li>`).join('');

const DATA = { facts, explorer: EXPLORER, testnet: TESTNET_WSS, source: RUN_REL, grants: grants.map(({ id, state, donor, rule, base }) => ({ id, state, donor, rule, base })), weatherReason, omitted };

const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(COPY.en.title)}</title>
<style>
:root{--page:#f2f7fc;--surface:#fff;--text:#0a1728;--muted:#354c62;--line:#123757;--line-soft:#a5bbce;--weak:#edf6fe;--info:#d9eafa;--open:#a9d0ed;--band:#082a4d;--band-alt:#143f62;--on-band:#fff;--link:#064793;--focus:#0766b8;--rust:#8d340d;--paid:#0b5e3b;--paid-bg:#dff3e8;--rust-bg:#fbe9e1;--radius:.6rem;
font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","Hiragino Sans","Hiragino Kaku Gothic ProN","Noto Sans JP","Yu Gothic",Meiryo,sans-serif;font-size:16px;color:var(--text);background:var(--page);font-synthesis:none}
*{box-sizing:border-box}body,h1,h2,h3,p,ul,ol{margin:0}ul,ol{padding:0;list-style:none}
body{min-height:100vh;display:flex;flex-direction:column}
a{color:var(--link);text-underline-offset:.13em}
a:focus-visible,button:focus-visible,textarea:focus-visible{outline:3px solid var(--focus);outline-offset:2px}
code,.mono{font-family:ui-monospace,"SF Mono",Menlo,Consolas,monospace}
.mast{display:grid;grid-template-columns:auto 1fr auto auto;align-items:center;gap:1.1rem;padding:.35rem 1.25rem;background:var(--band);color:var(--on-band)}
.brand{font-weight:850;font-size:1.9rem;letter-spacing:-.045em;line-height:1}
.ctx{font-weight:690;font-size:1.05rem;letter-spacing:-.01em;padding-left:1.1rem;border-left:1px solid #5c7894}
.lang{display:inline-flex;border:1px solid #5c7894;border-radius:.43rem}
.lang button{border:0;padding:.32rem .8rem;background:var(--band);color:var(--on-band);font:inherit;font-weight:650;font-size:.9rem;cursor:pointer}
.lang button+button{border-left:1px solid #5c7894}
.lang button:first-child{border-radius:.36rem 0 0 .36rem}
.lang button:last-child{border-radius:0 .36rem .36rem 0}
.lang button:focus-visible{position:relative;outline-color:#fff}
.lang button[aria-pressed="true"]{background:var(--surface);color:var(--text);font-weight:790}
.paper{color:var(--on-band);font-weight:700;font-size:.9rem;white-space:nowrap}
.paper:focus-visible{outline-color:#fff}
.hero{padding:.7rem 1.25rem .55rem;text-align:center}
.hero h1{font-size:2.15rem;line-height:1.08;font-weight:850;letter-spacing:-.035em}
.hero p{margin-top:.3rem;color:var(--muted);font-size:1.02rem;font-weight:560}
main{flex:1;display:grid;grid-template-columns:372px 1fr;gap:1.1rem;padding:0 1.25rem .4rem;align-items:start}
/* phone */
.phone{border:2.5px solid var(--line);border-radius:2.1rem;background:var(--band);padding:.55rem .5rem .7rem;box-shadow:0 .5rem 1.4rem #07294c30}
.phone-notch{width:6.2rem;height:.42rem;border-radius:1rem;background:#2d4f70;margin:.1rem auto .45rem}
.screen{background:var(--surface);border-radius:1.55rem;padding:.9rem .95rem .85rem;min-height:488px;display:flex;flex-direction:column}
.who{display:flex;align-items:center;justify-content:space-between;gap:.5rem;font-weight:760;color:var(--muted);font-size:.92rem}
.who .ad{font-size:.82rem;font-weight:600}
.big{margin:.45rem 0 .1rem;display:flex;align-items:baseline;gap:.45rem}
.big .v{font-size:5.4rem;font-weight:880;letter-spacing:-.06em;line-height:.9;color:var(--paid)}
.big-lab{font-weight:780;font-size:1.05rem;color:var(--paid);line-height:1.1}
.sec{margin:.75rem 0 .35rem;font-size:.8rem;font-weight:780;letter-spacing:.04em;text-transform:uppercase;color:var(--muted)}
.gr{border:1.5px solid var(--line-soft);border-radius:.7rem;padding:.48rem .6rem .45rem;margin-bottom:.42rem}
.gr-paid{border-color:var(--paid);background:var(--paid-bg)}
.gr-top{display:flex;justify-content:space-between;align-items:center;gap:.5rem}
.gr-amt{font-size:1.55rem;font-weight:850;letter-spacing:-.03em}
.gr-amt small{font-size:.75rem;font-weight:700;margin-left:.22rem;color:var(--muted)}
.gr-returned .gr-amt,.gr-weather .gr-amt{color:#5a6f82}
.gr-src{font-size:.86rem;font-weight:650;color:var(--muted);margin-top:.05rem}
.gr-bot{display:flex;justify-content:space-between;align-items:center;gap:.5rem;margin-top:.15rem;font-size:.8rem}
.why{color:var(--muted)}
.chip{display:inline-block;border-radius:2rem;padding:.17rem .6rem;font-size:.78rem;font-weight:800;white-space:nowrap}
.chip-paid{background:var(--paid);color:#fff}
.chip-returned{background:var(--rust);color:#fff}
.chip-weather{background:var(--rust-bg);color:var(--rust);border:1.5px solid var(--rust)}
.back{margin-top:auto;padding-top:.5rem;border-top:1px dashed var(--line-soft);display:flex;align-items:baseline;gap:.4rem;font-size:.9rem;color:var(--muted);font-weight:650}
.back .v{font-size:1.35rem;font-weight:850;color:var(--rust)}
.lg{white-space:nowrap;font-weight:650;font-size:.82rem}
.lg .v{font-family:ui-monospace,"SF Mono",Menlo,monospace;font-weight:700}
.lg i{font-style:normal;margin-left:.15rem}
.ad{font-size:.8rem;background:var(--weak);border:1px solid var(--line-soft);border-radius:.3rem;padding:.02rem .3rem}
/* timeline */
.path{background:var(--surface);border:1.5px solid var(--line);border-radius:var(--radius);overflow:hidden}
.path h2{background:var(--band);color:var(--on-band);font-size:1.05rem;font-weight:780;padding:.38rem .9rem;letter-spacing:-.01em}
.steps{counter-reset:s;padding:.25rem .9rem .3rem}
.step{display:grid;grid-template-columns:2.2rem 1fr;gap:.7rem;padding:.48rem 0;position:relative}
.step+.step{border-top:1px solid #dbe6f0}
.num{counter-increment:s;width:2.1rem;height:2.1rem;border-radius:50%;background:var(--band);color:#fff;display:grid;place-items:center;font-weight:850;font-size:1.05rem}
.num::before{content:counter(s)}
.st-head{display:flex;align-items:center;gap:.55rem;flex-wrap:wrap}
.st-head h3{font-size:1.12rem;font-weight:820;letter-spacing:-.015em}
.role{font-size:.74rem;font-weight:780;border-radius:.3rem;padding:.1rem .45rem;background:var(--info);border:1px solid var(--line-soft);color:var(--line)}
.step p{font-size:.88rem;color:var(--muted);margin-top:.12rem;line-height:1.35}
.meta{display:flex;flex-wrap:wrap;align-items:center;gap:.35rem .9rem;margin-top:.25rem;font-size:.8rem;color:var(--muted)}
.meta b{font-weight:700;color:var(--text)}
.res{font-family:ui-monospace,"SF Mono",Menlo,monospace;font-weight:750;font-size:.78rem;color:var(--paid)}
.s4list{margin-top:.25rem;display:grid;gap:.22rem}
.s4{display:grid;grid-template-columns:5.6rem 1fr auto auto;align-items:center;gap:.7rem;font-size:.84rem;padding:.2rem .5rem;border-radius:.4rem;background:var(--weak)}
.s4-paid{background:var(--paid-bg)}
.s4-amt{font-weight:850;font-size:1.02rem}
.s4-amt small{font-size:.7rem;color:var(--muted)}
.s4-what small{color:var(--muted)}
.s4-res{font-family:ui-monospace,"SF Mono",Menlo,monospace;font-size:.74rem;font-weight:700;color:var(--paid)}
/* check box */
.check{margin-top:.6rem;background:var(--surface);border:1.5px solid var(--line);border-radius:var(--radius);padding:.5rem .8rem .55rem;display:grid;grid-template-columns:1fr auto;gap:.3rem .8rem;align-items:center}
.check h2{font-size:1rem;font-weight:800}
.check p{font-size:.8rem;color:var(--muted)}
.check textarea{grid-column:1/2;width:100%;height:4.75rem;resize:none;font-family:ui-monospace,"SF Mono",Menlo,monospace;font-size:.68rem;line-height:1.25;border:1px solid var(--line-soft);border-radius:.35rem;padding:.25rem .4rem;color:var(--text);background:var(--weak);word-break:break-all}
.check button{grid-column:2/3;border:1px solid var(--line);border-radius:.44rem;background:linear-gradient(var(--band-alt),var(--band));color:#fff;font:inherit;font-weight:790;padding:.45rem 1.1rem;cursor:pointer}
.out{grid-column:1/3;display:flex;flex-wrap:wrap;align-items:center;gap:.3rem .8rem;font-size:.82rem;min-height:1.3rem}
.out code{font-size:.74rem;word-break:break-all}
.ok{color:var(--paid);font-weight:800}.ng{color:var(--rust);font-weight:800}
.ck-head{display:flex;align-items:baseline;gap:.7rem;flex-wrap:wrap}
.livebtn{border:1px solid var(--line);border-radius:.35rem;background:var(--surface);color:var(--line);font:inherit;font-size:.76rem;font-weight:760;line-height:1.2;padding:.08rem .5rem;cursor:pointer}
.livebtn[hidden]{display:none}
.live{font-size:.74rem;font-weight:720;white-space:nowrap}.live:empty{display:none}
.scan{grid-column:1/3;padding:.16rem .55rem;border:1.5px solid var(--rust);background:var(--rust-bg);border-radius:.4rem;font-size:.77rem;font-weight:650;line-height:1.24}
.scan[hidden]{display:none}
.check.scanned{margin-top:.35rem}
.check.scanned textarea{height:2.3rem}
footer{padding:.25rem 1.25rem .5rem;font-size:.78rem;color:var(--muted);line-height:1.4}
footer ul{display:flex;flex-wrap:wrap;gap:.05rem 1.1rem}
footer li::before{content:"* ";}
@media (max-width:760px){.mast{grid-template-columns:1fr auto;gap:.35rem .8rem;padding:.5rem .9rem}.brand{font-size:1.5rem}.lang{grid-column:2;grid-row:1}.ctx{grid-column:1/-1;grid-row:2;padding-left:0;border-left:0;font-size:.9rem}.hero{padding:.6rem .9rem .5rem}.hero h1{font-size:1.5rem}.hero p{font-size:.92rem}main{grid-template-columns:1fr;padding:0 .8rem .4rem}.screen{min-height:0}.s4{grid-template-columns:4.6rem 1fr}.check{grid-template-columns:1fr}.check textarea,.check button,.out,.scan{grid-column:1/-1}.paper{grid-column:1/-1;grid-row:3}.live{white-space:normal}footer{padding:.4rem .9rem .8rem}}
</style>
</head>
<body>
<header class="mast">
  <div class="brand">ReliefWindow</div>
  <div class="ctx">${t('context')}</div>
  <a class="paper" href="../paper-claim/">${t('paper')} ↗</a>
  <div class="lang" role="group" aria-label="Language"><button type="button" data-lang="en" aria-pressed="true">EN</button><button type="button" data-lang="ja" aria-pressed="false">日本語</button></div>
</header>
<section class="hero" aria-labelledby="hero-title">
  <h1 id="hero-title">${t('hero')}</h1>
  <p>${t('sub')}</p>
</section>
<main>
  <section class="phone" aria-label="Resident view">
    <div class="phone-notch"></div>
    <div class="screen">
      <div class="who">${t('phoneWho')} ${addr('resident')}</div>
      <div class="big">${val('received', 'raw')}<span class="big-lab">${t('received')}</span></div>
      <div class="sec">${t('grants')}</div>
      <ul>${phoneRows}
      </ul>
      <div class="back">${val('backToDonors', 'raw')} ${t('backLabel')}</div>
    </div>
  </section>
  <div class="right">
    <section class="path">
      <h2>${t('helperPath')}</h2>
      <ol class="steps">
        <li class="step"><span class="num"></span><div>
          <div class="st-head"><h3>${t('s1t')}</h3><span class="role">${t('s1who')}</span></div>
          <p>${t('s1b')}</p>
          <div class="meta">${link('ticketHash', 'ticketLedger', 's1link')}<span class="res">${val('ticketResult', 'raw')}</span></div>
        </div></li>
        <li class="step"><span class="num"></span><div>
          <div class="st-head"><h3>${t('s2t')}</h3><span class="role">${t('s2who')}</span><button type="button" class="livebtn" id="livebtn">${t('liveBtn')}</button><span class="live" id="live" aria-live="polite"></span></div>
          <p>${t('s2b')}</p>
          <div class="meta">${link('claimHash', 'claimLedger')}<span class="res">${val('claimResult', 'raw')}</span><span>${t('s2sender')}: ${t('phoneWho')} ${addr('claimSender')}</span></div>
        </div></li>
        <li class="step"><span class="num"></span><div>
          <div class="st-head"><h3>${t('s3t')}</h3><span class="role">${t('s3who')}</span></div>
          <p>${t('s3b')}</p>
          <div class="meta">${link('payHash', 'payLedger')}<span class="res">${val('payResult', 'raw')}</span><span>${t('s3pressed')} ${addr('paySubmitter')}</span><span>${t('s3owner')} ${t(`donor_${payGrant.donor}`)} ${addr('payOwner')}</span><span>${t('s3locked')} ${link(`${payGrant.id}CreateHash`, `${payGrant.id}CreateLedger`)}</span></div>
        </div></li>
        <li class="step"><span class="num"></span><div>
          <div class="st-head"><h3>${t('s4t')}</h3><span class="role">${t('s4as')} ${val('snapshotLedger', 'raw')}</span></div>
          <ul class="s4list">${s4Rows}
          </ul>
        </div></li>
      </ol>
    </section>
    <section class="check" id="check">
      <div class="ck-head"><h2>${t('checkT')}</h2><p>${t('checkB')}</p></div>
      <p class="scan" id="scan" hidden>${t('scan0')}<span id="scanused">${t('scanA')} ${val('claimLedger', 'raw')}${t('scanB')}</span><br>${t('scanC')}</p>
      <textarea id="hex" spellcheck="false" aria-label="Signed claim hex">${esc(facts.signedClaim.v)}</textarea>
      <button type="button" id="ckbtn">${t('checkBtn')}</button>
      <div class="out" id="out" aria-live="polite"></div>
    </section>
  </div>
</main>
<footer>
  <ul>
    <li>${t('note1')}</li>
    <li>${t('note2')}</li>
    <li>${t('note3')}</li>
    <li>${t('note4')} ${val('startedAt', 'run')}.</li>
  </ul>
</footer>
<script type="application/json" id="rw-data">${JSON.stringify(DATA).replace(/</g, '\\u003c')}</script>
<script type="application/json" id="rw-copy">${JSON.stringify(COPY).replace(/</g, '\\u003c')}</script>
<script>
(function () {
  var COPY = JSON.parse(document.getElementById('rw-copy').textContent);
  var DATA = JSON.parse(document.getElementById('rw-data').textContent);
  var lang = 'en';
  try { lang = new URLSearchParams(location.search).get('lang') === 'ja' ? 'ja' : 'en'; } catch (e) {}
  function apply(l) {
    lang = l;
    document.documentElement.lang = l;
    document.querySelectorAll('[data-t]').forEach(function (el) { el.textContent = COPY[l][el.getAttribute('data-t')]; });
    document.querySelectorAll('.lang button').forEach(function (b) { b.setAttribute('aria-pressed', String(b.getAttribute('data-lang') === l)); });
    document.title = COPY[l].title;
    if (lastResult) render(lastResult);
    if (liveState) renderLive();
  }
  document.querySelectorAll('.lang button').forEach(function (b) {
    b.addEventListener('click', function () {
      apply(b.getAttribute('data-lang'));
      try { var u = new URL(location.href); if (lang === 'ja') u.searchParams.set('lang', 'ja'); else u.searchParams.delete('lang'); history.replaceState(null, '', u); } catch (e) {}
    });
  });
  // Check a carried claim: XRPL transaction ID = first 32 bytes of SHA-512("TXN\\0" + signed bytes).
  var expected = DATA.facts.recordedClaimHash.v;
  var lastResult = null;
  function render(r) {
    var out = document.getElementById('out');
    var c = COPY[lang];
    out.textContent = '';
    var s = document.createElement('span');
    s.className = r.match ? 'ok' : 'ng';
    s.textContent = (r.match ? '✓ ' : '✗ ') + (r.bad ? c.checkBad : r.match ? c.checkMatch : c.checkNo);
    out.appendChild(s);
    if (r.hash) { var code = document.createElement('code'); code.textContent = r.hash; out.appendChild(code); }
    // The banner names the used claim's ledger only when the scanned bytes are that claim.
    document.getElementById('scanused').hidden = !r.match;
    if (r.match) { var a = document.createElement('a'); a.href = DATA.explorer + expected; a.target = '_blank'; a.rel = 'noopener'; a.textContent = c.checkOpen + ' ↗'; out.appendChild(a); }
  }
  function check() {
    var hex = document.getElementById('hex').value.replace(/\\s+/g, '').toUpperCase();
    if (!hex || hex.length % 2 || /[^0-9A-F]/.test(hex)) { lastResult = { match: false, bad: true }; render(lastResult); return Promise.resolve(); }
    var bytes = new Uint8Array(4 + hex.length / 2);
    bytes.set([0x54, 0x58, 0x4e, 0x00], 0);
    for (var i = 0; i < hex.length; i += 2) bytes[4 + i / 2] = parseInt(hex.substr(i, 2), 16);
    if (!(window.crypto && crypto.subtle)) { lastResult = { match: false, bad: false }; render(lastResult); return Promise.resolve(); }
    return crypto.subtle.digest('SHA-512', bytes).then(function (buf) {
      var h = Array.prototype.map.call(new Uint8Array(buf).slice(0, 32), function (b) { return ('0' + b.toString(16)).slice(-2); }).join('').toUpperCase();
      lastResult = { match: h === expected, bad: false, hash: h };
      render(lastResult);
    });
  }
  document.getElementById('ckbtn').addEventListener('click', check);
  document.getElementById('hex').addEventListener('input', function () { lastResult = null; document.getElementById('out').textContent = ''; });
  // Opened from the paper sheet's QR: #claim=<signed claim hex>. Whatever follows is checked as is.
  function fromHash() {
    var h = location.hash || '';
    if (h.indexOf('#claim=') !== 0) return false;
    var v = h.slice(7);
    try { v = decodeURIComponent(v); } catch (e) {}
    document.getElementById('hex').value = v;
    document.getElementById('scan').hidden = false;
    document.getElementById('check').classList.add('scanned');
    lastResult = null;
    return true;
  }
  window.addEventListener('hashchange', function () { if (fromHash()) check(); });
  // Read the claim transaction live from XRPL Testnet (read only: the tx command sends nothing to the ledger).
  var liveState = null;
  function renderLive() {
    var el = document.getElementById('live');
    var c = COPY[lang];
    var s = liveState;
    el.className = 'live';
    if (s.s === 'wait') { el.textContent = c.liveWait; return; }
    if (s.s === 'fail') { el.className = 'live ng'; el.textContent = '✗ ' + c.liveFail; return; }
    if (s.s === 'nf') { el.className = 'live ng'; el.textContent = '✗ ' + c.liveNotFound; return; }
    var good = s.validated && String(s.ledger) === DATA.facts.claimLedger.v && s.result === DATA.facts.claimResult.v && s.hash === expected;
    el.className = 'live ' + (good ? 'ok' : 'ng');
    el.textContent = (good ? '✓ ' : '✗ ') + c.liveNow + ' ' + (s.validated ? c.liveValidated : c.liveNotValidated) + ' · ' + c.liveLedger + ' ' + s.ledger + ' · ' + s.result;
  }
  function live() {
    var btn = document.getElementById('livebtn');
    var done = false;
    var ws;
    var out = document.getElementById('live');
    out.tabIndex = -1;
    btn.hidden = true;
    liveState = { s: 'wait' }; renderLive();
    out.focus();
    function finish(st) {
      if (done) return;
      done = true; clearTimeout(timer);
      liveState = st; renderLive();
      try { ws && ws.close(); } catch (e) {}
    }
    var timer = setTimeout(function () { finish({ s: 'fail' }); }, 10000);
    try { ws = new WebSocket(DATA.testnet); } catch (e) { finish({ s: 'fail' }); return; }
    ws.onopen = function () { ws.send(JSON.stringify({ id: 1, command: 'tx', transaction: expected })); };
    ws.onmessage = function (ev) {
      var m = null;
      try { m = JSON.parse(ev.data); } catch (e) {}
      if (!m || m.status !== 'success' || !m.result) { finish({ s: m && m.error === 'txnNotFound' ? 'nf' : 'fail' }); return; }
      var r = m.result;
      finish({ s: 'ok', validated: r.validated === true, ledger: r.ledger_index, result: r.meta && r.meta.TransactionResult, hash: String(r.hash || '').toUpperCase() });
    };
    ws.onerror = function () { finish({ s: 'fail' }); };
    ws.onclose = function () { finish({ s: 'fail' }); };
  }
  document.getElementById('livebtn').addEventListener('click', live);
  apply(lang);
  fromHash();
  check();
})();
</script>
</body>
</html>
`;

if (BANNED.test(html)) fail('forbidden word in html');
fs.mkdirSync(path.dirname(path.join(ROOT, OUT_REL)), { recursive: true });
fs.writeFileSync(path.join(ROOT, OUT_REL), html);
console.log(`wrote ${OUT_REL} (${html.length} bytes) from ${RUN_REL}`);
console.log(`facts: ${Object.keys(facts).length}; grants for ${short(resident)}: ${grants.map((g) => `${g.rule} ${facts[`${g.id}Amount`].v} ${g.state} @${facts[`${g.id}Ledger`].v}`).join(', ')}`);
console.log(`received ${facts.received.v} RLUSD; back to donors ${facts.backToDonors.v} RLUSD; omitted: ${omitted.length ? omitted.join('; ') : 'none'}`);
