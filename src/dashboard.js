// The dashboard: what every store sold, how the app is doing there, and who visits the website, on one page behind the desk.
// A job in the private repository of the game asks Google, Apple and Amazon once a day and brings the numbers here. Amazon's bookshop and Lulu have no interface for
// sales, so the owner adds those on the page: Amazon's as the report it offers for download, Lulu's by hand.
// Nothing in this file is a number of ours. They only live in the storage of this Worker, because this repository is public.

import { DurableObject } from 'cloudflare:workers';
import { sheets } from './xlsx.js';

// The order is also the order of the colours, which were chosen so that neighbours look different to everybody.
export const STORES = {
  google: { name: 'Google Play', app: true },
  apple: { name: 'App Store', app: true },
  amazon: { name: 'Amazon Appstore', app: true },
  kdp: { name: 'Books at Amazon' },
  lulu: { name: 'Books at Lulu' },
};
const ZONE = 'America/Vancouver', DAY = /^\d{4}-\d\d-\d\d$/, MONEY = /^[A-Z]{3}$/;
const LATE = 36 * 3_600_000; // the job comes once a day, so after this something is wrong with it
const CRASHES = .0109, FREEZES = .0047; // from here on Google shows an app to fewer people

const dayOf = time => new Intl.DateTimeFormat('en-CA', { timeZone: ZONE, year: 'numeric', month: '2-digit', day: '2-digit' }).format(time);
const daysBefore = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);
const realDay = d => DAY.test(d) && !Number.isNaN(Date.parse(`${d}T00:00:00Z`)) && new Date(`${d}T00:00:00Z`).toISOString().startsWith(d);

