import { test } from 'node:test';
import assert from 'node:assert/strict';
import { priceDifferencePercent, matchesPriceFilter, fixedIncomeReturn } from '../finance-price-comparison.mjs';
test('compara preço atual usando preço médio como base', () => {
  assert.equal(priceDifferencePercent({ currentPrice: 120, averagePrice: 100 }), 20);
  assert.equal(priceDifferencePercent({ currentPrice: 75, averagePrice: 100 }), -25);
  assert.equal(priceDifferencePercent({ currentPrice: 100, averagePrice: 100 }), 0);
  assert.equal(priceDifferencePercent({ currentPrice: 10, averagePrice: 0 }), null);
  assert.equal(priceDifferencePercent({ currentPrice: null, averagePrice: 100 }), null);
});
test('filtros distinguem acima, abaixo, iguais e valores indisponíveis', () => {
  const assets = [{currentPrice:120,averagePrice:100},{currentPrice:75,averagePrice:100},{currentPrice:100,averagePrice:100},{currentPrice:10,averagePrice:0}];
  assert.deepEqual(assets.filter(a=>matchesPriceFilter(a,'above')), [assets[0]]);
  assert.deepEqual(assets.filter(a=>matchesPriceFilter(a,'below')), [assets[1]]);
  assert.equal(assets.filter(a=>matchesPriceFilter(a,'')).length, 4);
});

test('renda fixa calcula a taxa mensal equivalente e exige um período para a média', () => {
  const asset = {quantity:10, averagePrice:100, currentPrice:121, entryDate:'2026-12-31', exitDate:'2027-03-01'};
  const result = fixedIncomeReturn(asset);
  assert.equal(result.days,60);
  assert.equal(result.change,21);
  assert.equal(result.monthly.toFixed(2),'10.00');
  assert.equal(fixedIncomeReturn({...asset,currentPrice:81}).monthly.toFixed(2),'-10.00');
  assert.equal(fixedIncomeReturn({...asset,entryDate:null}),null);
  assert.equal(fixedIncomeReturn({...asset,exitDate:null}),null);
  assert.equal(fixedIncomeReturn({...asset,exitDate:asset.entryDate}).monthly,null);
});
