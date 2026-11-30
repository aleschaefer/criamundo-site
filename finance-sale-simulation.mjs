export function simulateSales(assets) {
  const rows = assets.map(asset => {
    const members = asset.members || [asset];
    const total = field => members.every(member => [member.quantity, member[field]].every(value => value !== null && value !== undefined && Number.isFinite(Number(value)) && Number(value) >= 0))
      ? members.reduce((sum, member) => sum + Math.round(Number(member.quantity) * Number(member[field]) * 100), 0) / 100 : null;
    return { symbol: asset.symbol || '—', average: total('averagePrice'), current: total('currentPrice') };
  });
  const sum = field => rows.every(row => row[field] !== null) ? Math.round(rows.reduce((value, row) => value + row[field], 0) * 100) / 100 : null;
  const average = sum('average'), current = sum('current');
  const difference = average !== null && current !== null ? Math.round((current - average) * 100) / 100 : null;
  return { rows, average, current, difference, percent: average > 0 && difference !== null ? difference / average * 100 : null };
}