export class Dashboard extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec('CREATE TABLE IF NOT EXISTS days (store TEXT NOT NULL, day TEXT NOT NULL, downloads INTEGER NOT NULL, sold INTEGER NOT NULL, income TEXT NOT NULL, PRIMARY KEY (store, day))');
    this.sql.exec('CREATE TABLE IF NOT EXISTS facts (name TEXT PRIMARY KEY, value TEXT NOT NULL, at TEXT NOT NULL)'); // the newest state of each store, the builds and the exchange rates
    this.sql.exec('CREATE TABLE IF NOT EXISTS problems (store TEXT PRIMARY KEY, words TEXT NOT NULL, since TEXT NOT NULL)');
    this.sql.exec('CREATE TABLE IF NOT EXISTS reviews (store TEXT NOT NULL, id TEXT NOT NULL, day TEXT NOT NULL, stars INTEGER NOT NULL, words TEXT NOT NULL, place TEXT NOT NULL, PRIMARY KEY (store, id))');
  }

  day(store, { day, downloads = 0, sold = 0, income = {} }) {
    this.sql.exec('INSERT OR REPLACE INTO days VALUES (?, ?, ?, ?, ?)', store, day, downloads, sold, JSON.stringify(income));
  }

  fact(name, value, at) {
    this.sql.exec('INSERT OR REPLACE INTO facts VALUES (?, ?, ?)', name, JSON.stringify(value), at);
  }

  // A store that did not answer keeps its old numbers and gets a note.
  collected({ at, stores, builds, rates }) {
    for (const [store, { problem, days, facts }] of Object.entries(stores)) {
      if (problem) { this.sql.exec('INSERT INTO problems VALUES (?, ?, ?) ON CONFLICT (store) DO UPDATE SET words = excluded.words', store, problem, at); continue; }
      this.sql.exec('DELETE FROM problems WHERE store = ?', store);
      for (const d of days) this.day(store, d);
      const { reviews, ...rest } = facts;
      for (const r of reviews) this.sql.exec('INSERT OR REPLACE INTO reviews VALUES (?, ?, ?, ?, ?, ?)', store, r.id, r.day, r.stars, r.text, r.where);
      this.fact(store, rest, at);
    }
    if (builds) this.fact('builds', builds, at);
    if (rates) this.fact('rates', rates, at);
    this.fact('job', {}, at);
  }

  // The report of the bookshop holds whole days, so it replaces what was known about them.
  books(days) {
    this.sql.exec("DELETE FROM days WHERE store = 'kdp' AND day BETWEEN ? AND ?", days[0].day, days.at(-1).day);
    for (const d of days) this.day('kdp', d);
    this.fact('kdp', { upTo: days.at(-1).day }, new Date().toISOString());
  }

  byHand(day, sold, income) {
    if (sold) this.day('lulu', { day, sold, income });
    else this.sql.exec("DELETE FROM days WHERE store = 'lulu' AND day = ?", day);
    this.fact('lulu', { upTo: this.sql.exec("SELECT MAX(day) AS day FROM days WHERE store = 'lulu'").one().day }, new Date().toISOString());
  }

  summary(span) {
    const today = dayOf(Date.now()), first = daysBefore(today, span - 1), before = daysBefore(first, span);
    const facts = Object.fromEntries(this.sql.exec('SELECT * FROM facts').toArray().map(f => [f.name, { ...JSON.parse(f.value), at: f.at, list: f.name === 'builds' ? JSON.parse(f.value) : undefined }]));
    const problems = Object.fromEntries(this.sql.exec('SELECT * FROM problems').toArray().map(p => [p.store, { words: p.words, since: p.since }]));
    const rates = { CAD: 1, ...facts.rates };
    // Everything in Canadian dollars. A currency that the Bank of Canada does not have is told apart and not lost.
    const sum = rows => rows.reduce((t, r) => {
      t.downloads += r.downloads; t.sold += r.sold;
      for (const [c, m] of Object.entries(r.income)) t.income += m * (rates[c] ?? 0);
      return t;
    }, { downloads: 0, sold: 0, income: 0 });
    const ever = this.sql.exec('SELECT * FROM days ORDER BY day').toArray().map(r => ({ ...r, income: JSON.parse(r.income) })), names = Object.keys(STORES);
    const inside = ever.filter(r => r.day >= first), earlier = ever.filter(r => r.day >= before && r.day < first);
    const split = list => Object.fromEntries(names.map(n => [n, sum(list.filter(r => r.store === n))]));
    const now = split(inside), then = split(earlier), all = split(ever), odd = {};
    for (const r of inside) for (const [c, m] of Object.entries(r.income)) if (!(rates[c] > 0)) odd[c] = (odd[c] ?? 0) + m;
    return {
      zone: ZONE, span, today, at: facts.job?.at ?? null, began: ever[0]?.day ?? null, ratesOf: facts.rates?.day ?? null, odd,
      stores: names.map(id => ({ id, now: now[id], then: then[id], all: all[id], facts: facts[id] ?? null, problem: problems[id] ?? null })),
      days: Array.from({ length: span }, (_, i) => daysBefore(today, span - 1 - i)).map(day => ({ day, ...Object.fromEntries(names.map(n => [n, sum(inside.filter(r => r.day === day && r.store === n))])) })),
      builds: facts.builds?.list ?? [],
      reviews: this.sql.exec('SELECT * FROM reviews ORDER BY day DESC, id LIMIT 12').toArray(),
    };
  }
}

export const dashboardOf = env => env.DASHBOARD.get(env.DASHBOARD.idFromName('all'));

// ---------------------------------------------------------------- what comes in

