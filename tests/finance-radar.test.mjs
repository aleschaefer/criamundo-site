import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { runRadar } from '../finance-radar-api.mjs';

const read = file => readFileSync(new URL('../' + file, import.meta.url),'utf8');
const now = Date.parse('2026-12-29T15:00:00Z');
function setup(t, symbols) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec(read('schema.sql'));
  for (const symbol of symbols) {
    db.prepare(`INSERT INTO finance_assets(id,name,symbol,type,subtype,quantity,average_price,value)
      VALUES(?,?,?,1,?,1,10,10)`).run(symbol,symbol,symbol,symbol.endsWith('11') ? 2 : 1);
  }
  const env = {
    CONTENT_DB:{
      prepare(sql) {
        const stmt = db.prepare(sql);
        let args = [];
        return {
          bind(...params) { args = params; return this; },
          run() { return {meta:stmt.run(...args)}; },
          first() { return stmt.get(...args); },
          all() { return {results:stmt.all(...args)}; }
        };
      },
      batch(stmts) { return stmts.map(stmt=>stmt.run()); }
    },
    FINTAY_API_KEY:'test', BRAPI_TOKEN:'free', RESEND_API_KEY:'mock'
  };
  const data = {prices:[], mail:[], items:[], docs:[], urls:[]};
  t.mock.method(globalThis,'fetch',async (url,opts) => {
    if (url.startsWith('https://www.b3.com.br/')) {
      data.calendarCalls = (data.calendarCalls || 0)+1;
      return new Response(data.calendar || '',{status:data.calendar ? 200 : 503});
    }
    data.urls.push(url);
    if (url.startsWith('https://www.clubefii.com.br/fiis/')) {
      const ticker = url.split('/').pop();
      return new Response(data.club?.[ticker] ?? '<h1>'+ticker+'</h1><h2>Últimas Análises Clube FII</h2>', {status:data.clubStatus || 200});
    }
    if (url.includes('fundamentus.com.br')) {
      const ticker = new URL(url).searchParams.get('papel');
      return new Response(data.pages?.[ticker] || '<h1>'+ticker+'</h1>Fatos Relevantes · Relatórios Gerenciais · Nenhum registro');
    }
    if (opts.redirect !== 'manual') throw new TypeError('Invalid redirect value');
    if (data.redirect && url.includes('/live/quotes')) {
      return new Response(null,{status:302,headers:{Location:'https://example.org/moved'}});
    }
    if (url.includes('/live/quotes')) return Response.json({data:data.prices});
    if (data.reportsDown && (url.includes('/disclosures') || url.includes('/api/noticias'))) {
      return new Response(null,{status:503});
    }
    if (url.includes('/disclosures')) return Response.json({data:{items:data.docs,has_more:false}});
    if (url.includes('/api/noticias')) return Response.json({itens:data.items});
    if (url.includes('api.resend.com')) {
      data.mail.push({key:opts.headers['Idempotency-Key'],...JSON.parse(opts.body)});
      return new Response(null,{status:data.fail ? 503 : 200});
    }
    throw new Error('Consulta inesperada');
  });
  return {env,db,data};
}
const quote = (ticker,price,previous_close=10,session_date='2026-12-29') => ({
  ticker,price,previous_close,currency:'BRL',session_date,as_of:new Date(now).toISOString()
});

test('radar usa o calendário da B3 uma vez ao dia e conserva a última versão válida',async t=>{
  const {env,data} = setup(t,['PETR4']);
  const months = 'Janeiro Fevereiro Março Abril Maio Junho Julho Agosto Setembro Outubro Novembro Dezembro'.split(' ');
  const closed = 'Listado B3 Não haverá&nbsp;negociação nos mercados de renda variável, renda fixa privada';
  const row = (day,description) => '<tr><td>'+day+'</td><td>Evento</td><td></td><td>'+description+'</td></tr>';
  data.calendar = '<h2>Calendário do mercado 2026</h2><h2>Calendário do mercado 2027</h2>'+
    months.map((month,index)=>{
      let rows = row('01',closed);
      if (index===0) rows += row('04',closed)+row('05',closed)+row('06','Feriado norte-americano');
      if (index===1) rows += row('10','Listado B3 A negociação e o registro terão início às 13h.');
      return '<a href="#panel">'+month+'</a><table>'+rows+'</table>';
    }).join('');
  const monday = Date.parse('2027-01-04T13:00:00Z');
  assert.equal(await runRadar(env,monday),false);
  assert.equal(await runRadar(env,monday+3600000),false);
  assert.equal(data.calendarCalls,1);
  data.calendar = '<h2>Calendário do mercado 2027</h2><a>Janeiro</a>';
  assert.equal(await runRadar(env,monday+86400000),false);
  assert.equal(data.calendarCalls,2);
  assert.equal(data.urls.length,0);
  assert.equal(await runRadar(env,monday+2*86400000),true);
});

