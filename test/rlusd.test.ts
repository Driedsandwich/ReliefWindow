import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Wallet } from 'xrpl';
import { assetFor, configureCurrency, modeFromReport, modeLabel, parseMode, rlusdIssuer } from '../src/currency.ts';
import { donorNeeds, rlusdMargin, scriptedTiers } from '../src/funding.ts';
import { Ledger } from '../src/ledger.ts';
import { verifyReportAssets } from '../src/verify.ts';
import evidence from '../evidence/fixtures/core.json' with { type: 'json' };
import type { PublicEvidence } from '../src/demo.ts';
import type { Wallets } from '../src/accounts.ts';

const rlusdCurrency = '524C555344000000000000000000000000000000';
const published = evidence as PublicEvidence;
const rlusd = { name: 'RLUSD', currency: rlusdCurrency, issuer: rlusdIssuer };
const escrow = (asset: object) => ({ asset, value: 100, owner: published.addresses.gov });
const report = (asset: object = rlusd) => ({ mode: 'A', asset: rlusd, escrows: [escrow(rlusd), escrow(asset)] });

test('Mode A uses the published RLUSD issuer and currency, whatever the fallback issuer', () => {
  assert.equal(rlusdIssuer, 'rpcFL7MzZvGYFCihoUx9nrhhgAp4nSDdvG');
  assert.deepEqual(assetFor('A', Wallet.generate().address), rlusd);
  assert.deepEqual(assetFor('A', 'someone else'), assetFor('A', 'another'));
  assert.notEqual(assetFor('B', 'fallback').issuer, rlusdIssuer);
  assert.equal(parseMode(undefined), 'A');
  assert.equal(parseMode(''), 'A');
  assert.equal(parseMode('A'), 'A');
  assert.equal(parseMode('B'), 'B');
  assert.throws(() => parseMode('C'), /CURRENCY_MODE must be A or B/);
});

test('Commands that read a run take its mode from the report unless CURRENCY_MODE is set', () => {
  assert.equal(modeFromReport({ mode: 'A' }, undefined), 'A');
  assert.equal(modeFromReport({ mode: 'B' }, ''), 'B');
  assert.equal(modeFromReport({ schemaVersion: 2 }, undefined), 'B');
  assert.equal(modeFromReport(undefined, undefined), 'B');
  assert.equal(modeFromReport({ mode: 'B' }, 'A'), 'A');
  assert.equal(modeFromReport({ mode: 'A' }, 'B'), 'B');
  assert.throws(() => modeFromReport({ mode: 'C' }, undefined), /other than A or B/);
  assert.throws(() => modeFromReport({ mode: 'A' }, 'C'), /CURRENCY_MODE must be A or B/);
  assert.match(modeLabel('A'), /^Currency: Testnet RLUSD \(CURRENCY_MODE=A\)$/);
  assert.match(modeLabel('B'), /^Currency: tUSD.*\(CURRENCY_MODE=B\)$/);
});

test('Mode A has no skipped path and refuses to start without a funding plan', async () => {
  const ledger = new Ledger({} as never);
  await assert.rejects(configureCurrency(ledger, {} as Wallets, 'A'), /needs the RLUSD funding plan/);
});

test('sizes each donor from the rules and the scripted flow', () => {
  const tiers = scriptedTiers('tokyo-open-data');
  assert.deepEqual(tiers, ['high', 'medium']);
  assert.deepEqual(donorNeeds(tiers), { gov: 160, prefecture: 150, ngo: 50 });
  assert.equal(rlusdMargin, 1.2);
  assert.deepEqual(Object.values(donorNeeds(tiers)).map((need) => Math.ceil(need * rlusdMargin)), [192, 180, 60]);
});

test('verify rejects a Mode A record whose escrow amount names another issuer', () => {
  assert.doesNotThrow(() => verifyReportAssets(published, 'A', report()));
  assert.doesNotThrow(() => verifyReportAssets(published, 'A', undefined));
  assert.throws(() => verifyReportAssets(published, 'A', report({ ...rlusd, issuer: Wallet.generate().address })),
    /report escrow amount does not match the RLUSD issuer\/currency pair/);
  assert.throws(() => verifyReportAssets(published, 'A', report({ ...rlusd, currency: '7455534400000000000000000000000000000000' })),
    /does not match the RLUSD/);
  assert.throws(() => verifyReportAssets(published, 'A', { ...report(), asset: { ...rlusd, issuer: published.addresses.issuer } }),
    /report asset does not match/);
  assert.throws(() => verifyReportAssets(published, 'A', { ...report(), mode: 'B' }), /written for mode B/);
});
