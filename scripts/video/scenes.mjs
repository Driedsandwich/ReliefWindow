import { setTimeout as sleep } from 'node:timers/promises';
import { rippleTimeToISOTime } from 'xrpl';
import { ledgerHead } from '../../src/ledger.ts';
import { redact, terminal, updateTerminal } from './capture.mjs';

const testnet = /^https:\/\/testnet\.xrpl\.org\/transactions\/[0-9a-f]{64}$/i;
const row = (name) => `[data-case="${name}"]`;
const scene = (seconds, caption, voice = '') => ({ seconds, caption, voice });
const requireProof = (condition, message) => {
  if (!condition) throw new Error(message);
};
const findLine = (output, test) => output.split('\n').find(test);
const matched = (transaction, result, validated = true) =>
  transaction?.result === result && transaction.validated === validated &&
  (validated ? Number.isInteger(transaction.ledgerIndex) : transaction.ledgerIndex == null);

export const order = [
  'hook', 'orientation', 'sources', 'closed', 'credential', 'press', 'pay', 'grant',
  'redirect-try', 'redirect', 'repeat', 'gov', 'prefecture', 'ngo', 'offline',
  'expiry', 'keeper', 'verify', 'tamper', 'docker', 'closing', 'failure',
];
export const short = [
  { id: 'hook', seconds: 8 },
  { id: 'press', seconds: 7, voice: 'The operator presses Pay on the Testnet fixture.' },
  { id: 'pay', seconds: 9 },
  { id: 'redirect-try', seconds: 6, voice: 'Now try adding a different recipient.' },
  { id: 'redirect', seconds: 10 },
  { id: 'expiry', seconds: 9, offset: 9, voice: 'Watch the validated clock pass the return date.' },
  { id: 'keeper', seconds: 11 },
];

export async function openDashboard(take, api) {
  requireProof(api.origin, 'The dashboard API did not start.');
  const { page } = take;
  const state = page.waitForResponse((response) =>
    new URL(response.url()).pathname === '/state', { timeout: 22000 })
    .then((response) => response.ok() ? response.json() : undefined)
    .catch(() => undefined);
  await page.goto(api.origin + '/?lang=en', { waitUntil: 'domcontentloaded', timeout: 14000 });
  const data = await state;
  requireProof(data, 'The dashboard state request did not return verified data.');
  await page.locator('.map-cell').first().waitFor({ timeout: 6000 });
  await page.locator(row('duplicate-claim')).waitFor({ timeout: 6000 });
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  return data;
}