// GitHub signs a note for each of its jobs that says which file of which repository is running. So the job needs no password, and nobody else can send numbers.
const JOB = { iss: 'https://token.actions.githubusercontent.com', aud: 'earfallpuzzles.com/desk/dashboard', repository_id: '1510665876', workflow_ref: 'brunorpinho/earfall-app/.github/workflows/numbers.yml@refs/heads/main' };
async function isOurJob(request, env) {
  const [, head, body, signature] = (request.headers.get('Authorization') ?? '').match(/^Bearer ([\w-]{1,2000})\.([\w-]{1,6000})\.([\w-]{1,2000})$/) ?? [];
  if (!signature) return false;
  const bytes = s => Uint8Array.from(atob(s.replaceAll('-', '+').replaceAll('_', '/')), c => c.charCodeAt(0));
  let says, claims;
  try { says = JSON.parse(new TextDecoder().decode(bytes(head))); claims = JSON.parse(new TextDecoder().decode(bytes(body))); } catch { return false; }
  const now = Date.now() / 1000;
  if (says.alg !== 'RS256' || !(claims.exp > now) || !(claims.nbf <= now + 60) || Object.entries(JOB).some(([k, v]) => claims[k] !== v)) return false;
  const keys = await fetch(env.GITHUB_KEYS_URL ?? `${JOB.iss}/.well-known/jwks`, { signal: AbortSignal.timeout(10_000) });
  if (!keys.ok) throw new Error(`GitHub's keys: ${keys.status}`);
  const key = (await keys.json()).keys.find(k => k.kid === says.kid && k.kty === 'RSA');
  if (!key) return false;
  const rsa = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' };
  return crypto.subtle.verify(rsa, await crypto.subtle.importKey('jwk', { kty: key.kty, n: key.n, e: key.e }, rsa, false, ['verify']), bytes(signature), new TextEncoder().encode(`${head}.${body}`));
}

// Only what this page knows is kept, each thing cut to a sensible length. Reviews and crash messages are written by strangers.
const text = (v, most = 300) => typeof v === 'string' ? v.slice(0, most) : '', count = v => Number.isFinite(v) ? Math.round(v) : 0, real = v => Number.isFinite(v) ? v : undefined, list = (v, most) => Array.isArray(v) ? v.slice(0, most) : [];
const money = v => Object.fromEntries(Object.entries(v ?? {}).filter(([c, m]) => MONEY.test(c) && Number.isFinite(m)));
const state = v => v && { level: ['good', 'wait', 'bad'].includes(v.level) ? v.level : 'wait', words: text(v.words, 80) };
function clean(told) {
  const stores = {};
  for (const [id, s] of Object.entries(told.stores ?? {})) {
    if (!STORES[id]?.app) continue;
    if (s.problem) { stores[id] = { problem: text(s.problem) || 'no answer' }; continue; }
    const f = s.facts ?? {};
    stores[id] = {
      days: list(s.days, 400).filter(d => realDay(d?.day)).map(d => ({ day: d.day, downloads: count(d.downloads), sold: count(d.sold), income: money(d.income) })),
      facts: {
        state: state(f.state), next: state(f.next), upTo: realDay(f.upTo) ? f.upTo : undefined, devices: real(f.devices), rating: real(f.rating), ratings: real(f.ratings), crashRate: real(f.crashRate), freezeRate: real(f.freezeRate), testCrashes: real(f.testCrashes),
        notes: list(f.notes, 5).map(n => text(n)).filter(Boolean),
        crashDays: f.crashDays && list(f.crashDays, 100).filter(d => realDay(d?.day)).map(d => ({ day: d.day, crashes: count(d.crashes), freezes: count(d.freezes) })),
        issues: list(f.issues, 5).map(i => ({ kind: text(i?.kind, 20), what: text(i?.what), times: count(i?.times), people: count(i?.people) })),
        reviews: list(f.reviews, 50).filter(r => realDay(r?.day) && text(r.id)).map(r => ({ id: text(r.id, 200), day: r.day, stars: Math.min(5, Math.max(0, count(r.stars))), text: text(r.text, 1500), where: text(r.where, 20) })),
      },
    };
  }
  return {
    at: new Date().toISOString(), stores,
    builds: told.builds && list(told.builds, 5).map(b => ({ name: text(b?.name, 40), number: count(b?.number), day: realDay(b?.day) ? b.day : '', good: b?.good === true, url: /^https:\/\/github\.com\/[\w./-]+$/.test(b?.url) ? b.url : '' })),
    rates: told.rates && { ...Object.fromEntries(Object.entries(told.rates).filter(([c, r]) => MONEY.test(c) && r > 0)), day: realDay(told.rates.day) ? told.rates.day : null },
  };
}

