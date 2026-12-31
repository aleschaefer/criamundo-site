import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { validateAction, validateAssetIncomeBatch, validateAssetAveragePriceBatch, validateAssetDeleteBatch } from '../finance-model.mjs';
import { handleFinance } from '../finance-api.mjs';
import { todayInSaoPaulo, validTransactionDate, formatTransactionDate } from '../finance-date.mjs';
import { calculateYields } from '../finance-yield.mjs';
import { assetAllocation } from '../finance-allocation.mjs';
const migration = readFileSync(new URL('../migrations/0001_finance.sql', import.meta.url), 'utf8');
const marketMigration = readFileSync(new URL('../migrations/0002_asset_market_fields.sql', import.meta.url), 'utf8');
const incomeMigration = readFileSync(new URL('../migrations/0003_asset_income.sql', import.meta.url), 'utf8');
const editMigration = readFileSync(new URL('../migrations/0004_finance_edit_delete.sql', import.meta.url), 'utf8');
const timestampMigration = readFileSync(new URL('../migrations/0005_finance_timestamps.sql', import.meta.url), 'utf8');
const dateMigration = readFileSync(new URL('../migrations/0006_transaction_date.sql', import.meta.url), 'utf8');
const fixedIncomeMigration = readFileSync(new URL('../migrations/0007_fixed_income_current_price.sql', import.meta.url), 'utf8');
const subtypeMigration = readFileSync(new URL('../migrations/0008_asset_subtypes.sql', import.meta.url), 'utf8');
const symbolMigration = readFileSync(new URL('../migrations/0017_finance_asset_symbol.sql', import.meta.url), 'utf8');
const identityMigration = readFileSync(new URL('../migrations/0018_finance_asset_identity.sql', import.meta.url), 'utf8');
const ownerMigration = readFileSync(new URL('../migrations/0019_finance_owner.sql', import.meta.url), 'utf8');
const ownerIdentityMigration = readFileSync(new URL('../migrations/0020_finance_owner_identity.sql', import.meta.url), 'utf8');
const independentTotalsMigration = readFileSync(new URL('../migrations/0021_finance_independent_import_totals.sql', import.meta.url), 'utf8');
const fixedIncomeDatesMigration = readFileSync(new URL('../migrations/0022_finance_fixed_income_dates.sql', import.meta.url), 'utf8');
const propertyEntryMigration = readFileSync(new URL('../migrations/0023_finance_property_entry_availability.sql', import.meta.url), 'utf8');
function database() {
  const sql = new DatabaseSync(':memory:');
  sql.exec('PRAGMA foreign_keys = ON');
  sql.exec(migration);
  sql.exec(marketMigration);
  sql.exec(incomeMigration);
  sql.exec(editMigration);
  sql.exec(timestampMigration);
  sql.exec(dateMigration);
  sql.exec(fixedIncomeMigration);
  sql.exec(subtypeMigration);
  sql.exec(symbolMigration);
  sql.exec(identityMigration);
  sql.exec(ownerMigration);
  sql.exec(ownerIdentityMigration);
  sql.exec(independentTotalsMigration);
  sql.exec(fixedIncomeDatesMigration);
  sql.exec(propertyEntryMigration);
  sql.exec(readFileSync(new URL('../migrations/0034_finance_minimum_price.sql', import.meta.url), 'utf8'));
  sql.exec(readFileSync(new URL('../migrations/0039_finance_sales.sql', import.meta.url), 'utf8'));
  sql.exec(readFileSync(new URL('../migrations/0040_finance_monitors.sql', import.meta.url), 'utf8'));
  const prepare = (query) => {
    let args = [];
    const statement = sql.prepare(query);
    return { bind(...values) { args = values; return this; },
      async first() { return statement.get(...args) || null; },
      async run() { return { meta: { changes: statement.run(...args).changes } }; },
      async all() { return { results: statement.all(...args) }; }
    };
  };
  return { sql, prepare, async batch(statements) {
    sql.exec('BEGIN');
    try { const result = await Promise.all(statements.map(statement => statement.all())); sql.exec('COMMIT'); return result; }
    catch (error) { sql.exec('ROLLBACK'); throw error; }
  } };
}
const asset = (values = {}) => ({ type: 'asset', id: crypto.randomUUID(), owner: 'Ale', name: 'Reserva', symbol: 'RESERVA', assetType: 2, subType: 7, quantity: 10, averagePrice: 20, ...values });
const transaction = (assetId, values = {}) => ({ type: 'transaction', id: crypto.randomUUID(), owner: 'Ale', assetId, transactionDate: '2026-08-31', quantity: 10, unitPrice: 30, ...values });
const request = (body, password = 'test-password') => new Request('https://example.test/api/admin/finance', { method: body ? 'POST' : 'GET', headers: { 'x-admin-password': password }, ...(body ? { body: JSON.stringify(body) } : {}) });
const envFor = () => ({ ADMIN_PASSWORD: 'test-password', ALLOW_LEGACY_ADMIN_AUTH: 'true', CONTENT_DB: database() });
test('valida nomes, enum, quantidades inteiras e precisão decimal', () => {
  assert.equal(validateAction(asset({ averagePrice: 12.34 })).value, 123.4);
  assert.equal(validateAction(asset({symbol:'petr4'})).symbol,'PETR4');
  for (const values of [{ owner: 'Outro' }, { name: 'a'.repeat(31) }, { name: ' ' }, { symbol: '' }, { symbol: 'ABCDEFGH' }, { assetType: 0 }, { assetType: '1' }, { quantity: 1.5 }, { quantity: -1 }, { averagePrice: 1.001 }, { averagePrice: 1000000 }, { quantity: 1000, averagePrice: 999999.99 }]) assert.throws(() => validateAction(asset(values)));
  for (const values of [{ quantity: 0 }, { quantity: 1.1 }, { unitPrice: 1.001 }, { unitPrice: -1 }, { unitPrice: Infinity }, { unitPrice: 1000000 }, { unitPrice: undefined }, { quantity: 1000, unitPrice: 999999.99 }]) assert.throws(() => validateAction(transaction('id', values)));
});
test('valida e persiste datas opcionais somente em ativos de renda fixa', async () => {
  const env = envFor();
  const fixed = asset({ id: 'fixed-dates', owner: 'Ana', name: 'CDB COM PRAZO', symbol: 'CDB', assetType: 2, subType: 4, entryDate: '2026-09-12', exitDate: '2028-09-12' });
  const response = await handleFinance(request(fixed), env); assert.equal(response.status, 200);
  const saved = (await response.json()).assets[0];
  assert.equal(saved.entryDate, '2026-09-12'); assert.equal(saved.exitDate, '2028-09-12');
  assert.throws(() => validateAction({ ...fixed, exitDate: '2025-01-01' }));
  assert.throws(() => validateAction({ ...fixed, entryDate: null, exitDate: '2028-09-12' }));
  const variable = validateAction({ ...fixed, id: 'stock-dates', assetType: 1, subType: 1 });
  assert.equal(variable.entryDate, null); assert.equal(variable.exitDate, null);
});
test('disponibilidade para entrada em imóvel começa desmarcada e pode ser alterada', async () => {
  const env = envFor();
  const createdResponse = await handleFinance(request(asset({ id: 'property-entry' })), env);
  assert.equal(createdResponse.status, 200);
  let saved = (await createdResponse.json()).assets.find(item => item.id === 'property-entry');
  assert.equal(saved.availableForPropertyEntry, false);

  const update = asset({ ...saved, type: 'asset', operation: 'update', availableForPropertyEntry: true });
  const updatedResponse = await handleFinance(request(update), env);
  assert.equal(updatedResponse.status, 200);
  saved = (await updatedResponse.json()).assets.find(item => item.id === 'property-entry');
  assert.equal(saved.availableForPropertyEntry, true);
});
test('API persiste nas tabelas e trigger recalcula quantidade, média e valor', async () => {
  const env = envFor(); const a = asset();
  assert.equal((await handleFinance(request(a), env)).status, 200);
  const tx = transaction(a.id);
  const response = await handleFinance(request(tx), env);
  assert.equal(response.status, 200);
  const data = await response.json();
  assert.equal(data.assets[0].quantity, 20);
  assert.equal(data.assets[0].averagePrice, 25);
  assert.equal(data.assets[0].total, 500);
  assert.equal(data.transactions[0].name, a.name);
  assert.equal(data.transactions[0].assetType, a.assetType);
  assert.equal(data.assets[0].owner, 'Ale'); assert.equal(data.transactions[0].owner, 'Ale');
  // Repetir o mesmo envio após uma falha de rede não duplica a transação.
  await handleFinance(request(tx), env);
  const saved = await (await handleFinance(request(), env)).json();
  assert.equal(saved.transactions.length, 1);
  assert.equal(saved.total, 500);
});
test('atualiza em lote os rendimentos de ações e FIIs', async () => {
  const env = envFor();
  const action = asset({ id: 'action', name: 'BANCO', symbol: 'BBAS3', assetType: 1, subType: 1 });
  const fii = asset({ id: 'fii', name: 'FUNDO', symbol: 'BCRI11', assetType: 1, subType: 2 });
  await handleFinance(request(action), env); await handleFinance(request(fii), env);
  const batch = { type: 'asset-income-batch', items: [{ id: 'action', revision: 0, currentIncome: 0.14 }, { id: 'fii', revision: 0, currentIncome: 0.75 }] };
  assert.equal(validateAssetIncomeBatch(batch).items.length, 2);
  assert.throws(() => validateAssetIncomeBatch({ ...batch, items: [batch.items[0], batch.items[0]] }));
  const response = await handleFinance(request(batch), env); assert.equal(response.status, 200);
  const data = await response.json();
  assert.equal(data.assets.find(item => item.id === 'action').currentIncome, 0.14);
  assert.equal(data.assets.find(item => item.id === 'fii').currentIncome, 0.75);
});
test('atualiza em lote os preços médios e o custo acumulado sem alterar a cotação atual', async () => {
  const env = envFor(); const fii = asset({ id: 'fii-price', name: 'FUNDO', symbol: 'MCCI11', assetType: 1, subType: 2, quantity: 275, averagePrice: 90, currentPrice: 90 });
  await handleFinance(request(fii), env);
  const batch = { type: 'asset-average-price-batch', items: [{ id: fii.id, revision: 0, averagePrice: 91.82 }] };
  assert.equal(validateAssetAveragePriceBatch(batch).items[0].averagePrice, 91.82);
  assert.throws(() => validateAssetAveragePriceBatch({ ...batch, items: [{ ...batch.items[0], averagePrice: 1.001 }] }));
  const response = await handleFinance(request(batch), env); assert.equal(response.status, 200);
  const updated = (await response.json()).assets[0]; assert.equal(updated.averagePrice, 91.82); assert.equal(updated.total, 25250.5); assert.equal(updated.currentPrice, 90);
});
test('atualiza em lote os preços atuais sem alterar o preço médio nem o custo acumulado', async () => {
  const env = envFor(); const fii = asset({ id: 'fii-current-price', name: 'FUNDO', symbol: 'MXRF11', assetType: 1, subType: 2, quantity: 100, averagePrice: 8.5, currentPrice: 8.5 });
  await handleFinance(request(fii), env);
  const batch = { type: 'asset-current-price-batch', items: [{ id: fii.id, revision: 0, currentPrice: 9.15 }] };
  const response = await handleFinance(request(batch), env); assert.equal(response.status, 200);
  const updated = (await response.json()).assets[0];
  assert.equal(updated.currentPrice, 9.15); assert.equal(updated.averagePrice, 8.5); assert.equal(updated.total, 850);
});
test('exclui em lote somente ativos sem transações vinculadas', async () => {
  const env = envFor(); const first = asset({ id: 'delete-one' }); const second = asset({ id: 'delete-two', name: 'OUTRO ATIVO', symbol: 'OUTRO' });
  await handleFinance(request(first), env); await handleFinance(request(second), env);
  const batch = { type: 'asset-delete-batch', items: [{ id: first.id, revision: 0 }, { id: second.id, revision: 0 }] };
  assert.equal(validateAssetDeleteBatch(batch).items.length, 2);
  assert.throws(() => validateAssetDeleteBatch({ ...batch, items: [batch.items[0], batch.items[0]] }));
  const response = await handleFinance(request(batch), env); assert.equal(response.status, 200); assert.equal((await response.json()).assets.length, 0);
});
test('importação B3 permite mesmo nome com siglas diferentes e atualiza a combinação exata', async () => {
  const env = envFor();
  const imported = (id, symbol, quantity, total) => ({ id, owner: 'Ana', symbol, name: 'PATRIA RENDA URBANA - FII', assetType: 1, subType: 2, quantity, currentPrice: total / quantity, total });
  let response = await handleFinance(request({ type: 'asset-import', items: [imported('one', 'HGRU11', 2, 200), imported('two', 'HGRU12', 3, 300)] }), env);
  assert.equal(response.status, 200);
  let data = await response.json(); assert.equal(data.assets.length, 2);
  response = await handleFinance(request({ type: 'asset-import', items: [imported('retry', 'HGRU11', 4, 440)] }), env);
  assert.equal(response.status, 200); data = await response.json();
  assert.equal(data.assets.length, 2);
  const updated = data.assets.find(asset => asset.symbol === 'HGRU11');
  assert.equal(updated.quantity, 4); assert.equal(updated.averagePrice, 100); assert.equal(updated.currentPrice, 100); assert.equal(updated.total, 400);
  response = await handleFinance(request({ type: 'asset-import', items: [{ ...imported('ale', 'HGRU11', 5, 600), owner: 'Ale' }] }), env);
  assert.equal(response.status, 200); data = await response.json();
  assert.equal(data.assets.length, 3);
  assert.equal(data.assets.find(asset => asset.owner === 'Ana' && asset.symbol === 'HGRU11').quantity, 4);
  assert.equal(data.assets.find(asset => asset.owner === 'Ale' && asset.symbol === 'HGRU11').quantity, 5);
});
test('reimportação B3 atualiza somente a quantidade e recalcula o valor da renda variável', async () => {
  const env = envFor();
  const original = asset({ id: 'variable', owner: 'Ale', name: 'Nome cadastrado', symbol: 'PETR4', assetType: 1, subType: 1, quantity: 10, averagePrice: 20, currentPrice: 30, currentIncome: 4 });
  await handleFinance(request(original), env);
  const imported = { type: 'asset-import', items: [{ id: 'ignored', owner: 'Ale', name: 'Nome cadastrado', symbol: 'PETR4', assetType: 1, subType: 1, quantity: 25, currentPrice: 99, total: 1250 }] };
  const response = await handleFinance(request(imported), env); assert.equal(response.status, 200);
  const updated = (await response.json()).assets[0];
  assert.equal(updated.quantity, 25); assert.equal(updated.total, 750);
  assert.equal(updated.averagePrice, 20); assert.equal(updated.currentPrice, 30); assert.equal(updated.currentIncome, 4);
  assert.equal(updated.name, 'Nome cadastrado'); assert.equal(updated.symbol, 'PETR4'); assert.equal(updated.assetType, 1); assert.equal(updated.subType, 1);
});
test('reimportação B3 atualiza somente saldos e preços de renda fixa', async () => {
  const env = envFor();
  const original = asset({ id: 'fixed', owner: 'Ana', name: 'CDB cadastrado', symbol: 'CDB', assetType: 2, subType: 4, quantity: 2, averagePrice: 100, currentPrice: 110, currentIncome: 7 });
  await handleFinance(request(original), env);
  const imported = { type: 'asset-import', items: [{ id: 'ignored', owner: 'Ana', name: 'CDB cadastrado', symbol: 'CDB', assetType: 2, subType: 4, quantity: 5, currentPrice: 220, total: 1000 }] };
  const response = await handleFinance(request(imported), env); assert.equal(response.status, 200);
  const updated = (await response.json()).assets[0];
  assert.equal(updated.quantity, 5); assert.equal(updated.averagePrice, 200); assert.equal(updated.currentPrice, 220); assert.equal(updated.total, 1000);
  assert.equal(updated.currentIncome, 0); assert.equal(updated.name, 'CDB cadastrado'); assert.equal(updated.owner, 'Ana');
  assert.equal(updated.symbol, 'CDB'); assert.equal(updated.assetType, 2); assert.equal(updated.subType, 4);
});
test('importação B3 reconhece ativo legado sem sigla e preserva seus dados cadastrais', async () => {
  const env = envFor();
  env.CONTENT_DB.sql.exec("INSERT INTO finance_assets(id,name,type,subtype,quantity,average_price,value,current_price) VALUES('legacy','BCO BRASIL S.A.',1,1,1,10,10,10)");
  const response = await handleFinance(request({ type: 'asset-import', items: [{ id: 'new', owner: 'Ale', symbol: 'BBAS3', name: 'BCO BRASIL S.A.', assetType: 1, subType: 1, quantity: 505, currentPrice: 22.52, total: 11372.6 }] }), env);
  assert.equal(response.status, 200);
  const data = await response.json(); assert.equal(data.assets.length, 1);
  assert.equal(data.assets[0].id, 'legacy'); assert.equal(data.assets[0].symbol, null); assert.equal(data.assets[0].quantity, 505); assert.equal(data.assets[0].averagePrice, 10); assert.equal(data.assets[0].currentPrice, 10); assert.equal(data.assets[0].total, 5050);
});
test('migração 0018 inclui a sigla na unicidade e preserva ativos e transações', () => {
  const sql = new DatabaseSync(':memory:'); sql.exec('PRAGMA foreign_keys=ON');
  for (const script of [migration, marketMigration, incomeMigration, editMigration, timestampMigration, dateMigration, fixedIncomeMigration, subtypeMigration, symbolMigration]) sql.exec(script);
  sql.exec("INSERT INTO finance_assets(id,name,symbol,type,subtype,quantity,average_price,value,current_price) VALUES('a','MESMO FUNDO','HGRU11',1,2,1,10,10,10)");
  sql.exec("INSERT INTO finance_transactions(id,asset_id,name,type,subtype,quantity,value,transaction_date) VALUES('t','a','MESMO FUNDO',1,2,1,10,'2026-09-01')");
  sql.exec(identityMigration);
  sql.exec("INSERT INTO finance_assets(id,name,symbol,type,subtype,quantity,average_price,value,current_price) VALUES('b','MESMO FUNDO','HGRU12',1,2,1,20,20,20)");
  assert.equal(sql.prepare('SELECT count(*) AS count FROM finance_assets').get().count, 2);
  assert.equal(sql.prepare("SELECT asset_id FROM finance_transactions WHERE id='t'").get().asset_id, 'a');
  assert.equal(sql.prepare('PRAGMA foreign_key_check').all().length, 0);
});
test('migração 0019 preserva dados, atribui Ale aos antigos e valida proprietário', () => {
  const sql = new DatabaseSync(':memory:'); sql.exec('PRAGMA foreign_keys=ON');
  for (const script of [migration, marketMigration, incomeMigration, editMigration, timestampMigration, dateMigration, fixedIncomeMigration, subtypeMigration, symbolMigration, identityMigration]) sql.exec(script);
  sql.exec("INSERT INTO finance_assets(id,name,symbol,type,subtype,quantity,average_price,value,current_price) VALUES('a','ATIVO','ATV1',1,1,1,10,10,10)");
  sql.exec("INSERT INTO finance_transactions(id,asset_id,name,type,subtype,quantity,value,transaction_date) VALUES('t','a','ATIVO',1,1,1,10,'2026-09-01')");
  sql.exec(ownerMigration);
  assert.equal(sql.prepare("SELECT owner FROM finance_assets WHERE id='a'").get().owner, 'Ale');
  assert.equal(sql.prepare("SELECT owner FROM finance_transactions WHERE id='t'").get().owner, 'Ale');
  sql.exec("UPDATE finance_assets SET owner='Ana' WHERE id='a'");
  assert.throws(() => sql.exec("UPDATE finance_transactions SET owner='Outro' WHERE id='t'"));
});
test('migração 0020 separa a identidade do mesmo ativo por proprietário', () => {
  const sql = new DatabaseSync(':memory:'); sql.exec('PRAGMA foreign_keys=ON');
  for (const script of [migration, marketMigration, incomeMigration, editMigration, timestampMigration, dateMigration, fixedIncomeMigration, subtypeMigration, symbolMigration, identityMigration, ownerMigration]) sql.exec(script);
  sql.exec("INSERT INTO finance_assets(id,owner,name,symbol,type,subtype,quantity,average_price,value,current_price) VALUES('ale','Ale','BANCO','BBAS3',1,1,1,10,10,10)");
  sql.exec("INSERT INTO finance_transactions(id,owner,asset_id,name,type,subtype,quantity,value,transaction_date) VALUES('tx','Ale','ale','BANCO',1,1,1,10,'2026-09-01')");
  sql.exec("UPDATE finance_assets SET owner='Ana' WHERE id='ale'");
  sql.exec(ownerIdentityMigration);
  assert.equal(sql.prepare("SELECT owner FROM finance_transactions WHERE id='tx'").get().owner, 'Ana');
  sql.exec("INSERT INTO finance_assets(id,owner,name,symbol,type,subtype,quantity,average_price,value,current_price) VALUES('ale2','Ale','BANCO','BBAS3',1,1,2,10,20,10)");
  assert.equal(sql.prepare("SELECT count(*) AS count FROM finance_assets WHERE symbol='BBAS3'").get().count, 2);
  assert.throws(() => sql.exec("INSERT INTO finance_assets(id,owner,name,symbol,type,subtype,quantity,average_price,value,current_price) VALUES('ana2','Ana','BANCO','BBAS3',1,1,3,10,30,10)"));
  assert.equal(sql.prepare('PRAGMA foreign_key_check').all().length, 0);
});
test('média arredondada não perde centavos no custo acumulado', async () => {
  const env = envFor(); const a = asset({ quantity: 0, averagePrice: 0 });
  await handleFinance(request(a), env);
  let response = await handleFinance(request(transaction(a.id, { quantity: 3, unitPrice: 3.33 })), env);
  let data = await response.json();
  assert.equal(data.assets[0].averagePrice, 3.33);
  assert.equal(data.total, 9.99);
  response = await handleFinance(request(transaction(a.id, { quantity: 1, unitPrice: 1 })), env);
  data = await response.json();
  assert.equal(data.assets[0].averagePrice, 2.75);
  assert.equal(data.total, 10.99);
});
test('limite excedido reverte também o INSERT de transação', async () => {
  const env = envFor(); const a = asset({ quantity: 100, averagePrice: 999999.99 });
  await handleFinance(request(a), env);
  const response = await handleFinance(request(transaction(a.id, { unitPrice: 1, quantity: 1 })), env);
  assert.equal(response.status, 400);
  const data = await (await handleFinance(request(), env)).json();
  assert.equal(data.transactions.length, 0);
  assert.equal(data.assets[0].quantity, 100);
  assert.equal(data.total, 99999999);
});
test('banco rejeita campos inválidos e relacionamento incorreto e recalcula edição/exclusão', () => {
  const { sql } = database();
  sql.exec("INSERT INTO finance_assets (id, name, type, quantity, average_price, value, subtype) VALUES ('a','ABC',1,1,10,10,1)");
  const insert = sql.prepare("INSERT INTO finance_transactions (id, asset_id, name, type, quantity, value, transaction_date, subtype) VALUES (?, ?, ?, ?, ?, ?, '2026-08-31',1)");
  for (const args of [['t','a','ABC',1,1.5,10], ['t','a','ABC',1,1,1.001], ['t','a','ABC',6,1,10], ['t','missing','ABC',1,1,10], ['t','a','Wrong',1,1,10]]) assert.throws(() => insert.run(...args));
  insert.run('t','a','ABC',1,1,10);
  sql.exec("UPDATE finance_transactions SET value = 100 WHERE id = 't'");
  assert.equal(sql.prepare("SELECT value FROM finance_assets WHERE id = 'a'").get().value, 110);
  sql.exec("DELETE FROM finance_transactions WHERE id = 't'");
  assert.equal(sql.prepare("SELECT value FROM finance_assets WHERE id = 'a'").get().value, 10);
});
test('autorização, ativo inexistente e duplicidade', async () => {
  const env = envFor();
  assert.equal((await handleFinance(request(null, ''), env)).status, 401);
  assert.equal((await handleFinance(request(asset(), 'wrong'), env)).status, 401);
  assert.equal((await handleFinance(request(transaction('missing')), env)).status, 400);
  assert.equal((await handleFinance(request(asset()), env)).status, 200);
  assert.equal((await handleFinance(request(asset()), env)).status, 409);
});
test('script único pode ser reaplicado sem alterar saldos e histórico', () => {
  const { sql } = database();
  sql.exec("INSERT INTO finance_assets (id, name, type, quantity, average_price, value, subtype) VALUES ('a','ABC',1,1,10,10,1)");
  sql.exec("INSERT INTO finance_transactions (id, asset_id, name, type, quantity, value, transaction_date, subtype) VALUES ('t','a','ABC',1,2,30,'2026-08-31',1)");
  sql.exec(migration);
  assert.equal(sql.prepare('SELECT count(*) AS count FROM finance_transactions').get().count, 1);
  const asset = sql.prepare("SELECT quantity, average_price, value FROM finance_assets WHERE id = 'a'").get();
  assert.equal(asset.quantity, 3);
  assert.equal(asset.average_price, 13.33);
  assert.equal(asset.value, 40);
  assert.equal(sql.prepare("SELECT count(*) AS count FROM sqlite_master WHERE type = 'table' AND name = 'finance_state'").get().count, 0);
});
test('rendimento com cinco casas, DY calculados e restrição a Ação/FII', async () => {
  for (const subType of [1, 2]) {
    const assetType = 1;
    const env = envFor();
    const omitted = asset({ subType, assetType });
    let data = await (await handleFinance(request(omitted), env)).json();
    assert.equal(data.assets[0].currentIncome, 0);
    assert.equal(data.assets[0].currentDy, 0);
    assert.equal(data.assets[0].averageDy, 0);
    const explicit = asset({ name: 'Cotação', subType, assetType, currentPrice: 25, currentIncome: 0.12345, currentDy: 999, averageDy: 999 });
    data = await (await handleFinance(request(explicit), env)).json();
    let saved = data.assets.find(item => item.id === explicit.id);
    assert.equal(saved.currentIncome, 0.12345);
    assert.equal(saved.currentDy, 0.12345 / 25 * 100);
    assert.equal(saved.averageDy, 0.12345 / 20 * 100);
    data = await (await handleFinance(request(transaction(explicit.id)), env)).json();
    saved = data.assets.find(item => item.id === explicit.id);
    assert.equal(saved.averagePrice, 25);
    assert.equal(saved.averageDy, saved.currentDy);
    assert.equal(saved.currentIncome, 0.12345);
    const zero = validateAction(asset({ subType, assetType, currentPrice: 0, currentIncome: 0 }));
    assert.equal(zero.currentPrice, 0); assert.equal(zero.currentIncome, 0);
    const blank = validateAction(asset({ subType, assetType, currentPrice: '', currentIncome: '' }));
    assert.equal(blank.currentPrice, null); assert.equal(blank.currentIncome, 0);
    for (const values of [{ currentPrice: -1 }, { currentPrice: 1.001 }, { currentPrice: 1000000 }, { currentIncome: -1 }, { currentIncome: NaN }, { currentIncome: 0.123456 }, { currentIncome: 100 }]) {
      assert.throws(() => validateAction(asset({ subType, assetType, ...values })));
    }
    assert.equal(validateAction(asset({ subType, assetType, currentIncome: 99.99999 })).currentIncome, 99.99999);
  }
  for (const [assetType, subType] of [[1, 3], [3, 7]]) {
    const value = validateAction(asset({ subType, assetType, currentPrice: 100, currentIncome: 10 }));
    assert.equal(value.currentPrice, null); assert.equal(value.currentIncome, 0);
  }
});
test('migração preserva registros e aplica os padrões aos ativos existentes', () => {
  const sql = new DatabaseSync(':memory:');
  sql.exec(migration);
  sql.exec("INSERT INTO finance_assets VALUES ('old','ABC',1,2,10,20)");
  sql.exec(marketMigration);
  const value = sql.prepare("SELECT COALESCE(current_price, average_price) AS price, current_dy AS dy, quantity, value FROM finance_assets WHERE id='old'").get();
  assert.equal(value.price, 10); assert.equal(value.dy, 0);
  assert.equal(value.quantity, 2); assert.equal(value.value, 20);
  assert.throws(() => sql.exec("UPDATE finance_assets SET current_price=-1 WHERE id='old'"));
  assert.throws(() => sql.exec("UPDATE finance_assets SET current_dy=1.001 WHERE id='old'"));
});
test('schema completo inclui os campos atuais para banco novo', () => {
  const sql = new DatabaseSync(':memory:');
  sql.exec(readFileSync(new URL('../schema.sql', import.meta.url), 'utf8'));
  sql.exec("INSERT INTO finance_assets (id,name,type,quantity,average_price,value,current_price,current_dy,subtype) VALUES ('a','ABC',1,1,10,10,12.34,5.67,1)");
  const saved = sql.prepare('SELECT current_dy, available_for_property_entry FROM finance_assets').get();
  assert.equal(saved.current_dy, 5.67);
  assert.equal(saved.available_for_property_entry, 0);
  assert.throws(() => sql.exec('UPDATE finance_assets SET available_for_property_entry=2'));
});
test('distribuição consolida siglas, separa aplicações e distingue grupo de carteira', () => {
  const [variable, fixed, other] = assetAllocation([
    {assetType:1, subType:1, symbol:'PETR4', owner:'Ale', total:10},
    {assetType:1, subType:1, symbol:'PETR4', owner:'Ana', total:15},
    {assetType:1, subType:2, symbol:'MXRF11', total:75},
    {assetType:2, subType:4, name:'Banco', id:'a', total:50},
    {assetType:2, subType:4, name:'Banco', id:'b', total:50},
    {assetType:3, name:'Carro', total:0}
  ]);
  assert.deepEqual(variable.holdings.map(item=>[item.label,item.amount,item.groupPercent,item.percent]),
    [['MXRF11',75,75,37.5],['PETR4',25,25,12.5]]);
  assert.equal(fixed.holdings.length,2);
  assert.equal(fixed.holdings[0].groupPercent,50);
  assert.equal(fixed.holdings[0].percent,25);
  assert.deepEqual(other.holdings,[]);
});

