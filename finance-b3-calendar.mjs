import { todayInSaoPaulo } from './finance-date.mjs';

const url = 'https://www.b3.com.br/pt_br/solucoes/plataformas/puma-trading-system/para-participantes-e-traders/calendario-de-negociacao/feriados/';
const months = ['janeiro','fevereiro','março','abril','maio','junho','julho','agosto','setembro','outubro','novembro','dezembro'];

export function parseCalendar(html, year) {
  const section = html.split(/<h2\b[^>]*>/i).find(part =>
    part.split(/<\/h2>/i)[0].trim() === 'Calendário do mercado '+year);
  if (!section) throw new Error('Ano ausente no calendário da B3');
  const closed = new Set();
  const openings = {};
  const seen = new Set();
  const parts = section.split(/<a\b[^>]*>([^<]+)<\/a>/i);
  let month;
  for (let i=1; i<parts.length; i+=2) {
    const index = months.indexOf(parts[i].trim().toLowerCase());
    if (index >= 0) {
      month = String(index+1).padStart(2,'0');
      seen.add(month);
    }
    if (!month) continue;
    for (const [row] of parts[i+1].matchAll(/<tr\b[^>]*>[\s\S]*?<\/tr>/gi)) {
      const text = row.replace(/<[^>]*>|&nbsp;|&#160;/gi,' ').replace(/\s+/g,' ').trim();
      const day = /^(\d{1,2})\b/.exec(text)?.[1];
      if (!day) continue;
      const date = year+'-'+month+'-'+day.padStart(2,'0');
      if (/não haverá negociação nos mercados de renda variável/i.test(text)) closed.add(date);
      const start = /Listado B3 A negociação e o registro terão início às (\d{1,2})h(\d{2})?/i.exec(text);
      if (start) openings[date] = start[1].padStart(2,'0')+':'+(start[2] || '00');
    }
  }
  if (seen.size !== 12 || closed.size < 7 || !Object.keys(openings).length) {
    throw new Error('Calendário da B3 incompleto');
  }
  return {closed:[...closed],openings};
}

// Reserva para quando o ano ainda não foi publicado ou a B3 estiver indisponível.
function fallback(year) {
  // Data da Páscoa pelo algoritmo gregoriano de Meeus/Jones/Butcher.
  const century = Math.floor(year/100);
  const cycle = year%19;
  const correction = Math.floor((century-Math.floor((century+8)/25)+1)/3);
  const moon = (19*cycle+century-Math.floor(century/4)-correction+15)%30;
  const offset = (32+2*(century%4)+2*Math.floor(year%100/4)-moon-year%4)%7;
  const easter = Date.UTC(year,2,22+moon+offset-7*Math.floor((cycle+11*moon+22*offset)/451));
  const relative = days => new Date(easter+days*86400000).toISOString().slice(0,10);
  const fixed = ['01-01','04-21','05-01','09-07','10-12','11-02','11-15','11-20','12-24','12-25','12-31'];
  return {
    closed:[...fixed.map(day=>year+'-'+day), ...[-48,-47,-2,60].map(relative)],
    openings:{[relative(-46)]:'13:00'}
  };
}

async function calendarForDay(db, day, year = Number(day.slice(0,4))) {
  let calendar;
  try {
    await db.prepare('CREATE TABLE IF NOT EXISTS finance_b3_calendar (year INTEGER PRIMARY KEY, checked TEXT, sessions TEXT)').run();
    const saved = await db.prepare('SELECT checked,sessions FROM finance_b3_calendar WHERE year=?').bind(year).first();
    if (saved?.sessions) calendar = JSON.parse(saved.sessions);
    if (saved?.checked === day) return calendar || fallback(year);
    try {
      const response = await fetch(url,{redirect:'manual',signal:AbortSignal.timeout(5000)});
      if (!response.ok) throw new Error('HTTP '+response.status);
      calendar = parseCalendar(await response.text(),year);
    } catch (error) {
      console.warn('Calendário B3:',error.message);
    }
    await db.prepare(`INSERT INTO finance_b3_calendar(year,checked,sessions) VALUES(?,?,?)
      ON CONFLICT(year) DO UPDATE SET checked=excluded.checked,sessions=excluded.sessions`)
      .bind(year,day,calendar ? JSON.stringify(calendar) : null).run();
  } catch (error) {
    console.warn('Cache do calendário B3:',error.message);
  }
  return calendar || fallback(year);
}

export async function hasTradingSession(db, now) {
  const day = todayInSaoPaulo(new Date(now));
  const weekday = new Date(day).getUTCDay();
  if (weekday === 0 || weekday === 6) return false;
  const calendar = await calendarForDay(db,day);
  if (calendar.closed.includes(day)) return false;
  const start = calendar.openings[day];
  return !start || now >= Date.parse(day+'T'+start+':00-03:00');
}

export async function previousTradingDay(db, session, today) {
  const cursor = new Date(session);
  let calendar;
  let year;
  for (let i=0; i<14; i++) {
    cursor.setUTCDate(cursor.getUTCDate()-1);
    if (cursor.getUTCDay() === 0 || cursor.getUTCDay() === 6) continue;
    if (year !== cursor.getUTCFullYear()) {
      year = cursor.getUTCFullYear();
      calendar = await calendarForDay(db,today,year);
    }
    const day = cursor.toISOString().slice(0,10);
    if (!calendar.closed.includes(day)) return day;
  }
  return null;
}