async function panel(take, selector, heading, lines = []) {
  const metrics = await take.page.evaluate(({ selector, heading, lines }) => {
    window.restoreFilmPanel?.();
    document.querySelector('#film-panel-style')?.remove();
    document.querySelector('#film-panel-backdrop')?.remove();
    const target = document.querySelector(selector);
    if (!target) throw new Error(`Missing dashboard panel ${selector}.`);
    window.scrollTo(0, 0);
    const changed = new Map();
    const set = (element, styles) => {
      if (!changed.has(element)) changed.set(element, element.getAttribute('style'));
      Object.assign(element.style, styles);
    };
    window.restoreFilmPanel = () => {
      for (const [element, old] of changed) {
        if (old === null) element.removeAttribute('style');
        else element.setAttribute('style', old);
      }
    };
    const backdrop = document.createElement('div');
    backdrop.id = 'film-panel-backdrop';
    document.documentElement.append(backdrop);
    const style = document.createElement('style');
    style.id = 'film-panel-style';
    style.textContent = `
      #film-panel-backdrop{position:fixed;inset:0;z-index:5;pointer-events:none;
        background:radial-gradient(ellipse at top right,#163850,#0a1d2c 57%,#071521);
        color:#edf8ff;font-family:system-ui,sans-serif}
      #film-panel-backdrop header{display:flex;justify-content:space-between;padding:54px 115px 0;
        color:#a2d7f8;font-size:41px;font-weight:720}
      #film-panel-backdrop h2{font-size:61px;line-height:1.1;margin:17px 115px 0;letter-spacing:-1.3px}
      #film-panel-backdrop pre{position:absolute;bottom:181px;left:115px;right:115px;margin:0;
        padding:23px 32px;background:#081620;border:2px solid #42637c;border-radius:15px;
        color:#edf8ff;font:500 40px/1.24 "DejaVu Sans Mono",monospace;white-space:pre-wrap}
      .evidence-card[data-film-panel] .without-scores{display:none}
      .donor-strip[data-film-panel]{grid-template-columns:1fr;gap:12px}
      .donor-strip[data-film-panel] .donor-choice{width:fit-content}
      .donor-strip[data-film-panel] .donor-totals div:first-child{border-inline-start:0}
      .donor-strip[data-film-panel] :is(h2,button,dt,small){font-size:23px}
      [data-film-panel] button[aria-busy="true"],[data-film-panel] button[aria-disabled="true"]{
        outline:3px solid #277ba7;outline-offset:2px}
      [data-film-pointer]{position:fixed;width:41px;height:41px;border:4px solid #ffe898;
        box-shadow:0 0 0 4px #152638;z-index:40;pointer-events:none;border-radius:50%;background:#14283d50}
    `;
    document.head.append(style);
    const header = document.createElement('header');
    header.textContent = 'ReliefWindow · XRPL Testnet';
    const title = document.createElement('h2');
    title.textContent = heading;
    backdrop.append(header, title);
    let proof;
    if (lines.length) {
      proof = document.createElement('pre');
      proof.textContent = lines.join('\n');
      backdrop.append(proof);
    }
    const oldRestore = window.restoreFilmPanel;
    window.restoreFilmPanel = () => {
      oldRestore();
      target.removeAttribute('data-film-panel');
    };
    target.setAttribute('data-film-panel', '');
    // Isolate the live element while keeping its React click handlers and styles.
    const width = selector === '.donor-strip' ? 790 : selector === '.pay-mechanism' ? 550 : 680;
    set(target, {
      position: 'fixed', top: '0px', left: '0px', width: width + 'px', maxWidth: 'none',
      margin: '0px', zIndex: '6', padding: '18px 24px', borderRadius: '11px',
      background: target.classList.contains('replayed') ? 'var(--info)' : 'var(--surface)',
      boxShadow: '0 12px 38px #0009', transformOrigin: 'top left',
    });

    const text = new Set();
    const walker = document.createTreeWalker(target, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const node = walker.currentNode;
      const parent = node.parentElement;
      if (node.textContent.trim() && !parent.closest('.sr-only') && parent.getClientRects().length) text.add(parent);
    }
    const sizes = [...text].map((element) => [element, parseFloat(getComputedStyle(element).fontSize)]);
    for (const [element, size] of sizes) {
      if (size < 20) set(element, { fontSize: '20px' });
    }
    const top = 209;
    const bottom = proof ? proof.getBoundingClientRect().top - 25 : 891;
    const scale = Math.min(1650 / width, (bottom - top) / target.offsetHeight, 2.8);
    const left = (1920 - width * scale) / 2;
    const y = top + (bottom - top - target.offsetHeight * scale) / 2;
    set(target, { transform: `translate(${left}px,${y}px) scale(${scale})` });
    return {
      minimum: Math.min(...sizes.map(([element]) => parseFloat(getComputedStyle(element).fontSize))) * scale,
      left, right: left + width * scale, top: y, bottom: y + target.offsetHeight * scale,
    };
  }, { selector, heading: redact(heading), lines: lines.map(redact) });
  requireProof(metrics.minimum >= 28 && metrics.left >= 0 && metrics.right <= 1920 &&
    metrics.top >= 190 && metrics.bottom <= 900, `Panel fit failed for ${selector} (${JSON.stringify(metrics)}).`);
  return metrics.minimum.toFixed(1);
}

export async function titleShots(film, take, dashboard) {
  const headline = await dashboard.page.locator('.hero h1').innerText();
  await terminal(take, headline, { headline: true });
  await film.shot(take, 'hook', scene(10, 'Who gets paid is fixed before Pay.',
    'This is Relief Window. The operator can trigger a payout, and the escrow already names who receives it.'));
  film.note(`Map panel: minimum ${await panel(dashboard, '.map-band', 'Kyojima, Tokyo')} px.`);
  await film.shot(dashboard, 'orientation', scene(5, 'Four demo blocks in Kyojima, Tokyo',
    'The demo covers four blocks in Kyojima, Tokyo.'));
  return headline;
}

