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
    data.urls.push(url);
    if (url.includes('/live/quotes')) return Response.json({data:data.prices});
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
