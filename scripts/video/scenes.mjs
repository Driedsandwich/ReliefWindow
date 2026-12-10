import { setTimeout as sleep } from 'node:timers/promises';
import { rippleTimeToISOTime } from 'xrpl';
import { ledgerHead, waitPast } from '../../src/ledger.ts';
import { highlight, redact, terminal } from './capture.mjs';

const row = (name) => `[data-case="${name}"]`;
const dashboardOptions = { waitUntil: 'domcontentloaded', timeout: 14000 };
const publicURL = /^https:\/\/testnet\.xrpl\.org\/transactions\/[0-9a-f]{64}$/i;

export async function openDashboard(take, api) {
  if (!api?.origin) return undefined;
  const { page } = take;
  const response = page.waitForResponse((item) => new URL(item.url()).pathname === '/state', { timeout: 24000 })
    .then((item) => item.ok() ? item.json() : undefined).catch(() => undefined);
  await page.goto(api.origin + '/?lang=en', dashboardOptions);
  await page.locator('.hero h1').waitFor({ timeout: 8000 });
  const state = await response;
  if (state) await page.locator('.map-cell').first().waitFor({ timeout: 8000 });
  return state;
}

async function callout(page, lines) {
  await page.evaluate((lines) => {
    let proof = document.querySelector('#relief-video-proof');
    if (!proof && lines.length) {
      proof = document.createElement('aside');
      proof.id = 'relief-video-proof';
      Object.assign(proof.style, {
        position: 'fixed', top: '70px', left: '7%', right: '7%', zIndex: '9000',
        background: '#092337', color: 'white', border: '2px solid #446e90',
        padding: '20px 32px', borderRadius: '12px', textAlign: 'center', pointerEvents: 'none',
        boxShadow: '0 12px 36px #08172360', whiteSpace: 'pre-line',
        font: '650 26px/1.45 system-ui, sans-serif',
      });
      document.documentElement.append(proof);
    }
    if (proof) {
      proof.hidden = !lines.length;
      proof.textContent = lines.join('\n');
    }
  }, lines.map(redact));
}

function findLine(output, test) {
  return output.split('\n').find(test);
}

function cleaned(output) {
  return output.trim().split('\n').filter((line) =>
    line.trim() && !line.startsWith('> ') && !line.startsWith('WebSocket on port')).join('\n');
}

async function fallback(film, take, id, seconds, caption, result) {
  await terminal(take, 'Testnet run output', result.prompt,
    cleaned(result.output).split('\n').slice(-9).join('\n'), `exit ${result.code}`);
  await film.shot(take, id, seconds, caption);
}

