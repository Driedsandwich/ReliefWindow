// Summarizes Wellbian's hourly consensus runs for one city against the production top-up lines.
// Usage: WELLBIAN_TOKEN=... node docs/wellbian-live/summarize-index-history.mjs tokyo > docs/wellbian-live/tokyo-index-history.json
// It prints derived figures only, never the rows: Wellbian's terms do not allow republishing its data as a dataset.
const city = process.argv[2] ?? 'tokyo';
const token = process.env.WELLBIAN_TOKEN;
if (!token) throw new Error('Set WELLBIAN_TOKEN');
const url = new URL('https://weathermarket.io/api/v1/index/history');
url.searchParams.set('city', city);
url.searchParams.set('limit', '500');
const response = await fetch(url, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(30_000) });
if (!response.ok) throw new Error(`Wellbian index history failed (HTTP ${response.status})`);
const { points } = await response.json();
if (!Array.isArray(points) || points.length === 0) throw new Error('No runs in the index history');
const lines = { rainMmPerHour: 10, coldCelsius: 2 };
const wettest = points.reduce((a, b) => (b.precip > a.precip ? b : a));
const coldest = points.reduce((a, b) => (b.temp < a.temp ? b : a));
console.log(JSON.stringify({
  source: 'Wellbian Labs, Weather Data Market, GET /api/v1/index/history (hackathon subscription)',
  credit: 'Powered by Weather Data Market (https://weathermarket.io)',
  city, runs: points.length, firstRun: points[0].ts, lastRun: points.at(-1).ts, productionLines: lines,
  runsAtOrAboveRainLine: points.filter((p) => p.precip >= lines.rainMmPerHour).length,
  runsAtOrBelowColdLine: points.filter((p) => p.temp <= lines.coldCelsius).length,
  wettestRun: { ts: wettest.ts, runId: wettest.runId, precipMm: wettest.precip },
  coldestRun: { ts: coldest.ts, runId: coldest.runId, tempC: coldest.temp },
  note: 'Consensus values per hourly run, before Wellbian\'s per-metric verification flags, which this feed does not carry.',
}, null, 2));
