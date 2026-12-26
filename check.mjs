// Runs a copy of the site on this computer and tries the book list: node check.mjs
// It never touches the real list.
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';

const PORT = 8000 + Math.floor(Math.random() * 1000), PASSWORD = 'only-for-this-check';
const state = mkdtempSync(path.join(tmpdir(), 'book-list-'));
const site = spawn('npx', ['--yes', 'wrangler@4.86.0', 'dev', '--port', PORT, '--inspector-port', PORT + 1000, '--persist-to', state, '--var', `LIST_PASSWORD:${PASSWORD}`, '--show-interactive-dev-session=false'], { detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
let log = '', gone = false; site.on('exit', () => { gone = true; }); for (const s of [site.stdout, site.stderr]) s.on('data', d => { log += d; });

// node:http instead of fetch, because a browser sends headers that fetch does not let us set
const ask = (method, where, { form, headers = {} } = {}) => new Promise((ok, no) => {
  const body = form && new URLSearchParams(form).toString();
  const r = http.request({ host: '127.0.0.1', port: PORT, method, path: where, headers: { ...(body && { 'Content-Type': 'application/x-www-form-urlencoded', 'Content-Length': Buffer.byteLength(body) }), ...headers } }, a => {
    let text = ''; a.setEncoding('utf8'); a.on('data', d => { text += d; }); a.on('end', () => ok({ status: a.statusCode, to: a.headers.location, headers: a.headers, text }));
  });
  r.on('error', no); r.end(body);
});
let from = 0; // every sign-up comes from another connection, unless the check says otherwise
const BROWSER = { 'Sec-Fetch-Mode': 'navigate', 'Sec-Fetch-Dest': 'document', Accept: 'text/html' };
const join = (form, ip = `192.0.2.${++from}`) => ask('POST', '/book-list', { form, headers: { ...BROWSER, 'CF-Connecting-IP': ip } });
const key = (password = PASSWORD) => ({ Authorization: `Basic ${Buffer.from(`me:${password}`).toString('base64')}` });
const csv = async () => (await ask('GET', '/book-list/names.csv', { headers: key() })).text.trim().split('\r\n').slice(1);

let bad = 0;
const check = (what, good, seen = '') => { if (!good) bad++; console.log(good ? 'ok  ' : 'BAD ', what, good ? '' : seen); };

try {
  for (let i = 0; ; i++) {
    if (await ask('GET', '/').then(a => a.status === 200, () => false)) break;
    if (gone || i > 160 || log.includes('failed to start')) throw new Error(`the site did not start:\n${log}`);
    await new Promise(ok => setTimeout(ok, 250));
  }

  const home = await ask('GET', '/');
  check('the home page has the form', home.text.includes('<form method="post" action="/book-list">'));
  check('the home page may send it', /form-action 'self'/.test(home.headers['content-security-policy']), home.headers['content-security-policy']);

  const first = await join({ email: ' Ada@Example.com ' });
  check('joining leads to the thank-you page', first.status === 303 && first.to === '/on-the-list', first.status);
  check('the thank-you page is there', (await ask('GET', '/on-the-list', { headers: BROWSER })).text.includes('You were heard'));
  const before = await csv();
  check('the address is on the list, tidied', before.length === 1 && /^ada@example\.com,\d{4}-.*,no$/.test(before[0]), before);
  await join({ email: 'ADA@example.com', tester: 'yes' });
  await join({ email: 'ada@example.com' });
  const after = await csv();
  check('joining again keeps one row, the first date and the offer to test', after.length === 1 && after[0] === before[0].replace(/no$/, 'yes'), after);

  for (const email of ['', 'ada', 'ada@example', 'a b@example.com', '=1+1@example.com', '-ada@example.com', '<b>@example.com', '"ada"@example.com', 'ada@example.com,eve@example.com', `${'a'.repeat(250)}@example.com`]) {
    const a = await join({ email });
    check(`refused: ${JSON.stringify(email).slice(0, 40)}`, a.status === 400 && a.text.includes('We did not catch that'), a.status);
  }
  const robot = await join({ email: 'robot@example.com', nickname: 'Robby' });
  check('a robot is thanked and not saved', robot.status === 303 && (await csv()).length === 1);
  await join({ email: "o'neil+puzzles@sub.example.co.uk" });
  check('unusual but real addresses are fine', (await csv())[0].startsWith("o'neil+puzzles@sub.example.co.uk,"), await csv());

  for (const [who, headers] of [['nobody', {}], ['a wrong password', key('guess')], ['an empty password', key('')], ['nonsense', { Authorization: 'Basic %%%' }]]) {
    for (const where of ['/book-list/names', '/book-list/names.csv']) {
      const a = await ask('GET', where, { headers: { ...BROWSER, ...headers } });
      check(`${where} is closed to ${who}`, a.status === 401 && !a.text.includes('example.com'), a.status);
    }
  }
  const names = await ask('GET', '/book-list/names', { headers: { ...BROWSER, ...key() } });
  check('the owner sees the list', names.status === 200 && names.text.includes('ada@example.com') && names.text.includes('2 waiting for the book. 1 offered to test'), names.status);
  check('and it is never kept by the browser', names.headers['cache-control'] === 'no-store');

  const take = headers => ask('POST', '/book-list/remove', { form: { email: 'ada@example.com' }, headers: { ...BROWSER, ...headers } });
  check('nobody else can remove a name', (await take({ Origin: `http://127.0.0.1:${PORT}` })).status === 401);
  check('another site cannot use the owner to remove a name', (await take({ ...key(), Origin: 'https://example.org' })).status === 403 && (await csv()).length === 2);
  check('the owner can', (await take({ ...key(), Origin: `http://127.0.0.1:${PORT}` })).status === 303 && (await csv()).length === 1);

  const many = []; for (let i = 0; i < 6; i++) many.push((await join({ email: `n${i}@example.com` }, '198.51.100.7')).status);
  check('the sixth sign-up in a minute from one connection waits', many.join() === '303,303,303,303,303,429', many.join());

  const visit = await ask('GET', '/book-list', { headers: BROWSER });
  check('opening /book-list leads to the box', visit.status === 303 && visit.to === '/#book');
  for (const headers of [BROWSER, {}]) for (const where of ['/nowhere', '/book-lists']) {
    const a = await ask('GET', where, { headers });
    check(`${where} is still the 404 page`, a.status === 404 && a.text.includes('Nobody was standing here'), a.status);
  }
  for (const [where, words] of [['/privacy', 'Earfall privacy policy'], ['/what-we-keep', 'The book list: what we keep']]) {
    const a = await ask('GET', where, { headers: BROWSER });
    check(`${where} opens`, a.status === 200 && a.text.includes(words), a.status);
  }
} catch (error) {
  bad++; console.log('BAD ', error.message);
} finally {
  try { process.kill(-site.pid, 'SIGTERM'); } catch {}
  await new Promise(ok => setTimeout(ok, 500));
  rmSync(state, { recursive: true, force: true });
}
console.log(bad ? `\n${bad} went wrong` : '\nEverything works');
process.exit(bad ? 1 : 0);