export async function eligibilityScenes(film, run, take, notes, report, attacks, state) {
  const { page } = take;
  const duplicate = attacks.find(({ attack }) => attack === 'duplicate claim');
  const approval = report.approvals?.find(({ cellId }) => cellId === state.blocks.find(({ opened }) => opened)?.cellId);
  const approved = report.transactions.find(({ hash }) => hash === approval?.tx);
  requireProof(approval?.signers.length === 2 && matched(approved, 'tesSUCCESS'), 'No validated two-source approval for the selected block.');
  await page.locator('.evidence-signers a').nth(1).waitFor({ timeout: 5000 });
  run.note(`Sources panel: minimum ${await panel(take, '.evidence-card', 'Two of three sources approve the block',
    [`DepositPreauth · tesSUCCESS · validated ledger ${approved.ledgerIndex}`])} px.`);
  await film.shot(take, 'sources', scene(17, 'Tokyo’s estimated shaking barely changes\nacross 300 m. Buildings vary by block.',
    'Tokyo’s estimated shaking barely changes across three hundred meters. Buildings vary by block. We score PLATEAU’s building footprint without a fire-resistance rating. Resident reports are synthetic. Two of three source keys must sign to open a block.'));

  await page.evaluate(() => window.restoreFilmPanel?.());
  const closed = state.evidenceCards.find(({ reason }) => reason === 'single-source');
  const single = attacks.find(({ attack }) => attack === 'single source approval')?.transaction;
  requireProof(closed?.approvalAttempt?.source === 'SHAKE' && matched(single, 'tefBAD_QUORUM', false),
    'No closed block with a submission-only shaking-source approval rejection.');
  await page.locator(`.map-cell[data-cell="${closed.cellId}"]`).click({ timeout: 5000 });
  await page.locator('.why-closed').waitFor({ timeout: 5000 });
  run.note(`Closed block panel: minimum ${await panel(take, '.why-closed', 'A block stays closed', [
    `Mesh code ${closed.cellId} · ${single.result}`,
    'The server rejected it at submission. It never entered a ledger.',
  ])} px.`);
  await film.shot(take, 'closed', scene(13,
    `Score ${Math.floor(closed.scoreBps / 100)}, cutoff ${closed.cutoffBps / 100}\nOnly the shaking source signed.`,
    `Score ${Math.floor(closed.scoreBps / 100)}, cutoff ${closed.cutoffBps / 100}, only the shaking source signed. The server rejected it at submission. It never entered a ledger.`));

  const claim = report.transactions.find(({ hash }) => hash === duplicate?.details?.firstClaim);
  const issued = report.transactions.find(({ label, type }) =>
    type === 'CredentialCreate' && label.endsWith(` to ${claim?.account}`));
  const accepted = report.transactions.find(({ type, account }) => type === 'CredentialAccept' && account === claim?.account);
  const outside = attacks.find(({ attack }) => attack === 'ineligible claimant')?.transaction;
  requireProof([issued, accepted, claim].every((tx) => matched(tx, 'tesSUCCESS')) && matched(outside, 'tecNO_PERMISSION'),
    'The issued credential, first claim, or closed-block refusal could not be verified.');
  await terminal(notes, 'Residence Credential → eligible claim', { lines: [
    `CredentialCreate   tesSUCCESS          ledger ${issued.ledgerIndex}`,
    `CredentialAccept   tesSUCCESS          ledger ${accepted.ledgerIndex}`,
    `ClaimGate payment  tesSUCCESS          ledger ${claim.ledgerIndex}`,
    '',
    `Closed-block claim tecNO_PERMISSION    ledger ${outside.ledgerIndex}`,
  ] });
  await film.shot(notes, 'credential', scene(16, 'The eligible resident accepts a Credential\nand submits a claim to ClaimGate.',
    'The issuer creates a residence credential and the resident accepts it before claiming. The closed block’s claim was refused on a validated ledger.'));

  const deletion = report.transactions.find(({ hash }) => hash === duplicate.details.credentialDelete?.hash);
  requireProof(deletion?.type === 'CredentialDelete' && matched(deletion, 'tesSUCCESS') &&
    matched(duplicate.transaction, 'tecBAD_CREDENTIALS') && deletion.ledgerIndex <= duplicate.transaction.ledgerIndex,
  'No validated issuer deletion and second-claim refusal were found.');
  await terminal(notes, 'After the first claim', { lines: [
    `Issuer: CredentialDelete → tesSUCCESS`,
    `Validated ledger ${deletion.ledgerIndex}`,
    '',
    `Second claim → ${duplicate.transaction.result}`,
    `Validated ledger ${duplicate.transaction.ledgerIndex}`,
  ] });
  await film.shot(notes, 'repeat', scene(15, 'The issuer deletes the used Credential.\nThe ledger refuses the second claim.',
    'Watch the order of events. The issuer retires the credential after the first claim. The second claim reaches a validated ledger and fails the credential check.'));
  run.note(`Repeat claim: CredentialDelete tesSUCCESS ledger ${deletion.ledgerIndex}; tecBAD_CREDENTIALS ledger ${duplicate.transaction.ledgerIndex}.`);
  return { claim, claimHash: claim.hash };
}

