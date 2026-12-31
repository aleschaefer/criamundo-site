import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assetValueDifference, financeOverviewTotals, financeMonthlyYields } from '../finance-overview.mjs';

test('calcula valor pelos preços médios e rendimento mensal de ações e FIIs', () => {
  const result = financeOverviewTotals([
    { assetType: 1, subType: 1, quantity: 120, averagePrice: 20, currentPrice: 22, currentIncome: 1.2 },
    { assetType: 1, subType: 2, quantity: 10, averagePrice: 100, currentPrice: 95, currentIncome: 0.8 },
    { assetType: 2, subType: 4, quantity: 2, averagePrice: 1000, currentPrice: 1100, currentIncome: 50 }
  ]);
  assert.deepEqual(result, { currentValue: 5790, averageValue: 5400, availableCurrentValue: 0, availableAverageValue: 0, monthlyIncome: 20, stockMonthlyIncome: 12, fiiMonthlyIncome: 8, currentVariableDy: 6.68524, averageVariableDy: 7.05882, currentByCategory: { stocks: 2640, fiis: 950, fixed: 2200, others: 0 }, averageByCategory: { stocks: 2400, fiis: 1000, fixed: 2000, others: 0 }, countByCategory: { stocks: 1, fiis: 1, fixed: 1 } });
});

test('ignora valores inválidos e arredonda o rendimento total em centavos', () => {
  assert.deepEqual(financeOverviewTotals([{ assetType: 1, subType: 2, quantity: 3, averagePrice: 10.01, currentPrice: 11.11, currentIncome: 0.33333 }]), { currentValue: 33.33, averageValue: 30.03, availableCurrentValue: 0, availableAverageValue: 0, monthlyIncome: 1, stockMonthlyIncome: 0, fiiMonthlyIncome: 1, currentVariableDy: 36.0036, averageVariableDy: 39.96004, currentByCategory: { stocks: 0, fiis: 33.33, fixed: 0, others: 0 }, averageByCategory: { stocks: 0, fiis: 30.03, fixed: 0, others: 0 }, countByCategory: { stocks: 0, fiis: 1, fixed: 0 } });
});

test('DY combinado não é calculável sem valor de ações ou FIIs', () => {
  const result = financeOverviewTotals([{ assetType: 2, subType: 4, quantity: 1, averagePrice: 1000, currentPrice: 1100, currentIncome: 50 }]);
  assert.equal(result.currentVariableDy, null);
  assert.equal(result.averageVariableDy, null);
});

test('separa os valores atuais e médios dos ativos classificados como Outros', () => {
  const result = financeOverviewTotals([
    { assetType: 3, subType: 7, quantity: 2, averagePrice: 125.5, currentPrice: 150, currentIncome: 0 }
  ]);

  assert.equal(result.currentValue, 300);
  assert.equal(result.averageValue, 251);
  assert.equal(result.currentByCategory.others, 300);
  assert.equal(result.averageByCategory.others, 251);
});

test('soma somente os ativos disponíveis para entrada em imóvel', () => {
  const result = financeOverviewTotals([
    { assetType: 1, subType: 1, quantity: 2, averagePrice: 10, currentPrice: 12, availableForPropertyEntry: true },
    { assetType: 2, subType: 4, quantity: 3, averagePrice: 20, currentPrice: 25, availableForPropertyEntry: false },
    { assetType: 3, subType: 7, quantity: 1, averagePrice: 30, currentPrice: 40, availableForPropertyEntry: true }
  ]);

  assert.equal(result.availableCurrentValue, 64);
  assert.equal(result.availableAverageValue, 50);
  assert.deepEqual(assetValueDifference(result.availableCurrentValue, result.availableAverageValue), { amount: 14, rate: 0.28 });
});

test('cards destacam DY mensal dos FIIs e separam o combinado com ações', () => {
  const result = financeMonthlyYields(financeOverviewTotals([
    { assetType: 1, subType: 2, quantity: 10, currentPrice: 100, averagePrice: 125, currentIncome: 1 },
    { assetType: 1, subType: 1, quantity: 10, currentPrice: 100, averagePrice: 125, currentIncome: 24 }
  ]));
  assert.deepEqual(result, { currentFii: 1, averageFii: 0.8, currentCombined: 1.5, averageCombined: 1.2 });
  assert.deepEqual(financeMonthlyYields(financeOverviewTotals([])), { currentFii: null, averageFii: null, currentCombined: null, averageCombined: null });
});

test('compara o total e cada classe com seu próprio custo em centavos', () => {
  const totals = financeOverviewTotals([
    {assetType:1,subType:1,quantity:1,averagePrice:28872.60,currentPrice:26083.25},
    {assetType:1,subType:2,quantity:1,averagePrice:658541.48,currentPrice:500811.75},
    {assetType:2,subType:4,quantity:1,averagePrice:98376.05,currentPrice:105981.25}
  ]);
  const total = assetValueDifference(totals.currentValue,totals.averageValue);
  assert.equal(total.amount,-152913.88);
  assert.equal((total.rate*100).toFixed(2),'-19.46');
  for (const [key,amount,rate] of [['stocks',-2789.35,'-9.66'],['fiis',-157729.73,'-23.95'],['fixed',7605.20,'7.73']]) {
    const difference = assetValueDifference(totals.currentByCategory[key],totals.averageByCategory[key]);
    assert.equal(difference.amount,amount);
    assert.equal((difference.rate*100).toFixed(2),rate);
  }
  assert.deepEqual(assetValueDifference(10,0),{amount:10,rate:null});
  assert.deepEqual(assetValueDifference(10,10),{amount:0,rate:0});
});
