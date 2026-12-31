// Soma em centavos antes de calcular os percentuais de cada posição.
export function assetAllocation(assets, basis = 'purchase') {
  const groups = [new Map(), new Map(), new Map()];
  let total = 0;
  for (const asset of assets) {
    const {assetType, subType, symbol, name} = asset;
    const value = basis === 'current' ? asset.quantity * (asset.currentPrice ?? asset.averagePrice) : asset.total;
    if (!Number.isInteger(assetType) || !groups[assetType-1] || !Number.isFinite(value) || value <= 0) continue;
    const cents = Math.round(value * 100);
    if (!cents) continue;
    const group = groups[assetType-1];
    // Consolida a mesma sigla entre proprietários e mantém aplicações distintas de renda fixa.
    const label = assetType === 1 ? symbol || name : name || symbol;
    const key = assetType === 2 ? asset.id || asset : JSON.stringify([subType,symbol || name]);
    const item = group.get(key) || { label, subType, cents:0 };
    item.cents += cents;
    group.set(key,item);
    total += cents;
  }
  return groups.map((group,index) => {
    const entries = [...group.values()].sort((a,b)=>b.cents-a.cents);
    const amount = entries.reduce((sum,item)=>sum+item.cents,0);
    const holdings = entries.map(({label,subType,cents})=>({
      label, subType, amount:cents/100, groupPercent:cents/amount*100, percent:cents/total*100
    }));
    return { type:index+1, amount:amount/100, percent:total ? amount/total*100 : 0, holdings };
  });
}
