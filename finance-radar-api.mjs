import { hasTradingSession, previousTradingDay } from './finance-b3-calendar.mjs';
import { AUTH_EMAIL, requireAdminSession } from './admin-auth.mjs';
import { todayInSaoPaulo } from './finance-date.mjs';

const portfolio = `SELECT id, owner, quantity, symbol, subtype, revision, average_price, created_at,
    (SELECT max(t.updated_at) FROM finance_transactions t WHERE t.asset_id=finance_assets.id) AS last_trade
  FROM finance_assets
  WHERE type=1 AND subtype IN (1,2) AND symbol IS NOT NULL ORDER BY symbol`;
const dayMs = 86400000;
const isoDay = date => date.toISOString().slice(0, 10);
const validPrice = n => Number.isFinite(n) && n > 0 && n <= 999999.99;
const brl = n => n.toLocaleString('pt-BR', {style:'currency', currency:'BRL'});

function instruments(assets) {
  const groups = new Map();
  for (const asset of assets) {
    const symbol = asset.symbol.trim().toUpperCase();
    if (!/^[A-Z0-9]{4}\d{1,2}$/.test(symbol)) continue;
    if (!groups.has(symbol)) groups.set(symbol, []);
    groups.get(symbol).push(asset);
  }
  return groups;
}

async function requestProvider(url, options) {
  // O Worker precisa recusar redirecionamentos sem encaminhar credenciais.
  const response = await fetch(url, { ...options, redirect:'manual', signal:options.signal || AbortSignal.timeout(8000) });
  if (!response.ok) throw new Error('HTTP ' + response.status);
  return response;
}

async function getJson(url, headers) {
  const response = await requestProvider(url, { headers });
  return response.json();
}

function payments(events, stock, today) {
  const start = new Date(today + 'T00:00:00Z');
  start.setUTCFullYear(start.getUTCFullYear() - 1);
  const cutoff = isoDay(start);
  const paid = events.filter(event => {
    const date = event.paymentDate?.slice(0,10);
    return date > cutoff && date <= today && Number.isFinite(event.rate) && event.rate > 0 &&
      (stock ? /dividend|jcp|juros/i : /rendiment|dividend/i).test(event.label);
  }).sort((a,b) => b.paymentDate.localeCompare(a.paymentDate));
  if (!paid.length) return null;
  const amount = stock ? paid.reduce((sum,event) => sum + event.rate, 0) : paid[0].rate;
  const value = Number(amount.toFixed(5));
  return value > 0 && value < 100 ? { value, date:paid[0].paymentDate.slice(0,10) } : null;
}

function safeLink(link) {
  try {
    const url = new URL(link);
    return url.protocol === 'https:' ? url.href : null;
  } catch { return null; }
}

// Com as duas chaves, evita consumir a cota da brapi em rotas pagas.
function useBrapi(env) {
  return Boolean(env.BRAPI_TOKEN && (!env.FINTAY_API_KEY || env.BRAPI_PAID === 'true'));
}