// POST /desk/dashboard/in
export async function bring(request, env) {
  const say = (status, words) => Response.json({ [status < 300 ? 'ok' : 'error']: words }, { status, headers: { 'Cache-Control': 'no-store' } });
  if (request.method !== 'POST') return say(405, 'This is where the job brings the numbers.');
  if (!(Number(request.headers.get('Content-Length')) <= 1_000_000)) return say(413, 'Too much.');
  if (!await isOurJob(request, env)) return say(401, 'Only the job "Numbers" may do this.');
  let told;
  try { told = clean(await request.json()); } catch { return say(400, 'This is not a report.'); }
  await dashboardOf(env).collected(told);
  return say(200, `kept: ${Object.keys(told.stores).join(', ') || 'no store'}`);
}

// Amazon's royalty report has one row for each book, shop and day. "Combined Sales" holds all kinds of books, and the other tabs hold them one by one.
async function bookReport(file) {
  const tabs = await sheets(await file.arrayBuffer()), plain = c => String(c).toLowerCase().replace(/[^a-z]+/g, ' ').trim();
  const tables = tabs.map(({ name, rows }) => {
    const top = rows.findIndex(r => { const c = r.map(plain); return c.includes('royalty') && c.includes('currency') && c.includes('net units sold') && c.some(x => /^(royalty |order )?date$/.test(x)); });
    if (top < 0) return null;
    const head = rows[top].map(plain), at = { day: head.findIndex(x => /^(royalty |order )?date$/.test(x)), sold: head.indexOf('net units sold'), royalty: head.indexOf('royalty'), currency: head.indexOf('currency') };
    return { name, rows: rows.slice(top + 1).map(r => ({ day: isoDay(r[at.day]), sold: Number(r[at.sold]), royalty: Number(r[at.royalty]), currency: String(r[at.currency] ?? '').trim() })).filter(r => r.day && Number.isFinite(r.sold) && Number.isFinite(r.royalty) && MONEY.test(r.currency)) };
  }).filter(Boolean);
  const combined = tables.find(t => /combined/i.test(t.name)), days = new Map();
  for (const r of combined ? combined.rows : tables.flatMap(t => t.rows)) {
    const d = days.get(r.day) ?? { day: r.day, sold: 0, income: {} };
    d.sold += r.sold; d.income[r.currency] = Math.round(((d.income[r.currency] ?? 0) + r.royalty) * 1e4) / 1e4; days.set(r.day, d);
  }
  return { known: tables.length > 0, days: [...days.values()].sort((a, b) => a.day < b.day ? -1 : 1) };
}
// Excel counts days from the end of 1899. Amazon writes them out.
const isoDay = v => realDay(v = String(v ?? '').trim()) ? v : Number(v) > 40_000 && Number(v) < 80_000 ? new Date(Math.floor(Number(v) - 25_569) * 86_400_000).toISOString().slice(0, 10) : null;