test('sem calendário publicado, calcula o Carnaval e Corpus Christi de 2028',async t=>{
  const {env,data} = setup(t,['PETR4']);
  for (const day of ['2028-02-28','2028-02-29','2028-04-14','2028-06-15']) {
    assert.equal(await runRadar(env,Date.parse(day+'T15:00:00Z')),false);
  }
  assert.equal(data.urls.length,0);
});

test('radar pausa na virada do ano sem consumir consultas nem bloquear a atualização manual', async t=>{
  const {env,db,data} = setup(t,['PETR4','BBAS3']);
  for (const day of ['2026-12-31','2027-01-01','2027-01-02','2027-01-03']) {
    assert.equal(await runRadar(env,Date.parse(day+'T15:00:00Z')),false);
  }
  assert.equal(data.urls.length,0);
  assert.equal(db.prepare('SELECT count(*) AS n FROM finance_radar_status').get().n,0);
  const holiday = Date.parse('2026-12-31T15:00:00Z');
  data.prices = [quote('PETR4',11),quote('BBAS3',9)];
  assert.equal(await runRadar(env,holiday,true),true);
  const report = () => JSON.parse(db.prepare('SELECT report FROM finance_radar_status').get().report);
  assert.deepEqual(report().errors,['Pregão anterior, sem alerta hoje.']);
  assert.equal(data.mail.length,0);
  const monday = Date.parse('2027-01-04T13:00:00Z');
  data.prices = data.prices.map(q=>({...q,session_date:'2027-01-04',as_of:new Date(monday).toISOString()}));
  assert.equal(await runRadar(env,monday),true);
  const snapshot = JSON.parse(db.prepare('SELECT snapshot FROM finance_radar LIMIT 1').get().snapshot);
  assert.equal(snapshot.date,'2027-01-04');
  assert.equal(snapshot.closeDate,'2026-12-30');
  assert.equal(report().lastSuccess,monday);
});

test('radar respeita feriados móveis da B3 e abertura às 13h na quarta de Cinzas', async t=>{
  const {env,data} = setup(t,['PETR4']);
  for (const day of ['2027-02-08','2027-02-09','2027-02-10','2027-03-26','2027-05-27']) {
    assert.equal(await runRadar(env,Date.parse(day+'T12:00:00-03:00')),false);
  }
  assert.equal(data.urls.length,0);
  assert.equal(await runRadar(env,Date.parse('2027-02-10T13:00:00-03:00')),true);
  assert.ok(data.urls.some(url=>url.includes('/live/quotes')));
});

test('Worker consulta 37 ativos em dois lotes e busca comunicados e notícias', async t=>{
  const symbols = Array.from({length:37},(_,i)=>'AT' + String(i).padStart(2,'0') + (i%2 ? '11' : '3'));
  const {env,db,data} = setup(t,symbols);
  data.prices = symbols.map(symbol=>quote(symbol,10));
  await runRadar(env,now);
  const report = JSON.parse(db.prepare('SELECT report FROM finance_radar_status').get().report);
  assert.deepEqual(report.errors,[]);
  assert.equal(report.quotes,37);
  const batches = data.urls.filter(url=>url.includes('/live/quotes')).map(url=>new URL(url).searchParams.get('tickers').split(','));
  assert.deepEqual(batches.map(batch=>batch.length),[20,17]);
  assert.deepEqual(batches.flat().sort(),symbols.sort());
  assert.ok(data.urls.some(url=>url.includes('/disclosures')));
  assert.ok(data.urls.some(url=>url.includes('/api/noticias')));
});

test('atualização manual repete a consulta de publicações após falha sem aguardar uma hora',async t=>{
  const {env,data,db} = setup(t,['BBAS3']);
  data.prices = [quote('BBAS3',10)];
  await runRadar(env,now);
  data.reportsDown = true;
  await runRadar(env,now+3600000);
  data.reportsDown = false;
  const retry = now+3600000+121000;
  await runRadar(env,retry,true);
  const row = JSON.parse(db.prepare('SELECT snapshot FROM finance_radar').get().snapshot);
  assert.equal(row.factsAt,retry);
  assert.equal(row.headlinesAt,retry);
});