const names = { gov: 'Government', prefecture: 'Prefecture', ngo: 'NGO' };
const donorVoices = {
  gov: 'The government tab shows its own grant. The memo ties this escrow to the donor rule and the resident’s claim.',
  prefecture: 'The prefecture creates its own escrow for the same claim. Its amount comes from the prefecture’s rule.',
  ngo: 'The NGO holds the third base grant. Notice that it is still locked here. This is the grant we will return.',
};
const hashHint = (hash) => `${hash.slice(0, 12)}…${hash.slice(-8)}`;

export async function donorScenes(film, run, take, state, report, claimHash) {
  const grants = state.donors.map(({ role, escrows }) => {
    const matches = escrows.filter(({ claim, weatherPlanHash }) => claim === claimHash && !weatherPlanHash);
    requireProof(matches.length === 1, `Expected one base escrow from the ${names[role]} for the first claim.`);
    const [grant] = matches;
    const receipt = report.transactions.find(({ hash }) => hash === grant.hash);
    requireProof(matched(receipt, 'tesSUCCESS') && report.escrows.some(({ hash }) => hash === grant.hash),
      `Missing report proof for the ${names[role]} escrow.`);
    return { role, grant, receipt };
  });
  requireProof(grants.length === 3 && grants.find(({ role }) => role === 'ngo')?.grant.state === 'stillLocked' &&
    grants.find(({ role }) => role === 'ngo').grant.hash === report.leftExpiring?.hash,
  'The NGO tab did not show the intended grant with funds still locked.');
  // These fields come from the same run's verifier, which decodes and checks the on-ledger memos.
  for (const { role, grant, receipt } of grants) {
    const button = take.page.locator('.donor-strip').getByRole('button', { name: names[role], exact: true });
    await take.page.evaluate(() => { window.restoreFilmPanel?.(); document.querySelector('#film-panel-backdrop')?.remove(); });
    await button.click();
    await button.waitFor({ state: 'visible' });
    requireProof(await button.getAttribute('aria-pressed') === 'true', `The ${names[role]} tab was not selected.`);
    const size = await panel(take, '.donor-strip', `${names[role]} · ${grant.amount} ${state.asset.name} base grant`, [
      `EscrowCreate · ledger ${receipt.ledgerIndex} · ${hashHint(grant.hash)}`,
      `donor_rule_id       ${grant.ruleId}`,
      `severity_tier       ${grant.tier}`,
      `evidence_card_hash  ${hashHint(grant.evidenceCardHash)}`,
      `claim_tx            ${hashHint(grant.claim)}`,
    ]);
    await film.shot(take, role, scene(11, `${names[role]} · one base escrow for this claim`, donorVoices[role]));
    run.note(`${names[role]} escrow ${grant.hash}: ${grant.amount} ${state.asset.name}, ledger ${receipt.ledgerIndex}, ${grant.state}; panel minimum ${size} px.`);
  }
}

