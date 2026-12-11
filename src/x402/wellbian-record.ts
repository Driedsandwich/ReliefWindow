import { readingConfirmsHazard } from '../weather-policy.ts';
import { appendCapture, capturePath } from './wellbian-capture.ts';
import { fetchLiveHour } from './wellbian.ts';

// Records the latest hourly answer from Wellbian's subscriber live feed for Tokyo.
// Usage: WELLBIAN_TOKEN=... WELLBIAN_CAPTURE=/absolute/path.jsonl npm run weather:wellbian-record
async function main() {
  const path = capturePath();
  const live = await fetchLiveHour({ city: 'tokyo', token: process.env.WELLBIAN_TOKEN, baseUrl: process.env.WELLBIAN_BASE_URL });
  const added = appendCapture(path, live);
  const { hour } = live;
  const wouldCount = Object.fromEntries((['rain', 'temp'] as const).map((variable) => [variable, readingConfirmsHazard({
    var: variable, value: variable === 'rain' ? hour.precip : hour.temp,
    upstream: { metricVerified: hour.settlementByMetric[variable] },
  })]));
  console.log(JSON.stringify({ added, runId: live.runId, nSources: live.nSources, hour, wouldCountAtProductionLines: wouldCount }, null, 2));
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : 'Wellbian record failed');
  process.exitCode = 1;
});
