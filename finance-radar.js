const byId = id => document.getElementById('finance-radar-' + id);
const stamp = time => time ? new Date(time).toLocaleString('pt-BR', {
  timeZone:'America/Sao_Paulo', dateStyle:'short', timeStyle:'short'
}) : '—';
const unitIncome = new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL',maximumFractionDigits:5});
const money = new Intl.NumberFormat('pt-BR', {style:'currency',currency:'BRL'});
const percent = new Intl.NumberFormat('pt-BR', {style:'percent',signDisplay:'exceptZero',maximumFractionDigits:2});
const date = day => day?.slice(0,10).split('-').reverse().join('/') || '—';

const shortDate = day => date(day).slice(0,5);

function priceLabel(value, day, headerDay) {
  if (!value) return '—';
  return money.format(value) + (day && day !== headerDay ? ' (' + shortDate(day) + ')' : '');
}

export function renderRadar(radar, assets) {
  const status = byId('status'), quotes = byId('quotes'), facts = byId('facts');
  byId('price-date').textContent = 'Cotação';
  byId('close-date').textContent = 'Fechamento';
  quotes.replaceChildren();
  facts.replaceChildren();
  byId('quotes-title').textContent = 'Cotações e alertas';
  byId('facts-title').textContent = 'Fatos relevantes, relatórios gerenciais e notícias';
  status.textContent = radar?.error ? `Erro em ${stamp(radar.errorAt)} · ${radar.error}` : 'Carregando radar…';
  if (!radar?.config) {
    if (!radar) { status.textContent = ''; byId('refresh').hidden = true; }
    return;
  }
  const { config, report } = radar;
  byId('refresh').hidden = !config.owners?.length && !config.prices && !config.disclosures;
  const success = report?.lastSuccess || (report?.errors?.length === 0 && report.now);
  const notes = [];
  if (success) notes.push('Última sincronização com sucesso em ' + stamp(success));
  if (radar.error) notes.push(`Erro em ${stamp(radar.errorAt)} · ${radar.error}`);
  else if (report?.errors?.length) {
    // O último relatório salvo antes da atualização pode incluir todas as siglas.
    const errors = report.errors.map(message => message.startsWith('Pregão anterior, sem alerta hoje:')
      ? 'Pregão anterior, sem alerta hoje.' : message);
    notes.push(`Última sincronização com erro em ${stamp(report.now)} · ${errors.join(' ')}`);
  }
  if (!config.prices && !config.owners?.length) notes.push('Radar sem fonte de dados configurada.');
  if (!notes.length) notes.push('Aguardando a primeira sincronização.');
  status.replaceChildren(...notes.map(text => {
    const line = document.createElement('span');
    line.style.display = 'block';
    line.textContent = text;
    return line;
  }));
  const assetsBySymbol = new Map();
  for (const asset of assets) {
    if (asset.assetType !== 1 || ![1,2].includes(asset.subType) || asset.quantity <= 0 || !asset.symbol) continue;
    assetsBySymbol.set(asset.symbol.trim().toUpperCase(),asset.subType);
  }
  const symbols = [...assetsBySymbol.keys()];
  const funds = symbols.filter(symbol => assetsBySymbol.get(symbol) === 2 && /^[A-Z0-9]{4}11$/.test(symbol)).sort();
  const rows = new Map(radar.rows?.map(row => [row.symbol,row]));
  const sessions = symbols.map(symbol=>rows.get(symbol)).filter(row=>row?.price && row.date);
  const latest = sessions.sort((a,b)=>b.date.localeCompare(a.date))[0]?.date;
  const closing = sessions.find(row=>row.date===latest && row.closeDate)?.closeDate;
  if (latest) byId('price-date').textContent += ' (' + shortDate(latest) + ')';
  if (closing) byId('close-date').textContent += ' (' + shortDate(closing) + ')';
  const fundArticles = [], stockArticles = [];
  let drops = 0, rises = 0;
  for (const symbol of symbols) {
    const row = rows.get(symbol) || {};
    const alerts = radar.alerts?.filter(item => item.symbol === symbol) || [];
    const last = alerts.filter(item => item.trading_day === alerts[0].trading_day)
      .map(item => (item.direction === 'alta' ? 'Alta' : 'Queda') + (item.sent_at ? ' enviada' : ' pendente'));
    const tr = document.createElement('tr');
    const current = row.date && row.date === report?.today;
    if (current && row.change >= 5) {
      tr.className = 'finance-radar-rise';
      rises++;
    } else if (current && row.change <= -5) {
      tr.className = 'finance-radar-drop';
      drops++;
    }
    const values = [symbol, priceLabel(row.price,row.date,latest), priceLabel(row.close,row.closeDate,closing),
      row.change == null ? '—' : percent.format(row.change/100), row.date && row.date !== report?.today ? 'Pregão de ' + date(row.date) : stamp(row.time),
      row.income ? unitIncome.format(row.income.value) + ' · ' + date(row.income.date) : '—', last.length ? date(alerts[0].trading_day) + ' · ' + last.join(' · ') : '—'];
    for (const value of values) {
      const cell = document.createElement('td');
      cell.textContent = value;
      tr.append(cell);
    }
    quotes.append(tr);
    const publications = assetsBySymbol.get(symbol) === 1 ? stockArticles : fundArticles;
    for (const key of ['fundReports','fundFacts']) {
      for (const item of row[key] || []) publications.push({...item,symbol,source:'Fundos.NET · B3/CVM via Fundamentus',checked:row[key+'At']});
    }
    for (const item of row.clubAnalyses || []) publications.push({...item,symbol,source:'Análise · Clube FII',checked:row.clubAt});
    for (const item of row.facts || []) publications.push({...item,symbol,source:(item.category || 'CVM') + ' via Fintay',checked:row.factsAt});
    for (const item of row.headlines || []) publications.push({...item,symbol,source:item.source + ' via Capital Agora',checked:row.headlinesAt});
    for (const item of row.news || []) publications.push({...item,symbol,source:'Notícia · brapi',checked:row.newsAt});
  }
  byId('quotes-title').textContent = `Cotações e alertas (${symbols.length}) · ${rises} em alta ≥ 5% · ${drops} em queda ≥ 5% no pregão da consulta`;
  byId('facts-title').textContent = `Fatos relevantes, relatórios gerenciais e notícias (${fundArticles.length + stockArticles.length})`;
  const note = document.createElement('p');
  note.className = 'draft-note';
  const credit = document.createElement('a');
  credit.href = 'https://capitalagora.com.br/';
  credit.textContent = 'Capital Agora';
  credit.target = '_blank';
  credit.rel = 'noopener noreferrer';
  note.textContent = 'FIIs · Documentos do Fundos.NET dos últimos 90 dias via Fundamentus. Análises públicas do Clube FII dos últimos 30 dias. Comunicados e notícias dos últimos 30 dias via Fintay e ';
  note.append(credit, '. A cobertura varia por ativo.');
  facts.append(note);
  if (funds.length) {
    const directory = document.createElement('details');
    const heading = document.createElement('summary');
    heading.textContent = `Consultar documentos por FII (${funds.length})`;
    directory.append(heading);
    for (const symbol of funds) {
      const line = document.createElement('p');
      line.append(symbol);
      for (const [url,label] of [
        [`https://www.clubefii.com.br/fiis/${symbol}`,'Análises do Clube FII'],
        [`https://www.fundamentus.com.br/fii_fatos_relevantes.php?papel=${symbol}`,'Fatos relevantes'],
        [`https://www.fundamentus.com.br/fii_relatorios.php?papel=${symbol}`,'Relatórios gerenciais']
      ]) {
        const link = document.createElement('a');
        link.href = url;
        link.textContent = label;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        line.append(' · ',link);
      }
      const row = rows.get(symbol);
      if (row?.clubError) {
        const warning = document.createElement('small');
        warning.textContent = ` · Clube FII indisponível em ${stamp(row.clubAttempt)} (${row.clubError})`;
        line.append(warning);
      }
      directory.append(line);
    }
    facts.append(directory);
  }
  if (stockArticles.length) {
    const stocks = document.createElement('details');
    const heading = document.createElement('summary');
    heading.textContent = `Consultar documentos por ações (${stockArticles.length})`;
    stocks.append(heading);
    appendArticles(stocks,stockArticles);
    facts.append(stocks);
  }
  if (!fundArticles.length && !stockArticles.length) facts.append('Nenhuma publicação disponível para os ativos exibidos.');
  appendArticles(facts,fundArticles);
}

function summaryText(value) {
  if (typeof value === 'string') return value.trim() === '[object Object]' ? '' : value.trim();
  if (Array.isArray(value)) return value.map(summaryText).filter(Boolean).join(' ');
  if (!value || typeof value !== 'object') return '';

  for (const key of ['summary','resumo','text','texto','body','content','description','descricao',
    'short_summary','abstract','highlights','key_points','bullets','pontos_chave','destaques']) {
    const text = summaryText(value[key]);
    if (text) return text;
  }
  return '';
}

function appendArticles(container,articles) {
  for (const item of articles.sort((a,b) => b.date.localeCompare(a.date))) {
    const article = document.createElement('article');
    const title = document.createElement('strong'), summary = document.createElement('p'), source = document.createElement('small');
    title.textContent = `${item.symbol} · ${item.monthly ? date(item.date).slice(3) : date(item.date)} · ${item.title}`;
    summary.textContent = summaryText(item.summary);
    summary.hidden = !summary.textContent;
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
    container.append(article);
  }
}