export async function donorsAndDeadline(film, take, run, state, report, client, demo) {
  for (const [id, name, seconds] of [
    ['government', 'Government', 12], ['prefecture', 'Prefecture', 13], ['ngo', 'NGO', 15],
  ]) {
    if (!state) {
      await fallback(film, take, id, seconds, `The ${name} donor tab was unavailable during this run.`, demo);
      continue;
    }
    await take.page.getByRole('button', { name, exact: true }).click();
    await highlight(take.page, '.donor-strip');
    const rain = demo.output.split('\n').filter((line) => /^weather x402 .* rain .*tesSUCCESS/.test(line));
    const released = findLine(demo.output, (line) => /^release weather top-up .* tesSUCCESS/.test(line));
    const weatherProof = id === 'prefecture' && released && rain.length === 2;
    if (weatherProof) {
      const values = rain.map((line) => line.match(/bought ([\d.]+ mm\/h)/)?.[1]).filter(Boolean);
      await callout(take.page, [`Two paid rain readings · ${values.join(' and ')}`, released.split(' https:')[0]]);
    }
    await film.shot(take, id, seconds, {
      government: 'The Government tab shows how its own escrows settled.',
      prefecture: weatherProof
        ? 'The Prefecture paid a conditional top-up after two paid rain readings confirmed the forecast.'
        : 'The Prefecture tab includes the relief grants and weather top-ups.',
      ngo: 'The NGO tab tracks locked, paid, returned, and still-locked funds.',
    }[id]);
    await callout(take.page, []);
  }

  const grant = report?.leftExpiring;
  if (!grant || !client) {
    run.issue('Expiry countdown unavailable: missing a live Testnet connection or NGO escrow deadline.');
    await fallback(film, take, 'deadline', 20, 'This run did not produce a live NGO countdown.', demo);
    return;
  }
  const matchingEscrow = state?.donors.find(({ role }) => role === 'ngo')?.escrows.find(({ hash }) => hash === grant.hash);
  let head = await ledgerHead(client);
  if (head.time >= grant.cancelAfter || matchingEscrow?.state !== 'stillLocked') {
    run.issue('The dashboard did not show the NGO escrow still locked before expiry.');
  }

  const expiry = rippleTimeToISOTime(grant.cancelAfter);
  const update = async () => {
    const remaining = Math.max(0, grant.cancelAfter - head.time);
    const lines = [
      `NGO escrow · ${grant.value} tUSD · return date ${expiry}`,
      `Validated ledger ${head.index} · ${head.iso} · ${remaining} seconds to return date`,
    ];
    if (state) await callout(take.page, lines);
    else await terminal(take, 'Validated ledger countdown', '', lines.join('\n'));
  };
  await update();
  // Keep the final seconds in the video. Wait against ledger time, including when it stalls.
  const deadline = Date.now() + 180000;
  while (head.time < grant.cancelAfter - 17 && Date.now() < deadline) {
    await sleep(1400);
    head = await ledgerHead(client);
    await update();
  }
  const alreadyExpired = head.time >= grant.cancelAfter;
  await film.shot(take, 'deadline', 20, alreadyExpired
    ? 'The validated ledger had reached the NGO return date when recording began.'
    : 'The countdown uses the latest validated XRPL close time.', {
    hold: alreadyExpired ? 2 : 20,
    action: async () => {
      if (alreadyExpired) return;
      const end = Date.now() + 19300;
      while (Date.now() + 1000 < end) {
        await sleep(1000);
        head = await ledgerHead(client);
        await update();
        if (head.time > grant.cancelAfter) break;
      }
    },
  });
  await waitPast(client, grant.cancelAfter);
}

export async function keeperScenes(film, take, run, api, grant, evidence) {
  const outage = await run.outage(api);
  const confirmed = outage?.endsWith('ECONNREFUSED');
  await terminal(take, confirmed ? 'Site offline' : 'API availability', '', outage ?? 'The Relief API did not start.',
    api?.job ? `npm run api · exit ${api.job.code}` : '');
  await film.shot(take, 'offline', 10, confirmed
    ? 'The site is offline and its health endpoint refuses the connection.'
    : 'The recording could not confirm a live site before shutdown.');
  let receipt;
  let result;
  if (evidence && grant && (!api?.origin || confirmed)) {
    result = await run.launch(['run', 'keeper', '--', '--new-wallet'], run.keeperData).done;
    const returnLine = findLine(result.output, (line) => line.includes(`to donor ${evidence.addresses.ngo} `));
    const line = findLine(result.output, (line) => line.startsWith('keeper EscrowCancel tesSUCCESS '));
    const explorer = line?.split(/\s+/).at(-1);
    const details = findLine(result.output, (line) => line.startsWith('EscrowCreate ') && line.includes(explorer));
    if (result.code === 0 && returnLine && explorer && publicURL.test(explorer) && details?.includes(grant.hash)) {
      receipt = { explorer, returnLine };
    }
    await terminal(take, 'Independent keeper', result.prompt, cleaned(result.output), `exit ${result.code}`);
  } else {
    await terminal(take, 'Independent keeper', '', evidence && grant
      ? 'The outage check did not confirm a refused API connection.'
      : 'This run did not publish a matching NGO escrow.');
  }
  if (!receipt) run.issue('The fresh keeper did not record a successful return of this run’s NGO escrow.');
  await film.shot(take, 'keeper', 17, receipt
    ? `A fresh Testnet wallet returned ${grant.value} tUSD to the NGO with tesSUCCESS.`
    : 'The keeper did not confirm the intended NGO return.');
  return receipt;
}

