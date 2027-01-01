// Runs a copy of the site on this computer and tries the sales desk: node check.mjs
// It never touches the real messages, and its emails end up in a file.
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';

const PORT = 8000 + Math.floor(Math.random() * 1000), PASSWORD = 'only-for-this-check', INBOX = 'inbox@example.org';
const TURNSTILE_SECRET = 'only-for-this-check-turnstile', GOOD_TOKEN = 'good-turnstile-token';
const state = mkdtempSync(path.join(tmpdir(), 'desk-'));
let lastVerify = null;
const verifyServer = http.createServer((req, res) => {
  let body = '';
  req.setEncoding('utf8');
  req.on('data', d => { body += d; });
  req.on('end', () => {
    const params = new URLSearchParams(body);
    lastVerify = { secret: params.get('secret'), response: params.get('response'), remoteip: params.get('remoteip') };
    let payload = { success: false, 'error-codes': ['invalid-input-response'] };
    if (lastVerify.secret === TURNSTILE_SECRET) {
      if (lastVerify.response === GOOD_TOKEN) payload = { success: true, action: 'desk', hostname: '127.0.0.1' };
      else if (lastVerify.response === 'wrong-action') payload = { success: true, action: 'other', hostname: '127.0.0.1' };
      else if (lastVerify.response === 'wrong-host') payload = { success: true, action: 'desk', hostname: 'localhost' };
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(payload));
  });
});
await new Promise(ok => verifyServer.listen(0, '127.0.0.1', ok));
const VERIFY_URL = `http://127.0.0.1:${verifyServer.address().port}/siteverify`;
const site = spawn('npx', ['--yes', 'wrangler@4.86.0', 'dev', '--port', PORT, '--inspector-port', PORT + 1000, '--persist-to', state, '--var', `LIST_PASSWORD:${PASSWORD}`, '--var', `DESK_EMAIL:${INBOX}`, '--var', `TURNSTILE_SECRET_KEY:${TURNSTILE_SECRET}`, '--var', `TURNSTILE_VERIFY_URL:${VERIFY_URL}`, '--var', 'TURNSTILE_HOSTNAMES:127.0.0.1', '--show-interactive-dev-session=false'], { detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
let log = '', gone = false; site.on('exit', () => { gone = true; }); for (const s of [site.stdout, site.stderr]) s.on('data', d => { log += d; });
const HERE = `http://127.0.0.1:${PORT}`, sleep = ms => new Promise(ok => setTimeout(ok, ms));

// node:http instead of fetch, because a browser sends headers that fetch does not let us set
const ask = (method, where, { form, headers = {} } = {}) => new Promise((ok, no) => {
  const body = form && new URLSearchParams(form).toString();
  const r = http.request({ host: '127.0.0.1', port: PORT, method, path: where, headers: { ...(body && { 'Content-Type': 'application/x-www-form-urlencoded', 'Content-Length': Buffer.byteLength(body) }), ...headers } }, a => {
    let text = ''; a.setEncoding('utf8'); a.on('data', d => { text += d; }); a.on('end', () => ok({ status: a.statusCode, to: a.headers.location, headers: a.headers, text }));
  });
  r.on('error', no); r.end(body);
});
let from = 0; // every message comes from another connection, unless the check says otherwise
const BROWSER = { 'Sec-Fetch-Mode': 'navigate', 'Sec-Fetch-Dest': 'document', Accept: 'text/html' };
const withToken = (form, token) => {
  if (token === null) return form;
  return Array.isArray(form) ? [...form, ['cf-turnstile-response', token]] : { ...form, 'cf-turnstile-response': token };
};
const write = (form, ip = `192.0.2.${++from}`, token = GOOD_TOKEN) => ask('POST', '/desk', { form: withToken(form, token), headers: { ...BROWSER, 'CF-Connecting-IP': ip } });
const key = (password = PASSWORD) => ({ Authorization: `Basic ${Buffer.from(`me:${password}`).toString('base64')}` });
const messages = async () => JSON.parse((await ask('GET', '/desk/messages.json', { headers: key() })).text).messages;
// the emails that would have been sent: to whom, about what, and the text
const mails = () => [...log.matchAll(/To: (.*)\nSubject: (.*)\n(?:.*\n)*?Text: (.*\.txt)/g)].map(([, to, subject, file]) => ({ to, subject, text: readFileSync(file, 'utf8') }));
const mailed = async n => { for (let i = 0; i < 40 && mails().length < n; i++) await sleep(100); return mails(); };

let bad = 0;
const check = (what, good, seen = '') => { if (!good) bad++; console.log(good ? 'ok  ' : 'BAD ', what, good ? '' : seen); };

try {
  // every picture, letter and page that a page or the style asks for is there, and no picture is left over
  const files = readdirSync('site').filter(f => /\.(html|css)$/.test(f)), wanted = new Set();
  for (const f of files) for (const [, a, b] of readFileSync(`site/${f}`, 'utf8').matchAll(/(?:src|href|srcset)="([^"]+)"|url\((\/[^)]+)\)/g)) for (const w of (a ?? b).split(/, /)) if (/^\/[^/]/.test(w)) wanted.add(w.split(/[ #]/)[0]);
  const missing = [...wanted].filter(w => !existsSync(`site${w}`) && !existsSync(`site${w}.html`));
  check('every file that a page asks for is there', wanted.size > 30 && !missing.length, missing);
  const spare = readdirSync('site/pictures').filter(p => !wanted.has(`/pictures/${p}`));
  check('every picture is used', !spare.length, spare);

  for (let i = 0; ; i++) {
    if (await ask('GET', '/').then(a => a.status === 200, () => false)) break;
    if (gone || i > 160 || log.includes('failed to start')) throw new Error(`the site did not start:\n${log}`);
    await sleep(250);
  }

  const home = await ask('GET', '/');
  check('the home page has the form', home.text.includes('method="post" action="/desk"'));
  check('the home page loads Turnstile', home.text.includes('https://challenges.cloudflare.com/turnstile/v0/api.js') && /class="cf-turnstile"[^>]*data-sitekey="0x4[^"]+"[^>]*data-action="desk"/.test(home.text));
  check('and asks for nothing about testing', !/tester|test the/i.test(home.text));
  check('the home page may send it', /form-action 'self'/.test(home.headers['content-security-policy']) && /script-src 'self' https:\/\/challenges\.cloudflare\.com/.test(home.headers['content-security-policy']) && /frame-src https:\/\/challenges\.cloudflare\.com/.test(home.headers['content-security-policy']), home.headers['content-security-policy']);

  const noToken = await write({ email: 'ada@example.com', message: 'hello' }, '192.0.2.90', null);
  check('a message without a Turnstile token is refused', noToken.status === 403 && noToken.text.includes('Could not check you are human') && (await messages()).length === 0, noToken.status);
  const badToken = await write({ email: 'ada@example.com', message: 'hello' }, '192.0.2.91', 'wrong-token');
  check('a message with a bad Turnstile token is refused', badToken.status === 403 && badToken.text.includes('Could not check you are human') && lastVerify?.response === 'wrong-token' && lastVerify?.remoteip === '192.0.2.91' && (await messages()).length === 0, badToken.status);
  const badAction = await write({ email: 'ada@example.com', message: 'hello' }, '192.0.2.92', 'wrong-action');
  check('a Turnstile token for another action is refused', badAction.status === 403 && (await messages()).length === 0, badAction.status);
  const badHost = await write({ email: 'ada@example.com', message: 'hello' }, '192.0.2.93', 'wrong-host');
  check('a Turnstile token for another hostname is refused', badHost.status === 403 && (await messages()).length === 0, badHost.status);

  const words = 'Thirty copies for Leeds?\nSay "yes" & <b>smile</b> 🐸';
  const first = await write([['email', ' Ada@Example.com '], ['wants', 'shop'], ['wants', 'book'], ['wants', 'the moon'], ['message', words.replace('\n', '\r\n')]]);
  check('writing leads to the thank-you page', first.status === 303 && first.to === '/received' && lastVerify?.secret === TURNSTILE_SECRET && lastVerify?.response === GOOD_TOKEN, first.status);
  check('the thank-you page is there', (await ask('GET', '/received', { headers: BROWSER })).text.includes('Received, thank you'));
  const { wants } = JSON.parse((await ask('GET', '/desk/messages.json', { headers: key() })).text);
  check('the choices have the same words on the page and in the emails', Object.entries(wants).every(([k, words]) => home.text.includes(`value="${k}">${words}</label>`)) && Object.keys(wants).length === home.text.split('name="wants"').length - 1, wants);
  const [one] = await messages();
  check('the message is kept as it was written', one.email === 'ada@example.com' && one.message === words && one.wants.join() === 'book,shop' && one.answered === null && !Number.isNaN(Date.parse(one.at)), one);
  const [mail] = await mailed(1);
  check('an email about it goes to our inbox', mail?.to === INBOX && mail.subject === 'Sales desk: the book, copies for a shop (ada@example.com)', mail);
  check('with everything in it', mail?.text.includes(words) && mail.text.includes('- Copies for a shop, school or library'), mail);
  check('and nothing that a buyer should not see quoted below our answer', !/desk\/messages|password/i.test(mail?.text), mail);
  await write({ email: 'bob@example.com' });
  check('an address alone is enough', (await messages())[0].email === 'bob@example.com' && (await mailed(2))[1]?.text.includes('(no message)'));

  for (const email of ['', 'ada', 'ada@example', 'a b@example.com', '=1+1@example.com', '-ada@example.com', '<b>@example.com', '"ada"@example.com', 'ada@example.com,eve@example.com', 'ada@example.com\r\nBcc: eve@example.com', `${'a'.repeat(250)}@example.com`]) {
    const a = await write({ email, message: 'hello' });
    check(`refused: ${JSON.stringify(email).slice(0, 44)}`, a.status === 400 && a.text.includes('Check your email address'), a.status);
  }
  // the short form on /book
  const book = await ask('GET', '/book', { headers: BROWSER });
  check('/book has the short form, and it asks for the book', book.status === 200 && book.text.includes('action="/desk"') && /name="page" value="book"/.test(book.text) && /name="wants" value="book"/.test(book.text) && /class="cf-turnstile"[^>]*data-action="desk"/.test(book.text));
  check('no text is missing anywhere', readdirSync('site').filter(f => f.endsWith('.html')).every(f => !readFileSync(`site/${f}`, 'utf8').includes('@@')));
  const short = await write({ page: 'book', wants: 'book', email: 'eve@example.com' });
  check('it leads to the thank-you page with its own words', short.status === 303 && short.to === '/received#book' && /<main[^>]* id="book"/.test((await ask('GET', '/received', { headers: BROWSER })).text), short.to);
  const [eve] = await messages();
  check('and the message is at the desk', eve.email === 'eve@example.com' && eve.wants.join() === 'book', eve);
  const typo = await write({ page: 'book', wants: 'book', email: 'eve@example' });
  check('a typo there leads back there', typo.status === 400 && typo.text.includes('href="/book"') && !typo.text.includes('/#desk'), typo.status);
  await ask('POST', '/desk/remove', { form: { id: eve.id }, headers: key() });

  const robot = await write({ email: 'robot@example.com', nickname: 'Robby' }, undefined, null);
  check('a robot is thanked and not kept', robot.status === 303 && (await messages()).length === 2);
  await write({ email: "o'neil+puzzles@sub.example.co.uk", message: 'x'.repeat(9000) });
  check('unusual but real addresses are fine, and a very long message is cut', (await messages())[0].email === "o'neil+puzzles@sub.example.co.uk" && (await messages())[0].message.length === 4000);

  for (const [who, headers] of [['nobody', {}], ['a wrong password', key('guess')], ['an empty password', key('')], ['nonsense', { Authorization: 'Basic %%%' }]]) {
    for (const where of ['/desk/messages', '/desk/messages.json']) {
      const a = await ask('GET', where, { headers: { ...BROWSER, ...headers } });
      check(`${where} is closed to ${who}`, a.status === 401 && !a.text.includes('example.com'), a.status);
    }
  }
  const behind = await ask('GET', '/desk/messages', { headers: { ...BROWSER, ...key() } });
  check('the owner sees the messages', behind.status === 200 && behind.text.includes('ada@example.com') && behind.text.includes('3 waiting, 0 answered'), behind.status);
  check('nothing that somebody wrote can act on that page', behind.text.includes('&#60;b&#62;smile&#60;/b&#62;') && !behind.text.includes('<b>smile'));
  check('and the browser never keeps it', behind.headers['cache-control'] === 'no-store');

  const press = (what, form, headers) => ask('POST', `/desk/${what}`, { form: { id: one.id, ...form }, headers: { ...BROWSER, ...headers } });
  check('nobody else can press its buttons', (await press('remove', {}, { Origin: HERE })).status === 401);
  check('another site cannot use the owner to press them', (await press('remove', {}, { ...key(), Origin: 'https://example.org' })).status === 403 && (await messages()).length === 3);
  await press('answered', {}, { ...key(), Origin: HERE });
  check('the owner marks one as answered', (await messages()).find(m => m.id === one.id).answered !== null);
  await press('answered', { answered: 'no' }, { ...key(), Origin: HERE });
  check('and takes it back', (await messages()).find(m => m.id === one.id).answered === null);
  await press('answered', {}, key());
  check('an agent can do it too, without a browser', (await messages()).find(m => m.id === one.id).answered !== null);
  check('the owner deletes one', (await press('remove', {}, { ...key(), Origin: HERE })).status === 303 && !(await messages()).some(m => m.id === one.id));

  const many = []; for (let i = 0; i < 6; i++) many.push((await write({ email: `n${i}@example.com` }, '198.51.100.7')).status);
  check('the sixth message in a minute from one connection waits', many.join() === '303,303,303,303,303,429', many.join());
  while ((await messages()).length < 45) await write({ email: 'crowd@example.com' });
  const all = await mailed(42), last = all.at(-1);
  check('a flood is kept, but stops filling the inbox', all.length === 42 && last.text.includes('the desk stops sending them for now'), all.length); // 40 in a day, and the two that were deleted

  const knock = (ip, password) => ask('GET', '/desk/messages.json', { headers: { ...(password !== undefined && key(password)), 'CF-Connecting-IP': ip } });
  const guesses = []; for (let i = 0; i < 6; i++) guesses.push((await knock('203.0.113.1', `guess ${i}`)).status);
  check('the sixth wrong password from one connection has to wait', guesses.join() === '401,401,401,401,401,429', guesses.join());
  const late = await knock('203.0.113.1', PASSWORD);
  check('then even the right one waits, and nothing is shown', late.status === 429 && !late.text.includes('example.com') && +late.headers['retry-after'] > 500 && +late.headers['retry-after'] <= 600, `${late.status} ${late.headers['retry-after']}`);
  check('its buttons wait too', (await ask('POST', '/desk/remove', { form: { id: 1 }, headers: { ...key(), 'CF-Connecting-IP': '203.0.113.1' } })).status === 429);
  check('everybody else still gets in', (await knock('203.0.113.2', PASSWORD)).status === 200);
  const crowd = await Promise.all(Array.from({ length: 30 }, (_, i) => knock('203.0.113.3', `guess ${i}`)));
  check('thirty guesses at the same moment are still only five', crowd.filter(a => a.status === 401).length === 5 && crowd.filter(a => a.status === 429).length === 25, crowd.map(a => a.status).join());
  const none = []; for (let i = 0; i < 8; i++) none.push((await knock('203.0.113.4')).status);
  check('opening the page without a password is not a guess', none.every(s => s === 401) && (await knock('203.0.113.4', PASSWORD)).status === 200, none.join());
  for (let i = 0; i < 4; i++) await knock('203.0.113.5', 'typo');
  await knock('203.0.113.5', PASSWORD);
  for (let i = 0; i < 4; i++) await knock('203.0.113.5', 'typo');
  check('the right password forgives the typos before it', (await knock('203.0.113.5', PASSWORD)).status === 200);
  for (const ip of ['2001:db8:0:7::1', '2001:db8:0:7:1:2:3:4', '2001:0db8::7:0:0:0:9', '2001:db8:0:7:ffff::', '2001:db8:0:7::a:b']) await knock(ip, 'guess');
  check('one home with many IPv6 addresses is one connection', (await knock('2001:db8:0:7::ffff', PASSWORD)).status === 429 && (await knock('2001:db8:0:8::1', PASSWORD)).status === 200);

  // the count of visitors
  const PHONE = 'Mozilla/5.0 (Linux; Android 16; Pixel 9) AppleWebKit/537.36 Chrome/143.0 Mobile Safari/537.36', LAPTOP = 'Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 Chrome/143.0 Safari/537.36';
  const open = (ip, told, headers = {}) => new Promise((ok, no) => {
    const body = typeof told === 'string' ? told : JSON.stringify({ page: '/', referrer: '', label: null, ...told });
    const r = http.request({ host: '127.0.0.1', port: PORT, method: 'POST', path: '/seen', headers: { 'Content-Type': 'text/plain;charset=UTF-8', 'Content-Length': Buffer.byteLength(body), Origin: HERE, 'User-Agent': PHONE, 'CF-Connecting-IP': ip, ...headers } }, a => { a.resume(); a.on('end', () => ok(a.statusCode)); });
    r.on('error', no); r.end(body);
  });
  const count = async (more = '') => JSON.parse((await ask('GET', `/desk/visitors.json${more}`, { headers: key() })).text);
  check('nobody has visited yet', (await count()).today.visitors === 0);
  await open('192.0.2.1', { referrer: 'https://www.google.com/search?q=secret' });
  await open('192.0.2.1', { page: '/received', referrer: `${HERE}/` });
  await open('192.0.2.1', {}, { 'User-Agent': LAPTOP });
  await open('192.0.2.2', { label: 'Reddit', referrer: 'https://old.reddit.com/r/puzzles' });
  await open('192.0.2.3', { referrer: 'https://blog.example.org/a/private/page' });
  const c = await count(), names = list => list.map(x => `${x.name} ${x.visitors}`).sort().join(', ');
  check('four visitors opened five pages, and one of them wrote', c.today.visitors === 4 && c.today.pages === 5 && c.today.wrote === 1, JSON.stringify(c.today));
  check('where they came from, without the rest of the address', names(c.sources) === 'Google 1, blog.example.org 1, direct 1, link: reddit 1', names(c.sources));
  check('phones and computers', names(c.devices) === 'computer 1, phone 3', names(c.devices));
  check('the days add up', c.days.length === 30 && c.days.at(-1).visitors === 4 && c.all.visitors === 4 && (await count('?days=7')).days.length === 7);
  for (const [who, told, headers] of [['a robot', {}, { 'User-Agent': 'Mozilla/5.0 (compatible; Googlebot/2.1)' }], ['a browser of an agent', {}, { 'User-Agent': LAPTOP.replace('Chrome', 'HeadlessChrome') }], ['another website', {}, { Origin: 'https://example.org' }], ['no website', {}, { Origin: '' }], ['a page that does not exist', { page: '/<b>' }], ['nonsense', '{'], ['nothing', 'null'], ['a very long text', { label: 'x'.repeat(5000) }], ['the owner', {}, { Cookie: 'a=b; ours=1' }]]) {
    check(`not counted: ${who}`, await open('192.0.2.9', told, headers) === 204 && (await count()).today.visitors === 4);
  }
  await open('192.0.2.4', { label: '<script>', referrer: 'javascript:alert(1)' });
  const seen = await ask('GET', '/desk/visitors', { headers: { ...BROWSER, ...key(), 'User-Agent': PHONE, 'CF-Connecting-IP': '192.0.2.2' } });
  check('the owner sees the visitors', seen.status === 200 && seen.text.includes('<h2>Visitors per day</h2>') && !seen.text.includes('/style.css') && seen.text.includes('blog.example.org') && !seen.text.includes('<script'), seen.status);
  check('that browser is not a visitor any more, not even earlier today', seen.headers['set-cookie']?.[0].startsWith('ours=1;') && seen.headers['set-cookie'][0].includes('HttpOnly') && !(await count()).sources.some(x => x.name === 'link: reddit'));
  for (const headers of [{}, key('guess')]) for (const where of ['/desk/visitors', '/desk/visitors.json']) {
    const a = await ask('GET', where, { headers: { ...BROWSER, ...headers, 'CF-Connecting-IP': '203.0.113.77' } });
    check(`${where} is closed to strangers`, a.status === 401 && !a.headers['set-cookie'] && !a.text.includes('blog.example.org'), a.status);
  }
  for (let i = 0; i < 40; i++) await open('198.51.100.9', {}, { 'User-Agent': `${PHONE} ${i}` });
  check('one connection cannot invent more than thirty visitors a minute', (await count()).today.visitors === 34, (await count()).today.visitors);
  for (const where of ['/', '/book', '/what-we-keep', '/received']) {
    const a = await ask('GET', where, { headers: BROWSER });
    check(`${where} is counted, and its own rules allow that`, a.text.includes('src="/seen.js"') && a.headers['content-security-policy'].includes("script-src 'self'") && a.headers['content-security-policy'].includes("connect-src 'self'"));
  }

  // Google's tag: site/ads.js runs here in a browser made of nothing but what it looks at
  const ads = readFileSync('site/ads.js', 'utf8'), id = ads.match(/^const ID = '(.*?)';/m)?.[1];
  check('the ID from Google Ads is there or empty', id === '' || /^AW-\d{6,}$/.test(id), id);
  const tag = ({ search = '', cookie = '', webdriver = false, code = ads.replace(`ID = '${id}'`, "ID = 'AW-123456789'") }) => {
    const added = [], window = {};
    new Function('window', 'location', 'document', 'navigator', code.replace(/\bgtag\(/g, 'window.gtag('))(window, { search }, { cookie, createElement: () => ({}), head: { append: x => added.push(x) } }, { webdriver });
    return { src: added[0]?.src, told: (window.dataLayer ?? []).map(a => [...a]) };
  };
  for (const [who, how] of [['an ordinary visitor', {}], ['somebody with another label', { search: '?from=reddit' }], ['a browser of an agent', { search: '?gclid=x', webdriver: true }], ['somebody from an ad while the ID is missing', { search: '?gclid=x', code: ads.replace(`ID = '${id}'`, "ID = ''") }]]) {
    const t = tag(how);
    check(`no Google tag for ${who}`, !t.src && !t.told.length, t);
  }
  for (const [who, how] of [['from an ad', { search: '?gclid=x' }], ['from an ad on an iPhone', { search: '?a=b&wbraid=x' }], ['who came from an ad and opens the next page', { cookie: 'a=b; _gcl_aw=GCL.1.x' }]]) {
    const t = tag(how), rules = t.told.filter(a => a[0] === 'consent').map(a => a[2]);
    check(`Google's tag for somebody ${who}`, t.src === 'https://www.googletagmanager.com/gtag/js?id=AW-123456789' && t.told.findIndex(a => a[0] === 'config') > t.told.findLastIndex(a => a[0] === 'consent'), t.src);
    check('without personal ads anywhere, and without cookies in Europe and Quebec', rules.every(r => r.ad_personalization === 'denied' && r.analytics_storage === 'denied') && rules.some(r => r.region?.includes('DE') && r.region.includes('GB') && r.region.includes('CA-QC') && r.ad_storage === 'denied' && r.ad_user_data === 'denied'), rules);
  }
  for (const where of ['/', '/book', '/received']) {
    const a = await ask('GET', where, { headers: BROWSER });
    check(`${where} may load it`, a.text.includes('src="/ads.js"') && /script-src [^;]*https:\/\/www\.googletagmanager\.com/.test(a.headers['content-security-policy']) && /connect-src [^;]*https:\/\/www\.googleadservices\.com/.test(a.headers['content-security-policy']));
  }

  const visit = await ask('GET', '/desk', { headers: BROWSER });
  check('opening /desk leads to the desk', visit.status === 303 && visit.to === '/#desk');
  const old = await ask('GET', '/book-list/names', { headers: BROWSER });
  check('the address of the old list leads to the messages', old.status === 302 && old.to === '/desk/messages', old.to);
  for (const headers of [BROWSER, {}]) for (const where of ['/nowhere', '/desks']) {
    const a = await ask('GET', where, { headers });
    check(`${where} is still the 404 page`, a.status === 404 && a.text.includes('Nobody was standing here'), a.status);
  }
  for (const [where, words] of [['/privacy', 'Earfall privacy policy'], ['/what-we-keep', '<h1>What we keep</h1>']]) {
    const a = await ask('GET', where, { headers: BROWSER });
    check(`${where} opens`, a.status === 200 && a.text.includes(words), a.status);
  }
} catch (error) {
  bad++; console.log('BAD ', error.stack);
} finally {
  verifyServer.close();
  try { process.kill(-site.pid, 'SIGTERM'); } catch {}
  await sleep(500);
  rmSync(state, { recursive: true, force: true });
}
console.log(bad ? `\n${bad} went wrong` : '\nEverything works');
process.exit(bad ? 1 : 0);
