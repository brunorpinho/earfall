// Runs a copy of the site on this computer and brings invented numbers to its dashboard: node check-dashboard.mjs
// It never touches the real numbers. With "node check-dashboard.mjs stay" it tries nothing and leaves an empty copy open to look at.
import { spawn } from 'node:child_process';
import { createSign, generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { deflateRawSync } from 'node:zlib';

// GitHub, but with a key of our own
const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 }), other = generateKeyPairSync('rsa', { modulusLength: 2048 });
const github = http.createServer((q, r) => r.end(JSON.stringify({ keys: [{ ...publicKey.export({ format: 'jwk' }), kid: 'ours', alg: 'RS256', use: 'sig' }] })));
await new Promise(ok => github.listen(0, '127.0.0.1', ok));
const b64 = v => Buffer.from(typeof v === 'string' ? v : JSON.stringify(v)).toString('base64url');
const pass = (claims = {}, { key = privateKey, head = {} } = {}) => {
  const now = Math.floor(Date.now() / 1000), said = `${b64({ alg: 'RS256', typ: 'JWT', kid: 'ours', ...head })}.${b64({ iss: 'https://token.actions.githubusercontent.com', aud: 'earfallpuzzles.com/desk/dashboard', repository_id: '1510665876', workflow_ref: 'brunorpinho/earfall-app/.github/workflows/numbers.yml@refs/heads/main', nbf: now - 10, iat: now, exp: now + 300, ...claims })}`;
  return `${said}.${createSign('RSA-SHA256').update(said).sign(key, 'base64url')}`;
};

