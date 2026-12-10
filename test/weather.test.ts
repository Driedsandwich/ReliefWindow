import assert from 'node:assert/strict';
import { test } from 'node:test';
import { weatherPlans } from '../src/weather-policy.ts';
import { makeReading } from '../src/x402/weather.ts';

test('buying follows forecast proximity and an opened block', () => {
  const [rain, temperature] = weatherPlans('E000N000', true);
  assert.equal(rain.forecastExposure, true);
  assert.equal(rain.buy, true);
  assert.notEqual(rain.slots.first, rain.slots.second);
  assert.equal(temperature.buy, false);
  assert.ok(weatherPlans('E000N000', false).every(({ buy }) => !buy));
});

test('the two fixture pairs produce agreement and disagreement', () => {
  const [rain] = weatherPlans('E000N000', true);
  const [, cold] = weatherPlans('E001N000', true);
  const reading = (plan: typeof rain | typeof cold, slot: 'first' | 'second') =>
    makeReading(plan.cellId, plan.variable, 'invoice', 'payment', slot).value;
  assert.ok(reading(rain, 'first') >= rain.threshold && reading(rain, 'second') >= rain.threshold);
  assert.ok(reading(cold, 'first') <= cold.threshold && reading(cold, 'second') > cold.threshold);
});
