import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { Wallet } from 'xrpl';
import { readingConfirmsHazard, weatherOutcome, weatherPlans } from '../src/weather-policy.ts';
import { buyHours, mapWellbianHour, type WellbianHour } from '../src/x402/wellbian.ts';
import { prepareWellbianSource } from '../src/x402/wellbian-source.ts';
import {
  canonicalReading, makeReading, readingMatchesSource, signReading, verifyReading,
} from '../src/x402/weather.ts';

function fixture(name: string) {
  return JSON.parse(readFileSync(new URL(`fixtures/wellbian/wellbian_sandbox_${name}_tokyo.json`, import.meta.url), 'utf8'));
}
const quote = fixture('quote');
const claim = fixture('claim');
const download = fixture('download');
const hours: WellbianHour[] = download.cities.tokyo;
const baseUrl = 'https://weather.example';
const options = { city: 'tokyo', from: '2026-12-01', to: '2026-12-02', mode: 'sandbox' as const, baseUrl };
const first = '2026-12-01T03:00:00.000Z';
const second = '2026-12-01T04:00:00.000Z';
const schedule = { mode: options.mode, slots: { first, second } };
const sandboxHash = `0x${createHash('sha256').update(`wellbian-sandbox:${quote.quoteId}`).digest('hex')}`;
const fixtures = [quote, claim, download];

function responder(...bodies: (object | Response)[]) {
  const calls: { url: URL; init?: RequestInit }[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    calls.push({ url: new URL(String(input)), init });
    const next = bodies.shift();
    assert.ok(next, 'unexpected request');
    return next instanceof Response ? next : Response.json(next);
  };
  return { calls, fetchImpl };
}

test('Wellbian sandbox quotes, claims with a placeholder, and downloads fixture hours', async () => {
  const { calls, fetchImpl } = responder(...fixtures);
  const result = await buyHours({ ...options, txHash: `0x${'1'.repeat(64)}`, fetchImpl });
  assert.deepEqual(result, { mode: 'sandbox', purchaseId: claim.purchaseId, hours });
  assert.deepEqual(calls.map(({ url, init }) => [url.href, init?.method ?? 'GET']), [
    [`${baseUrl}/api/v1/sandbox/quote?cities=tokyo&from=2026-12-01&to=2026-12-02`, 'GET'],
    [`${baseUrl}/api/sandbox/claim`, 'POST'],
    [baseUrl + claim.downloadUrl, 'GET'],
  ]);
  assert.deepEqual(JSON.parse(String(calls[1].init?.body)), { quoteId: quote.quoteId, txHash: sandboxHash });
  assert.ok(calls.every(({ init }) => !new Headers(init?.headers).has('Authorization')));
});

test('Wellbian mapping truncates to the UTC hour and uses the requested metric and flag', () => {
  const observedAt = '2026-12-01T12:59:59.999+09:00';
  assert.deepEqual(mapWellbianHour(hours, 'rain', observedAt), { hour: hours[3], value: 1.5, metricVerified: true });
  assert.equal(mapWellbianHour(hours, 'temp', observedAt).value, 21.3);
  assert.equal(mapWellbianHour(hours, 'wind', observedAt).value, 4);
  assert.equal(mapWellbianHour(hours, 'rain', hours[0].hourUtc).metricVerified, false);
  assert.equal(mapWellbianHour(hours, 'temp', hours[0].hourUtc).metricVerified, true);
  assert.throws(() => mapWellbianHour(hours, 'rain', '2026-12-01T03:00:00'), /Invalid weather observation timestamp/);
  assert.throws(() => mapWellbianHour(hours, 'rain', '2026-12-03T03:00:00Z'), /No Wellbian record/);
});