async function readQuotes(env, batch) {
  if (env.FINTAY_API_KEY) {
    const data = await getJson('https://api.fintay.com.br/v1/live/quotes?tickers=' + batch.join(','),
      {'X-API-Key':env.FINTAY_API_KEY});
    if (!Array.isArray(data.data)) throw new Error('Resposta inválida');
    const prices = [];
    for (const q of data.data) {
      const date = q?.session_date;
      if (q?.currency !== 'BRL' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
      const time = Date.parse(q.as_of);
      if (!Number.isFinite(time) || todayInSaoPaulo(new Date(time)) < date) continue;
      prices.push({symbol:q.ticker, price:q.price, close:q.previous_close, time, date});
    }
    return prices;
  }
  const result = await getJson('https://brapi.dev/api/quote/' + batch.join(','),
    {Authorization:'Bearer ' + env.BRAPI_TOKEN});
  return result.results.filter(q => q?.currency === 'BRL').map(q => {
    const time = Date.parse(q.regularMarketTime);
    return {symbol:q.symbol, price:q.regularMarketPrice, close:q.regularMarketPreviousClose,
      time, date:Number.isFinite(time) ? todayInSaoPaulo(new Date(time)) : null};
  });
}

// O Fundamentus indexa os documentos por sigla. Só aceitamos links oficiais do Fundos.NET.
function fundDocuments(html, symbol, monthly, today) {
  const plain = value => value.replace(/<[^>]*>/g,' ').replace(/&nbsp;|&#160;|\s+/gi,' ').trim();
  const heading = monthly ? /relat[oó]rios? gerencia(?:l|is)/i : /fatos? relevantes?/i;
  if (!new RegExp('\\b'+symbol+'\\b','i').test(html) || !heading.test(html)) throw new Error('Página não reconhecida');
  const docs = [];
  let recognized = false;
  for (const [row] of html.matchAll(/<tr\b[^>]*>[\s\S]*?<\/tr>/gi)) {
    const cells = [...row.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map(m=>plain(m[1]));
    const date = monthly ? /^(\d{2})\/(\d{4})$/.exec(cells[0]) : /^(\d{2})\/(\d{2})\/(\d{4})\b/.exec(cells[0]);
    if (!date) continue;
    recognized = true;
    if (!monthly && !/^fato relevante$/i.test(cells[1])) continue;
    const href = row.match(/href\s*=\s*["'](https:\/\/fnet\.bmfbovespa\.com\.br\/fnet\/publico\/(?:download|exibir)Documento\?[^"']+)["']/i)?.[1];
    if (!href) throw new Error('Link do Fundos.NET ausente');
    const id = new URL(href.replaceAll('&amp;','&')).searchParams.get('id');
    if (!/^\d+$/.test(id)) throw new Error('Documento sem identificação');
    const day = monthly ? date[2]+'-'+date[1]+'-01' : date[3]+'-'+date[2]+'-'+date[1];
    if (day > today || day < isoDay(new Date(Date.parse(today)-90*dayMs))) continue;
    docs.push({date:day, monthly, title:monthly ? 'Relatório gerencial' : 'Fato relevante',
      link:'https://fnet.bmfbovespa.com.br/fnet/publico/downloadDocumento?id='+id});
  }
  if (!recognized && !/nenhum (?:resultado|registro|documento)|sem (?:dados|registros|documentos)/i.test(html)) {
    throw new Error('Tabela não reconhecida');
  }
  return docs.sort((a,b)=>b.date.localeCompare(a.date)).slice(0,3);
}

function clubAnalyses(html, symbol, today) {
  // Lê apenas títulos e datas da área pública do próprio fundo.
  const entities = {amp:'&',quot:'"',apos:"'",lt:'<',gt:'>',nbsp:' ',uacute:'ú',aacute:'á',iacute:'í',atilde:'ã',ccedil:'ç',oacute:'ó',otilde:'õ',ecirc:'ê',eacute:'é'};
  const plain = value => value.replace(/<[^>]*>/g,' ')
    .replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi,(original,key)=>{
      if (!key.startsWith('#')) return entities[key] ?? original;
      const code = key[1].toLowerCase()==='x' ? parseInt(key.slice(2),16) : Number(key.slice(1));
      return code <= 0x10ffff ? String.fromCodePoint(code) : '';
    }).replace(/\s+/g,' ').trim();
  const page = html.replace(/<!--[\s\S]*?-->|<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi,'');
  const ticker = page.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i);
  const section = page.split(/<h2\b[^>]*>/i).slice(1).find(part=>/^últimas análises clube fii/i.test(plain(part.split(/<\/h2>/i)[0])));
  if (!ticker || plain(ticker[1]).toUpperCase() !== symbol || !section) throw new Error('Página não reconhecida');
  const months = 'JAN FEV MAR ABR MAI JUN JUL AGO SET OUT NOV DEZ'.split(' ');
  const since = isoDay(new Date(Date.parse(today)-30*dayMs));
  const items = [];
  for (const block of section.split(/<h3\b[^>]*>/i).slice(1)) {
    const [heading,body] = block.split(/<\/h3>/i);
    const title = plain(heading);
    const date = /^(\d{1,2}) ([A-Z]{3}) (\d{4})\b/.exec(plain(body || '').toUpperCase());
    if (!title || !date || !months.includes(date[2])) continue;
    const day = [date[3],String(months.indexOf(date[2])+1).padStart(2,'0'),date[1].padStart(2,'0')].join('-');
    if (day < since || day > today || items.some(item=>item.title===title && item.date===day)) continue;
    items.push({title,date:day,link:'https://www.clubefii.com.br/fiis/'+symbol});
  }
  return items.sort((a,b)=>b.date.localeCompare(a.date)).slice(0,5);
}

async function refreshClub(symbols, snapshots, now, today) {
  const attempt = symbol => snapshots.get(symbol).clubAttempt || 0;
  const due = symbols.filter(symbol=>now-attempt(symbol)>=3600000)
    .sort((a,b)=>attempt(a)-attempt(b)).slice(0,4);
  await Promise.all(due.map(async symbol=>{
    const row = snapshots.get(symbol);
    row.clubAttempt = now;
    try {
      const response = await requestProvider('https://www.clubefii.com.br/fiis/'+symbol,{signal:AbortSignal.timeout(4000)});
      const articles = clubAnalyses(await response.text(),symbol,today);
      row.clubAnalyses = [...articles,...(row.clubAnalyses || []).filter(old=>
        !articles.some(item=>item.date===old.date && item.title===old.title))]
        .sort((a,b)=>b.date.localeCompare(a.date)).slice(0,5);
      row.clubAt = now;
      delete row.clubError;
    } catch (error) {
      // Uma falha da fonte complementar não invalida as cotações ou os documentos oficiais.
      row.clubError = error.message;
    }
  }));
}

async function refreshFunds(symbols, snapshots, now, today, errors) {
  // Distribui as leituras entre ciclos para limitar as chamadas por execução.
  const due = symbols.filter(symbol => now-(snapshots.get(symbol).fundAttempt || 0)>=3*3600000)
    .sort((a,b)=>(snapshots.get(a).fundAttempt || 0)-(snapshots.get(b).fundAttempt || 0)).slice(0,4);
  await Promise.all(due.map(async symbol => {
    const row = snapshots.get(symbol);
    row.fundAttempt = now;
    await Promise.all([false,true].map(async monthly => {
      const key = monthly ? 'fundReports' : 'fundFacts';
      const path = monthly ? 'fii_relatorios' : 'fii_fatos_relevantes';
      try {
        const response = await requestProvider('https://www.fundamentus.com.br/'+path+'.php?papel='+symbol,{signal:AbortSignal.timeout(4000)});
        const bytes = await response.arrayBuffer();
        const html = new TextDecoder('utf-8').decode(bytes);
        const page = html.includes('�') ? new TextDecoder('windows-1252').decode(bytes) : html;
        row[key] = fundDocuments(page,symbol,monthly,today);
        row[key+'At'] = now;
      } catch (error) {
        errors.add('Fundamentus · ' + (monthly ? 'relatórios' : 'fatos relevantes') + ': ' + error.message);
      }
    }));
  }));
}

async function refreshReports(env, symbols, snapshots, now, errors) {
  const since = isoDay(new Date(now - 30 * dayMs));
  if (env.FINTAY_API_KEY) {
    try {
      const docs = [];
      for (let page=1; page<=6; page++) {
        const result = await getJson(`https://api.fintay.com.br/v1/disclosures?min_materiality=2&since=${since}&per_page=200&page=${page}`, {'X-API-Key':env.FINTAY_API_KEY});
        if (!Array.isArray(result.data?.items)) throw new Error('Resposta inválida');
        docs.push(...result.data.items.filter(doc => doc.delivered_on && doc.delivered_on >= since));
        if (!result.data.has_more && page*200 >= (result.data.total || 0)) break;
        if (page === 6) errors.add('CVM: cobertura parcial');
      }
      for (const symbol of symbols) {
        const row = snapshots.get(symbol);
        row.facts = docs.filter(doc => doc.tickers?.includes(symbol) && (/^fato relevante$/i.test(doc.category) || doc.materiality >= 2))
          .map(doc => ({ date:doc.delivered_on, title:doc.subject || doc.company_name, category:doc.category, summary:doc.summary, link:safeLink(doc.link) }))
          .sort((a,b) => b.date.localeCompare(a.date)).slice(0,5);
        row.factsAt = now;
      }
    } catch (error) { errors.add('CVM via Fintay: ' + error.message); }
  }
  try {
    // A consulta é geral. O filtro por carteira fica no Worker.
    const feed = await getJson('https://capitalagora.com.br/api/noticias?limite=100');
    if (!Array.isArray(feed.itens)) throw new Error('Resposta inválida');
    for (const symbol of symbols) {
      const row = snapshots.get(symbol);
      const recent = feed.itens.filter(item => Array.isArray(item.tickers) && item.tickers.includes(symbol) && item.titulo &&
        safeLink(item.url) && Date.parse(item.publicado) <= now && Date.parse(item.publicado) >= now - 30*dayMs)
        .map(item => ({ date:todayInSaoPaulo(new Date(item.publicado)), title:item.titulo,
          link:safeLink(item.url), source:item.veiculo || 'Notícia' }));
      const articles = [...recent, ...(row.headlines || [])];
      row.headlines = articles.filter((article,index) => articles.findIndex(a=>a.link===article.link) === index)
        .sort((a,b)=>b.date.localeCompare(a.date)).slice(0,5);
      row.headlinesAt = now;
    }
  } catch (error) { errors.add('Notícias via Capital Agora: ' + error.message); }
  if (!useBrapi(env) || env.BRAPI_NEWS === 'false') return;
  const headers = {Authorization:'Bearer ' + env.BRAPI_TOKEN};
  for (let i=0; i<symbols.length; i+=20) {
    const batch = symbols.slice(i,i+20);
    try {
      const news = await getJson('https://brapi.dev/api/v2/news?minImportance=3&tickers=' + batch.join(','), headers);
      if (!Array.isArray(news.results)) throw new Error('Resposta inválida');
      for (const symbol of batch) {
        const row = snapshots.get(symbol);
        row.news = news.results.filter(item => item.publishedAt?.slice(0,10) >= since &&
          item.assets?.some(asset => asset.ticker === symbol || asset.tickers?.includes(symbol)))
          .slice(0,3).map(item => ({ date:item.publishedAt.slice(0,10), title:item.title,
            summary:item.summary || item.description, link:safeLink(item.sources?.[0]?.url) || safeLink(item.url) }));
        row.newsAt = now;
      }
    } catch (error) { errors.add('Notícias brapi: ' + error.message); }
  }
}

async function sendAlerts(env, today) {
  const db = env.CONTENT_DB;
  const pending = await db.prepare('SELECT symbol,message,direction FROM finance_radar_alerts WHERE trading_day=? AND sent_at IS NULL ORDER BY symbol').bind(today).all();
  for (const {symbol,message,direction} of pending.results) {
    await requestProvider('https://api.resend.com/emails', {
      method:'POST',
      headers:{ Authorization:'Bearer ' + env.RESEND_API_KEY, 'Content-Type':'application/json',
        'Idempotency-Key':`${direction}-${today}-${symbol}` },
      body:JSON.stringify({from:env.AUTH_EMAIL_FROM || 'onboarding@resend.dev', to:[env.FINANCE_ALERT_EMAIL || AUTH_EMAIL],
        subject:`Alerta de ${direction} de 5% ou mais · ${symbol} · ${today}`, text:message})
    });
    await db.prepare('UPDATE finance_radar_alerts SET sent_at=? WHERE symbol=? AND trading_day=? AND direction=?').bind(new Date().toISOString(),symbol,today,direction).run();
  }
}

const owners = ['Ale', 'Ana'];

function pluggyConnection(env, owner) {
  const suffix = owner.toUpperCase();
  const clientId = env['PLUGGY_CLIENT_ID_' + suffix]?.trim();
  const clientSecret = env['PLUGGY_CLIENT_SECRET_' + suffix]?.trim();
  const itemId = env['PLUGGY_ITEM_' + suffix]?.trim();
  return clientId && clientSecret && itemId ? { clientId, clientSecret, itemId } : null;
}

export function connectedOwners(env) {
  return owners.filter(owner => pluggyConnection(env, owner));
}

async function syncOwner(db, owner, {clientId,clientSecret,itemId}, assets, now) {
  const response = await requestProvider('https://api.pluggy.ai/auth', {
    method:'POST', headers:{'Content-Type':'application/json'},
    body:JSON.stringify({clientId,clientSecret})
  });
  const {apiKey} = await response.json();
  if (!apiKey) throw new Error('Credencial inválida');
  const positions = new Map();
  for (let page=1; page<=5; page++) {
    const url = new URL('https://api.pluggy.ai/investments');
    url.search = new URLSearchParams({itemId,type:'EQUITY',page,pageSize:100});
    const body = await getJson(url, {'X-API-KEY':apiKey});
    if (!Array.isArray(body.results) || !Number.isInteger(body.totalPages) || body.totalPages>5) throw new Error('Lista de posições incompleta');
    for (const item of body.results) {
      if (item.itemId !== itemId || item.status !== 'ACTIVE' || item.type !== 'EQUITY') continue;
      const symbol = String(item.code || '').trim().toUpperCase();
      if (!/^[A-Z0-9]{4}\d{1,2}$/.test(symbol)) continue;
      if (!positions.has(symbol)) positions.set(symbol, []);
      positions.get(symbol).push(item);
    }
    if (page >= body.totalPages) break;
  }
  const updates = [];
  const skipped = [];
  for (const item of assets.filter(asset => asset.quantity > 0)) {
    if (!positions.has(item.symbol)) skipped.push(item.symbol);
  }
  for (const [symbol,items] of positions) {
    const matches = assets.filter(a => a.symbol === symbol);
    const {quantity,updatedAt,subtype} = items[0];
    const time = Date.parse(updatedAt);
    if (matches.length !== 1 || items.length !== 1 || !Number.isSafeInteger(quantity) || quantity <= 0 ||
        quantity > 2147483647 || !Number.isFinite(time) || time > now+60000 || now-time>5*dayMs ||
        (subtype && subtype !== (matches[0].subtype===1?'STOCK':'REAL_ESTATE_FUND'))) {
      skipped.push(symbol);
      continue;
    }
    const asset = matches[0];
    const lastEdit = Math.max(Date.parse(asset.created_at), Date.parse(asset.last_trade || asset.created_at));
    if (quantity === asset.quantity) continue;
    if (asset.quantity === 0) {
      skipped.push(symbol);
      continue;
    }
    if (!Number.isFinite(lastEdit) || time <= lastEdit || quantity*asset.average_price>99999999.99) {
      skipped.push(symbol);
      continue;
    }
    updates.push(db.prepare(`UPDATE finance_assets SET quantity=?1,value=round(?1*average_price,2),
      revision=revision+1 WHERE id=?2 AND owner=?3 AND revision=?4 AND symbol=?5`)
      .bind(quantity,asset.id,owner,asset.revision,symbol));
  }
  const saved = updates.length ? await db.batch(updates) : [];
  return { updated:saved.reduce((sum,row)=>sum+row.meta.changes,0), skipped, found:positions.size, now };
}

async function syncPositions(env, assets, now) {
  const result = {};
  const connections = connectedOwners(env).map(owner => ({owner, ...pluggyConnection(env,owner)}));
  for (const connection of connections) {
    const {owner, clientId, itemId} = connection;
    const duplicate = connections.some(other => other.owner !== owner &&
      (other.itemId.toLowerCase() === itemId.toLowerCase() || other.clientId === clientId));
    if (duplicate) {
      result[owner] = { now, error:'Client ID ou Item ID repetido entre os titulares. Confira os acessos do Passport.' };
      continue;
    }
    try {
      const owned = assets.filter(asset => asset.owner === owner);
      result[owner] = await syncOwner(env.CONTENT_DB, owner, connection, owned, now);
    } catch (error) {
      const http = /^HTTP (\d{3})$/.exec(error.message)?.[1];
      result[owner] = { now, error: http
        ? 'HTTP ' + http + '. Confira as credenciais e a autorização da Rico no Passport.'
        : 'Não foi possível sincronizar a posição. Confira a conexão e tente novamente.' };
    }
  }
  return result;
}

export async function runRadar(env, now = Date.now(), manual = false) {
  if (!manual && !await hasTradingSession(env.CONTENT_DB,now)) return false;
  const db = env.CONTENT_DB;
  const lock = await db.prepare(`INSERT INTO finance_radar_status(id,attempted_at) VALUES(1,?)
    ON CONFLICT(id) DO UPDATE SET attempted_at=excluded.attempted_at
    WHERE attempted_at <= excluded.attempted_at - 120000`).bind(now).run();
  if (!lock.meta.changes) return false;
  const last = await db.prepare('SELECT report FROM finance_radar_status WHERE id=1').first();
  const prior = JSON.parse(last?.report || 'null');
  try {
    return await syncRadar(env,now,manual,prior);
  } catch (error) {
    const report = {...prior, now, lastSuccess:lastSuccess(prior), errors:['Falha interna ao sincronizar a carteira.']};
    await db.prepare('UPDATE finance_radar_status SET report=? WHERE id=1 AND attempted_at=?')
      .bind(JSON.stringify(report),now).run();
    throw error;
  }
}

function lastSuccess(report) {
  return report?.lastSuccess || (report?.errors?.length === 0 ? report.now : null);
}

async function syncRadar(env,now,manual,prior) {
  const db = env.CONTENT_DB;
  const errors = new Set();
  const today = todayInSaoPaulo(new Date(now));
  let positions = prior?.positions || {};
  const checkPositions = manual || !prior?.positionsAt || now-prior.positionsAt>=3600000;
  if (connectedOwners(env).length && checkPositions) {
    positions = await syncPositions(env,(await db.prepare(portfolio).all()).results,now);
  }
  const active = (await db.prepare(portfolio).all()).results.filter(asset=>asset.quantity>0);
  const groups = instruments(active);
  const invalid = active.filter(asset=>!groups.has(asset.symbol));
  if (invalid.length) errors.add('Confira as siglas: ' + invalid.map(asset=>asset.symbol).join(', '));
  const symbols = [...groups.keys()];
  const previous = (await db.prepare('SELECT * FROM finance_radar').all()).results;
  const snapshots = new Map(previous.map(item => [item.symbol, JSON.parse(item.snapshot)]));
  for (const symbol of symbols) {
    if (!snapshots.has(symbol)) snapshots.set(symbol, {});
    const row = snapshots.get(symbol);
    const since = isoDay(new Date(now-30*dayMs));
    for (const key of ['fundReports','fundFacts']) {
      row[key] = row[key]?.filter(item => item.date >= isoDay(new Date(now-90*dayMs)));
    }
    row.clubAnalyses = row.clubAnalyses?.filter(item => item.date >= since);
    row.facts = row.facts?.filter(item => item.date >= since);
    row.headlines = row.headlines?.filter(item => item.date >= since);
    row.news = row.news?.filter(item => item.date >= since);
  }
  const fresh = new Set();
  const changes = [];
  let incomes = 0;
  const brapi = useBrapi(env);
  const source = env.FINTAY_API_KEY ? 'Fintay' : env.BRAPI_TOKEN ? 'brapi' : null;
  const batchSize = env.FINTAY_API_KEY ? 20 : 10;
  for (let i=0; source && i<symbols.length; i+=batchSize) {
    const batch = symbols.slice(i,i+batchSize);
    try {
      const prices = await readQuotes(env,batch);
      for (const {symbol,price,close:previousClose,time,date} of prices) {
        if (!batch.includes(symbol) || fresh.has(symbol)) continue;
        const row = snapshots.get(symbol);
        if (!validPrice(price) || price < 0.01 || !Number.isFinite(time) || time > now + 60000 ||
            now-time > 5*dayMs || time < (row.time || 0) || !date || date > today ||
            date < (row.date || '') || date < isoDay(new Date(now-5*dayMs))) continue;
        // A referência só muda com o pregão, inclusive nas atualizações manuais.
        const close = row.date === date && validPrice(row.close) && row.close >= 0.01
          ? row.close : previousClose;
        const change = validPrice(close) && close >= 0.01 ?
          (Math.round(price*100)-Math.round(close*100))*100/Math.round(close*100) : null;
        Object.assign(row,{ price, time, change, date, source, close:change === null ? null : close });
        fresh.add(symbol);
        if (date !== today || change === null || Math.abs(change) < 5) continue;
        const direction = change > 0 ? 'alta' : 'queda';
        const variation = Math.abs(change).toFixed(2).replace('.',',');
        const message = `${symbol} ${change > 0 ? 'subiu' : 'caiu'} ${variation}% em relação ao fechamento anterior de ${brl(close)}. Cotação de ${brl(price)} em ${new Date(time).toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo'})} (Brasília). Fonte: ${source}. A cotação pode ter atraso.`;
        changes.push(db.prepare('INSERT OR IGNORE INTO finance_radar_alerts(symbol,trading_day,direction,message) VALUES(?,?,?,?)')
          .bind(symbol,date,direction,message));
      }
    } catch (error) {
      const reason = error.message === 'HTTP 403' ? 'HTTP 403. Verifique a confirmação da conta e o acesso às cotações do pregão.' : error.message;
      errors.add('Cotações via ' + source + ': ' + reason);
    }
  }
  const closingDates = new Map();
  for (const symbol of fresh) {
    const row = snapshots.get(symbol);
    if (!row.close) {
      row.closeDate = null;
      continue;
    }
    if (!closingDates.has(row.date)) {
      closingDates.set(row.date,await previousTradingDay(db,row.date,today));
    }
    row.closeDate = closingDates.get(row.date);
  }
  const quotes = fresh.size;
  const missingClose = symbols.filter(symbol => fresh.has(symbol) && snapshots.get(symbol).change == null);
  if (missingClose.length) errors.add('Sem fechamento anterior para alertas: ' + missingClose.join(', '));
  if (brapi) {
    const headers = {Authorization:'Bearer ' + env.BRAPI_TOKEN};
    for (const subtype of [1,2]) {
      const pending = symbols.filter(symbol => groups.get(symbol)[0].subtype === subtype &&
        snapshots.get(symbol).incomeChecked !== today);
      const stock = subtype === 1;
      const start = new Date(today+'T00:00:00Z');
      start.setUTCFullYear(start.getUTCFullYear()-1);
      for (let i=0; i<pending.length; i+=10) {
        const batch = pending.slice(i,i+10);
        try {
          const result = await getJson(`https://brapi.dev/api/v2/${stock?'stocks':'fii'}/dividends?symbols=${batch.join(',')}&startDate=${isoDay(start)}&endDate=${today}`, headers);
          for (const symbol of batch) {
            const events = stock ? result.results.find(q=>q.symbol===symbol)?.data?.cashDividends : result.dividends.filter(q=>q.symbol===symbol);
            if (!Array.isArray(events)) { errors.add('Sem dados de proventos para ' + symbol); continue; }
            const row = snapshots.get(symbol);
            const income = payments(events,stock,today);
            row.incomeChecked = today;
            if (income) Object.assign(row, {income, incomeAt:now});
          }
        } catch (error) { errors.add('Proventos: ' + error.message); }
      }
    }
  }
  for (const [symbol,assets] of groups) {
    const row = snapshots.get(symbol);
    const price = fresh.has(symbol) ? Number(row.price.toFixed(2)) : null;
    const income = row.incomeAt === now ? row.income.value : null;
    if (row.incomeAt && todayInSaoPaulo(new Date(row.incomeAt)) === today) incomes++;
    else if (row.incomeChecked === today) errors.add('Provento anterior mantido para ' + symbol);
    if (price === null && income === null) continue;
    for (const asset of assets) {
      changes.push(db.prepare(`UPDATE finance_assets SET current_price=COALESCE(?1,current_price),
        current_income=COALESCE(?2,current_income),revision=revision+1
        WHERE id=?3 AND revision=?4 AND symbol=?5 AND quantity>0 AND type=1 AND subtype=?6
        AND ((?1 IS NOT NULL AND current_price IS NOT ?1) OR (?2 IS NOT NULL AND current_income IS NOT ?2))`)
        .bind(price,income,asset.id,asset.revision,symbol,asset.subtype));
    }
  }
  if (changes.length) await db.batch(changes);
  if (env.RESEND_API_KEY && source) {
    try { await sendAlerts(env,today); } catch (error) { errors.add('Envio de alerta: ' + error.message); }
  }
  if (symbols.some(symbol => fresh.has(symbol) && snapshots.get(symbol).date !== today)) errors.add('Pregão anterior, sem alerta hoje.');
  const reports = symbols.filter(symbol => {
    const row = snapshots.get(symbol);
    const attempt = row.reportsAttempt || 0;
    const failed = row.headlinesAt !== attempt || (env.FINTAY_API_KEY && row.factsAt !== attempt);
    return (manual && failed) || now-attempt>=3600000;
  });
  if (reports.length && source) {
    await refreshReports(env,reports,snapshots,now,errors);
    for (const symbol of reports) snapshots.get(symbol).reportsAttempt = now;
  }
  if (source && quotes < symbols.length) errors.add('Cotação ausente ou antiga: ' + symbols.filter(symbol=>!fresh.has(symbol)).join(', '));
  const funds = symbols.filter(symbol => groups.get(symbol)[0].subtype === 2 && symbol.endsWith('11'));
  if (source) await Promise.all([
    refreshClub(funds,snapshots,now,today),
    refreshFunds(funds,snapshots,now,today,errors)
  ]);
  for (const owner of connectedOwners(env)) {
    if (positions[owner]?.error) errors.add(owner + ' · Pluggy: ' + positions[owner].error);
  }
  const report = {
    lastSuccess:errors.size ? lastSuccess(prior) : now,
    now, positions, positionsAt:checkPositions ? now : prior.positionsAt,
    today, source, quotes, incomes, count:symbols.length, errors:[...errors]
  };
  await db.batch([
    ...symbols.map(symbol => db.prepare('INSERT OR REPLACE INTO finance_radar(symbol,snapshot) VALUES(?,?)').bind(symbol,JSON.stringify(snapshots.get(symbol)))),
    db.prepare('UPDATE finance_radar_status SET report=? WHERE id=1 AND attempted_at=?').bind(JSON.stringify(report),now),
    db.prepare('DELETE FROM finance_radar_alerts WHERE trading_day < ?').bind(isoDay(new Date(now-30*dayMs)))
  ]);
  return true;
}

export async function handleRadar(request, env) {
  const reply = (value,status=200) => Response.json(value,{status,headers:{'Cache-Control':'no-store'}});
  if (!await requireAdminSession(request,env)) return reply({error:'Entre novamente.'},401);
  if (!['GET','POST'].includes(request.method)) return reply({error:'Método inválido.'},405);
  const config = {
    owners:connectedOwners(env),
    prices:Boolean(env.FINTAY_API_KEY || env.BRAPI_TOKEN), brapi:useBrapi(env), disclosures:Boolean(env.FINTAY_API_KEY), email:Boolean(env.RESEND_API_KEY)};
  if (!config.owners.length && !config.prices && !config.disclosures) return reply({config,rows:[]});
  try {
    if (request.method === 'POST') {
      if (request.headers.get('Content-Type')?.split(';')[0] !== 'application/json') return reply({error:'Formato inválido.'},400);
      if (!await runRadar(env, Date.now(), true)) return reply({error:'Aguarde dois minutos entre consultas.'},429);
    }
    const [status,rows,alerts] = await env.CONTENT_DB.batch([
      env.CONTENT_DB.prepare('SELECT report FROM finance_radar_status WHERE id=1'),
      env.CONTENT_DB.prepare('SELECT symbol,snapshot FROM finance_radar'),
      env.CONTENT_DB.prepare('SELECT symbol,trading_day,direction,sent_at,message FROM finance_radar_alerts ORDER BY sent_at DESC, trading_day DESC')
    ]);
    return reply({config,report:JSON.parse(status.results[0]?.report || 'null'),
      rows:rows.results.map(row=>({symbol:row.symbol,...JSON.parse(row.snapshot)})),alerts:alerts.results.map(({message,...alert})=>{
        // A mensagem preserva a variação do disparo, inclusive para alertas antigos.
        const variation = message.match(/(?:subiu|caiu)\s+(\d+(?:[.,]\d+)?)%/i)?.[1];
        return {...alert, change:variation ? Number(variation.replace(',','.')) * (alert.direction === 'alta' ? 1 : -1) : null};
      })});
  } catch (error) {
    console.error('Radar de investimentos',error.message);
    return reply({error:'Radar indisponível. Confira a migração 0043 e a configuração do Worker.'},503);
  }
}
