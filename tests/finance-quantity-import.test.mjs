import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseRicoQuantities, quantityUpdatesForAssets } from '../finance-quantity-import-model.mjs';
const row = (str, y) => ({ str, transform: [1, 0, 0, 1, 30, y] });
test('lê Quantidade com preço médio definido ou indefinido e milhares', () => {
  const items = [row('BCRI11 Último preço Variação Preço Médio Rentabilidade Quantidade Posição', 700), row('FII BEES R$ 49,01 0,00% R$ 73,87 -33,65% 305 R$ 14.948,05', 680), row('MXRF11 Último preço Variação Preço Médio Rentabilidade Quantidade Posição', 650), row('FII MAXI R$ 8,47 0,00% Indefinido Indefinida 2.585 R$ 21.894,95', 630)];
  assert.deepEqual(parseRicoQuantities(items), [{ symbol: 'BCRI11', quantity: 305, page: 1 }, { symbol: 'MXRF11', quantity: 2585, page: 1 }]);
  assert.deepEqual(parseRicoQuantities([row('Quantidade 400', 700)]), []);
});
test('quantidade exige sigla exata, não aplica a recibos similares nem duplica saldos', () => {
  const assets = [{ id: 'a', revision: 2, symbol: 'BCRI11' }, { id: 'b', revision: 0, symbol: 'BCRI12' }];
  const recognized = [{ symbol: 'BCRI11', quantity: 305 }];
  assert.deepEqual(quantityUpdatesForAssets(assets, recognized), [{ id: 'a', revision: 2, quantity: 305 }]);
  assert.throws(() => quantityUpdatesForAssets(assets, [...recognized, ...recognized]));
  assert.throws(() => quantityUpdatesForAssets([...assets, { ...assets[0], id: 'c' }], recognized));
});

test('reconhece siglas com dígitos e cabeçalho dividido em linhas',()=>{
 assert.deepEqual(parseRicoQuantities([row('B3SA3 Último preço Variação Preço Médio',700),row('Rentabilidade Quantidade Posição',690),row('R$ 14,00 0,00% R$ 13,00 2,00% 100 R$ 1.400,00',670)]),[{symbol:'B3SA3',quantity:100,page:1}]);
});

test('lê B3 por coluna com nome quebrado, sem confundir preço ou renda fixa',async()=>{
 const {parseB3Quantities}=await import('../finance-quantity-import-model.mjs');
 const cell=(str,x,y)=>({str,transform:[1,0,0,1,x,y]});
 const items=[cell('Produto',37,686),cell('Quantidade',392,686),cell('BCRI11 - FUNDO',37,655),cell('NOME CONTINUA',37,644),cell('305',407,650),cell('R$ 45,00',469,650),cell('CDB - BANCO',37,620),cell('10',407,615),cell('DCRA11 - FUNDO',37,580),cell('2.316',407,575)];
 assert.deepEqual(parseB3Quantities(items),[{symbol:'BCRI11',quantity:305,page:1},{symbol:'DCRA11',quantity:2316,page:1}]);
 assert.deepEqual(parseB3Quantities(items.filter(item=>item.str!=='Quantidade')),[]);
 assert.deepEqual(parseB3Quantities([...items,cell('306',408,649)]),[{symbol:'DCRA11',quantity:2316,page:1}]);
});
