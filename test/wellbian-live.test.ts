import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { readingConfirmsHazard, weatherOutcome, weatherPlans } from '../src/weather-policy.ts';
import { appendCapture, capturedHours, readCapture } from '../src/x402/wellbian-capture.ts';
import { prepareWellbianSource } from '../src/x402/wellbian-source.ts';
import { fetchLiveHour, parseLiveHour } from '../src/x402/wellbian.ts';
import { readingMatchesSource } from '../src/x402/weather.ts';

// One real answer from Wellbian's subscriber live feed for Tokyo (11 Dec 2026, 02:01 UTC), trimmed to the fields we read.
const answer = JSON.parse(readFileSync(new URL('fixtures/wellbian/wellbian_live_tokyo.json', import.meta.url), 'utf8'));
const withHour = (ts: string, patch: Record<string, unknown> = {}) => structuredClone({
  ...answer, verdictOracle: { ...answer.verdictOracle, ts, ...patch },
});

test('a live answer maps to the UTC hour of the check with Wellbian\'s per-metric flags', () => {
  const { runId, nSources, hour } = parseLiveHour(answer);
  assert.equal(runId, 'run_wFFXPFFt1q');
  assert.equal(nSources, 11);
  assert.equal(hour.hourUtc, '2026-12-11T02:00:00.000Z');
  assert.equal(hour.verdict, 'mixed');
  assert.deepEqual(hour.settlementByMetric, { temp: true, humidity: false, wind: true, rain: false });
  assert.equal(hour.rain, 'N');
  // At the production lines neither top-up counts: no rain, and 9.6 C is above the 2 C cold line.
  assert.equal(readingConfirmsHazard({ var: 'temp', value: hour.temp, upstream: { metricVerified: true } }), false);
  assert.equal(readingConfirmsHazard({ var: 'rain', value: hour.precip, upstream: { metricVerified: false } }), false);
});

test('a reading above the rain line still does not count when Wellbian leaves its rain flag false', () => {
  const heavy = parseLiveHour({ ...answer, index: { ...answer.index, values: { ...answer.index.values, precip: 12 } } });
  assert.equal(heavy.hour.rain, 'Y');
  assert.equal(readingConfirmsHazard({ var: 'rain', value: heavy.hour.precip,
    upstream: { metricVerified: heavy.hour.settlementByMetric.rain } }), false);
  assert.equal(readingConfirmsHazard({ var: 'rain', value: heavy.hour.precip, upstream: { metricVerified: true } }), true);
});

test('malformed live answers are rejected', () => {
  assert.throws(() => parseLiveHour({ ...answer, verdictOracle: { ...answer.verdictOracle, verdict: 'probably' } }), /Malformed/);
  assert.throws(() => parseLiveHour({ ...answer, index: { ...answer.index, runId: '../x' } }), /Malformed/);
  assert.throws(() => parseLiveHour({ ...answer, index: { ...answer.index, values: { ...answer.index.values, precip: -1 } } }),
    /Malformed/);
  assert.throws(() => parseLiveHour({ ...answer, verdictOracle: { ...answer.verdictOracle, settlementByMetric: { temp: true } } }),
    /Malformed/);
});

test('the live feed is read with the subscription token as a bearer credential', async () => {
  const calls: { url: URL; init?: RequestInit }[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    calls.push({ url: new URL(String(input)), init });
    return Response.json(answer);
  };
  const live = await fetchLiveHour({ city: 'tokyo', token: 'fixture-token', baseUrl: 'https://weather.example', fetchImpl });
  assert.equal(live.hour.hourUtc, '2026-12-11T02:00:00.000Z');
  assert.equal(calls[0].url.pathname, '/api/v1/sub/live');
  assert.equal(calls[0].url.searchParams.get('city'), 'tokyo');
  assert.equal(new Headers(calls[0].init?.headers).get('authorization'), 'Bearer fixture-token');
  await assert.rejects(fetchLiveHour({ city: 'tokyo', fetchImpl }), /WELLBIAN_TOKEN/);
  await assert.rejects(fetchLiveHour({ city: 'tokyo', token: 't', baseUrl: 'http://weather.example', fetchImpl }), /base URL/);
  await assert.rejects(fetchLiveHour({ city: 'tokyo', token: 't', fetchImpl: async () => new Response('', { status: 401 }) }),
    /HTTP 401/);
});

test('the capture keeps one answer per hour and the demo source reads two recorded hours', async () => {
  const path = join(mkdtempSync(join(tmpdir(), 'wellbian-capture-')), 'tokyo.jsonl');
  const first = parseLiveHour(withHour('2026-12-11T02:01:02.115Z'));
  const second = parseLiveHour({ ...withHour('2026-12-11T03:01:04.000Z', {
    verdict: 'verified', settlementEligible: true,
    settlementByMetric: { temp: true, humidity: true, wind: true, rain: true },
  }), index: { ...answer.index, runId: 'run_second01' } });
  assert.equal(appendCapture(path, first), true);
  assert.equal(appendCapture(path, first), false);
  assert.equal(appendCapture(path, second), true);
  assert.equal(readCapture(path).length, 2);
  assert.throws(() => capturedHours(path, ['2026-12-11T04:00:00.000Z']), /lacks/);

  const slots = { first: '2026-12-11T02:00:00.000Z', second: '2026-12-11T03:00:00.000Z' };
  const schedule = { mode: 'subscription' as const, slots };
  const source = await prepareWellbianSource({ mode: 'subscription', from: '2026-12-11', to: '2026-12-11', schedule, capture: path });
  const plan = weatherPlans('E000N000', true, slots).find(({ variable }) => variable === 'rain');
  assert.ok(plan);
  const readings = (['first', 'second'] as const).map((slot, index) =>
    source.read(plan.cellId, plan.variable, `invoice-${index}`, `${index}`.repeat(64), slot));
  assert.equal(readings[0].upstream.purchaseId, 'wellbian-run:run_wFFXPFFt1q');
  assert.equal(readings[1].upstream.purchaseId, 'wellbian-run:run_second01');
  assert.ok(readings.every((reading, index) => readingMatchesSource(reading, index ? 'second' : 'first', schedule)));
  // The first hour's rain check is "mixed", so the pair cannot confirm a top-up.
  assert.equal(readings[0].upstream.metricVerified, false);
  assert.equal(weatherOutcome(plan, readings), 'unconfirmed');

  writeFileSync(path, `${readFileSync(path, 'utf8')}{"runId":"run_x","hour":{}}\n`);
  assert.throws(() => readCapture(path), /Malformed/);
});
