import { validTransactionDate } from './finance-date.mjs';
export function sortMonitorPoints(points) {
  return [...points].sort((a, b) => {
    if (!a.date || !b.date) return Number(!a.date) - Number(!b.date);
    return a.date.localeCompare(b.date);
  });
}
export function validateMonitor(action) {
  if (typeof action.id !== 'string' || !/^[\w-]{1,80}$/.test(action.id)) throw new Error('Identificador inválido.');
  const symbol = String(action.symbol || '').trim().toUpperCase();
  if (!/^[A-Z0-9]{1,7}$/.test(symbol)) throw new Error('Informe uma sigla válida, com até 7 caracteres.');
  if (![1, 2].includes(action.subType)) throw new Error('Selecione Ação ou FIIs.');
  if (!Array.isArray(action.points) || action.points.length !== 3) throw new Error('Informe os três pares de data e valor.');
  const points = action.points.map(point => {
    if (!point.date && (point.value === '' || point.value == null)) return { date: null, value: null };
    if (!validTransactionDate(point.date) || typeof point.value !== 'number' || !Number.isFinite(point.value) || point.value < 0 || point.value > 999999.99 || Math.abs(point.value * 100 - Math.round(point.value * 100)) > 0.00001) throw new Error('Preencha cada data com seu valor atual correspondente (até duas casas decimais).');
    return { date: point.date, value: point.value };
  });
  if (!points.some(point => point.date)) throw new Error('Preencha pelo menos uma data e valor atual.');
  return { id: action.id, symbol, subType: action.subType, points: sortMonitorPoints(points) };
}

export function monitorChangePercent(previous, current) {
  if (!previous?.date || !current?.date || !Number.isFinite(previous.value) || !Number.isFinite(current.value) || previous.value <= 0) return null;
  return (current.value - previous.value) / previous.value * 100;
}