async function clickReplay(film, take, id, selector, controls, cue) {
  const { page } = take;
  const target = page.locator(selector);
  let pending;
  await film.shot(take, id, cue, {
    hold: 5.2,
    action: async () => {
      pending = page.waitForResponse((response) => response.request().method() === 'POST' &&
        new URL(response.url()).pathname === `/attack/${controls}`, { timeout: 78000 })
        .then(async (response) => ({ status: response.status(), ...await response.json() }))
        .catch((error) => ({ error: error.message }));
      const box = await target.boundingBox();
      if (!box) throw new Error('The live replay control was not visible.');
      await page.evaluate(({ x, y, width, height }) => {
        const pointer = document.createElement('i');
        pointer.setAttribute('data-film-pointer', '');
        pointer.style.left = `${x + width / 2 - 20}px`;
        pointer.style.top = `${y + height / 2 - 20}px`;
        document.documentElement.append(pointer);
      }, box);
      try {
        await target.hover();
        await sleep(700);
        await target.click({ timeout: 5000 });
        await sleep(900);
      } finally {
        await page.locator('[data-film-pointer]').evaluate((pointer) => pointer.remove());
      }
    },
  });
  const result = await pending;
  requireProof(result.transaction, redact(`Dashboard ${controls} request: ${result.status ?? 'failed'} ${String(result.error).split('\n')[0]}`));
  const wording = await page.locator(`${row(controls)}.replayed h3`).innerText({ timeout: 6000 });
  requireProof(wording === result.check?.outcome?.en, `The ${controls} result did not match the dashboard label.`);
  return result;
}

export async function payoutScenes(film, run, take, notes, attacks, claim, asset) {
  const pay = await run.retry('dashboard Pay', async (attempt) => {
    const suffix = attempt === 1 ? '' : '-retry';
    const size = await panel(take, '.pay-mechanism', 'The operator presses Pay');
    run.note(`Pay panel: minimum ${size} px.`);
    const result = await clickReplay(film, take, 'press' + suffix, '.pay-button', 'operator-finish',
      scene(11, 'Pay releases the Testnet fixture\nto its preset recipient.', 'The operator presses Pay on a small XRP test escrow. The button only releases it. The recipient is already set.'));
    requireProof(matched(result.transaction, 'tesSUCCESS') && result.details?.resident, 'Pay did not validate with tesSUCCESS and a fixed recipient.');
    if (suffix) film.shots.set('press', film.shots.get('press' + suffix));
    return result;
  });
  run.note(`Dashboard Pay: ${pay.check.outcome.en}, ${pay.result}, validated ledger ${pay.transaction.ledgerIndex}.`);
  run.note(`Pay result panel: minimum ${await panel(take, row('operator-finish'), 'Pay result', [
    `Recipient ${pay.details.resident}`,
    `Validated balance ${pay.details.residentBefore} → ${pay.details.residentAfter} XRP drops`,
  ])} px.`);
  await film.shot(take, 'pay', scene(15, 'The fixed recipient receives the payout.',
    'The result is validated. The balance that goes up belongs to the preset recipient.'));

  const payEvidence = attacks.find(({ attack }) => attack === 'operator submits valid finish');
  const detail = payEvidence?.details;
  requireProof(matched(payEvidence?.transaction, 'tesSUCCESS') && detail?.resident === claim.account && detail.unit === asset,
    `No validated ${asset} grant payout to the first resident in the run report.`);
  await terminal(notes, 'Relief grant payout', { lines: [
    `Fixed resident     ${detail.resident}`,
    `EscrowFinish       tesSUCCESS · ledger ${payEvidence.transaction.ledgerIndex}`,
    `Resident balance   ${detail.residentBefore} → ${detail.residentAfter} ${detail.unit}`,
    `Operator balance   ${detail.operatorBefore} → ${detail.operatorAfter} ${detail.unit}`,
  ] });
  await film.shot(notes, 'grant', scene(15, `The rule-based grant paid ${detail.amount} ${detail.unit}\nto the fixed resident.`,
    'The full relief run shows the same control with a donor grant. Compare the resident’s token balance before and after the finish, and the operator’s balance alongside it.'));

  const redirect = await run.retry('dashboard redirect', async (attempt) => {
    const suffix = attempt === 1 ? '' : '-retry';
    const size = await panel(take, row('redirect-escrow'), 'Try replacing the recipient');
    run.note(`Redirect control panel: minimum ${size} px.`);
    const result = await clickReplay(film, take, 'redirect-try' + suffix, `${row('redirect-escrow')} button`, 'redirect-escrow',
      scene(9, 'The operator tries a different recipient.', 'Now try adding a different recipient to the escrow finish request.'));
    requireProof(matched(result.transaction, 'invalidTransaction', false), `Redirect returned ${result.result}; expected invalidTransaction at submission.`);
    if (suffix) film.shots.set('redirect-try', film.shots.get('redirect-try' + suffix));
    return result;
  });
  run.note(`Dashboard redirect: ${redirect.check.outcome.en}, ${redirect.result}, validated=false, ledger=none.`);
  run.note(`Redirect result panel: minimum ${await panel(take, row('redirect-escrow'), 'Redirect result')} px.`);
  await film.shot(take, 'redirect', scene(14, 'The server rejected it at submission.\nIt never entered a ledger.',
    'The finish request included an extra recipient field. The server rejected it at submission. It never entered a ledger.'));
}