export async function explorerScene(film, run, receipt, client) {
  const take = await film.take();
  let rendered = false;
  if (receipt) {
    try {
      const response = await take.page.goto(receipt.explorer, { waitUntil: 'domcontentloaded', timeout: 16000 });
      // Wait for the transaction details to render after the explorer shell responds.
      if (response?.ok()) {
        await take.page.getByText('EscrowCancel', { exact: true }).first().waitFor({ timeout: 12000 });
        rendered = true;
        run.note(`Explorer rendered EscrowCancel: ${receipt.explorer}`);
      }
    } catch (error) {
      run.note(`Explorer browser result: ${String(error.message).split('\n')[0]}`);
    }
  }
  if (!rendered) {
    if (receipt) {
      run.issue('The public explorer did not render the keeper transaction in Chromium.');
      const hash = receipt.explorer.split('/').at(-1);
      let lines = [receipt.explorer, receipt.returnLine];
      try {
        const { result } = await client.request({ command: 'tx', transaction: hash, api_version: 2 });
        lines = [
          receipt.explorer,
          `Validated: ${result.validated}   Ledger: ${result.ledger_index}`,
          `${result.tx_json.TransactionType}   ${result.meta.TransactionResult}`,
          `Submitter: ${result.tx_json.Account}`,
          `Donor: ${result.tx_json.Owner}`,
        ];
        run.note(lines.join('\n'));
      } catch (error) {
        run.note(`Direct Testnet transaction lookup: ${error.message}`);
      }
      await terminal(take, 'Keeper transaction · Testnet RPC', '', lines.join('\n'));
    } else {
      await terminal(take, 'Keeper transaction', '', 'No matching validated return was captured.');
    }
  }
  await film.shot(take, 'explorer', 13, rendered
    ? 'The public explorer shows the validated EscrowCancel.'
    : receipt ? 'The Testnet receipt shows the keeper return while the explorer view is unavailable.'
      : 'This run has no matching keeper return to open in the explorer.');
  await film.finish(take);
}

async function beginReplay(page, name, selector) {
  const response = page.waitForResponse((item) =>
    item.request().method() === 'POST' && new URL(item.url()).pathname === `/attack/${name}`, { timeout: 75000 })
    .then(async (item) => ({ ...(await item.json()), status: item.status() }))
    .catch((error) => ({ error: error.message }));
  await highlight(page, selector);
  const target = selector === '.pay-button' ? page.locator(selector) : page.locator(selector).getByRole('button', { name: /^Try/ });
  await target.hover({ timeout: 6000 });
  await sleep(350);
  await target.click({ timeout: 6000 });
  return { response };
}

async function startSafely(page, name, selector) {
  try { return await beginReplay(page, name, selector); }
  catch (error) { return { response: Promise.resolve({ error: error.message }) }; }
}

async function replayStatus(page, name, outcome, run) {
  const selector = row(name);
  if (outcome.transaction) {
    const wording = await page.locator(`${selector}.replayed h3`).innerText({ timeout: 4500 }).catch(() => undefined);
    if (!wording) run.issue(`Dashboard did not render the ${name} result returned by the API.`);
    run.note(`Dashboard ${name}: ${wording} · ${outcome.result} · validated=${outcome.transaction.validated} · ${outcome.transaction.explorer}`);
    return wording;
  }
  run.issue(`Dashboard ${name}: ${outcome.status ?? 'request failed'} ${String(outcome.error).split('\n')[0]}`);
  return undefined;
}

