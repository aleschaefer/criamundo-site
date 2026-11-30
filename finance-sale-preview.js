import { simulateSales } from './finance-sale-simulation.mjs?v=2';

export function showSaleSimulation(assets) {
  const result = simulateSales(assets);
  const money = value => value === null ? 'Indisponível' : value.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  const previousFocus = document.activeElement;
  const dialog = document.createElement('dialog'); dialog.className = 'finance-quantity-dialog'; dialog.style.width = 'min(1100px, calc(100vw - 32px))';
  dialog.setAttribute('aria-labelledby', 'finance-sale-title');
  const header = document.createElement('header');
  const title = document.createElement('h2'); title.id = 'finance-sale-title'; title.textContent = 'Simular Vendas';
  const context = document.createElement('p'); context.textContent = `${assets.length} ativo(s) selecionado(s)`;
  header.append(title, context);
  const scroll = document.createElement('div'); scroll.className = 'finance-quantity-preview-scroll'; scroll.tabIndex = 0;
  scroll.setAttribute('role', 'region'); scroll.setAttribute('aria-label', 'Resumo da simulação de vendas');
  const table = document.createElement('table');
  const head = document.createElement('thead'); const headings = document.createElement('tr');
  for (const label of ['Sigla', 'Quantidade', 'Preço médio unitário', 'Preço atual unitário', 'Valor Total (Médio)', 'Valor total (Atual)']) {
    const cell = document.createElement('th'); cell.scope = 'col'; cell.textContent = label; headings.append(cell);
  }
  head.append(headings);
  const body = document.createElement('tbody');
  const appendRow = (parent, symbol, average, current, details = null) => {
    const row = document.createElement('tr'); const label = document.createElement('th'); label.scope = 'row'; label.textContent = symbol; row.append(label);
    const values = details ? [details.quantity === null ? 'Indisponível' : details.quantity.toLocaleString('pt-BR'), money(details.averagePrice), money(details.currentPrice)] : ['—', '—', '—'];
    for (const value of values) { const cell = document.createElement('td'); cell.textContent = value; row.append(cell); }
    for (const value of [average, current]) { const cell = document.createElement('td'); cell.textContent = money(value); row.append(cell); }
    parent.append(row);
  };
  for (const row of result.rows) appendRow(body, row.symbol, row.average, row.current, row);
  const totals = document.createElement('tfoot'); appendRow(totals, 'Total', result.average, result.current);
  table.append(head, body, totals); scroll.append(table);
  const footer = document.createElement('footer'); const outcome = document.createElement('p');
  outcome.textContent = result.difference === null ? 'Resultado indisponível: há ativos sem preço cadastrado.' : `${result.difference > 0 ? 'Lucro' : result.difference < 0 ? 'Perda' : 'Resultado'}: ${money(result.difference)} (${result.percent === null ? 'percentual indisponível: custo médio zero' : `${result.percent > 0 ? '+' : ''}${result.percent.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}%`})`;
  outcome.style.fontWeight = '700';
  const note = document.createElement('p'); note.textContent = 'Estimativa com os preços atuais cadastrados, sem taxas ou impostos. Nenhuma venda será realizada.';
  const close = document.createElement('button'); close.type = 'button'; close.className = 'button'; close.textContent = 'Fechar'; close.autofocus = true;
  close.addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => { dialog.remove(); if (previousFocus?.isConnected) previousFocus.focus(); }, { once: true });
  footer.append(outcome, note, close); dialog.append(header, scroll, footer); document.body.append(dialog); dialog.showModal();
}
