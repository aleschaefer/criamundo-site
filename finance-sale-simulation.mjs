export function simulateSales(assets) {
  const rows = assets.map(asset => {
    const members = asset.members || [asset];
    const total = field => members.every(member => [member.quantity, member[field]].every(value => value !== null && value !== undefined && Number.isFinite(Number(value)) && Number(value) >= 0))
      ? members.reduce((sum, member) => sum + Math.round(Number(member.quantity) * Number(member[field]) * 100), 0) / 100 : null;
    const valid = value => value !== null && value !== undefined && Number.isFinite(Number(value)) && Number(value) >= 0;
    const quantity = members.every(member => valid(member.quantity)) ? members.reduce((sum, member) => sum + Number(member.quantity), 0) : null;
    const unitPrice = field => {
      if (quantity === null || !members.every(member => valid(member[field]))) return null;
      if (quantity === 0) return valid(asset[field]) ? Number(asset[field]) : null;
      return members.reduce((sum, member) => sum + Number(member.quantity) * Number(member[field]), 0) / quantity;
    };
    const average = total('averagePrice'), current = total('currentPrice');
    const monthlyIncome = members.every(member => valid(member.quantity) && valid(member.currentIncome))
      ? Math.round(members.reduce((sum, member) => sum + Number(member.quantity) * Number(member.currentIncome) / (Number(member.subType) === 1 ? 12 : 1), 0) * 100) / 100
      : null;
    const difference = average !== null && current !== null ? Math.round((current - average) * 100) / 100 : null;
    return { symbol: asset.symbol || '—', quantity, averagePrice: unitPrice('averagePrice'), currentPrice: unitPrice('currentPrice'), average, current, difference, monthlyIncome };
  });
  const sum = field => rows.every(row => row[field] !== null) ? Math.round(rows.reduce((value, row) => value + row[field], 0) * 100) / 100 : null;
  const average = sum('average'), current = sum('current');
  const difference = average !== null && current !== null ? Math.round((current - average) * 100) / 100 : null;
  const monthlyIncome = rows.every(row => row.monthlyIncome !== null) ? Math.round(rows.reduce((sum, row) => sum + row.monthlyIncome, 0) * 100) / 100 : null;
  return { rows, average, current, difference, monthlyIncome, percent: average > 0 && difference !== null ? difference / average * 100 : null };
}