test('gráfico recalcula grupos e ativos pelo valor atual e permite voltar ao custo', () => {
  const assets = [
    {assetType:1, subType:1, symbol:'ABCD3', quantity:2, currentPrice:30, total:10},
    {assetType:1, subType:2, symbol:'ABCD11', quantity:4, currentPrice:5, total:30},
    {assetType:2, subType:4, name:'CDB', quantity:2, currentPrice:10, total:10},
    {assetType:3, name:'Outro', quantity:1, currentPrice:null, averagePrice:100, total:100}
  ];
  const current = assetAllocation(assets,'current');
  assert.deepEqual(current.map(item=>item.amount),[80,20,100]);
  assert.deepEqual(current.map(item=>item.percent),[40,10,50]);
  assert.deepEqual(current[0].holdings.map(item=>[item.label,item.groupPercent,item.percent]),
    [['ABCD3',75,30],['ABCD11',25,10]]);
  const purchase = assetAllocation(assets,'purchase');
  assert.deepEqual(purchase,assetAllocation(assets));
  assert.equal(purchase[0].holdings[0].label,'ABCD11');
  assert.equal(assetAllocation([{...assets[0],currentPrice:0}],'current')[0].amount,0);
});

test('pizza agrupa custos em centavos para os três tipos sem usar a cotação', () => {
  const allocation = assetAllocation([
    { assetType: 1, total: .1, currentPrice: 100 },
    { assetType: 1, total: .2, currentPrice: 500 },
    { assetType: 2, total: .3 },
    { assetType: 3, total: .6 },
    { assetType: 4, total: 0 },
    { assetType: 5, total: 0 }
  ]);
  assert.deepEqual(allocation.map(item => item.amount), [.3, .3, .6]);
  assert.deepEqual(allocation.map(item => item.percent), [25, 25, 50]);
  assert.ok(assetAllocation([]).every(item => item.percent === 0));
  assert.equal(assetAllocation([{ assetType: 2, total: 10 }])[1].percent, 100);
});
test('DY: fórmulas sem anualização, preços zero e fallback após transação', async () => {
  assert.deepEqual(calculateYields(1, 25, 20), { currentDy: 4, averageDy: 5 });
  assert.deepEqual(calculateYields(1, 0, 0), { currentDy: null, averageDy: null });
  assert.deepEqual(calculateYields(0, 10, 10), { currentDy: 0, averageDy: 0 });
  const env = envFor();
  const a = asset({ assetType: 1, subType: 1, currentIncome: 1 });
  let saved = (await (await handleFinance(request(a), env)).json()).assets[0];
  assert.equal(saved.currentPrice, 20); assert.equal(saved.currentDy, 5);
  saved = (await (await handleFinance(request(transaction(a.id)), env)).json()).assets[0];
  assert.equal(saved.currentPrice, 25); assert.equal(saved.currentDy, 4); assert.equal(saved.averageDy, 4);
  const empty = asset({ name: 'Sem saldo', assetType: 1, subType: 1, quantity: 0, averagePrice: 0, currentPrice: 0, currentIncome: 1 });
  const rows = (await (await handleFinance(request(empty), env)).json()).assets;
  saved = rows.find(item => item.id === empty.id);
  assert.equal(saved.currentDy, null); assert.equal(saved.averageDy, null);
});
test('migração 0003 preserva saldos e DY legado e valida cinco casas no banco', () => {
  const sql = new DatabaseSync(':memory:');
  sql.exec(migration); sql.exec(marketMigration);
  sql.exec("INSERT INTO finance_assets (id,name,type,quantity,average_price,value,current_dy) VALUES ('a','ABC',1,1,10,10,5)");
  sql.exec(incomeMigration);
  let value = sql.prepare("SELECT * FROM finance_assets WHERE id='a'").get();
  assert.equal(value.current_dy, 5); assert.equal(value.current_income, 0);
  assert.equal(value.quantity, 1); assert.equal(value.value, 10);
  sql.exec("UPDATE finance_assets SET current_income=0.12345 WHERE id='a'");
  assert.equal(sql.prepare("SELECT current_income FROM finance_assets WHERE id='a'").get().current_income, .12345);
  assert.throws(() => sql.exec("UPDATE finance_assets SET current_income=0.123456 WHERE id='a'"));
  assert.throws(() => sql.exec("UPDATE finance_assets SET current_income=100 WHERE id='a'"));
  assert.throws(() => sql.exec("UPDATE finance_assets SET current_income=-1 WHERE id='a'"));
});
test('transação calcula quantidade × valor unitário sem confiar no total enviado', async () => {
  const env = envFor(); const a = asset({ quantity: 0, averagePrice: 0 });
  await handleFinance(request(a), env);
  const input = transaction(a.id, { quantity: 3, unitPrice: 12.34, value: 999 });
  assert.equal(validateAction(input).value, 37.02);
  const response = await handleFinance(request(input), env);
  assert.equal(response.status, 200);
  const data = await response.json();
  assert.equal(data.transactions[0].value, 37.02);
  assert.equal(data.assets[0].quantity, 3);
  assert.equal(data.assets[0].averagePrice, 12.34);
  assert.equal(data.total, 37.02);
  assert.equal(validateAction(transaction(a.id, { unitPrice: 0 })).value, 0);
});
const snapshot = async env => (await handleFinance(request(), env)).json();
const mutate = (record, type, operation, changes = {}) => ({ ...record, type, operation, ...changes });
test('editar e excluir transações preserva saldo de abertura e bloqueia versões antigas', async () => {
  const env = envFor(); const a = asset();
  await handleFinance(request(a), env);
  await handleFinance(request(transaction(a.id)), env);
  let data = await snapshot(env); let tx = data.transactions[0];
  const update = mutate(tx, 'transaction', 'update', { quantity: 5, unitPrice: 10 });
  assert.equal((await handleFinance(request(update), env)).status, 200);
  data = await snapshot(env);
  assert.equal(data.assets[0].quantity, 15); assert.equal(data.assets[0].total, 250);
  assert.equal(data.assets[0].averagePrice, 16.67);
  assert.equal((await handleFinance(request(update), env)).status, 409);
  assert.equal((await handleFinance(request(mutate(tx, 'transaction', 'delete')), env)).status, 409);
  tx = data.transactions[0];
  assert.equal((await handleFinance(request(mutate(tx, 'transaction', 'delete')), env)).status, 200);
  data = await snapshot(env);
  assert.equal(data.assets[0].quantity, 10); assert.equal(data.assets[0].total, 200);
  assert.equal(data.assets[0].averagePrice, 20); assert.equal(data.transactions.length, 0);
});
test('transação pode mudar de ativo e excluir última entrada zera o saldo', async () => {
  const env = envFor(); const a = asset({ quantity: 0, averagePrice: 0 }); const b = asset({ name: 'Outro' });
  await handleFinance(request(a), env); await handleFinance(request(b), env);
  await handleFinance(request(transaction(a.id)), env);
  let data = await snapshot(env);
  assert.equal((await handleFinance(request(mutate(data.transactions[0], 'transaction', 'update', { assetId: b.id, quantity: 2, unitPrice: 5 })), env)).status, 200);
  data = await snapshot(env);
  assert.equal(data.assets.find(x => x.id === a.id).total, 0);
  assert.equal(data.assets.find(x => x.id === a.id).averagePrice, 0);
  assert.equal(data.assets.find(x => x.id === b.id).total, 210);
  assert.equal(data.transactions[0].name, b.name);
});
test('editar ativo preserva custo arredondado e propaga nome/tipo sem apagar histórico', async () => {
  const env = envFor(); const a = asset({ quantity: 1, averagePrice: 10 });
  await handleFinance(request(a), env); await handleFinance(request(transaction(a.id, { quantity: 2, unitPrice: 10.01 })), env);
  let data = await snapshot(env); let saved = data.assets[0]; const before = saved.total;
  const update = mutate(saved, 'asset', 'update', { name: 'Novo nome', assetType: 1, subType: 1, currentIncome: .12, currentPrice: 30 });
  assert.equal((await handleFinance(request(update), env)).status, 200);
  data = await snapshot(env);
  assert.equal(data.assets[0].total, before);
  assert.equal(data.assets[0].currentIncome, .12);
  assert.equal(data.transactions[0].name, 'Novo nome'); assert.equal(data.transactions[0].assetType, 1);
  assert.equal((await handleFinance(request(mutate(data.assets[0], 'asset', 'update', { quantity: 99 })), env)).status, 409);
  assert.equal((await handleFinance(request(mutate(data.assets[0], 'asset', 'delete')), env)).status, 409);
  assert.equal((await snapshot(env)).transactions.length, 1);
});
test('ativo sem transações permite editar saldo e excluir; escrita exige senha', async () => {
  const env = envFor(); const a = asset();
  await handleFinance(request(a), env);
  let data = await snapshot(env);
  assert.equal((await handleFinance(request(mutate(data.assets[0], 'asset', 'update', { quantity: 5, averagePrice: 2 })), env)).status, 200);
  data = await snapshot(env); assert.equal(data.total, 10);
  const remove = mutate(data.assets[0], 'asset', 'delete');
  assert.equal((await handleFinance(request(remove, 'wrong'), env)).status, 401);
  assert.equal((await handleFinance(request(remove), env)).status, 200);
  assert.equal((await snapshot(env)).assets.length, 0);
});
test('edição fora dos limites é revertida junto com o histórico', async () => {
  const env = envFor(); const a = asset({ quantity: 100, averagePrice: 999999.98 });
  await handleFinance(request(a), env); await handleFinance(request(transaction(a.id, { quantity: 1, unitPrice: 1 })), env);
  const before = await snapshot(env);
  const response = await handleFinance(request(mutate(before.transactions[0], 'transaction', 'update', { quantity: 2, unitPrice: 1 })), env);
  assert.equal(response.status, 400);
  assert.deepEqual(await snapshot(env), before);
});
test('migração 0004 preserva registros, histórico e chaves estrangeiras', () => {
  const sql = new DatabaseSync(':memory:'); sql.exec('PRAGMA foreign_keys=ON');
  sql.exec(migration); sql.exec(marketMigration); sql.exec(incomeMigration);
  sql.exec("INSERT INTO finance_assets (id,name,type,quantity,average_price,value) VALUES ('a','ABC',1,1,10,10)");
  sql.exec("INSERT INTO finance_transactions (id,asset_id,name,type,quantity,value) VALUES ('t','a','ABC',1,2,30)");
  sql.exec(editMigration);
  assert.equal(sql.prepare('SELECT value FROM finance_assets').get().value, 40);
  assert.equal(sql.prepare('SELECT value FROM finance_transactions').get().value, 30);
  assert.equal(sql.prepare('PRAGMA foreign_key_check').all().length, 0);
  sql.exec("DELETE FROM finance_transactions WHERE id='t'");
  assert.equal(sql.prepare('SELECT value FROM finance_assets').get().value, 10);
});
test('data de inclusão é preservada e última atualização vem do banco, não do cliente', async () => {
  const env = envFor();
  let now = '2026-08-31T12:00:00.000Z';
  env.CONTENT_DB.sql.function('strftime', { varargs: true }, () => now);
  const a = asset({ createdAt: '2000-01-01T00:00:00Z', updatedAt: '2000-01-01T00:00:00Z' });
  await handleFinance(request(a), env);
  let data = await snapshot(env);
  assert.equal(data.assets[0].createdAt, now); assert.equal(data.assets[0].updatedAt, now);
  const createdAt = now;
  now = '2026-08-31T13:00:00.000Z';
  await handleFinance(request(mutate(data.assets[0], 'asset', 'update', { name: 'Renomeado', updatedAt: createdAt })), env);
  data = await snapshot(env);
  assert.equal(data.assets[0].createdAt, createdAt); assert.equal(data.assets[0].updatedAt, now);
  // Leituras e reenvios de criação não substituem a data persistida.
  now = '2026-08-31T14:00:00.000Z';
  await handleFinance(request(a), env);
  data = await snapshot(env); assert.equal(data.assets[0].updatedAt, '2026-08-31T13:00:00.000Z');
});
test('transação registra inclusão/edição e atualiza a data do ativo inclusive ao excluir', async () => {
  const env = envFor();
  let now = '2026-08-31T12:00:00.000Z';
  env.CONTENT_DB.sql.function('strftime', { varargs: true }, () => now);
  const a = asset(); await handleFinance(request(a), env);
  now = '2026-08-31T13:00:00.000Z';
  await handleFinance(request(transaction(a.id)), env);
  let data = await snapshot(env); const txCreated = now;
  assert.equal(data.transactions[0].createdAt, now); assert.equal(data.transactions[0].updatedAt, now);
  assert.equal(data.assets[0].updatedAt, now);
  now = '2026-08-31T14:00:00.000Z';
  await handleFinance(request(mutate(data.transactions[0], 'transaction', 'update', { quantity: 5, unitPrice: 10 })), env);
  data = await snapshot(env);
  assert.equal(data.transactions[0].createdAt, txCreated); assert.equal(data.transactions[0].updatedAt, now);
  assert.equal(data.assets[0].updatedAt, now);
  now = '2026-08-31T15:00:00.000Z';
  await handleFinance(request(mutate(data.transactions[0], 'transaction', 'delete')), env);
  data = await snapshot(env);
  assert.equal(data.assets[0].updatedAt, now); assert.equal(data.assets[0].createdAt, '2026-08-31T12:00:00.000Z');
});
test('migração 0005 preserva datas conhecidas e não inventa datas para registros antigos', () => {
  const sql = new DatabaseSync(':memory:'); sql.exec('PRAGMA foreign_keys=ON');
  sql.exec(migration); sql.exec(marketMigration); sql.exec(incomeMigration); sql.exec(editMigration);
  sql.exec("INSERT INTO finance_assets (id,name,type,quantity,average_price,value) VALUES ('a','ABC',1,1,10,10)");
  sql.exec("INSERT INTO finance_transactions (id,asset_id,name,type,quantity,value,created_at) VALUES ('t','a','ABC',1,2,30,'2026-08-01T12:00:00.000Z')");
  sql.exec("INSERT INTO finance_transactions (id,asset_id,name,type,quantity,value,created_at,revision) VALUES ('edited','a','ABC',1,1,10,'2026-08-01T12:00:00.000Z',1)");
  sql.exec(timestampMigration);
  assert.equal(sql.prepare('SELECT created_at FROM finance_assets').get().created_at, null);
  assert.equal(sql.prepare('SELECT updated_at FROM finance_assets').get().updated_at, null);
  assert.equal(sql.prepare("SELECT updated_at FROM finance_transactions WHERE id='t'").get().updated_at, '2026-08-01T12:00:00.000Z');
  assert.equal(sql.prepare("SELECT updated_at FROM finance_transactions WHERE id='edited'").get().updated_at, null);
  assert.equal(sql.prepare('SELECT value FROM finance_assets').get().value, 50);
});
test('data de negócio válida, calendário e data atual no horário de Brasília', () => {
  assert.equal(todayInSaoPaulo(new Date('2026-09-01T02:59:59Z')), '2026-08-31');
  assert.equal(todayInSaoPaulo(new Date('2026-09-01T03:00:00Z')), '2026-09-01');
  assert.equal(formatTransactionDate('2026-08-31'), '31/08/2026');
  assert.equal(formatTransactionDate(null), 'Não informada');
  assert.equal(validTransactionDate('2024-02-29'), true);
  for (const date of [null, '', undefined, '2026-02-29', '2026-02-30', '2026-04-31', '2026-13-01', '2026-00-10', '0000-01-01', '31/08/2026', '2026-08-31T00:00:00Z']) {
    assert.equal(validTransactionDate(date), false);
    assert.throws(() => validateAction(transaction('a', { transactionDate: date })));
  }
});
test('incluir e editar data da transação preserva data de criação e atualiza auditoria', async () => {
  const env = envFor(); let now = '2026-08-31T12:00:00.000Z';
  env.CONTENT_DB.sql.function('strftime', { varargs: true }, () => now);
  const a = asset(); await handleFinance(request(a), env);
  const tx = transaction(a.id, { transactionDate: '2026-07-05' });
  let response = await handleFinance(request(tx), env);
  assert.equal(response.status, 200);
  let data = await response.json();
  assert.equal(data.transactions[0].transactionDate, '2026-07-05');
  assert.equal(data.transactions[0].createdAt, now);
  const initialTotal = data.total;
  now = '2026-09-01T12:00:00.000Z';
  response = await handleFinance(request(mutate(data.transactions[0], 'transaction', 'update', { unitPrice: 30, transactionDate: '2026-07-06' })), env);
  assert.equal(response.status, 200); data = await response.json();
  assert.equal(data.transactions[0].transactionDate, '2026-07-06');
  assert.equal(data.transactions[0].createdAt, '2026-08-31T12:00:00.000Z');
  assert.equal(data.transactions[0].updatedAt, now);
  assert.equal(data.total, initialTotal);
});
test('migração 0006 preserva transações antigas sem inventar a data de negócio', () => {
  const sql = new DatabaseSync(':memory:'); sql.exec('PRAGMA foreign_keys=ON');
  sql.exec(migration); sql.exec(marketMigration); sql.exec(incomeMigration); sql.exec(editMigration); sql.exec(timestampMigration);
  sql.exec("INSERT INTO finance_assets (id,name,type,quantity,average_price,value) VALUES ('a','ABC',1,1,10,10)");
  sql.exec("INSERT INTO finance_transactions (id,asset_id,name,type,quantity,value) VALUES ('t','a','ABC',1,2,30)");
  const before = sql.prepare("SELECT created_at, updated_at FROM finance_transactions WHERE id='t'").get();
  sql.exec(dateMigration);
  assert.equal(sql.prepare("SELECT transaction_date FROM finance_transactions WHERE id='t'").get().transaction_date, null);
  assert.deepEqual(sql.prepare("SELECT created_at, updated_at FROM finance_transactions WHERE id='t'").get(), before);
  assert.equal(sql.prepare('SELECT value FROM finance_assets').get().value, 40);
  for (const date of ['2026-02-30', '2026-04-31', '2026-13-01', '2026-00-10', '0000-01-01', null]) {
    assert.throws(() => sql.prepare("UPDATE finance_transactions SET transaction_date=? WHERE id='t'").run(date));
  }
  sql.exec("UPDATE finance_transactions SET transaction_date='2024-02-29' WHERE id='t'");
  assert.equal(sql.prepare('SELECT transaction_date FROM finance_transactions').get().transaction_date, '2024-02-29');
});
test('Renda Fixa persiste valor atual e mantém rendimento oculto/zerado', async () => {
  const env = envFor();
  const a = asset({ assetType: 2, subType: 7, currentPrice: 24.56, currentIncome: 1 });
  let data = await (await handleFinance(request(a), env)).json();
  assert.equal(data.assets[0].currentPrice, 24.56);
  assert.equal(data.assets[0].averagePrice, 20);
  assert.equal(data.assets[0].currentIncome, 0);
  let result = await handleFinance(request(mutate(data.assets[0], 'asset', 'update', { currentPrice: 25.67 })), env);
  assert.equal(result.status, 200); data = await result.json();
  assert.equal(data.assets[0].currentPrice, 25.67);
  result = await handleFinance(request(mutate(data.assets[0], 'asset', 'update', { currentPrice: null })), env);
  data = await result.json();
  assert.equal(data.assets[0].currentPrice, 20);
  assert.equal(data.assets[0].priceIsDefault, 1);
});
test('migração 0007 preserva valor atual, saldos e auditoria e valida tipo no banco', () => {
  const sql = new DatabaseSync(':memory:'); sql.exec('PRAGMA foreign_keys=ON');
  for (const script of [migration, marketMigration, incomeMigration, editMigration, timestampMigration, dateMigration]) sql.exec(script);
  sql.exec("INSERT INTO finance_assets (id,name,type,quantity,average_price,value,current_price) VALUES ('a','ABC',1,1,10,10,12.34)");
  const before = sql.prepare("SELECT current_price, created_at, updated_at, revision, value FROM finance_assets WHERE id='a'").get();
  sql.exec(fixedIncomeMigration);
  assert.deepEqual(sql.prepare("SELECT current_price, created_at, updated_at, revision, value FROM finance_assets WHERE id='a'").get(), before);
  sql.exec("UPDATE finance_assets SET type=3, current_price=15.67 WHERE id='a'");
  assert.equal(sql.prepare('SELECT current_price FROM finance_assets').get().current_price, 15.67);
  assert.throws(() => sql.exec("UPDATE finance_assets SET type=4 WHERE id='a'"));
  assert.throws(() => sql.exec("UPDATE finance_assets SET current_price=1.234 WHERE id='a'"));
  assert.equal(sql.prepare('PRAGMA foreign_key_check').all().length, 0);
});
test('tipos/subtipos válidos são persistidos e combinações inválidas rejeitadas', async () => {
  const env = envFor();
  for (const [assetType, subType] of [[1,1],[1,2],[1,3],[2,4],[2,5],[2,6],[2,7],[3,7]]) {
    const a = asset({ name: `${assetType}-${subType}`, assetType, subType });
    const response = await handleFinance(request(a), env);
    assert.equal(response.status, 200);
    const saved = (await response.json()).assets.find(item => item.id === a.id);
    assert.equal(saved.assetType, assetType); assert.equal(saved.subType, subType);
  }
  for (const [assetType, subType] of [[1,4],[1,7],[2,1],[2,3],[3,1],[4,7],[1,undefined]]) {
    assert.throws(() => validateAction(asset({ assetType, subType })));
  }
});
test('editar subtipo atualiza transações vinculadas sem alterar saldos', async () => {
  const env = envFor(); const a = asset({ assetType: 2, subType: 4 });
  await handleFinance(request(a), env); await handleFinance(request(transaction(a.id)), env);
  let data = await snapshot(env); const total = data.total;
  const response = await handleFinance(request(mutate(data.assets[0], 'asset', 'update', { subType: 5 })), env);
  assert.equal(response.status, 200); data = await response.json();
  assert.equal(data.assets[0].subType, 5); assert.equal(data.transactions[0].subType, 5);
  assert.equal(data.total, total);
  assert.ok(data.transactions[0].revision > 0);
  assert.throws(() => env.CONTENT_DB.sql.exec('UPDATE finance_assets SET subtype=1 WHERE type=2'));
});
test('migração 0008 converte os cinco tipos antigos e preserva todos os registros', () => {
  const sql = new DatabaseSync(':memory:'); sql.exec('PRAGMA foreign_keys=ON');
  for (const script of [migration, marketMigration, incomeMigration, editMigration, timestampMigration, dateMigration, fixedIncomeMigration]) sql.exec(script);
  for (let type = 1; type <= 5; type++) {
    sql.prepare('INSERT INTO finance_assets (id,name,type,quantity,average_price,value,current_price) VALUES (?, ?, ?, 1, 10, 10, ?)').run(`a${type}`, 'Mesmo nome', type, type <= 3 ? 12.34 : null);
    sql.prepare("INSERT INTO finance_transactions (id,asset_id,name,type,quantity,value,transaction_date) VALUES (?, ?, ?, ?, 2, 30, '2026-08-01')").run(`t${type}`,`a${type}`,'Mesmo nome',type);
  }
  const beforeAssets = sql.prepare('SELECT * FROM finance_assets ORDER BY id').all();
  const beforeTransactions = sql.prepare('SELECT * FROM finance_transactions ORDER BY id').all();
  sql.exec(subtypeMigration);
  const convert = row => ({ ...row, type: row.type === 3 ? 2 : row.type === 5 ? 3 : 1, subtype: ({1:1,2:2,3:7,4:3,5:7})[row.type] });
  assert.deepEqual(sql.prepare('SELECT * FROM finance_assets ORDER BY id').all().map(row => ({...row})), beforeAssets.map(convert));
  assert.deepEqual(sql.prepare('SELECT * FROM finance_transactions ORDER BY id').all().map(row => ({...row})), beforeTransactions.map(convert));
  assert.equal(sql.prepare('PRAGMA foreign_key_check').all().length, 0);
  sql.exec("DELETE FROM finance_transactions WHERE id='t1'");
  assert.equal(sql.prepare("SELECT value FROM finance_assets WHERE id='a1'").get().value, 10);
});