test('recusa redirecionamento da fonte sem repassar a chave e recupera no ciclo seguinte', async t=>{
  const {env,db,data} = setup(t,['BBAS3']);
  data.redirect = true;
  data.prices = [quote('BBAS3',11)];
  await runRadar(env,now);
  const report = () => JSON.parse(db.prepare('SELECT report FROM finance_radar_status').get().report);
  assert.equal(report().quotes,0);
  assert.ok(report().errors.some(msg=>msg.includes('302')));
  assert.equal(data.mail.length,0);
  assert.equal(data.urls.some(url=>url.includes('example.org')),false);
  data.redirect = false;
  await runRadar(env,now+900000);
  assert.equal(report().quotes,1);
  assert.equal(data.mail.length,1);
});

test('a referência dos alertas fica fixa no pregão e muda apenas com a nova sessão', async t=>{
  const {env,db,data} = setup(t,['PETR4']);
  const snapshot = () => JSON.parse(db.prepare('SELECT snapshot FROM finance_radar').get().snapshot);
  const hour = 3600000;
  data.prices = [quote('PETR4',10.40,10)];
  await runRadar(env,now);
  data.prices = [quote('PETR4',10.50,10.40)];
  await runRadar(env,now+hour);
  assert.equal(snapshot().close,10);
  assert.equal(snapshot().change,5);
  assert.equal(data.mail.length,1);
  assert.match(data.mail[0].text,/fechamento anterior de R\$\s*10,00/);
  data.prices = [quote('PETR4',10.20,null)];
  await runRadar(env,now+2*hour,true);
  assert.equal(snapshot().close,10);
  assert.equal(snapshot().change,2);

  const next = 24*hour;
  const nextQuote = close => ({...quote('PETR4',11,close,'2026-12-30'),as_of:new Date(now+next).toISOString()});
  data.prices = [nextQuote(null)];
  await runRadar(env,now+next);
  assert.equal(snapshot().close,null);
  assert.equal(snapshot().change,null);
  assert.equal(data.mail.length,1);
  data.prices = [nextQuote(11)];
  await runRadar(env,now+next+hour);
  assert.equal(snapshot().close,11);
  assert.equal(snapshot().change,0);
  assert.equal(data.mail.length,1);
});

test('alerta no limite de ±5% uma vez por direção, sigla e pregão', async t=>{
  const {env,db,data} = setup(t,['PETR4','MXRF11','BBAS3','VALE3','BBSE3']);
  data.prices = [quote('PETR4',10.50),quote('MXRF11',9.50),quote('BBAS3',10.49),
    quote('VALE3',12,0),quote('BBSE3',11,10,'2026-12-28')];
  await runRadar(env,now);
  assert.equal(data.mail.length,2);
  assert.ok(data.mail.some(m=>m.subject.includes('alta') && m.text.includes('PETR4 subiu 5,00%')));
  assert.ok(data.mail.some(m=>m.subject.includes('queda') && m.text.includes('MXRF11 caiu 5,00%')));
  await runRadar(env,now+900000);
  assert.equal(data.mail.length,2);
  data.prices[0] = quote('PETR4',9.49);
  await runRadar(env,now+1800000);
  assert.equal(data.mail.length,3);
  assert.equal(new Set(data.mail.map(m=>m.key)).size,3);
  assert.equal(db.prepare('SELECT count(*) AS n FROM finance_radar_alerts WHERE sent_at IS NOT NULL').get().n,3);
  assert.equal(data.urls.some(url=>url.includes('brapi.dev')),false);
});

test('falha no envio repete a chave e mantém as notícias e os comunicados da carteira',async t=>{
  const {env,db,data} = setup(t,['PETR4']);
  data.prices = [quote('PETR4',21,20)];
  data.fail = true;
  const item = {tickers:['PETR4'],titulo:'Resultado',url:'https://example.org/noticia',publicado:new Date(now).toISOString()};
  data.items = [item,item,{...item,tickers:['VALE3'],url:'https://example.org/outra'}];
  data.docs = [{tickers:['PETR4'],category:'Fato Relevante',delivered_on:'2026-12-29',subject:'Resultado',materiality:3}];
  await runRadar(env,now);
  assert.equal(db.prepare('SELECT sent_at FROM finance_radar_alerts').get().sent_at,null);
  data.fail = false;
  await runRadar(env,now+900000);
  assert.equal(data.mail.length,2);
  assert.equal(data.mail[0].key,data.mail[1].key);
  const row = JSON.parse(db.prepare('SELECT snapshot FROM finance_radar').get().snapshot);
  assert.equal(row.headlines.length,1);
  assert.equal(row.facts.length,1);
  assert.equal(row.close,20);
  assert.equal(row.change,5);
});

