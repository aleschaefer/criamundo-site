const byId = id => document.getElementById('finance-radar-' + id);
const stamp = time => time ? new Date(time).toLocaleString('pt-BR', {
  timeZone:'America/Sao_Paulo', dateStyle:'short', timeStyle:'short'
}) : '—';
const unitIncome = new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL',maximumFractionDigits:5});
const money = new Intl.NumberFormat('pt-BR', {style:'currency',currency:'BRL'});
const percent = new Intl.NumberFormat('pt-BR', {style:'percent',signDisplay:'exceptZero',maximumFractionDigits:2});
const date = day => day?.slice(0,10).split('-').reverse().join('/') || '—';

export function renderRadar(radar, assets) {
  const status = byId('status'), quotes = byId('quotes'), facts = byId('facts');
  quotes.replaceChildren();
  facts.replaceChildren();
  byId('quotes-title').textContent = 'Cotações e alertas';
  byId('facts-title').textContent = 'Fatos relevantes e notícias';
  status.textContent = radar?.error || 'Carregando radar…';
  if (!radar?.config) {
    if (!radar) { status.textContent = ''; byId('refresh').hidden = true; }
    return;
  }
  const { config, report } = radar;
  const notes = [];
  const visibleOwners = new Set(assets.map(asset => asset.owner));
  if (report && Date.now()-report.now > 3600000) notes.push('Dados da última consulta disponível. Confira a data das cotações.');
  byId('refresh').hidden = !config.owners?.length && !config.prices && !config.disclosures;
  for (const owner of visibleOwners) {
    if (!config.owners.includes(owner)) {
      notes.push(owner + ' · Pluggy sem configuração completa.');
      continue;
    }
    const position = report?.positions?.[owner];
    if (!position) {
      notes.push(owner + ' · Pluggy aguardando a primeira consulta.');
      continue;
    }
    if (position.error) {
      notes.push(owner + ' · Pluggy em ' + stamp(position.now) + ' · ' + position.error);
      continue;
    }
    notes.push(`${owner} · Pluggy em ${stamp(position.now)} · ${position.found} siglas reconhecidas, ${position.updated} quantidades alteradas.` +
      (position.skipped.length ? ' Conferir: ' + position.skipped.join(', ') + '.' : ''));
  }
  if (!config.prices) notes.push('Configure BRAPI_TOKEN para cotações, proventos e notícias.');
  if (!config.disclosures) notes.push('Configure FINTAY_API_KEY para fatos relevantes da CVM.');
  if (!config.email || !config.prices) notes.push('Alertas inativos. É preciso configurar brapi e Resend.');
  if (report) {
    notes.push(`Última consulta da carteira em ${stamp(report.now)} · ${report.quotes}/${report.count} cotações e ${report.incomes}/${report.count} proventos confirmados na data da consulta pela brapi.`);
    notes.push(...report.errors);
  } else if (config.prices || config.disclosures || config.owners.length) notes.push('Aguardando a primeira consulta.');
  if (radar.error) notes.unshift(radar.error);
  if (radar.pending) notes.unshift('Consultando…');
  status.textContent = notes.join(' ');
  const symbols = new Set(assets.filter(a => a.assetType === 1 && [1,2].includes(a.subType) && a.quantity>0 && a.symbol)
    .map(a => a.symbol.trim().toUpperCase()));
  const rows = new Map(radar.rows?.map(row => [row.symbol,row]));
  const articles = [];
  let drops = 0;
  for (const symbol of symbols) {
    const row = rows.get(symbol) || {};
    const alert = radar.alerts?.find(item => item.symbol === symbol);
    const tr = document.createElement('tr');
    if (row.change <= -5) {
      tr.className = 'finance-radar-drop';
      drops++;
    }
    const values = [symbol, row.price ? money.format(row.price) : '—',
      row.change == null ? '—' : percent.format(row.change/100), stamp(row.time),
      row.income ? unitIncome.format(row.income.value) + ' · ' + date(row.income.date) : '—', alert ? date(alert.trading_day) + (alert.sent_at ? ' · Enviado' : ' · Pendente') : '—'];
    for (const value of values) {
      const cell = document.createElement('td');
      cell.textContent = value;
      tr.append(cell);
    }
    quotes.append(tr);
    for (const item of row.facts || []) articles.push({...item,symbol,source:'CVM via Fintay',checked:row.factsAt});
    for (const item of row.news || []) articles.push({...item,symbol,source:'Notícia · brapi',checked:row.newsAt});
  }
  byId('quotes-title').textContent = `Cotações e alertas (${symbols.size}) · ${drops} com queda de 5% ou mais na última cotação`;
  byId('facts-title').textContent = `Fatos relevantes e notícias (${articles.length})`;
  const note = document.createElement('p');
  note.className = 'draft-note';
  note.textContent = 'Fatos relevantes de companhias abertas nos últimos 30 dias, conforme cobertura da CVM via Fintay. Notícias de ações e FIIs com resumo por IA via brapi. Consulte a fonte original.';
  facts.append(note);
  if (!articles.length) facts.append('Nenhuma publicação disponível para os ativos exibidos.');
  for (const item of articles.sort((a,b) => b.date.localeCompare(a.date))) {
    const article = document.createElement('article');
    const title = document.createElement('strong'), summary = document.createElement('p'), source = document.createElement('small');
    title.textContent = `${item.symbol} · ${date(item.date)} · ${item.title}`;
    summary.textContent = item.summary || 'Resumo indisponível.';
    source.textContent = item.source + ' · Consultado em ' + stamp(item.checked);
    article.append(title,summary,source);
    if (item.link?.startsWith('https://')) {
      const link = document.createElement('a');
      link.href = item.link;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.textContent = 'Ver fonte ↗';
      article.append(' · ',link);
    }
    facts.append(article);
  }
}
