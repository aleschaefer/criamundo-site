import { consolidateAssets } from './finance-consolidation.mjs';
import { todayInSaoPaulo } from './finance-date.mjs';
import { simulateSales } from './finance-sale-simulation.mjs';
export async function registerSales(db, action) {
  if (typeof action.id !== 'string' || !/^[\w-]{1,80}$/.test(action.id) || !Array.isArray(action.items) || !action.items.length || action.items.length > 500 || new Set(action.items.map(item => item.id)).size !== action.items.length) throw new Error('Venda inválida.');
  const existing = await db.prepare('SELECT sale_snapshot FROM finance_transactions WHERE sale_batch=?1 LIMIT 1').bind(action.id).first();
  if (existing) return;
  const assets = [];
  for (const item of action.items) {
    const asset = await db.prepare('SELECT *, type AS assetType, subtype AS subType, average_price AS averagePrice, COALESCE(current_price,average_price) AS currentPrice FROM finance_assets WHERE id=?1').bind(item.id).first();
    if (!asset || asset.revision !== item.revision || asset.quantity !== item.quantity || asset.averagePrice !== item.averagePrice || asset.currentPrice !== item.currentPrice || asset.quantity <= 0 || asset.assetType !== 1 || ![1,2].includes(asset.subType)) throw new Error('Um ativo mudou ou não possui quantidade para venda. Atualize a simulação.');
    assets.push(asset);
  }
  const snapshot = JSON.stringify(simulateSales(consolidateAssets(assets)));
  await db.batch(assets.map(asset => db.prepare(`INSERT INTO finance_transactions
    (id,owner,asset_id,name,type,subtype,quantity,value,transaction_date,operation,sale_symbol,sale_average_price,sale_current_price,sale_cost,sale_batch,sale_snapshot,sale_revision)
    VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,'VENDA',?10,?11,?12,?13,?14,?15,?16)`)
    .bind(`${action.id}-${asset.id}`,asset.owner,asset.id,asset.name,asset.type,asset.subtype,asset.quantity,Math.round(asset.quantity*asset.currentPrice*100)/100,todayInSaoPaulo(),asset.symbol,asset.averagePrice,asset.currentPrice,Math.round(asset.quantity*asset.averagePrice*100)/100,action.id,snapshot,asset.revision)));
}