test('a verified Wellbian metric at the threshold counts and still requires two distinct paid readings', async () => {
  // The recorded sandbox hours are below the hazard thresholds. Raise only the two selected values.
  const hazardHours = hours.map((hour) => [hours[3], hours[4]].includes(hour) ? { ...hour, precip: 10 } : hour);
  const { fetchImpl } = responder(quote, claim, { ...download, cities: { tokyo: hazardHours } });
  const source = await prepareWellbianSource({ ...options, schedule }, fetchImpl);
  const a = source.read('E000N000', 'rain', 'invoice-a', 'payment-a', 'first');
  const b = source.read('E000N000', 'rain', 'invoice-b', 'payment-b', 'second');
  const [plan] = weatherPlans('E000N000', true, schedule.slots);
  assert.equal(readingConfirmsHazard(a), true);
  assert.equal(weatherOutcome(plan, [a, b]), 'confirmed');
  assert.equal(weatherOutcome(plan, [a]), 'unconfirmed');
  assert.equal(weatherOutcome(plan, [a, { ...b, paymentTxHash: a.paymentTxHash }]), 'unconfirmed');
  assert.equal(weatherOutcome(plan, [a, { ...b, invoiceId: a.invoiceId }]), 'unconfirmed');
  assert.equal(weatherOutcome(plan, [a, { ...b, value: 9.999 }]), 'disagreement');
});

test('a Wellbian rain mismatch does not count even when the value crosses the threshold', async () => {
  const [mismatch, ...rest] = hours;
  const hazardHours = [{ ...mismatch, precip: 12 }, ...rest];
  const { fetchImpl } = responder(quote, claim, { ...download, cities: { tokyo: hazardHours } });
  const source = await prepareWellbianSource({
    ...options, schedule: { ...schedule, slots: { first: '2026-12-01T00:00:00.000Z', second: first } },
  }, fetchImpl);
  const a = source.read('E000N000', 'rain', 'invoice-a', 'payment-a', 'first');
  const b = source.read('E000N000', 'rain', 'invoice-b', 'payment-b', 'second');
  const [plan] = weatherPlans('E000N000', true, source.schedule.slots);
  assert.equal(a.upstream.verdict, 'mismatch');
  assert.equal(a.upstream.metricVerified, false);
  assert.equal(readingConfirmsHazard(a), false);
  assert.equal(weatherOutcome(plan, [a, { ...b, value: 12 }]), 'unconfirmed');
});

test('Wellbian vendor readings sign the purchased hour and match the selected source and slot', async () => {
  const { fetchImpl } = responder(...fixtures);
  const source = await prepareWellbianSource({ ...options, schedule }, fetchImpl);
  const a = source.read('E000N000', 'rain', 'a', 'payment-a', 'first');
  const b = source.read('E001N000', 'rain', 'b', 'payment-b', 'first');
  assert.deepEqual(a.upstream, {
    provider: 'wellbian-labs', mode: 'sandbox', purchaseId: claim.purchaseId,
    hourUtc: hours[3].hourUtc, verdict: 'verified', metricVerified: true,
  });
  assert.equal(a.value, b.value);
  assert.equal(a.observedAt, first);
  assert.equal(readingMatchesSource(a, 'first', schedule), true);
  assert.equal(readingMatchesSource(a, 'second', schedule), false);
  assert.equal(readingMatchesSource(a, 'first'), false);
  const wallet = Wallet.fromEntropy(Buffer.alloc(16, 1));
  const canonical = canonicalReading(a);
  const signature = signReading(canonical, wallet);
  const altered = canonicalReading({ ...a, upstream: { ...a.upstream, metricVerified: false } });
  assert.equal(verifyReading(canonical, wallet.publicKey, signature, wallet.address), true);
  assert.equal(verifyReading(altered, wallet.publicKey, signature, wallet.address), false);
});

test('Wellbian download retries a 425 and honours Retry-After before becoming ready', async () => {
  const { calls, fetchImpl } = responder(quote, claim,
    new Response(null, { status: 425, headers: { 'Retry-After': '1' } }), download);
  const before = performance.now();
  assert.equal((await buyHours({ ...options, fetchImpl })).hours.length, 48);
  assert.ok(performance.now() - before >= 900);
  assert.equal(calls.length, 4);
  assert.equal(calls[2].url.href, calls[3].url.href);
});

test('Wellbian download stops after five 425 retries', async () => {
  const pending = Array.from({ length: 6 }, () => new Response(null, { status: 425, headers: { 'Retry-After': '0' } }));
  const { calls, fetchImpl } = responder(quote, claim, ...pending);
  await assert.rejects(buyHours({ ...options, fetchImpl }), /HTTP 425 after 5 retries/);
  assert.equal(calls.length, 8);
});

