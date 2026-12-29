import { test } from 'node:test';
import assert from 'node:assert/strict';
import { simulateSales } from '../finance-sale-simulation.mjs';

test('simula rendimentos mensais perdidos considerando ações anualizadas e FIIs mensais', () => {
  const result = simulateSales([
    { symbol: 'PETR4', quantity: 120, averagePrice: 30, currentPrice: 35, currentIncome: 2.4, subType: 1 },
    { symbol: 'MXRF11', quantity: 100, averagePrice: 10, currentPrice: 9, currentIncome: 0.1, subType: 2 },
  ]);
  assert.equal(result.monthlyIncome, 34);
  assert.equal(result.rows[0].monthlyIncome, 24);
  assert.equal(result.rows[1].monthlyIncome, 10);
});

test('indica rendimento indisponível se algum ativo não tiver rendimento cadastrado', () => {
  const result = simulateSales([
    { symbol: 'PETR4', quantity: 10, averagePrice: 30, currentPrice: 35, currentIncome: 0, subType: 1 },
    { symbol: 'MXRF11', quantity: 10, averagePrice: 10, currentPrice: 9, currentIncome: null, subType: 2 },
  ]);
  assert.equal(result.monthlyIncome, null);
});
