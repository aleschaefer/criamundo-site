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
  else if (report?.errors?.length) notes.push(`Última sincronização com erro em ${stamp(report.now)} · ${report.errors.join(' ')}`);
  if (!config.prices && !config.owners?.length) notes.push('Radar sem fonte de dados configurada.');
  status.textContent = notes.join(' · ') || 'Aguardando a primeira sincronização.';
  const symbols = new Set(assets.filter(a => a.assetType === 1 && [1,2].includes(a.subType) && a.quantity>0 && a.symbol)
    .map(a => a.symbol.trim().toUpperCase()));
  const rows = new Map(radar.rows?.map(row => [row.symbol,row]));
  const articles = [];
  const funds = [...symbols].filter(symbol => /^[A-Z0-9]{4}11$/.test(symbol) &&
    assets.some(asset=>asset.subType===2 && asset.quantity>0 && asset.symbol?.trim().toUpperCase()===symbol)).sort();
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
    const values = [symbol, row.price ? money.format(row.price) : '—', row.close ? money.format(row.close) : '—',
      row.change == null ? '—' : percent.format(row.change/100), row.date && row.date !== report?.today ? 'Pregão de ' + date(row.date) : stamp(row.time),
      row.income ? unitIncome.format(row.income.value) + ' · ' + date(row.income.date) : '—', last.length ? date(alerts[0].trading_day) + ' · ' + last.join(' · ') : '—'];
    for (const value of values) {
      const cell = document.createElement('td');
      cell.textContent = value;
      tr.append(cell);
    }
    quotes.append(tr);
    for (const key of ['fundReports','fundFacts']) {
      for (const item of row[key] || []) articles.push({...item,symbol,source:'Fundos.NET · B3/CVM via Fundamentus',checked:row[key+'At']});
    }
    for (const item of row.facts || []) articles.push({...item,symbol,source:(item.category || 'CVM') + ' via Fintay',checked:row.factsAt});
    for (const item of row.headlines || []) articles.push({...item,symbol,source:item.source + ' via Capital Agora',checked:row.headlinesAt});
    for (const item of row.news || []) articles.push({...item,symbol,source:'Notícia · brapi',checked:row.newsAt});
  }
  byId('quotes-title').textContent = `Cotações e alertas (${symbols.size}) · ${rises} em alta ≥ 5% · ${drops} em queda ≥ 5% no pregão da consulta`;
  byId('facts-title').textContent = `Fatos relevantes, relatórios gerenciais e notícias (${articles.length})`;
  const note = document.createElement('p');
  note.className = 'draft-note';
  const credit = document.createElement('a');
  credit.href = 'https://capitalagora.com.br/';
  credit.textContent = 'Capital Agora';
  credit.target = '_blank';
  credit.rel = 'noopener noreferrer';
  note.textContent = 'FIIs · Documentos do Fundos.NET dos últimos 90 dias via Fundamentus. Comunicados e notícias dos últimos 30 dias via Fintay e ';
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
      for (const [path,label] of [['fii_fatos_relevantes','Fatos relevantes'],['fii_relatorios','Relatórios gerenciais']]) {
        const link = document.createElement('a');
        link.href = `https://www.fundamentus.com.br/${path}.php?papel=${symbol}`;
        link.textContent = label;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        line.append(' · ',link);
      }
      directory.append(line);
    }
    facts.append(directory);
  }
  if (!articles.length) facts.append('Nenhuma publicação disponível para os ativos exibidos.');
  for (const item of articles.sort((a,b) => b.date.localeCompare(a.date))) {
    const article = document.createElement('article');
    const title = document.createElement('strong'), summary = document.createElement('p'), source = document.createElement('small');
    title.textContent = `${item.symbol} · ${item.monthly ? date(item.date).slice(3) : date(item.date)} · ${item.title}`;
    summary.textContent = item.summary || '';
    summary.hidden = !item.summary;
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