// The two forms on the page. Answers with an address to go to, or with words about what is wrong.
export async function fill(path, form, env) {
  if (path === '/desk/dashboard/report') {
    const file = form.get('report');
    if (!(file instanceof File) || !file.size) return { wrong: 'No file was chosen.' };
    if (file.size > 5_000_000) return { wrong: 'This file is too large for a royalty report.' };
    let report;
    try { report = await bookReport(file); } catch { return { wrong: 'This is not an Excel file (.xlsx). Choose the file as it came from Amazon.' }; }
    if (!report.known) return { wrong: 'No table in this file has the columns Royalty Date, Net Units Sold, Royalty and Currency. At kdpreports.amazon.com open Royalties Estimator and press Download report.' };
    if (!report.days.length) return { wrong: 'This report has no sales in it, so nothing was changed.' };
    await dashboardOf(env).books(report.days);
    return { to: '/desk/dashboard#books' };
  }
  const day = String(form.get('day')), sold = Number(form.get('sold')), income = Number(form.get('income') || 0), currency = String(form.get('currency') ?? '').trim().toUpperCase();
  if (!realDay(day) || day > dayOf(Date.now() + 86_400_000)) return { wrong: 'That is not a day.' };
  if (form.get('sold') === '' || !Number.isInteger(sold) || sold < 0 || sold > 100_000) return { wrong: 'The number of copies has to be a whole number.' };
  if (!Number.isFinite(income) || income < 0 || !MONEY.test(currency)) return { wrong: 'The income has to be a number, and the currency three letters, like USD.' };
  await dashboardOf(env).byHand(day, sold, income ? { [currency]: income } : {});
  return { to: '/desk/dashboard#books' };
}

// ---------------------------------------------------------------- the page

const safe = v => String(v).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);

