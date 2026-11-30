import { validateMonitor, sortMonitorPoints } from './finance-monitor.mjs';
import { registerSales } from './finance-sale-api.mjs';
import { calculateYields } from './finance-yield.mjs';
import { validateAction, validateAssetQuantityBatch, validateAssetIncomeBatch, validateAssetAveragePriceBatch, validateAssetCurrentPriceBatch, validateAssetMinimumPriceBatch, validateAssetDeleteBatch } from './finance-model.mjs';
import { requireAdminSession } from './admin-auth.mjs';
import { validateAssetImport } from './finance-asset-import-model.mjs';
const reply = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });
async function overview(db) {
  // Um batch fornece uma visão consistente das duas tabelas.
  const [assets, transactions, monitors] = await db.batch([
    db.prepare('SELECT id, owner, name, symbol, type AS assetType, subtype AS subType, quantity, minimum_price AS minimumPrice, average_price AS averagePrice, value AS total, COALESCE(current_price, average_price) AS currentPrice, current_income AS currentIncome, entry_date AS entryDate, exit_date AS exitDate, available_for_property_entry AS availableForPropertyEntry, current_price IS NULL AS priceIsDefault, created_at AS createdAt, updated_at AS updatedAt, revision, (SELECT COUNT(*) FROM finance_transactions t WHERE t.asset_id = finance_assets.id) AS transactionCount FROM finance_assets ORDER BY owner, name, type'),
    db.prepare('SELECT id, owner, asset_id AS assetId, name, type AS assetType, subtype AS subType, operation, sale_symbol AS saleSymbol, sale_average_price AS saleAveragePrice, sale_current_price AS saleCurrentPrice, sale_cost AS saleCost, sale_snapshot AS saleSnapshot, quantity, value, created_at AS createdAt, updated_at AS updatedAt, transaction_date AS transactionDate, revision FROM finance_transactions ORDER BY transaction_date, created_at, rowid'),
    db.prepare('SELECT id, symbol, subtype AS subType, points FROM finance_monitors ORDER BY symbol')
  ]);
  return { monitors: monitors.results.map(item => ({ ...item, points: sortMonitorPoints(JSON.parse(item.points)) })), assets: assets.results.map(asset => ({ ...asset, availableForPropertyEntry: Boolean(asset.availableForPropertyEntry), ...calculateYields(asset.currentIncome, asset.currentPrice, asset.averagePrice) })), transactions: transactions.results, total: assets.results.reduce((sum, asset) => sum + Math.round(asset.total * 100), 0) / 100 };
}
export async function handleFinance(request, env) {
  if (!await requireAdminSession(request, env)) return reply({ error: 'Sessão inválida. Entre novamente.' }, 401);
  if (!['GET', 'POST'].includes(request.method)) return reply({ error: 'Método não permitido.' }, 405);
  if (!env.CONTENT_DB) return reply({ error: 'Banco de dados não configurado.' }, 503);
  try {
    const db = env.CONTENT_DB;
    if (request.method === 'GET') return reply(await overview(db));
    let action;
    try { const body=await request.json();action=body?.type==='monitor'?{ ...validateMonitor(body), type: 'monitor' }:body?.type==='sale-batch'?body:body?.type==='asset-quantity-batch'?validateAssetQuantityBatch(body):body?.type==='asset-import'?validateAssetImport(body):body?.type==='asset-income-batch'?validateAssetIncomeBatch(body):body?.type==='asset-average-price-batch'?validateAssetAveragePriceBatch(body):body?.type==='asset-minimum-price-batch'?validateAssetMinimumPriceBatch(body):body?.type==='asset-current-price-batch'?validateAssetCurrentPriceBatch(body):body?.type==='asset-delete-batch'?validateAssetDeleteBatch(body):validateAction(body); } catch (error) { return reply({ error: error.message }, 400); }
    if (action.type === 'monitor') {
      await db.prepare(`INSERT INTO finance_monitors(id,symbol,subtype,points) VALUES(?1,?2,?3,?4)
        ON CONFLICT(id) DO UPDATE SET symbol=excluded.symbol,subtype=excluded.subtype,points=excluded.points,updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')`)
        .bind(action.id,action.symbol,action.subType,JSON.stringify(action.points)).run();
      return reply(await overview(db));
    }
    if (action.type === 'sale-batch') {
      try { await registerSales(db, action); } catch (error) { return reply({ error: error.message }, 409); }
      return reply(await overview(db));
    }
    if (action.type === 'asset-quantity-batch') {
      // Uma única atualização atômica: nenhum item é salvo se qualquer versão ou proprietário divergir.
      const result = await db.prepare(`WITH requested AS MATERIALIZED (
        SELECT json_extract(value,'$.id') AS id, json_extract(value,'$.revision') AS revision,
          json_extract(value,'$.quantity') AS quantity FROM json_each(?1)
      ), eligible AS MATERIALIZED (
        SELECT a.id, r.quantity FROM finance_assets a JOIN requested r ON a.id=r.id
        WHERE a.revision=r.revision AND a.owner=?2 AND a.type=1 AND a.subtype=?3
      ) UPDATE finance_assets SET quantity=(SELECT quantity FROM eligible WHERE eligible.id=finance_assets.id),
        value=ROUND((SELECT quantity FROM eligible WHERE eligible.id=finance_assets.id)*average_price,2), revision=revision+1
        WHERE id IN (SELECT id FROM eligible) AND (SELECT COUNT(*) FROM eligible)=(SELECT COUNT(*) FROM requested)
        RETURNING id`).bind(JSON.stringify(action.items), action.owner, action.subType).all();
      if (result.results.length !== action.items.length) return reply({ error: 'Um ativo mudou ou não pertence ao proprietário e agrupamento selecionados. Atualize os dados e tente novamente.' }, 409);
      return reply(await overview(db));
    }
    if(action.type==='asset-import'){
      const statements=[];
      for(const item of action.items){
        const averagePrice=item.quantity?Math.round(item.total/item.quantity*100)/100:0;
        const existing=await db.prepare(`SELECT id,type AS assetType FROM finance_assets
          WHERE owner=?5 AND ((symbol=?1 AND name=?2) OR (name=?2 AND type=?3 AND subtype=?4))
          ORDER BY CASE WHEN symbol=?1 THEN 0 ELSE 1 END LIMIT 1`)
          .bind(item.symbol,item.name,item.assetType,item.subType,item.owner).first();
        if(existing?.assetType===2)statements.push(db.prepare(`UPDATE finance_assets SET quantity=?1,average_price=?2,current_price=?3,value=?4,revision=revision+1 WHERE id=?5`).bind(item.quantity,averagePrice,item.currentPrice,item.total,existing.id));
        else if(existing)statements.push(db.prepare(`UPDATE finance_assets SET quantity=?1,value=ROUND(?1*COALESCE(current_price,average_price),2),revision=revision+1 WHERE id=?2`).bind(item.quantity,existing.id));
        else statements.push(db.prepare(`INSERT INTO finance_assets(id,owner,name,symbol,type,subtype,quantity,average_price,value,current_price,current_income,current_dy) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,0,0)`).bind(item.id,item.owner,item.name,item.symbol,item.assetType,item.subType,item.quantity,averagePrice,item.total,item.currentPrice));
      }
      await db.batch(statements);return reply(await overview(db));
    }
    if(action.type==='asset-income-batch'){
      const results=await db.batch(action.items.map(item=>db.prepare(`UPDATE finance_assets SET current_income=?1,current_dy=0,revision=revision+1
        WHERE id=?2 AND revision=?3 AND type=1 AND subtype IN (1,2) RETURNING id`).bind(item.currentIncome,item.id,item.revision)));
      if(results.some(result=>!result.results?.length))return reply({error:'Um dos ativos foi alterado ou não aceita rendimento. Atualize os dados e tente novamente.'},409);
      return reply(await overview(db));
    }
    if(action.type==='asset-average-price-batch'){
      const results=await db.batch(action.items.map(item=>db.prepare(`UPDATE finance_assets SET average_price=?1,value=ROUND(quantity*?1,2),revision=revision+1
        WHERE id=?2 AND revision=?3 AND type=1 AND subtype IN (1,2) RETURNING id`).bind(item.averagePrice,item.id,item.revision)));
      if(results.some(result=>!result.results?.length))return reply({error:'Um dos ativos foi alterado ou não aceita preço médio. Atualize os dados e tente novamente.'},409);
      return reply(await overview(db));
    }
    if(action.type==='asset-current-price-batch'){
      const results=await db.batch(action.items.map(item=>db.prepare(`UPDATE finance_assets SET current_price=?1,revision=revision+1
        WHERE id=?2 AND revision=?3 AND type=1 AND subtype IN (1,2) RETURNING id`).bind(item.currentPrice,item.id,item.revision)));
      if(results.some(result=>!result.results?.length))return reply({error:'Um dos ativos foi alterado ou não aceita preço atual. Atualize os dados e tente novamente.'},409);
      return reply(await overview(db));
    }
    if(action.type==='asset-minimum-price-batch'){
      const results=await db.batch(action.items.map(item=>db.prepare(`UPDATE finance_assets SET minimum_price=?1,revision=revision+1
        WHERE id=?2 AND revision=?3 AND type=1 AND subtype IN (1,2) RETURNING id`).bind(item.minimumPrice,item.id,item.revision)));
      if(results.some(result=>!result.results?.length))return reply({error:'Um dos ativos foi alterado ou não aceita preço mínimo. Atualize os dados e tente novamente.'},409);
      return reply(await overview(db));
    }
    if(action.type==='asset-delete-batch'){
      const results=await db.batch(action.items.map(item=>db.prepare('DELETE FROM finance_assets WHERE id=?1 AND revision=?2 RETURNING id').bind(item.id,item.revision)));
      if(results.some(result=>!result.results?.length))return reply({error:'Um dos ativos foi alterado ou excluído. Atualize os dados e tente novamente.'},409);
      return reply(await overview(db));
    }
    const operation = action.operation || 'create';
    if (operation === 'delete') {
      const table = action.type === 'asset' ? 'finance_assets' : 'finance_transactions';
      const result = await db.prepare(`DELETE FROM ${table} WHERE id = ?1 AND revision = ?2`).bind(action.id, action.revision).run();
      if (!result.meta.changes) return reply({ error: 'Registro alterado ou excluído. Atualize os dados antes de tentar novamente.' }, 409);
    } else if (operation === 'update' && action.type === 'asset') {
      const result = await db.prepare(`UPDATE finance_assets SET name = ?1, type = ?2, subtype = ?10, symbol = ?11, owner = ?12,
        quantity = ?3, average_price = ?4,
        value = CASE WHEN EXISTS (SELECT 1 FROM finance_transactions WHERE asset_id = ?7) THEN value ELSE ?5 END,
        current_price = ?6, current_income = ?8, entry_date = ?13, exit_date = ?14, available_for_property_entry = ?15, current_dy = 0, revision = revision + 1
        WHERE id = ?7 AND revision = ?9 AND
          (NOT EXISTS (SELECT 1 FROM finance_transactions WHERE asset_id = ?7) OR (quantity = ?3 AND average_price = ?4))`)
        .bind(action.name, action.assetType, action.quantity, action.averagePrice, action.value, action.currentPrice, action.id, action.currentIncome, action.revision, action.subType, action.symbol, action.owner, action.entryDate, action.exitDate, action.availableForPropertyEntry ? 1 : 0).run();
      if (!result.meta.changes) return reply({ error: 'Registro alterado ou saldo vinculado a transações. Atualize os dados; altere o saldo pelo histórico.' }, 409);
    } else if (operation === 'update') {
      const result = await db.prepare(`UPDATE finance_transactions SET
        asset_id = ?1, name = (SELECT name FROM finance_assets WHERE id = ?1),
        type = (SELECT type FROM finance_assets WHERE id = ?1), subtype = (SELECT subtype FROM finance_assets WHERE id = ?1), owner = ?7, quantity = ?2, value = ?3, transaction_date = ?6, revision = revision + 1
        WHERE id = ?4 AND revision = ?5 AND EXISTS (SELECT 1 FROM finance_assets WHERE id = ?1)`)
        .bind(action.assetId, action.quantity, action.value, action.id, action.revision, action.transactionDate, action.owner).run();
      if (!result.meta.changes) return reply({ error: 'Registro alterado, excluído ou ativo indisponível. Atualize os dados.' }, 409);
    } else if (action.type === 'asset') {
      await db.prepare(`INSERT INTO finance_assets (id, owner, name, type, quantity, average_price, value, current_price, current_income, subtype, symbol, entry_date, exit_date, available_for_property_entry)
        VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14) ON CONFLICT(id) DO NOTHING`)
        .bind(action.id, action.owner, action.name, action.assetType, action.quantity, action.averagePrice, action.value, action.currentPrice, action.currentIncome, action.subType, action.symbol, action.entryDate, action.exitDate, action.availableForPropertyEntry ? 1 : 0).run();
    } else {
      // O INSERT e o trigger são atômicos: falha no saldo desfaz também a transação.
      // Nome e tipo vêm do ativo, nunca de campos livres enviados pelo cliente.
      const result = await db.prepare(`INSERT INTO finance_transactions (id, owner, asset_id, name, type, quantity, value, transaction_date, subtype)
        SELECT ?1, ?6, id, name, type, ?3, ?4, ?5, subtype FROM finance_assets WHERE id = ?2
        ON CONFLICT(id) DO NOTHING`).bind(action.id, action.assetId, action.quantity, action.value, action.transactionDate, action.owner).run();
      if (!result.meta.changes) {
        const existing = await db.prepare('SELECT id FROM finance_transactions WHERE id = ?1').bind(action.id).first();
        if (!existing) return reply({ error: 'Ativo não encontrado. Atualize os dados.' }, 400);
      }
    }
    return reply(await overview(db));
  } catch (error) {
    if (/FOREIGN KEY constraint/i.test(error.message)) return reply({ error: 'Este ativo possui transações. Exclua as transações vinculadas antes de excluir o ativo.' }, 409);
    if (/UNIQUE constraint/i.test(error.message)) return reply({ error: 'Já existe um ativo deste proprietário com esta sigla, nome, tipo e subtipo.' }, 409);
    if (/CHECK constraint/i.test(error.message)) return reply({ error: 'A operação excede os limites de quantidade, preço médio ou valor do ativo.' }, 400);
    console.error('Finance database error', error);
    return reply({ error: 'Não foi possível acessar Investimentos. Verifique a conexão e se as migrações de Investimentos até 0040 foram aplicadas no banco.' }, 503);
  }
}
