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

async function getJson(url, headers) {
  const response = await fetch(url, { headers, redirect:'error', signal:AbortSignal.timeout(8000) });
  if (!response.ok) throw new Error('HTTP ' + response.status);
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

async function refreshReports(env, symbols, snapshots, now, errors) {
  const since = isoDay(new Date(now - 30 * dayMs));
  if (env.FINTAY_API_KEY) {
    try {
      const docs = [];
      for (let page=1; page<=8; page++) {
        const result = await getJson(`https://api.fintay.com.br/v1/disclosures?since=${since}&per_page=200&page=${page}`, {'X-API-Key':env.FINTAY_API_KEY});
        if (!Array.isArray(result.data?.items)) throw new Error('Resposta inválida');
        docs.push(...result.data.items.filter(doc => doc.delivered_on && doc.delivered_on >= since));
        if (!result.data.has_more) break;
        if (page === 8) errors.add('CVM: cobertura parcial');
      }
      for (const symbol of symbols) {
        const row = snapshots.get(symbol);
        row.facts = docs.filter(doc => doc.tickers?.includes(symbol) && /^fato relevante$/i.test(doc.category))
          .map(doc => ({ date:doc.delivered_on, title:doc.subject || doc.company_name, summary:doc.summary, link:safeLink(doc.link) }))
          .sort((a,b) => b.date.localeCompare(a.date)).slice(0,5);
        row.factsAt = now;
      }
    } catch (error) { errors.add('CVM via Fintay: ' + error.message); }
  }
  if (!env.BRAPI_TOKEN) return;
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
  const pending = await db.prepare('SELECT symbol,message FROM finance_radar_alerts WHERE trading_day=? AND sent_at IS NULL ORDER BY symbol').bind(today).all();
  for (const {symbol,message} of pending.results) {
    const response = await fetch('https://api.resend.com/emails', {
      method:'POST', signal:AbortSignal.timeout(8000),
      headers:{ Authorization:'Bearer ' + env.RESEND_API_KEY, 'Content-Type':'application/json',
        'Idempotency-Key':`queda-${today}-${symbol}` },
      body:JSON.stringify({from:env.AUTH_EMAIL_FROM || 'onboarding@resend.dev', to:[env.FINANCE_ALERT_EMAIL || AUTH_EMAIL],
        subject:`Alerta de queda de 5% ou mais · ${symbol} · ${today}`, text:message})
    });
    if (!response.ok) throw new Error('HTTP ' + response.status);
    await db.prepare('UPDATE finance_radar_alerts SET sent_at=? WHERE symbol=? AND trading_day=?').bind(new Date().toISOString(),symbol,today).run();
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
  const response = await fetch('https://api.pluggy.ai/auth', {
    method:'POST', headers:{'Content-Type':'application/json'}, redirect:'error', signal:AbortSignal.timeout(8000),
    body:JSON.stringify({clientId,clientSecret})
  });
  if (!response.ok) throw new Error('HTTP ' + response.status);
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
  const db = env.CONTENT_DB;
  const lock = await db.prepare(`INSERT INTO finance_radar_status(id,attempted_at) VALUES(1,?)
    ON CONFLICT(id) DO UPDATE SET attempted_at=excluded.attempted_at
    WHERE attempted_at <= excluded.attempted_at - 120000`).bind(now).run();
  if (!lock.meta.changes) return false;
  const errors = new Set();
  const today = todayInSaoPaulo(new Date(now));
  const last = await db.prepare('SELECT report FROM finance_radar_status WHERE id=1').first();
  const prior = JSON.parse(last?.report || 'null');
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
    row.facts = row.facts?.filter(item => item.date >= since);
    row.news = row.news?.filter(item => item.date >= since);
  }
  const fresh = new Set();
  const changes = [];
  let quotes = 0, incomes = 0;
  const headers = {Authorization:'Bearer ' + env.BRAPI_TOKEN};
  if (env.BRAPI_TOKEN) {
    for (let i=0; i<symbols.length; i+=10) {
      const batch = symbols.slice(i,i+10);
      try {
        const result = await getJson('https://brapi.dev/api/quote/' + batch.join(','),headers);
        for (const symbol of batch) {
          const quote = result.results.find(q => q.symbol === symbol);
          const price = quote?.regularMarketPrice, close = quote?.regularMarketPreviousClose;
          if (quote?.currency !== 'BRL') continue;
          const time = Date.parse(quote?.regularMarketTime);
          const row = snapshots.get(symbol);
          if (!validPrice(price) || price < 0.01 || !Number.isFinite(time) || time > now + 60000 || now-time > 5*dayMs || time < (row.time || 0)) continue;
          const change = validPrice(close) && close >= 0.01 ? (price-close)/close*100 : null;
          const date = todayInSaoPaulo(new Date(time));
          Object.assign(row,{ price, time, change, date });
          fresh.add(symbol);
          quotes++;
          if (date === today && change !== null && Math.round(price*100)*100 <= Math.round(close*100)*95) {
            const message = `${symbol} caiu ${Math.abs(change).toFixed(2).replace('.',',')}% em relação ao fechamento anterior de ${brl(close)}. Cotação de ${brl(price)} em ${new Date(time).toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo'})} (Brasília). Fonte: brapi. A cotação pode ter atraso.`;
            changes.push(db.prepare('INSERT OR IGNORE INTO finance_radar_alerts(symbol,trading_day,message) VALUES(?,?,?)').bind(symbol,date,message));
          }
        }
      } catch (error) { errors.add('Cotações: ' + error.message); }
    }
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
  if (env.RESEND_API_KEY && env.BRAPI_TOKEN) {
    try { await sendAlerts(env,today); } catch (error) { errors.add('Envio de alerta: ' + error.message); }
  }
  const reports = symbols.filter(symbol => now-(snapshots.get(symbol).reportsAttempt || 0)>=3600000);
  if (reports.length) {
    await refreshReports(env,reports,snapshots,now,errors);
    for (const symbol of reports) snapshots.get(symbol).reportsAttempt = now;
  }
  if (env.BRAPI_TOKEN && quotes < symbols.length) errors.add('Cotação ausente ou antiga: ' + symbols.filter(symbol=>!fresh.has(symbol)).join(', '));
  const report = {
    now, positions, positionsAt:checkPositions ? now : prior.positionsAt,
    quotes, incomes, count:symbols.length, errors:[...errors]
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
    prices:Boolean(env.BRAPI_TOKEN), disclosures:Boolean(env.FINTAY_API_KEY), email:Boolean(env.RESEND_API_KEY)};
  if (!config.owners.length && !config.prices && !config.disclosures) return reply({config,rows:[]});
  try {
    if (request.method === 'POST') {
      if (request.headers.get('Content-Type')?.split(';')[0] !== 'application/json') return reply({error:'Formato inválido.'},400);
      if (!await runRadar(env, Date.now(), true)) return reply({error:'Aguarde dois minutos entre consultas.'},429);
    }
    const [status,rows,alerts] = await env.CONTENT_DB.batch([
      env.CONTENT_DB.prepare('SELECT report FROM finance_radar_status WHERE id=1'),
      env.CONTENT_DB.prepare('SELECT symbol,snapshot FROM finance_radar'),
      env.CONTENT_DB.prepare('SELECT symbol,trading_day,sent_at FROM finance_radar_alerts ORDER BY trading_day DESC')
    ]);
    return reply({config,report:JSON.parse(status.results[0]?.report || 'null'),
      rows:rows.results.map(row=>({symbol:row.symbol,...JSON.parse(row.snapshot)})),alerts:alerts.results});
  } catch (error) {
    console.error('Radar de investimentos',error.message);
    return reply({error:'Radar indisponível. Confira a migração 0042 e a configuração do Worker.'},503);
  }
}