export async function dashboardScenes(film, run, api, demo, attacks) {
  const take = await film.take();
  const { page } = take;
  const state = await openDashboard(take, api).catch((error) => {
    run.issue(`Dashboard browser result: ${String(error.message).split('\n')[0]}`);
    return undefined;
  });
  if (!(await page.locator('.hero h1').isVisible())) await terminal(take, 'ReliefWindow', demo.prompt, cleaned(demo.output).split('\n').slice(-8).join('\n'));
  await film.shot(take, 'hook-pay', 4, 'We can press Pay.');
  await film.shot(take, 'hook-recipient', 4, "We can't change who gets paid.");
  await film.shot(take, 'motive', 9, 'In a disaster, whoever holds the money gets suspected, targeted, or knocked offline - us included.');
  await film.shot(take, 'custody', 3, 'So we never hold it.');
  const ready = state && await page.locator(row('ineligible-claimant')).waitFor({ timeout: 12000 })
    .then(() => true, () => false);

  if (!ready) {
    run.issue('Dashboard proof or replay controls were unavailable.');
    for (const [id, seconds, caption] of [
      ['map', 8, 'The 50 m block map did not load during this run.'],
      ['sources', 7, 'The signed reading receipts were unavailable.'],
      ['closed', 7, 'The closed-block receipt was unavailable.'],
      ['refusal', 8, 'The dashboard did not capture an ineligible claim result.'],
      ['press', 9, 'The dashboard Pay control could not be exercised.'],
      ['pay', 10, 'The dashboard did not capture a Pay result.'],
      ['resident', 10, 'The recording could not show the verified payout here.'],
      ['redirect-try', 12, 'The dashboard redirect control could not be exercised.'],
      ['redirect', 9, 'The dashboard did not capture a redirect result.'],
      ['trust', 12, 'The deployment relies on honest sources, correct residence credentials, and independent keys.'],
    ]) await fallback(film, take, id, seconds, caption, demo);
    await film.finish(take);
    return;
  }

  await highlight(page, '.map-band');
  await film.shot(take, 'map', 8, 'Each square represents a 50 m block in this synthetic Tokyo earthquake scenario.');
  await highlight(page, '.evidence-card');
  await film.shot(take, 'sources', 7, 'Shake, Fragility, and Reports sign their readings, and two of the three approve a block that meets the cutoff.');
  const closed = page.locator('.map-cell[data-open="false"]').first();
  await closed.click();
  await highlight(page, '.why-closed');
  await film.shot(take, 'closed', 7, 'This receipt explains why the selected block stayed closed.');
  await highlight(page, row('ineligible-claimant'));
  const refusalRow = page.locator(row('ineligible-claimant'));
  const refusalExplorer = await refusalRow.locator('a.explorer').getAttribute('href', { timeout: 4500 }).catch(() => '');
  const refused = state.claimAttempts.find(({ explorer, result }) =>
    explorer === refusalExplorer && result === 'tecNO_PERMISSION');
  const actualRefusal = attacks.find(({ transaction }) => transaction.explorer === refusalExplorer)?.transaction;
  const refusalProof = refused ?? actualRefusal;
  if (refusalProof?.result === 'tecNO_PERMISSION' && (refusalProof.validated || refusalProof.ledgerIndex)) {
    const hash = refusalProof.hash;
    await callout(page, [`Validated ledger ${refusalProof.ledgerIndex} · tecNO_PERMISSION`, `Transaction ${hash}`]);
    run.note(`Dashboard ineligible claimant: tecNO_PERMISSION at ledger ${refusalProof.ledgerIndex} · ${hash}`);
    await film.shot(take, 'refusal', 8, 'An ineligible resident’s claim was refused in a validated Testnet ledger.');
  } else {
    run.issue('No validated ineligible claim refusal was available to the dashboard recording.');
    await film.shot(take, 'refusal', 8, 'This recording could not confirm a validated ineligible claim refusal.');
  }
  await callout(page, []);

  await page.locator('.map-cell[data-open="true"]').first().click();
  await highlight(page, '.pay-button');
  let pay;
  await film.shot(take, 'press', 9, 'The operator presses Pay on the dashboard’s 0.01 Testnet XRP fixture.', {
    hold: 3.2, action: async () => { pay = await startSafely(page, 'operator-finish', '.pay-button'); },
  });
  const payout = await pay.response;
  const paidLabel = await replayStatus(page, 'operator-finish', payout, run);
  const paid = paidLabel && payout.result === 'tesSUCCESS' && payout.transaction?.validated;
  if (!paid) run.issue('The live Pay replay did not produce a validated tesSUCCESS.');
  await highlight(page, row('operator-finish'));
  if (paid && payout.details) {
    await callout(page, [
      `Validated ledger ${payout.transaction.ledgerIndex} · ${payout.details.amount} XRP drops to ${payout.details.resident}`,
      `Operator fee · ${payout.details.feeDrops} XRP drops`,
    ]);
  }
  await film.shot(take, 'pay', 10, paid
    ? `The dashboard reports “${paidLabel}.”` : 'The dashboard recording did not confirm a validated Pay result.');

  const actualPay = attacks.find(({ attack, transaction }) =>
    attack === 'operator submits valid finish' && transaction.result === 'tesSUCCESS' && transaction.validated);
  const detail = actualPay?.details;
  const evidenceTake = await film.take();
  await terminal(evidenceTake, 'Relief grant · fixed resident', demo.prompt, detail ? [
    findLine(demo.output, (line) => line.includes(actualPay.transaction.hash)) ?? actualPay.transaction.explorer,
    '',
    `Resident ${detail.resident}`,
    `Validated balance · ${detail.residentBefore} → ${detail.residentAfter} ${detail.unit}`,
    `Operator balance · ${detail.operatorBefore} → ${detail.operatorAfter} ${detail.unit}`,
    `Operator fee · ${detail.feeDrops} XRP drops`,
  ].join('\n') : cleaned(demo.output).split('\n').slice(-8).join('\n'));
  await film.shot(evidenceTake, 'resident', 10, detail
    ? `The same run’s relief escrow delivered ${detail.amount} ${detail.unit} to its fixed resident.`
    : 'The run did not capture a successful tUSD payout to show here.');
  await film.finish(evidenceTake);

  await callout(page, []);
  let redirect;
  await film.shot(take, 'redirect-try', 12, 'The operator tries to change the payment destination.', {
    hold: 3.2, action: async () => { redirect = await startSafely(page, 'redirect-escrow', row('redirect-escrow')); },
  });
  const outcome = await redirect.response;
  const wording = await replayStatus(page, 'redirect-escrow', outcome, run);
  const rejected = wording && outcome.transaction && ['invalidTransaction', 'temMALFORMED', 'temINVALID'].includes(outcome.result);
  if (!rejected) run.issue('The live redirect replay did not produce the expected submit rejection.');
  if (rejected) await callout(page, [`${outcome.result} · ${outcome.transaction.validated ? 'Validated' : 'Submit only'}`]);
  await film.shot(take, 'redirect', 9, rejected
    ? `“${wording}” is the dashboard label for the ${outcome.result} rejection at submission.`
    : 'The redirect replay did not capture the expected submit rejection.');
  await callout(page, []);
  await highlight(page, '.trust-card');
  await film.shot(take, 'trust', 12, 'The system still relies on honest sources, correct credentials, donors following the rules, and a trusted weather vendor.');
  await film.finish(take);
}