test('mínimo persiste sem alterar preços, saldo ou DY e rejeita valores e versões inválidos', async () => {
  const env = envFor();
  const fii = asset({ id: 'minimum', symbol: 'BCRI11', assetType: 1, subType: 2, currentPrice: 50, currentIncome: 0.7 });
  const created = (await (await handleFinance(request(fii), env)).json()).assets[0];
  assert.equal(created.minimumPrice, null);
  const batch = { type: 'asset-minimum-price-batch', items: [{ id: fii.id, revision: 0, minimumPrice: 49.01 }] };
  for (const minimumPrice of [0, -1, 1.001, 1000000, '49.01', null]) {
    assert.equal((await handleFinance(request({ ...batch, items: [{ ...batch.items[0], minimumPrice }] }), env)).status, 400);
  }
  assert.equal((await handleFinance(request(batch), env)).status, 200);
  const saved = (await (await handleFinance(request(), env)).json()).assets[0];
  assert.equal(saved.minimumPrice, 49.01);
  for (const field of ['averagePrice', 'currentPrice', 'total', 'currentIncome', 'currentDy', 'averageDy']) assert.equal(saved[field], created[field]);
  assert.equal(saved.revision, 1);
  assert.equal((await handleFinance(request(batch), env)).status, 409);
});