test('Wellbian download stops on 429 and reports Retry-After', async () => {
  const { calls, fetchImpl } = responder(quote, claim,
    new Response('remote body', { status: 429, headers: { 'Retry-After': '15' } }));
  await assert.rejects(buyHours({ ...options, fetchImpl }), /HTTP 429, Retry-After: 15/);
  assert.equal(calls.length, 3);
});

test('Wellbian rejects malformed JSON and malformed quote, claim, or download data', async () => {
  for (const [bodies, expected] of [
    [[new Response('not JSON')], /Malformed Wellbian quote JSON/],
    [[{ ...quote, priceUsdt: null }], /Malformed Wellbian quote response/],
    [[quote, { ...claim, downloadUrl: 0 }], /Malformed Wellbian claim response/],
    [[quote, claim, { ...download, purchaseId: 'wrong' }], /Malformed Wellbian download response/],
    [[quote, claim, { ...download, cities: { tokyo: [{ ...hours[0], settlementByMetric: {} }] } }], /metric flags/],
    [[quote, claim, { ...download, cities: { tokyo: [hours[0], hours[0]] } }], /duplicate UTC hours/],
    [[quote, claim, { ...download, cities: { tokyo: [{ ...hours[0], hourUtc: '2026-12-03T00:00:00Z' }] } }],
      /hours outside the quoted UTC dates/],
  ] as const) {
    await assert.rejects(buyHours({ ...options, fetchImpl: responder(...bodies).fetchImpl }), expected);
  }
});

test('Wellbian live mode without an explicit payment hash refuses before fetching', async () => {
  const { calls, fetchImpl } = responder();
  await assert.rejects(buyHours({ ...options, mode: 'live', token: 'fixture-credential', fetchImpl }),
    /requires an explicit USDT payment hash/);
  assert.equal(calls.length, 0);
});

test('Wellbian live mode passes the explicit hash to claim and sends the credential only on download', async () => {
  const token = 'fixture-credential';
  const txHash = `0x${'a'.repeat(64)}`;
  const { calls, fetchImpl } = responder(...fixtures);
  const result = await buyHours({
    ...options, mode: 'live', token, txHash, fetchImpl, quotePath: '/live/quote', claimPath: '/live/claim',
  });
  assert.equal(result.mode, 'live');
  assert.deepEqual(calls.map(({ url }) => url.pathname), ['/live/quote', '/live/claim', claim.downloadUrl]);
  assert.deepEqual(JSON.parse(String(calls[1].init?.body)), { quoteId: quote.quoteId, txHash });
  assert.deepEqual(calls.map(({ init }) => new Headers(init?.headers).get('Authorization')),
    [null, null, `Bearer ${token}`]);
  assert.ok(calls.every(({ init }) => init?.redirect === 'error'));
});

test('Wellbian refuses a cross-origin download URL before sending the live credential', async () => {
  const { calls, fetchImpl } = responder(quote, { ...claim, downloadUrl: 'https://other.example/download' });
  await assert.rejects(buyHours({ ...options, mode: 'live', token: 'fixture-credential',
    txHash: `0x${'a'.repeat(64)}`, fetchImpl }), /Invalid Wellbian endpoint URL/);
  assert.equal(calls.length, 2);
});

test('default fixed-cell reading, canonical JSON and signature match the pre-change values', () => {
  const reading = makeReading('tokyo-2-3', 'rain', 'invoice', 'payment');
  assert.deepEqual(reading, {
    source: 'WEATHER50', cellId: 'tokyo-2-3', var: 'rain', value: 1.17, unit: 'mm/h',
    observedAt: '2026-06-01T03:00:00.000Z', gridM: 50, invoiceId: 'invoice', paymentTxHash: 'payment',
  });
  const canonical = canonicalReading(reading);
  assert.equal(canonical, '{"cellId":"tokyo-2-3","gridM":50,"invoiceId":"invoice","observedAt":"2026-06-01T03:00:00.000Z","paymentTxHash":"payment","source":"WEATHER50","unit":"mm/h","value":1.17,"var":"rain"}');
  assert.equal(signReading(canonical, Wallet.fromEntropy(Buffer.alloc(16, 1))),
    'D1C5BC4D748AF19E3BED66A3E75A82FD03FE2AF834EEAF93375379ED5FFCBA18F41DF422FA6E990AEE1234A6CE2DE412051AC9DE27DCF459172DF68112A9180A');
});