export function dashboardPage(s, visitors) {
  const n = x => x.toLocaleString('en-CA'), many = (x, one, more = `${one}s`) => `${n(x)} ${x === 1 ? one : more}`;
  const cad = x => `$${x.toLocaleString('en-CA', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`, percent = x => `${(x * 100).toFixed(2)}%`;
  const nice = (day, more) => new Intl.DateTimeFormat('en-CA', { timeZone: 'UTC', month: 'short', day: 'numeric', ...more }).format(new Date(`${day}T00:00:00Z`));
  const when = time => { const d = dayOf(Date.parse(time)); return `${d === s.today ? 'today' : d === daysBefore(s.today, 1) ? 'yesterday' : nice(d)} at ${new Intl.DateTimeFormat('en-CA', { timeZone: s.zone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(Date.parse(time))}`; };
  const total = (key, of, pick = () => true) => s.stores.filter(x => pick(STORES[x.id])).reduce((t, x) => t + x[of][key], 0);
  const apps = x => x.app, books = x => !x.app;

  // A store whose report we have never seen has not sold nothing. We do not know.
  const silent = id => STORES[id].app && !s.stores.find(x => x.id === id).facts?.upTo, unknown = s.stores.filter(x => silent(x.id)).map(x => STORES[x.id].name);

  // Compared with the same number of days before, once there are that many.
  const old = s.began && s.began <= daysBefore(s.today, 2 * s.span - 1);
  const change = (now, then) => !old ? `in ${s.span} days` : now === then ? 'as many as before' : `${then ? `${now > then ? '+' : '−'}${Math.abs(Math.round((now - then) / then * 100))}%` : 'up from none'}, ${s.span} days before: ${then % 1 ? cad(then) : n(then)}`;
  const tile = (name, value, below) => `<li><span>${name}</span><b>${value}</b><span>${below}</span></li>`;

  // What needs a look, worst first. Everything here comes with words, so the colour only helps.
  const alerts = [];
  if (!s.at) alerts.push(['wait', 'No store has been asked yet. The job "Numbers" does it every morning.']);
  else if (Date.now() - Date.parse(s.at) > LATE) alerts.push(['bad', `The stores were last asked ${when(s.at)}. The job "Numbers" at GitHub has stopped or fails.`]);
  for (const { id, facts: f, problem } of s.stores) {
    const name = STORES[id].name;
    if (problem) alerts.push(['bad', `${name} gives no numbers since ${when(problem.since)}: ${safe(problem.words)}`]);
    if (f?.state?.level === 'bad') alerts.push(['bad', `${name}: ${safe(f.state.words)}`]);
    if (f?.next?.level === 'bad') alerts.push(['bad', `${name}: ${safe(f.next.words)}`]);
    if (f?.crashRate > CRASHES) alerts.push(['bad', `${name}: the app crashes for ${percent(f.crashRate)} of the people a day. Above ${percent(CRASHES)} Google shows it to fewer people.`]);
    if (f?.freezeRate > FREEZES) alerts.push(['bad', `${name}: the app freezes for ${percent(f.freezeRate)} of the people a day. Above ${percent(FREEZES)} Google shows it to fewer people.`]);
    for (const words of f?.notes ?? []) alerts.push(['wait', safe(words)]);
  }
  for (const b of s.builds) if (!b.good) alerts.push(['bad', `The last build for ${safe(b.name)} failed (${b.number}).${b.url ? ` <a href="${safe(b.url)}">See why</a>` : ''}`]);
  alerts.sort((a, b) => (a[0] === 'bad' ? 0 : 1) - (b[0] === 'bad' ? 0 : 1));
  const SIGN = { good: '✓', wait: '…', bad: '!' }, mark = (level, words) => `<span class="mark ${level}"><i aria-hidden="true">${SIGN[level]}</i>${words}</span>`;

  // One bar a day with a piece for each store. Widths are parts of the page and heights are pixels, so nothing is stretched.
  const H = 180, upTo = s.stores.find(x => x.id === 'google').facts?.upTo;
  const behind = upTo && upTo < daysBefore(s.today, 1) ? `<p class="small late">Google Play has told its days up to ${nice(upTo)}. The newer ones are still missing in these bars.</p>` : '';
  const chart = (title, key, pick, show, whole) => {
    const ids = s.stores.map(x => x.id).filter(id => pick(STORES[id])), used = ids.filter(id => s.days.some(d => d[id][key] > 0));
    const heights = s.days.map(d => ids.reduce((t, id) => t + Math.max(0, d[id][key]), 0)), most = Math.max(...heights);
    if (!most) return `<section class="card"><h2>${title}</h2><p class="small">${whole}</p></section>`;
    const step = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10_000, 20_000].find(x => x * 4 >= most) ?? 50_000, high = step * Math.ceil(most / step);
    const ticks = Array.from({ length: high / step + 1 }, (_, i) => high - i * step), slot = 100 / s.span;
    const bars = s.days.map((d, i) => {
      let y = H;
      const parts = ids.filter(id => d[id][key] > 0).map((id, k, all) => { const h = d[id][key] / high * H, gap = k ? 2 : 0; y -= h; return `<rect class="bar ${id}" x="14%" width="72%" y="${y.toFixed(1)}" height="${Math.max(1, h - gap).toFixed(1)}"${k === all.length - 1 ? ' rx="2"' : ''}/>`; }).join('');
      return `<svg x="${(i * slot).toFixed(3)}%" width="${slot.toFixed(3)}%" height="${H}"><title>${nice(d.day, { weekday: 'short' })}: ${show(heights[i])}${ids.filter(id => d[id][key] > 0).map(id => `\n${STORES[id].name}: ${show(d[id][key])}`).join('')}</title><rect class="hit" width="100%" height="${H}"/>${parts}</svg>`;
    }).join('');
    return `<section class="card"><h2>${title}</h2><p class="legend">${used.map(id => `<span><i class="${id}"></i>${STORES[id].name}</span>`).join('')}</p>
<div class="chart"><div class="ticks" aria-hidden="true">${ticks.map(t => `<span>${n(t)}</span>`).join('')}</div><svg class="days" height="${H}" role="img" aria-label="${title}. The numbers are in the table below.">${ticks.map(t => `<line class="line" x1="0" x2="100%" y1="${H - t / high * H}" y2="${H - t / high * H}"/>`).join('')}${bars}</svg><div class="dates" aria-hidden="true"><span>${nice(s.days[0].day)}</span><span>${nice(s.days[Math.floor(s.span / 2)].day)}</span><span>Today</span></div></div>${behind}
<details><summary>Show as a table</summary><div class="wide"><table><tr><th>Day</th>${used.map(id => `<th>${STORES[id].name}</th>`).join('')}</tr>${s.days.toReversed().filter(d => used.some(id => d[id][key])).map(d => `<tr><td>${nice(d.day, { weekday: 'short' })}</td>${used.map(id => `<td>${show(d[id][key])}</td>`).join('')}</tr>`).join('')}</table></div></details></section>`;
  };

  const week = (f, key) => f?.crashDays?.filter(d => d.day >= daysBefore(s.today, 13)).reduce((t, d) => t + (d[key] ?? 0), 0);
  const store = ({ id, now, all, facts: f }) => {
    const { name, app } = STORES[id], row = (k, v, more = '') => v === undefined || v === null ? '' : `<div><dt>${k}</dt><dd>${v}${more ? ` <small>${more}</small>` : ''}</dd></div>`;
    const crashes = week(f, 'crashes'), freezes = week(f, 'freezes');
    const health = f?.crashRate !== undefined ? percent(f.crashRate) : crashes !== undefined ? n(crashes) : id === 'amazon' ? null : 'No data yet';
    return `<section class="card store"><h2><i class="${id}"></i>${name}</h2>${f?.state ? `<p>${mark(f.state.level, safe(f.state.words))}</p>` : ''}${f?.next ? `<p>${mark(f.next.level, safe(f.next.words))}</p>` : ''}
<dl>${silent(id) ? row('Downloads and sales', 'No report yet') : `${app ? row('Downloads', n(now.downloads), `${n(all.downloads)} ever`) : ''}${row(app ? 'Unlocked' : 'Copies', n(now.sold), `${n(all.sold)} ever`)}${row('Income', cad(now.income), `${cad(all.income)} ever`)}`}${app ? row('On devices now', f?.devices === undefined ? undefined : n(f.devices)) : ''}${app && id !== 'amazon' ? row('Rating', f?.rating ? `${f.rating.toFixed(1)} of 5` : 'None yet', f?.ratings ? many(f.ratings, 'rating') : '') : ''}${app ? row('Crashes', health, f?.crashRate !== undefined ? 'of people a day' : crashes !== undefined ? `in two weeks${freezes ? `, and ${many(freezes, 'freeze')}` : ''}` : '') : ''}${f?.testCrashes ? row('Crashes in TestFlight', n(f.testCrashes), 'sent by testers') : ''}</dl>
<p class="small">${f?.upTo ? `Told up to ${nice(f.upTo)}.` : app ? '' : 'Nothing added yet.'}${id === 'amazon' ? ' Amazon has no interface for ratings and crashes. They are only in its console.' : ''}</p>
${f?.issues?.length ? `<details><summary>The worst ${many(f.issues.length, 'problem')} of the week</summary><ul class="plainlist">${f.issues.map(i => `<li>${safe(i.kind)}, ${many(i.times, 'time')}, ${many(i.people, 'person', 'people')}<br><small>${safe(i.what)}</small></li>`).join('')}</ul></details>` : ''}</section>`;
  };

  const income = total('income', 'now'), odd = Object.entries(s.odd).filter(([, m]) => m).map(([c, m]) => `${n(Math.round(m * 100) / 100)} ${c}`).join(', ');
  return `<body><main><nav><b>Dashboard</b><a href="/desk/visitors">Visitors</a><a href="/desk/messages">Messages</a><a href="/desk/ranking">Ranking</a></nav>
<header><div><h1>Earfall everywhere</h1><p>${s.at ? `Stores asked ${when(s.at)}` : 'No numbers yet'}</p></div>
<p class="span">${[7, 30, 90].map(d => d === s.span ? `<b>${d} days</b>` : `<a href="/desk/dashboard?days=${d}">${d} days</a>`).join('')}</p></header>
<ul class="tiles">${tile('Income, about', cad(income), change(income, total('income', 'then')))}${tile('App downloads', n(total('downloads', 'now')), `${change(total('downloads', 'now'), total('downloads', 'then'))}${unknown.length ? `. Not known: ${unknown.join(', ')}` : ''}`)}${tile('Apps unlocked', n(total('sold', 'now', apps)), change(total('sold', 'now', apps), total('sold', 'then', apps)))}${tile('Books sold', n(total('sold', 'now', books)), change(total('sold', 'now', books), total('sold', 'then', books)))}<li><span>Website visitors</span><b>${n(visitors.all.visitors)}</b><span>in ${s.span} days, ${n(visitors.today.visitors)} today</span></li></ul>
<section class="card alerts"><h2>${alerts.some(a => a[0] === 'bad') ? 'Needs a look' : alerts.length ? 'Good to know' : 'Health'}</h2>${alerts.length ? `<ul class="plainlist">${alerts.map(([level, words]) => `<li>${mark(level, words)}</li>`).join('')}</ul>` : `<p>${mark('good', 'Every store answers, and nothing is wrong')}</p>`}
${s.builds.length ? `<p class="small">Last builds: ${s.builds.map(b => `${b.url ? `<a href="${safe(b.url)}">${safe(b.name)} ${b.number}</a>` : `${safe(b.name)} ${b.number}`} ${b.good ? 'fine' : 'failed'}${b.day ? `, ${nice(b.day)}` : ''}`).join('. ')}.</p>` : ''}</section>
${chart('App downloads per day', 'downloads', apps, n, 'No downloads in these days.')}
${chart('Income per day, in Canadian dollars', 'income', () => true, cad, 'No income in these days.')}
<div class="stores">${s.stores.map(store).join('')}</div>
<section class="card"><h2>Newest reviews</h2>${s.reviews.length ? `<ul class="plainlist">${s.reviews.map(r => `<li><b aria-label="${r.stars} of 5 stars">${'★'.repeat(r.stars)}${'☆'.repeat(5 - r.stars)}</b> ${STORES[r.store].name}, ${nice(r.day)}${r.place ? `, ${safe(r.place)}` : ''}${r.words ? `<br>${safe(r.words)}` : ''}</li>`).join('')}</ul>` : '<p class="small">None yet. Reviews at Google Play and in the App Store come here by themselves.</p>'}</section>
<section class="card forms" id="books"><h2>Add book sales</h2><p class="small">Amazon and Lulu do not hand out book sales by themselves.</p>
<form method="post" action="/desk/dashboard/report" enctype="multipart/form-data"><label>Amazon's royalty report (.xlsx)<input type="file" name="report" accept=".xlsx" required></label><button>Add the report</button><p class="small">At kdpreports.amazon.com open Royalties Estimator and press Download report. A report replaces the days it holds, so adding it twice does no harm.</p></form>
<form method="post" action="/desk/dashboard/lulu"><div class="fields"><label>Day at Lulu<input type="date" name="day" value="${s.today}" required></label><label>Copies<input type="number" name="sold" min="0" step="1" inputmode="numeric" required></label><label>Income<input type="number" name="income" min="0" step="0.01" inputmode="decimal"></label><label>Currency<input name="currency" value="USD" maxlength="3" size="4" required></label></div><button>Add the day</button><p class="small">The same day again replaces it. 0 copies takes it away.</p></form></section>
<p class="small">Income is what the stores leave us, before tax and as they estimate it. Google only tells the price, so there 15% is taken off here. ${s.ratesOf ? `Changed into Canadian dollars with the rates of the Bank of Canada of ${nice(s.ratesOf)}.` : 'There are no exchange rates yet, so only Canadian dollars count.'}${odd ? ` Not counted, because it has no rate: ${odd}.` : ''} Google tells a day three to seven days later, Apple and Amazon one or two.</p></main></body>`;
}