export async function expiryScenes(film, run, take, api, grant, connect, asset) {
  const outage = await run.retry('API shutdown check', async () => {
    const observed = await run.outage(api);
    requireProof(observed?.endsWith('ECONNREFUSED'), 'The API health connection was not refused after shutdown.');
    return observed;
  });
  await terminal(take, 'Relief API stopped', { lines: [outage.replace(' → ', '\n→ ')] });
  await film.shot(take, 'offline', scene(9, 'The API is stopped before the return date.',
    'The health request now fails to connect. The website can stay offline for the rest of the return.'));

  await run.retry('live validated-ledger countdown', async (attempt) => {
    const { client } = await connect();
    try {
      let head = await ledgerHead(client);
      requireProof(head.time <= grant.cancelAfter, 'The initial validated ledger was already past the NGO return date.');
      const heading = 'NGO expiry · API offline';
      const deadline = rippleTimeToISOTime(grant.cancelAfter);
      const view = () => ({
        lines: [
          `Escrow locked:      ${grant.value} ${asset}`,
          `CancelAfter:        ${deadline}`,
          `Validated ledger:   ${head.index}`,
          `Validated close:    ${head.iso}`,
        ],
        status: head.time > grant.cancelAfter ? 'Past CancelAfter · return can proceed' :
          `${Math.max(0, grant.cancelAfter - head.time)} s to CancelAfter · waiting for a validated close`,
      });
      const until = Date.now() + 180000;
      while (head.time < grant.cancelAfter - 12 && Date.now() < until) {
        await sleep(1300);
        head = await ledgerHead(client);
      }
      requireProof(head.time <= grant.cancelAfter && head.time >= grant.cancelAfter - 12, 'Could not reach the final live countdown before expiry.');
      await terminal(take, heading, view());
      run.note(`Live expiry before: ledger ${head.index}; validated close ${head.iso}; CancelAfter ${deadline}.`);
      const id = attempt === 1 ? 'expiry' : 'expiry-retry';
      await film.shot(take, id, scene(18, 'Watch validated ledger time pass CancelAfter.',
        'The timer comes from validated Testnet closes. The escrow becomes returnable once a validated close passes the donor’s deadline.'), {
        action: async () => {
          const end = Date.now() + 39000;
          while (head.time <= grant.cancelAfter && Date.now() < end) {
            await sleep(1000);
            const next = await ledgerHead(client);
            if (next.index === head.index) continue;
            head = next;
            await updateTerminal(take, heading, view());
          }
          requireProof(head.time > grant.cancelAfter, 'Validated Testnet time did not pass the NGO return date.');
          await sleep(1800);
        },
      });
      if (attempt > 1) film.shots.set('expiry', film.shots.get(id));
      run.note(`Live expiry after: ledger ${head.index}; validated close ${head.iso}; CancelAfter ${deadline}.`);
    } finally {
      await client.disconnect();
    }
  });
}

