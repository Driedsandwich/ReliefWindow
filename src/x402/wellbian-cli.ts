import { parseArgs } from 'node:util';
import { readingConfirmsHazard } from '../weather-policy.ts';
import { isWeatherVar } from './weather.ts';
import { buyHours, mapWellbianHour, toUtcHour, wellbianModeLabel, wellbianOptionsFromEnv } from './wellbian.ts';
import { wellbianFixtureFetch } from './wellbian-fixture.ts';

async function main() {
  const { values } = parseArgs({ options: {
    from: { type: 'string' }, to: { type: 'string' }, hour: { type: 'string' },
    var: { type: 'string' }, 'tx-hash': { type: 'string' }, fixture: { type: 'boolean' },
  } });
  const { from, to, hour, var: variable } = values;
  if (!from || !to || !hour || !isWeatherVar(variable)) {
    throw new Error('Use --from YYYY-MM-DD --to YYYY-MM-DD --hour UTC_TIMESTAMP --var rain|temp|wind');
  }
  const observedAt = toUtcHour(hour);
  const options = wellbianOptionsFromEnv();
  if (values.fixture && options.mode !== 'sandbox') throw new Error('--fixture requires Wellbian sandbox mode');
  const fetchImpl = values.fixture ? await wellbianFixtureFetch() : undefined;
  const result = await buyHours({
    ...options, city: 'tokyo', from, to, txHash: values['tx-hash'] ?? process.env.WELLBIAN_TX_HASH, fetchImpl,
  });
  const metric = mapWellbianHour(result.hours, variable, observedAt);
  const wouldCount = readingConfirmsHazard({ var: variable, value: metric.value, upstream: metric });
  console.log(wellbianModeLabel(result.mode));
  console.log(JSON.stringify({ hour: metric.hour, variable, metricVerified: metric.metricVerified, wouldCount }, null, 2));
}

main().catch((error: unknown) => {
  if (error instanceof Error && error.name === 'TypeError') console.error('Invalid Wellbian CLI arguments or configuration');
  else console.error(error instanceof Error ? error.message : 'Wellbian CLI failed');
  process.exitCode = 1;
});
