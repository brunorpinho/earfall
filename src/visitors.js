// How many people visit the website. site/seen.js tells us about every opened page, and /desk/visitors shows the count to the owner.
// Nothing here says who somebody was: no cookie, no address. What we promise visitors is in site/what-we-keep.html, so change both together.

import { DurableObject } from 'cloudflare:workers';

const ZONE = 'America/Vancouver'; // a day begins and ends where the owner lives
const PER_MINUTE = 30; // pages from one connection
const PER_DAY = 20_000; // different visitors. More than that is a robot, and must not fill the storage.
const PAGES = ['/', '/what-we-keep', '/received'];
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
  const tile = (name, t) => `<li><span>${name}</span><b>${n(t.visitors)}</b><span>${many(t.pages, 'page')}</span></li>`;

  const W = 700, H = 200, top = 22, slot = W / s.span, bar = Math.min(24, slot - 2), most = Math.max(...s.days.map(d => d.visitors));
  const peak = s.days.findLastIndex(d => d.visitors === most && most);
  const bars = s.days.map((d, i) => {
    const h = most ? d.visitors / most * (H - top) : 0, x = i * slot + (slot - bar) / 2, r = Math.min(4, h, bar / 2), y = H - h;
    const words = `${nice(d.day, { weekday: 'short' })}: ${many(d.visitors, 'visitor')}, ${many(d.pages, 'page')}`;
    return `<g><title>${words}</title><rect class="hit" x="${i * slot}" y="0" width="${slot}" height="${H}"/>${h ? `<path d="M${x} ${H}V${y + r}q0 ${-r} ${r} ${-r}h${bar - 2 * r}q${r} 0 ${r} ${r}V${H}z"/>` : ''}${i === peak ? `<text x="${Math.min(W - 16, Math.max(16, x + bar / 2))}" y="${y - 7}" text-anchor="middle">${n(d.visitors)}</text>` : ''}</g>`;
  }).join('');
  const chart = `<svg class="days" viewBox="0 0 ${W} ${H + 36}" role="img" aria-label="Visitors on each of the last ${s.span} days. The numbers are in the table below."><path class="floor" d="M0 ${H}H${W}"/>${bars}<text x="0" y="${H + 30}">${nice(s.days[0].day)}</text><text x="${W}" y="${H + 30}" text-anchor="end">today</text></svg>`;

  const list = (title, rows, name) => `<section><h2>${title}</h2>${rows.length ? `<table>${rows.map(r => `<tr><td>${name(r.name)}<meter min="0" max="${s.all.visitors}" value="${r.visitors}"></meter></td><td>${n(r.visitors)}</td></tr>`).join('')}</table>` : '<p>Nobody yet.</p>'}</section>`;
  const clock = s.last && new Intl.DateTimeFormat('en-CA', { timeZone: s.zone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(s.last);
  return `<body class="plain count"><main><nav><a href="/desk/messages">Messages</a><b>Visitors</b><a href="/desk/ranking">Ranking</a></nav>
<h1>Visitors</h1>
<p>${clock ? `The last one was here at ${clock}.` : 'Nobody has been here today yet.'}${s.began ? ` Counting since ${nice(s.began, { year: 'numeric' })}.` : ''}</p>
<ul class="tiles">${tile('Today', s.today)}${tile('Yesterday', s.yesterday)}${tile('Last 7 days', s.week)}${tile(`Last ${s.span} days`, s.all)}</ul>
<p class="span">Show ${[7, 30, 90].map(d => d === s.span ? `<b>${d} days</b>` : `<a href="/desk/visitors?days=${d}">${d} days</a>`).join(' ')}</p>
<h2>Visitors per day</h2>${chart}
<p>${many(s.all.wrote, 'visitor')} of these ${n(s.all.visitors)} wrote to the sales desk.</p>
<div class="lists">${list('Where they came from', s.sources, x => x === 'direct' ? 'Typed the address, or unknown' : x)}${list('Countries', s.countries, x => x ? country.of(x) : 'Unknown')}${list('Devices', s.devices, x => x[0].toUpperCase() + x.slice(1))}</div>
<details><summary>Every day in numbers</summary><table><tr><th>Day</th><th>Visitors</th><th>Pages</th><th>Wrote</th></tr>${s.days.toReversed().map(d => `<tr><td>${nice(d.day, { weekday: 'short' })}</td><td>${n(d.visitors)}</td><td>${n(d.pages)}</td><td>${n(d.wrote)}</td></tr>`).join('')}</table></details>
<p class="small">Somebody who comes back on another day counts again. Robots are left out as far as we can tell, and so is every browser that has opened this desk. To see which post or message brings people, share a link with a label: earfallpuzzles.com/?from=reddit</p></main></body>`;
}
