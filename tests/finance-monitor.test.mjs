import test from 'node:test';
import assert from 'node:assert/strict';
import { monitorChangePercent } from '../finance-monitor.mjs';
const point = value => ({ date: '2026-11-30', value });
test('variação entre valores consecutivos, ganho e perda', () => {
  assert.equal(monitorChangePercent(point(100), point(125)), 25);
  assert.equal(monitorChangePercent(point(125), point(100)), -20);
  assert.equal(monitorChangePercent(point(100), point(100)), 0);
  assert.equal(monitorChangePercent(point(100), point(0)), -100);
});
test('não calcula percentual sem data, valor ou base positiva', () => {
  for (const previous of [undefined, { date: null, value: 100 }, point(null), point(0)]) assert.equal(monitorChangePercent(previous, point(100)), null);
  assert.equal(monitorChangePercent(point(100), { date: null, value: 120 }), null);
  assert.equal(monitorChangePercent(point(100), point(null)), null);
});
