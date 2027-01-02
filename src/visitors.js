// How many people visit the website. site/seen.js tells us about every opened page, and /desk/visitors shows the count to the owner.
// Nothing here says who somebody was: no cookie, no address. What we promise visitors is in site/what-we-keep.html, so change both together.

import { DurableObject } from 'cloudflare:workers';

const ZONE = 'America/Vancouver'; // a day begins and ends where the owner lives
const PER_MINUTE = 30; // pages from one connection
const PER_DAY = 20_000; // different visitors. More than that is a robot, and must not fill the storage.
const PAGES = ['/', '/book', '/what-we-keep', '/received'];
const ROBOT = /bot\b|crawl|spider|slurp|headless|lighthouse|preview|facebookexternalhit|curl|wget|python|voila-check/i;

const dayOf = time => new Intl.DateTimeFormat('en-CA', { timeZone: ZONE, year: 'numeric', month: '2-digit', day: '2-digit' }).format(time);
const daysBefore = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);

export class Visitors extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    // One row is one visitor on one day. `who` and `at` are only there until the day is over.
    this.sql.exec('CREATE TABLE IF NOT EXISTS visits (id INTEGER PRIMARY KEY, day TEXT NOT NULL, who TEXT, at INTEGER, source TEXT NOT NULL, country TEXT NOT NULL, device TEXT NOT NULL, pages INTEGER NOT NULL, wrote INTEGER NOT NULL)');
    this.sql.exec('CREATE UNIQUE INDEX IF NOT EXISTS once ON visits (day, who)');
    this.sql.exec('CREATE TABLE IF NOT EXISTS salt (day TEXT NOT NULL, value TEXT NOT NULL)');
    this.recent = new Map(); // connection -> times. Only in memory, never stored.
  }

  // The day it is. When a new one has begun, everything that could tell two visitors of an older day apart goes away.
  today() {
    const day = dayOf(Date.now());
    if (this.sql.exec('SELECT day FROM salt').toArray()[0]?.day !== day) {
      this.sql.exec('UPDATE visits SET who = NULL, at = NULL WHERE who IS NOT NULL');
      this.sql.exec('DELETE FROM salt');
      this.sql.exec('INSERT INTO salt VALUES (?, ?)', day, crypto.randomUUID());
    }
    return day;
  }

  async codeOf(connection, browser) {
    const salt = this.sql.exec('SELECT value FROM salt').one().value;
    const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${salt}\n${connection}\n${browser}`));
    return [...new Uint8Array(hash).slice(0, 16)].map(b => b.toString(16).padStart(2, '0')).join('');
  }

  async seen({ connection, browser, page, source, country, device }) {
    const now = Date.now();
    for (const [c, times] of this.recent) if (now - times.at(-1) > 60_000) this.recent.delete(c);
    const times = (this.recent.get(connection) ?? []).filter(t => now - t < 60_000);
    if (times.length >= PER_MINUTE) return;
    this.recent.set(connection, [...times, now]);
    const day = this.today(), who = await this.codeOf(connection, browser), wrote = page === '/received' ? 1 : 0;
    const known = this.sql.exec('SELECT id FROM visits WHERE day = ? AND who = ?', day, who).toArray()[0];
    if (known) this.sql.exec('UPDATE visits SET pages = pages + 1, at = ?, wrote = MAX(wrote, ?) WHERE id = ?', now, wrote, known.id);
    else if (this.sql.exec('SELECT COUNT(*) AS n FROM visits WHERE day = ?', day).one().n < PER_DAY) {
      this.sql.exec('INSERT INTO visits (day, who, at, source, country, device, pages, wrote) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', day, who, now, source, country, device, 1, wrote);
    }
  }

  // The owner has opened the desk in this browser, so what it did today was no visit.
  async ours(connection, browser) {
    const day = this.today();
    this.sql.exec('DELETE FROM visits WHERE day = ? AND who = ?', day, await this.codeOf(connection, browser));
  }

  summary(span) {
    const today = this.today(), first = daysBefore(today, span - 1);
    const total = (from, to) => this.sql.exec('SELECT COUNT(*) AS visitors, COALESCE(SUM(pages), 0) AS pages, COALESCE(SUM(wrote), 0) AS wrote FROM visits WHERE day BETWEEN ? AND ?', from, to).one();
    const by = column => this.sql.exec(`SELECT ${column} AS name, COUNT(*) AS visitors, SUM(wrote) AS wrote FROM visits WHERE day >= ? GROUP BY ${column} ORDER BY visitors DESC, name LIMIT 15`, first).toArray();
    const found = new Map(this.sql.exec('SELECT day, COUNT(*) AS visitors, SUM(pages) AS pages, SUM(wrote) AS wrote FROM visits WHERE day >= ? GROUP BY day', first).toArray().map(d => [d.day, d]));
    return {
      zone: ZONE, span,
      began: this.sql.exec('SELECT MIN(day) AS day FROM visits').one().day,
      last: this.sql.exec('SELECT MAX(at) AS at FROM visits').one().at,
      today: total(today, today), yesterday: total(daysBefore(today, 1), daysBefore(today, 1)),
      week: total(daysBefore(today, 6), today), all: total(first, today),
      days: Array.from({ length: span }, (_, i) => daysBefore(today, span - 1 - i)).map(day => found.get(day) ?? { day, visitors: 0, pages: 0, wrote: 0 }),
      sources: by('source'), countries: by('country'), devices: by('device'),
    };
  }
}

// Where somebody came from: the label in the link (earfallpuzzles.com/?from=reddit), or else the website with the link.
const NAMES = [[/(^|\.)google\.[a-z.]+$/, 'Google'], [/(^|\.)bing\.com$/, 'Bing'], [/(^|\.)duckduckgo\.com$/, 'DuckDuckGo'], [/(^|\.)(facebook\.com|fb\.me)$/, 'Facebook'], [/(^|\.)instagram\.com$/, 'Instagram'], [/^(t\.co|x\.com|twitter\.com)$/, 'X'], [/(^|\.)reddit\.com$/, 'Reddit'], [/(^|\.)(youtube\.com|youtu\.be)$/, 'YouTube'], [/(^|\.)whatsapp\.com$/, 'WhatsApp']];
function sourceOf(label, referrer, own) {
  if (typeof label === 'string' && /^[a-z0-9._-]{1,40}$/i.test(label)) return `link: ${label.toLowerCase()}`;
  let host;
  try { host = new URL(referrer).hostname.replace(/^www\./, ''); } catch { return 'direct'; }
  if (host === own.replace(/^www\./, '') || !/^[a-z0-9.-]{1,80}$/.test(host)) return 'direct';
  return NAMES.find(([pattern]) => pattern.test(host))?.[1] ?? host;
}

const deviceOf = browser => /ipad|tablet|silk|android(?!.*mobile)/i.test(browser) ? 'tablet' : /mobi|iphone|android/i.test(browser) ? 'phone' : 'computer';

export const visitorsOf = env => env.VISITORS.get(env.VISITORS.idFromName('all'));
export const isOurs = request => /(^|;\s*)ours=1(;|$)/.test(request.headers.get('Cookie') ?? '');
export const OURS = 'ours=1; Path=/; Max-Age=34560000; HttpOnly; Secure; SameSite=Lax'; // only ever given to whoever has the password

// POST /seen. The answer is always the same, so nobody learns whether they were counted.
export async function seen(request, url, env, connection) {
  const done = new Response(null, { status: 204, headers: { 'Cache-Control': 'no-store' } });
  const browser = request.headers.get('User-Agent') ?? '';
  if (request.method !== 'POST' || request.headers.get('Origin') !== url.origin || isOurs(request) || !browser || ROBOT.test(browser)) return done;
  if (!(Number(request.headers.get('Content-Length')) <= 2000)) return done;
  let told;
  try { told = JSON.parse(await request.text()); } catch { return done; }
  if (!PAGES.includes(told?.page)) return done;
  const country = request.cf?.country;
  await visitorsOf(env).seen({ connection, browser, page: told.page, source: sourceOf(told.label, told.referrer, url.hostname), country: /^[A-Z]{2}$/.test(country) && country !== 'XX' ? country : '', device: deviceOf(browser) });
  return done;
}

// The page for the owner. All text in it is from the lists above or was checked there: names of websites and labels have only letters, digits, dots and dashes.
export function visitorsPage(s) {
  const n = x => x.toLocaleString('en-CA'), many = (x, one) => `${n(x)} ${one}${x === 1 ? '' : 's'}`;
  const nice = (day, more) => new Intl.DateTimeFormat('en-CA', { timeZone: 'UTC', month: 'short', day: 'numeric', ...more }).format(new Date(`${day}T00:00:00Z`));
  const country = new Intl.DisplayNames('en', { type: 'region' });
  const tile = (name, t) => `<li><span>${name}</span><b>${n(t.visitors)}</b><span>${many(t.pages, 'page view')}</span></li>`;

  // The chart is stretched to the width of the page, so all of its words stand outside of it.
  const W = 1000, H = 200, slot = W / s.span, bar = slot * .72, most = Math.max(...s.days.map(d => d.visitors), 1);
  const step = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000].find(x => x * 4 >= most) ?? 10_000, high = step * Math.min(4, Math.ceil(most / step)) || step;
  const ticks = Array.from({ length: high / step + 1 }, (_, i) => high - i * step);
  const lines = ticks.map(t => `<path class="line" d="M0 ${H - t / high * H}H${W}"/>`).join('');
  const bars = s.days.map((d, i) => {
    const h = d.visitors / high * H;
    return `<g><title>${nice(d.day, { weekday: 'short' })}: ${many(d.visitors, 'visitor')}, ${many(d.pages, 'page view')}</title><rect class="hit" x="${i * slot}" y="0" width="${slot}" height="${H}"/><rect class="bar" x="${i * slot + (slot - bar) / 2}" y="${H - h}" width="${bar}" height="${h}"/></g>`;
  }).join('');
  const chart = `<div class="chart"><div class="ticks" aria-hidden="true">${ticks.map(t => `<span>${n(t)}</span>`).join('')}</div><svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="Visitors on each of the last ${s.span} days. The numbers are in the table below.">${lines}${bars}</svg><div class="dates" aria-hidden="true"><span>${nice(s.days[0].day)}</span><span>${nice(s.days[Math.floor(s.span / 2)].day)}</span><span>Today</span></div></div>`;

  const list = (title, rows, name) => `<section class="card"><h2>${title}</h2>${rows.length ? `<table>${rows.map(r => `<tr><td>${name(r.name)}<meter min="0" max="${s.all.visitors}" value="${r.visitors}"></meter></td><td>${n(r.visitors)}</td><td>${Math.round(r.visitors / s.all.visitors * 100)}%</td></tr>`).join('')}</table>` : '<p>No visitors yet</p>'}</section>`;
  const clock = s.last && new Intl.DateTimeFormat('en-CA', { timeZone: s.zone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(s.last);
  return `<body><main><nav><a href="/desk/dashboard">Dashboard</a><b>Visitors</b><a href="/desk/messages">Messages</a><a href="/desk/ranking">Ranking</a></nav>
<header><div><h1>earfallpuzzles.com</h1><p>${clock ? `Last visit today at ${clock}` : 'No visits today yet'}${s.began ? `. Counting since ${nice(s.began, { year: 'numeric' })}` : ''}</p></div>
<p class="span">${[7, 30, 90].map(d => d === s.span ? `<b>${d} days</b>` : `<a href="/desk/visitors?days=${d}">${d} days</a>`).join('')}</p></header>
<ul class="tiles">${tile('Today', s.today)}${tile('Yesterday', s.yesterday)}${s.span === 7 ? '' : tile('Last 7 days', s.week)}${tile(`Last ${s.span} days`, s.all)}<li><span>Wrote to the desk</span><b>${n(s.all.wrote)}</b><span>in ${s.span} days</span></li></ul>
<section class="card"><h2>Visitors per day</h2>${chart}<details><summary>Show as a table</summary><table><tr><th>Day</th><th>Visitors</th><th>Page views</th><th>Wrote</th></tr>${s.days.toReversed().map(d => `<tr><td>${nice(d.day, { weekday: 'short' })}</td><td>${n(d.visitors)}</td><td>${n(d.pages)}</td><td>${n(d.wrote)}</td></tr>`).join('')}</table></details></section>
<div class="lists">${list('Sources', s.sources, x => x === 'direct' ? 'Direct or unknown' : x)}${list('Countries', s.countries, x => x ? country.of(x) : 'Unknown')}${list('Devices', s.devices, x => x[0].toUpperCase() + x.slice(1))}</div>
<p class="small">Somebody who comes back on another day counts again. Known robots and browsers that have opened this desk are left out. To see which post brings people, share a link with a label: earfallpuzzles.com/?from=reddit</p></main></body>`;
}