test('migração 0043 mantém o envio anterior e permite a alta no mesmo dia',()=>{
  const db = new DatabaseSync(':memory:');
  db.exec(read('migrations/0042_finance_radar.sql'));
  db.exec("INSERT INTO finance_radar_alerts VALUES('PETR4','2026-12-29','caiu','enviado')");
  db.exec(read('migrations/0043_finance_radar_directions.sql'));
  db.exec("INSERT INTO finance_radar_alerts(symbol,trading_day,direction,message) VALUES('PETR4','2026-12-29','alta','subiu')");
  assert.equal(db.prepare("SELECT sent_at FROM finance_radar_alerts WHERE direction='queda'").get().sent_at,'enviado');
  db.close();
});

test('FIIs recebem documentos oficiais, preservando a última sincronização válida em falha', async t=>{
  const {env,db,data} = setup(t,['MXRF11','BBAS3']);
  data.prices = [quote('MXRF11',10),quote('BBAS3',10)];
  const doc = (day,type,id) => `<tr><td>${day}</td><td>${type}</td><td>
    <a href="https://fnet.bmfbovespa.com.br/fnet/publico/downloadDocumento?CodigoTipoInstituicao=1&amp;id=${id}">Download</a></td></tr>`;
  data.pages = {MXRF11:'<h1>MXRF11</h1>Fatos Relevantes · Relatórios Gerenciais' +
    doc('12/2026','',1) + doc('23/12/2026&nbsp; 14:30','Fato Relevante',2) +
    doc('24/12/2026','Comunicado',3) + doc('01/2025','',4)};
  const snapshot = () => JSON.parse(db.prepare("SELECT snapshot FROM finance_radar WHERE symbol='MXRF11'").get().snapshot);
  const report = () => JSON.parse(db.prepare('SELECT report FROM finance_radar_status').get().report);
  await runRadar(env,now);
  assert.equal(report().lastSuccess,now);
  assert.equal(snapshot().fundFacts.length,1);
  assert.equal(snapshot().fundReports.length,1);
  assert.ok(snapshot().fundReports[0].link.endsWith('?id=1'));
  assert.ok(snapshot().fundFacts[0].link.endsWith('?id=2'));
  assert.equal(data.urls.filter(url=>url.includes('fundamentus.com.br')).length,2);
  data.pages.MXRF11 = 'indisponível';
  await runRadar(env,now+10800000);
  assert.equal(report().lastSuccess,now);
  assert.ok(report().errors.some(error=>error.includes('Fundamentus')));
  assert.equal(snapshot().fundFactsAt,now);
  assert.equal(snapshot().fundReports.length,1);
  data.redirect = true;
  await runRadar(env,now+11700000);
  assert.equal(report().lastSuccess,now);
  assert.ok(report().errors.some(error=>error.includes('302')));
});

test('Clube FII associa análises ao fundo correto e mantém o histórico em caso de bloqueio', async t=>{
  const {env,db,data} = setup(t,['TRXF11','PETR4']);
  data.prices = [quote('TRXF11',10),quote('PETR4',10)];
  data.club = {TRXF11:`<h1>TRXF11</h1><h2>Últimas Análises Clube FII</h2>
    <h3>Emissão</h3>23 DEZ 2026 ▼
    <h3><span>Rendimento &amp; distribuição</span></h3><time>29&nbsp;DEZ 2026</time> ▼
    <p>O que aconteceu</p><p>Texto da análise</p>
    <h3>Antiga</h3>10 NOV 2026
    <h3>Futura</h3>31 DEZ 2026
    <h2>Outros fundos</h2><h3>Outro</h3>25 DEZ 2026`};
  const snapshot = () => JSON.parse(db.prepare("SELECT snapshot FROM finance_radar WHERE symbol='TRXF11'").get().snapshot);
  await runRadar(env,now);
  assert.deepEqual(snapshot().clubAnalyses.map(item=>item.title),['Rendimento & distribuição','Emissão']);
  assert.equal(snapshot().clubAnalyses[0].date,'2026-12-29');
  assert.equal(snapshot().clubAnalyses[0].link,'https://www.clubefii.com.br/fiis/TRXF11');
  await runRadar(env,now+900000);
  assert.equal(data.urls.filter(url=>url.includes('clubefii')).length,1);
  data.clubStatus = 403;
  await runRadar(env,now+3600000);
  assert.equal(snapshot().clubError,'HTTP 403');
  assert.equal(snapshot().clubAt,now);
  assert.equal(snapshot().clubAnalyses.length,2);
  data.clubStatus = 200;
  data.club.TRXF11 = data.club.TRXF11.replace('TRXF11','MXRF11');
  await runRadar(env,now+7200000);
  assert.ok(snapshot().clubError);
  assert.equal(snapshot().clubAt,now);
});