export async function keeperScene(film, run, take, grant, evidence, connect, asset) {
  let submission;
  const receipt = await run.retry('fresh-wallet NGO return', async () => {
    // If validation lookup fails after a successful cancellation, retry the lookup for the same transaction.
    if (!submission) {
      const result = await run.launch(['run', 'keeper', '--', '--new-wallet'], run.keeperData).done;
      const creation = findLine(result.output, (line) => line.startsWith('EscrowCreate ') && line.includes(grant.hash));
      const explorer = creation?.split(' EscrowCancel ')[1];
      requireProof(result.code === 0 && testnet.test(explorer ?? ''), run.commandFailure(result, 'No successful keeper return of the NGO grant.'));
      const fresh = findLine(result.output, (line) => line.startsWith('Keeper submitter '))?.split(' ')[2];
      const paid = findLine(result.output, (line) => line.startsWith(`Submitted by ${fresh}; returned ${grant.value} ${asset} to donor ${evidence.addresses.ngo} `));
      const funded = findLine(result.output, (line) => line.startsWith('faucet independent keeper tesSUCCESS '));
      requireProof(fresh && paid && funded && !Object.values(evidence.addresses).includes(fresh),
        'Keeper output did not confirm a freshly funded wallet returning the same NGO grant.');
      submission = { explorer, hash: explorer.split('/').at(-1), fresh, prompt: result.prompt };
    }
    const { explorer, hash, fresh, prompt } = submission;
    const { client } = await connect();
    try {
      const { result: tx } = await client.request({ command: 'tx', transaction: hash, api_version: 2 });
      requireProof(tx.validated && tx.tx_json.TransactionType === 'EscrowCancel' && tx.tx_json.Account === fresh &&
        tx.tx_json.Owner === evidence.addresses.ngo && tx.tx_json.OfferSequence === grant.sequence &&
        tx.meta.TransactionResult === 'tesSUCCESS', 'The keeper receipt did not match the validated NGO cancellation.');
      run.note(`Keeper receipt: EscrowCancel tesSUCCESS, validated ledger ${tx.ledger_index}, ${explorer}`);
      return { prompt, fresh, ledgerIndex: tx.ledger_index };
    } finally {
      await client.disconnect();
    }
  });
  await terminal(take, 'A new wallet returns the NGO grant', { prompt: receipt.prompt, lines: [
    `New wallet  ${receipt.fresh}`,
    `NGO donor   ${evidence.addresses.ngo}`,
    `EscrowCancel  tesSUCCESS · ledger ${receipt.ledgerIndex}`,
    `Returned ${grant.value} ${asset} to the NGO · API offline`,
  ] });
  await film.shot(take, 'keeper', scene(16, `A new wallet returns ${grant.value} ${asset}\nto the NGO with the API offline.`,
    'A newly funded wallet submits the cancellation. The validated result sends the grant back to the NGO that created it.'));
}

export async function verifyScenes(film, run, take, edited) {
  const clean = await run.retry('public verification', async () => {
    const result = await run.launch(['run', 'verify'], run.keeperData).done;
    const line = findLine(result.output, (line) => line.startsWith('Verified at ledger '));
    requireProof(result.code === 0 && line, run.commandFailure(result, 'The public verifier did not pass.'));
    return { ...result, line };
  });
  const output = clean.output.split('\n');
  const table = output.findIndex((line) => line.startsWith('Donor '));
  await terminal(take, 'Public verification passes', { prompt: clean.prompt, lines: [
    ...clean.line.split(/ (?=Approved blocks|\d+ validated claims)/),
    '', ...output.slice(table, table + 4),
  ], status: 'exit 0' });
  await film.shot(take, 'verify', scene(15, 'npm run verify passes on the published evidence.',
    'Anyone can run this check. It rebuilds the ledger history and reports how much each donor paid, got back, or still has locked.'));

  const changed = await run.retry('changed signed reading verification', async () => {
    const result = await run.launch(['run', 'verify'], edited.data).done;
    const error = findLine(result.output, (line) => /Invalid (SHAKE|FRAGILITY|REPORTS) reading|signature/i.test(line));
    requireProof(result.code !== 0 && error, run.commandFailure(result, 'The verifier did not reject the changed reading signature.'));
    return { ...result, error };
  });
  await terminal(take, 'Change one signed reading', { prompt: changed.prompt,
    lines: [edited.change, changed.error], status: `exit ${changed.code}` });
  await film.shot(take, 'tamper', scene(15, 'Change one signed reading and verification fails.',
    'Here we change one reading in a copy of the evidence and run the same check. The original signature no longer matches that value.'));
}

export async function endScenes(film, take, headline) {
  await terminal(take, 'Run the demo with Docker Compose', { prompt: 'docker compose run --build demo' });
  await film.shot(take, 'docker', scene(9, 'Use this command from the repository checkout.',
    'From the repository checkout, this Compose command builds and starts the Testnet demo.'));
  await terminal(take, headline, { headline: true });
  await film.shot(take, 'closing', scene(9, 'The donor fixes the payout and the return date.',
    'The escrow fixes who gets paid. After the deadline, a fresh wallet can return the grant even with the site offline.'));
}

export async function failureScene(film, take, error) {
  await terminal(take, 'Testnet recording stopped', { lines: [
    String(error.message).split('\n')[0].slice(0, 260),
  ] });
  await film.shot(take, 'failure', scene(16, 'This step stopped the recording.',
    'Here is the result that stopped this recording.'));
}