test('importa quantidades somente para proprietário e subtipo selecionados, sem mudar preços', async () => {
  const env = envFor();
  const first = asset({ id: 'qty-a', symbol: 'BCRI11', assetType: 1, subType: 2, quantity: 295, averagePrice: 73.87, currentPrice: 49.01 });
  const second = { ...first, id: 'qty-b', owner: 'Ana', quantity: 192 };
  await handleFinance(request(first), env); await handleFinance(request(second), env);
  const action = { type: 'asset-quantity-batch', owner: 'Ale', subType: 2, items: [{ id: first.id, revision: 0, quantity: 305 }] };
  assert.equal((await handleFinance(request({ ...action, owner: 'Todos' }), env)).status, 400);
  assert.equal((await handleFinance(request({ ...action, items: [...action.items, { id: second.id, revision: 0, quantity: 999 }] }), env)).status, 409);
  assert.equal((await handleFinance(request({ ...action, subType: 1 }), env)).status, 409);
  assert.equal((await handleFinance(request(action), env)).status, 200);
  const result = await (await handleFinance(request(), env)).json();
  const updated = result.assets.find(item => item.id === first.id);
  assert.equal(updated.quantity, 305); assert.equal(updated.averagePrice, 73.87); assert.equal(updated.currentPrice, 49.01);
  assert.equal(updated.total, 22530.35);
  assert.equal(result.assets.find(item => item.id === second.id).quantity, 192);
  assert.equal((await handleFinance(request(action), env)).status, 409);
  for (const quantity of [-1, 2.5, '305', 2147483648]) assert.equal((await handleFinance(request({ ...action, items: [{ id: first.id, revision: 1, quantity }] }), env)).status, 400);
});
test('lote de quantidades atualiza múltiplos ativos de modo atômico', async () => {
  const env = envFor();
  for (const [id, symbol] of [['qty1', 'BCRI11'], ['qty2', 'CPTS11']]) await handleFinance(request(asset({ id, symbol, assetType: 1, subType: 2 })), env);
  const action = { type: 'asset-quantity-batch', owner: 'Ale', subType: 2, items: [{ id: 'qty1', revision: 0, quantity: 305 }, { id: 'qty2', revision: 1, quantity: 1950 }] };
  assert.equal((await handleFinance(request(action), env)).status, 409);
  let data = await (await handleFinance(request(), env)).json();
  assert.ok(data.assets.every(asset => asset.quantity === 10 && asset.revision === 0));
  action.items[1].revision = 0;
  assert.equal((await handleFinance(request(action), env)).status, 200);
  data = await (await handleFinance(request(), env)).json();
  assert.deepEqual(data.assets.map(asset => asset.quantity).sort((a,b)=>a-b), [305, 1950]);
});

