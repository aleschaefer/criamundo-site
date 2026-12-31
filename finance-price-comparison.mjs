export function priceDifferencePercent(asset) {
  const { currentPrice, averagePrice } = asset;
  if (!Number.isFinite(currentPrice) || currentPrice < 0 || !Number.isFinite(averagePrice) || averagePrice <= 0) return null;
  return (currentPrice - averagePrice) / averagePrice * 100;
}

export function matchesPriceFilter(asset, filter) {
  if (!filter) return true;
  const difference = priceDifferencePercent(asset);
  return difference !== null && (filter === 'above' ? difference > 0 : filter === 'below' ? difference < 0 : true);
}

export function fixedIncomeReturn(asset) {
  const days = (Date.parse(asset.exitDate) - Date.parse(asset.entryDate)) / 86400000;
  const change = priceDifferencePercent(asset);
  if (!Number.isFinite(days) || days < 0 || !asset.quantity || asset.priceIsDefault || change == null) return null;
  // Taxa composta equivalente a 30 dias, usando o período completo da aplicação.
  const monthly = days > 0 ? ((asset.currentPrice / asset.averagePrice) ** (30 / days) - 1) * 100 : null;
  return { change, days, monthly };
}
