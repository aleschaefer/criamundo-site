import { simulateSales } from './finance-sale-simulation.mjs?v=3';

export function showSaleSimulation(assets, registerSale) {
  const result = simulateSales(assets);
  const money = value => value === null ? 'Indisponível' : value.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  const signedMoney = value => value === null ? 'Indisponível' : `${value > 0 ? '+' : ''}${money(value)}`;
  const percentFormat = new Intl.NumberFormat('pt-BR', { style: 'percent', signDisplay: 'exceptZero', minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const previousFocus = document.activeElement;
  const dialog = document.createElement('dialog'); dialog.className = 'finance-quantity-dialog'; dialog.style.width = 'min(1280px, calc(100vw - 32px))';
  dialog.setAttribute('aria-labelledby', 'finance-sale-title');
  const header = document.createElement('header');
  const title = document.createElement('h2'); title.id = 'finance-sale-title'; title.textContent = 'Simular Vendas';
  const context = document.createElement('p'); context.textContent = `${assets.length} ativo(s) selecionado(s)`;
  header.append(title, context);
  const scroll = document.createElement('div'); scroll.className = 'finance-quantity-preview-scroll'; scroll.tabIndex = 0;
  scroll.setAttribute('role', 'region'); scroll.setAttribute('aria-label', 'Resumo da simulação de vendas');
  const table = document.createElement('table');
  const head = document.createElement('thead'); const headings = document.createElement('tr');
  for (const label of ['Sigla', 'Quantidade', 'Preço médio unitário', 'Preço atual unitário', 'Valor Total (Médio)', 'Valor total (Atual)', 'Diferença (atual − médio)']) {
    const cell = document.createElement('th'); cell.scope = 'col'; cell.textContent = label; headings.append(cell);
  }
  head.append(headings);
  const body = document.createElement('tbody');
  const appendRow = (parent, symbol, average, current, difference, details = null) => {
    const row = document.createElement('tr'); const label = document.createElement('th'); label.scope = 'row'; label.textContent = symbol; row.append(label);
    const values = details ? [details.quantity === null ? 'Indisponível' : details.quantity.toLocaleString('pt-BR'), money(details.averagePrice), money(details.currentPrice)] : ['—', '—', '—'];
    for (const value of values) { const cell = document.createElement('td'); cell.textContent = value; row.append(cell); }
    for (const value of [average, current]) { const cell = document.createElement('td'); cell.textContent = money(value); row.append(cell); }
    const differenceCell = document.createElement('td');
    differenceCell.textContent = signedMoney(difference);
    if (difference !== null && average > 0) {
      const percent = document.createElement('small');
      percent.textContent = percentFormat.format(difference / average);
      differenceCell.append(document.createElement('br'), percent);
    }
    if (difference > 0) differenceCell.className = 'is-positive';
    if (difference < 0) differenceCell.className = 'is-negative';
    row.append(differenceCell);
    parent.append(row);
  };
  for (const row of result.rows) appendRow(body, row.symbol, row.average, row.current, row.difference, row);
  const totals = document.createElement('tfoot'); appendRow(totals, 'Total', result.average, result.current, result.difference);
  table.append(head, body, totals); scroll.append(table);
  const footer = document.createElement('footer'); const outcome = document.createElement('p');
  outcome.textContent = result.difference === null ? 'Resultado indisponível: há ativos sem preço cadastrado.' : `${result.difference > 0 ? 'Lucro' : result.difference < 0 ? 'Perda' : 'Resultado'}: ${money(result.difference)} (${result.percent === null ? 'percentual indisponível: custo médio zero' : `${percentFormat.format(result.percent / 100)}`})`;
  outcome.style.fontWeight = '700';
  const incomeLoss = document.createElement('p');
  incomeLoss.style.fontWeight = '700';
  incomeLoss.textContent = result.monthlyIncome === null
    ? 'Rendimentos mensais que deixariam de ser recebidos: indisponível (há ativo sem rendimento cadastrado).'
    : `Rendimentos mensais que deixariam de ser recebidos: ${money(result.monthlyIncome)}`;
  const note = document.createElement('p'); note.textContent = 'Estimativa com os preços e rendimentos cadastrados; ações anualizadas para valor mensal. Não inclui taxas ou impostos. Nenhuma venda será realizada.';
  const close = document.createElement('button'); close.type = 'button'; close.className = 'button'; close.textContent = 'Fechar'; close.autofocus = true;
  close.addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => { dialog.remove(); if (previousFocus?.isConnected) previousFocus.focus(); }, { once: true });
  const sell = document.createElement('button'); sell.type = 'button'; sell.className = 'button button-secondary'; sell.textContent = 'Registrar venda';
  const status = document.createElement('p'); status.setAttribute('role', 'status');
  const requestId = crypto.randomUUID();
  sell.disabled = !registerSale || result.difference === null || assets.some(asset => (asset.members || [asset]).some(member => member.quantity <= 0));
  let saving = false;
  dialog.addEventListener('cancel', event => { if (saving) event.preventDefault(); });
  sell.addEventListener('click', async () => {
    if (saving || !window.confirm('Registrar a VENDA de toda a quantidade dos ativos selecionados e baixar esses saldos da carteira?')) return;
    saving = true; sell.disabled = true; close.disabled = true; status.textContent = 'Registrando vendas…';
    try {
      const saved = await registerSale({ type: 'sale-batch', id: requestId, items: assets.flatMap(asset => asset.members || [asset]).map(asset => ({ id: asset.id, revision: asset.revision, quantity: asset.quantity, averagePrice: asset.averagePrice, currentPrice: asset.currentPrice })) });
      status.textContent = saved ? 'Vendas registradas com sucesso.' : 'Não foi possível confirmar o registro. Confira a mensagem na página e tente novamente.';
      sell.disabled = Boolean(saved);
      if (saved) note.textContent = 'Vendas registradas no histórico e quantidades baixadas da carteira.';
    } catch (error) { status.textContent = error.message; sell.disabled = false; }
    finally { saving = false; close.disabled = false; }
  });
  const actions = document.createElement('div'); actions.className = 'finance-quantity-preview-actions'; actions.append(close, sell);
  footer.append(outcome, incomeLoss, note, status, actions); dialog.append(header, scroll, footer); document.body.append(dialog); dialog.showModal();
}