test('venda registra snapshot e baixa saldo uma vez', async () => {
  const db = database();
  db.sql.prepare("INSERT INTO finance_assets(id,owner,name,symbol,type,subtype,quantity,average_price,value,current_price) VALUES('sale-a','Ale','Ativo','ABCD3',1,1,10,20,200,30)").run();
  const { registerSales } = await import('../finance-sale-api.mjs');
  const action = { id: 'sale-test', items: [{ id: 'sale-a', revision: 0, quantity: 10, averagePrice: 20, currentPrice: 30 }] };
  await registerSales(db, action); await registerSales(db, action);
  assert.equal(db.sql.prepare('SELECT quantity FROM finance_assets').get().quantity, 0);
  const rows = db.sql.prepare('SELECT * FROM finance_transactions').all();
  assert.equal(rows.length, 1); assert.equal(rows[0].operation, 'VENDA'); assert.equal(rows[0].value, 300); assert.equal(rows[0].sale_cost, 200);
  assert.equal(JSON.parse(rows[0].sale_snapshot).percent, 50);
});
test('venda recusa simulação desatualizada sem registrar parcialmente', async () => {
  const db = database();
  db.sql.exec("INSERT INTO finance_assets(id,owner,name,symbol,type,subtype,quantity,average_price,value,current_price) VALUES('sale-a','Ale','Ativo','ABCD3',1,1,10,20,200,30)");
  const { registerSales } = await import('../finance-sale-api.mjs');
  await assert.rejects(registerSales(db, { id: 'stale', items: [{ id: 'sale-a', revision: 1, quantity: 10, averagePrice: 20, currentPrice: 30 }] }));
  assert.equal(db.sql.prepare('SELECT COUNT(*) AS n FROM finance_transactions').get().n, 0);
});
test('conflito durante gravação reverte todas as vendas do lote', async () => {
  const db = database();
  for (const id of ['a', 'b']) db.sql.prepare("INSERT INTO finance_assets(id,owner,name,symbol,type,subtype,quantity,average_price,value,current_price) VALUES(?,'Ale',?, ?,1,1,10,20,200,30)").run(id, id, id.toUpperCase());
  const originalBatch = db.batch;
  db.batch = async statements => { db.sql.exec("UPDATE finance_assets SET revision=1 WHERE id='b'"); return originalBatch(statements); };
  const { registerSales } = await import('../finance-sale-api.mjs');
  await assert.rejects(registerSales(db, { id: 'race', items: ['a','b'].map(id => ({ id, revision: 0, quantity: 10, averagePrice: 20, currentPrice: 30 })) }));
  assert.equal(db.sql.prepare('SELECT COUNT(*) AS n FROM finance_transactions').get().n, 0);
  assert.equal(db.sql.prepare("SELECT quantity FROM finance_assets WHERE id='a'").get().quantity, 10);
});