const PORT = 7000 + Math.floor(Math.random() * 900), PASSWORD = 'only-for-this-check', state = mkdtempSync(path.join(tmpdir(), 'dashboard-'));
const site = spawn('npx', ['--yes', 'wrangler@4.86.0', 'dev', '--port', PORT, '--inspector-port', PORT + 1000, '--persist-to', state, '--var', `LIST_PASSWORD:${PASSWORD}`, '--var', `GITHUB_KEYS_URL:http://127.0.0.1:${github.address().port}/`, '--show-interactive-dev-session=false'], { detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
let log = '', gone = false; site.on('exit', () => { gone = true; }); for (const s of [site.stdout, site.stderr]) s.on('data', d => { log += d; });
const HERE = `http://127.0.0.1:${PORT}`, sleep = ms => new Promise(ok => setTimeout(ok, ms));
const KEY = { Authorization: `Basic ${Buffer.from(`me:${PASSWORD}`).toString('base64')}` };
let bad = 0;
const check = (what, good, seen = '') => { if (!good) bad++; console.log(good ? 'ok  ' : 'BAD ', what, good ? '' : typeof seen === 'string' ? seen : JSON.stringify(seen)); };
const bring = async (report, token = pass()) => { const r = await fetch(`${HERE}/desk/dashboard/in`, { method: 'POST', body: typeof report === 'string' ? report : JSON.stringify(report), headers: { ...(token && { Authorization: `Bearer ${token}` }) } }); return { status: r.status, text: await r.text() }; };
const board = async (days = 30) => (await fetch(`${HERE}/desk/dashboard.json?days=${days}`, { headers: KEY })).json();
const page = async (days = 30) => (await fetch(`${HERE}/desk/dashboard?days=${days}`, { headers: KEY })).text();
const fill = async (what, form, headers = KEY) => { const body = new FormData(); for (const [k, v] of Object.entries(form)) v instanceof Blob ? body.set(k, v, 'report.xlsx') : body.set(k, v); const r = await fetch(`${HERE}/desk/dashboard/${what}`, { method: 'POST', body, headers, redirect: 'manual' }); return { status: r.status, to: r.headers.get('location'), text: await r.text() }; };
const store = (s, id) => s.stores.find(x => x.id === id);
const ago = n => new Date(Date.parse(`${new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Vancouver', year: 'numeric', month: '2-digit', day: '2-digit' }).format()}T00:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);

// An Excel file with one tab for each table
function excel(tabs, packed = true) {
  const safe = v => String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;'), shared = [], word = v => { if (!shared.includes(v)) shared.push(v); return shared.indexOf(v); };
  const rows = t => t.map((r, y) => `<row r="${y + 1}">${r.map((v, x) => { const at = `${String.fromCharCode(65 + x)}${y + 1}`; return v === '' ? '' : typeof v === 'number' ? `<c r="${at}"><v>${v}</v></c>` : x % 2 ? `<c r="${at}" t="inlineStr"><is><t>${safe(v)}</t></is></c>` : `<c r="${at}" s="1" t="s"><v>${word(v)}</v></c>`; }).join('')}</row>`).join('');
  const names = Object.keys(tabs), files = Object.fromEntries(names.map((n, i) => [`xl/worksheets/sheet${i + 1}.xml`, `<worksheet><sheetData>${rows(tabs[n])}</sheetData></worksheet>`]));
  files['xl/workbook.xml'] = `<workbook><sheets>${names.map((n, i) => `<sheet name="${safe(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`;
  files['xl/_rels/workbook.xml.rels'] = `<Relationships>${names.map((n, i) => `<Relationship Id="rId${i + 1}" Type="x" Target="${i % 2 ? '/xl/' : ''}worksheets/sheet${i + 1}.xml"/>`).join('')}</Relationships>`;
  files['xl/sharedStrings.xml'] = `<sst>${shared.map(v => `<si><t xml:space="preserve">${safe(v)}</t></si>`).join('')}</sst>`;
  const parts = [], list = []; let at = 0;
  for (const [name, text] of Object.entries(files)) {
    const data = packed ? deflateRawSync(text) : Buffer.from(text), n = Buffer.from(name), head = Buffer.alloc(30), entry = Buffer.alloc(46);
    head.writeUInt32LE(0x04034b50, 0); head.writeUInt16LE(packed ? 8 : 0, 8); head.writeUInt32LE(data.length, 18); head.writeUInt16LE(n.length, 26);
    entry.writeUInt32LE(0x02014b50, 0); entry.writeUInt16LE(packed ? 8 : 0, 10); entry.writeUInt32LE(data.length, 20); entry.writeUInt16LE(n.length, 28); entry.writeUInt32LE(at, 42);
    parts.push(head, n, data); list.push(entry, n); at += 30 + n.length + data.length;
  }
  const end = Buffer.alloc(22), size = list.reduce((a, b) => a + b.length, 0); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(Object.keys(files).length, 10); end.writeUInt32LE(size, 12); end.writeUInt32LE(at, 16);
  return new Blob([...parts, ...list, end]);
}
const HEAD = ['Royalty Date', 'Title', 'Author Name', 'ASIN/ISBN', 'Marketplace', 'Royalty Type', 'Transaction Type', 'Units Sold', 'Units Refunded', 'Net Units Sold', 'Avg. List Price without tax', 'Royalty', 'Currency'];
const sale = (day, n, royalty, currency, back = 0) => [day, 'Earfall & more', 'B.', '979', 'Amazon.com', '60%', 'Standard - Paperback', n, back, n - back, 24.99, royalty, currency];

const RATES = { CAD: 1, USD: 1.4, EUR: 1.5, JPY: .01, day: ago(1) };
const facts = more => ({ notes: [], reviews: [], issues: [], state: { level: 'good', words: 'On sale, build 300' }, upTo: ago(1), ...more });
const builds = [{ name: 'Google Play', number: 300, day: ago(1), good: true, url: 'https://github.com/brunorpinho/earfall-app/actions/runs/1' }];

try {
  for (let i = 0; ; i++) { if (await fetch(HERE).then(r => r.ok, () => false)) break; if (gone || i > 160) throw new Error(`the site did not start:\n${log}`); await sleep(250); }
  if (process.argv.includes('stay')) {
    console.log(`${HERE}/desk/dashboard, any name, password ${PASSWORD}\npass: ${pass({ exp: Math.floor(Date.now() / 1000) + 86_400 })}`);
    await new Promise(ok => process.on('SIGTERM', ok).on('SIGINT', ok));
    throw new Error('closed');
  }

  check('the dashboard opens before there is any number', (await page()).includes('No store has been asked yet'));
  for (const where of ['/desk/dashboard', '/desk/dashboard.json']) for (const headers of [{}, { Authorization: `Bearer ${pass()}` }, { Authorization: `Basic ${btoa('me:guess')}` }]) check(`${where} is closed to strangers`, (await fetch(HERE + where, { headers })).status === 401);

  // who may bring numbers
  const one = { stores: { google: { days: [{ day: ago(1), downloads: 5, sold: 0, income: {} }], facts: facts() } } }, now = Math.floor(Date.now() / 1000);
  for (const [who, token] of [['nobody', ''], ['nonsense', 'a.b.c'], ['somebody with another key', pass({}, { key: other.privateKey })], ['another repository', pass({ repository_id: '1' })], ['another job of ours', pass({ workflow_ref: 'brunorpinho/earfall-app/.github/workflows/android.yml@refs/heads/main' })], ['another branch', pass({ workflow_ref: 'brunorpinho/earfall-app/.github/workflows/numbers.yml@refs/heads/test' })], ['a pass for somebody else', pass({ aud: 'sts.amazonaws.com' })], ['another issuer', pass({ iss: 'https://example.org' })], ['an old pass', pass({ exp: now - 1 })], ['a pass of tomorrow', pass({ nbf: now + 86_400 })], ['a pass without a signature', `${pass({}, { head: { alg: 'none' } }).split('.').slice(0, 2).join('.')}.AAAA`], ['a key that GitHub does not know', pass({}, { head: { kid: 'theirs' } })]]) check(`no numbers from ${who}`, (await bring(one, token)).status === 401 && store(await board(), 'google').all.downloads === 0);
  check('the password does not bring numbers either', (await fetch(`${HERE}/desk/dashboard/in`, { method: 'POST', body: JSON.stringify(one), headers: KEY })).status === 401);
  check('a broken report is refused', (await bring('{')).status === 400 && (await bring('null')).status === 400);
  check('a store that never told anything does not show a zero', (await page()).split('No report yet').length === 4 && (await page()).includes('Not known: Google Play, App Store, Amazon Appstore'));
  check('our job brings them', (await bring(one)).status === 200 && store(await board(), 'google').all.downloads === 5);

  // adding up
  const days = [{ day: ago(40), downloads: 10, sold: 1, income: { USD: 3 } }, { day: ago(2), downloads: 7, sold: 2, income: { USD: 7, JPY: 300 } }, { day: ago(1), downloads: 6, sold: 1, income: { EUR: 2, XAF: 900 } }];
  await bring({ stores: { google: { days, facts: facts({ devices: 21, rating: 4.52, ratings: 11 }) } }, builds, rates: RATES });
  let s = await board(), g = store(s, 'google');
  check('the last 30 days, in Canadian dollars', g.now.downloads === 13 && g.now.sold === 3 && Math.abs(g.now.income - (7 * 1.4 + 3 + 3)) < 1e-9, g);
  check('the 30 days before, and everything ever', g.then.downloads === 10 && g.all.downloads === 23, g);
  check('a currency without a rate is told apart', s.odd.XAF === 900 && (await page()).includes('900 XAF'));
  check('the days add up', s.days.length === 30 && s.days.at(-1).day === ago(0) && s.days.reduce((n, d) => n + d.google.downloads, 0) === 13 && (await board(7)).days.length === 7);
  await bring({ stores: { google: { days: days.slice(1), facts: facts() } } });
  check('the same days again change nothing, and older ones stay', store(await board(), 'google').all.downloads === 23);

  // a store that does not answer
  await bring({ stores: { google: { problem: 'Google answered 500: <b>no</b>' }, amazon: { days: [{ day: ago(1), downloads: 1, sold: 0, income: {} }], facts: facts() } } });
  s = await board(); let p = await page();
  check('keeps its numbers and gets a note, and the others go on', store(s, 'google').all.downloads === 23 && store(s, 'google').problem && store(s, 'amazon').all.downloads === 1 && p.includes('Google Play gives no numbers since') && p.includes('Needs a look'));
  check('nothing in it can act on the page', !p.includes('<b>no</b>') && !/<script|style="/.test(p));
  await bring({ stores: { google: { days: [], facts: facts({ crashRate: .02, freezeRate: .001, state: { level: 'bad', words: 'Rejected' }, issues: [{ kind: 'Crash', what: '<img src=x>', times: 4, people: 2 }], reviews: [{ id: 'r1', day: ago(3), stars: 5, text: 'Lovely <script>alert(1)</script>', where: 'pt' }, { id: 'r2', day: ago(2), stars: 99, text: '', where: '' }] }) } } });
  p = await page();
  check('the note goes when the store is back', !store(await board(), 'google').problem);
  check('crashes above the limit of Google need a look, freezes below it do not', p.includes('crashes for 2.00%') && !p.includes('freezes for'));
  check('days that Google has not told yet are not taken for bad days', !p.includes('still missing'));
  check('a rejection needs a look', p.includes('Google Play: Rejected'));
  await bring({ stores: { google: { days: [], facts: facts({ upTo: ago(5) }) } } });
  check('and it says so when some are missing', (await page()).includes('still missing in these bars'));
  check('reviews and crash messages are only text', p.includes('Lovely &#60;script&#62;') && !p.includes('<script') && !p.includes('<img') && p.includes('★★★★★'));
  await bring({ stores: { google: { days: [], facts: facts({ reviews: [{ id: 'r3', day: ago(1), stars: 3, text: 'Good', where: 'en' }] }) } } });
  check('older reviews stay, although Google only tells those of one week', (await board()).reviews.map(r => r.id).join() === 'r3,r2,r1');
  await bring({ stores: { pirate: { days: [{ day: ago(1), downloads: 9 }] }, kdp: { days: [{ day: ago(1), downloads: 9, sold: 9 }], facts: facts() }, apple: { days: [{ day: 'yesterday', downloads: 9 }, { day: '2026-02-31', downloads: 9 }, { day: ago(1), downloads: 'many', sold: 1, income: { dollars: 5, USD: 1 } }], facts: facts() } }, builds: [{ name: 'App Store', number: 9, good: false, day: ago(1), url: 'javascript:alert(1)' }] });
  s = await board();
  check('only known stores, real days and real numbers are kept', s.stores.length === 5 && store(s, 'kdp').all.sold === 0 && store(s, 'apple').all.downloads === 0 && store(s, 'apple').all.sold === 1 && Math.abs(store(s, 'apple').all.income - 1.4) < 1e-9, store(s, 'apple'));
  check('a failed build needs a look', (await page()).includes('The last build for App Store failed (9).') && !(await page()).includes('javascript:'));

  // the books
  const combined = [['', ''], HEAD, sale(ago(5), 2, 9, 'USD'), sale(ago(5), 1, 4, 'EUR'), sale(ago(3), 3, 8, 'USD', 1)];
  let a = await fill('report', { report: excel({ Summary: [['Royalty', 'Currency']], 'Combined Sales': combined, 'Paperback Royalty': [HEAD, sale(ago(5), 2, 9, 'USD')] }) });
  let k = store(await board(), 'kdp');
  check("Amazon's report is added, each sale once", a.status === 303 && a.to === '/desk/dashboard#books' && k.all.sold === 5 && Math.abs(k.all.income - (17 * 1.4 + 6)) < 1e-9, [a, k]);
  await fill('report', { report: excel({ 'Combined Sales': combined }, false) });
  check('the same report again changes nothing', store(await board(), 'kdp').all.sold === 5);
  const count = d => Math.round(Date.parse(d) / 86_400_000) + 25_569;
  await fill('report', { report: excel({ 'eBook Royalty': [HEAD, sale(count(ago(3)), 1, 2, 'USD')], 'Paperback Royalty': [HEAD, sale(count(ago(3)), 4, 12, 'USD')] }) });
  check('a newer one replaces its days, also without the combined tab and with days as Excel counts them', store(await board(), 'kdp').all.sold === 8, store(await board(), 'kdp').all);
  for (const [what, file, words] of [['a picture', new Blob(['GIF89a']), 'not an Excel file'], ['another Excel file', excel({ Sheet1: [['Name', 'Age'], ['Ada', 36]] }), 'No table in this file'], ['a report without sales', excel({ 'Combined Sales': [HEAD] }), 'no sales in it'], ['nothing', '', 'No file']]) { a = await fill('report', { report: file }); check(`refused: ${what}`, a.status === 400 && a.text.includes(words) && store(await board(), 'kdp').all.sold === 8, a.text.slice(-300)); }
  a = await fill('lulu', { day: ago(4), sold: '3', income: '12.5', currency: 'usd' });
  check('a day at Lulu is added by hand', a.status === 303 && store(await board(), 'lulu').all.sold === 3 && Math.abs(store(await board(), 'lulu').all.income - 17.5) < 1e-9);
  await fill('lulu', { day: ago(4), sold: '2', income: '', currency: 'USD' });
  check('the same day replaces it', store(await board(), 'lulu').all.sold === 2 && store(await board(), 'lulu').all.income === 0);
  for (const wrong of [{ day: 'x' }, { day: ago(-5) }, { sold: '' }, { sold: '1.5' }, { sold: '-1' }, { income: '-2' }, { currency: 'dollars' }]) check(`refused at Lulu: ${JSON.stringify(wrong)}`, (await fill('lulu', { day: ago(4), sold: '9', income: '1', currency: 'USD', ...wrong })).status === 400);
  await fill('lulu', { day: ago(4), sold: '0', income: '', currency: 'USD' });
  check('no copies take the day away', store(await board(), 'lulu').all.sold === 0);
  check('strangers and other websites cannot add anything', (await fill('lulu', { day: ago(4), sold: '9', currency: 'USD' }, {})).status === 401 && (await fill('lulu', { day: ago(4), sold: '9', currency: 'USD' }, { ...KEY, Origin: 'https://example.org' })).status === 403 && store(await board(), 'lulu').all.sold === 0);
} catch (error) { bad++; console.log('BAD ', error.stack, log.slice(-2000)); }
console.log(bad ? `\n${bad} went wrong` : '\nEverything works');
github.close();
try { process.kill(-site.pid, 'SIGTERM'); } catch {}
await sleep(500);
rmSync(state, { recursive: true, force: true });
process.exit(bad ? 1 : 0);
