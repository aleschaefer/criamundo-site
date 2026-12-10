import test from 'node:test';
import assert from 'node:assert/strict';
import { simulateSales } from './finance-sale-simulation.mjs';

test('calcula resultado ponderado pelo custo, não média dos percentuais', () => {
  const result = simulateSales([{ symbol: 'A', quantity: 10, averagePrice: 10, currentPrice: 20 }, { symbol: 'B', quantity: 10, averagePrice: 90, currentPrice: 80 }]);
  assert.equal(result.average, 1000); assert.equal(result.current, 1000); assert.equal(result.percent, 0);
  assert.equal(result.rows[0].difference, 100); assert.equal(result.rows[1].difference, -100);
});
test('soma os membros consolidados e calcula perda', () => {
  const result = simulateSales([{ symbol: 'A', members: [{ quantity: 2, averagePrice: 10, currentPrice: 5 }, { quantity: 3, averagePrice: 20, currentPrice: 5 }] }]);
  assert.equal(result.average, 80); assert.equal(result.current, 25); assert.equal(result.difference, -55); assert.equal(result.percent, -68.75);
});
test('preço ausente não vira zero e custo zero não gera infinito', () => {
  assert.equal(simulateSales([{ quantity: 1, averagePrice: 10, currentPrice: null }]).difference, null);
  assert.equal(simulateSales([{ quantity: 1, averagePrice: 0, currentPrice: 10 }]).percent, null);
});

test('exibe quantidade consolidada e preços unitários ponderados', () => {
  const { rows: [row] } = simulateSales([{ symbol: 'A', members: [{ quantity: 2, averagePrice: 10, currentPrice: 15 }, { quantity: 3, averagePrice: 20, currentPrice: 15 }] }]);
  assert.equal(row.quantity, 5);
  assert.equal(row.averagePrice, 16);
  assert.equal(row.currentPrice, 15);
  assert.equal(row.difference, -5);
});