test('monitoramento salva e edita os três pares sem alterar carteira', async () => {
  const env = envFor();
  const action = { type: 'monitor', id: 'monitor-test', symbol: 'petr4', subType: 1, points: [{ date: '2026-11-30', value: 32.5 }, { date: null, value: null }, { date: '2026-12-02', value: 33 }] };
  const response = await handleFinance(request(action), env);
  assert.equal(response.status, 200);
  const saved = await response.json(); assert.equal(saved.monitors[0].symbol, 'PETR4'); assert.equal(saved.assets.length, 0); assert.equal(saved.transactions.length, 0);
  action.points[1] = { date: '2026-12-01', value: 32.8 };
  const edited = await (await handleFinance(request(action), env)).json();
  assert.equal(edited.monitors.length, 1); assert.equal(edited.monitors[0].points[1].value, 32.8);
  action.points[1].date = null;
  assert.equal((await handleFinance(request(action), env)).status, 400);
});

test('monitoramento ordena datas e mantém valores associados ao criar e editar', async () => {
  const env = envFor();
  const early = { date: '2026-01-02', value: 10 }, middle = { date: '2026-11-30', value: 20 }, late = { date: '2027-01-01', value: 30 };
  const action = { type: 'monitor', id: 'ordered', symbol: 'ABCD3', subType: 1, points: [late, early, middle] };
  let response = await handleFinance(request(action), env);
  assert.equal(response.status, 200);
  assert.deepEqual((await response.json()).monitors[0].points, [early, middle, late]);
  assert.deepEqual(JSON.parse(env.CONTENT_DB.sql.prepare('SELECT points FROM finance_monitors').get().points), [early, middle, late]);
  action.points = [{ date: null, value: null }, late, early];
  response = await handleFinance(request(action), env);
  assert.deepEqual((await response.json()).monitors[0].points, [early, late, { date: null, value: null }]);
});