export async function verifyScenes(film, run, clean, changed, edit) {
  const take = await film.take();
  await terminal(take, 'Check it yourself', clean.prompt, cleaned(clean.output), `exit ${clean.code}`);
  const verified = clean.code === 0 && clean.output.includes('Verified at ledger ');
  if (!verified) run.issue('The public verifier did not pass on the run’s evidence.');
  await film.shot(take, 'verify', 12, verified
    ? 'The public verifier rebuilds the donor totals from validated Testnet history.'
    : 'The public verifier did not pass on this run’s evidence.');
  await terminal(take, 'Change one signed score', '', edit ?? 'There was no published score to change.');
  await film.shot(take, 'edit', 9, edit
    ? 'One source score changes in a copy of the public evidence.'
    : 'There was no published source score available to change.');
  const rejected = changed?.code !== 0 && /signature|Invalid (SHAKE|FRAGILITY|REPORTS) reading/i.test(changed?.output ?? '');
  if (!rejected) run.issue('A signed-reading verification failure was not confirmed.');
  await terminal(take, 'Verify the edited copy', changed?.prompt ?? '',
    changed ? cleaned(changed.output) : 'The tampered copy was unavailable.', changed ? `exit ${changed.code}` : '');
  await film.shot(take, 'reject', 9, rejected
    ? 'The same verifier rejects the changed score because its signature no longer matches.'
    : 'This run did not confirm a signed-score verification failure.');
  await terminal(take, 'Docker: one command', 'docker compose run --build demo');
  await film.shot(take, 'docker', 8, 'Run the Testnet demo with one Docker Compose command.');
  await film.finish(take);
}
