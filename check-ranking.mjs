// Runs a copy of the site on this computer and plays against its ranking: node check-ranking.mjs
// It never touches the real players.
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PUZZLES } from './src/puzzles.js';
import { Score } from './src/score.js';

const PORT = 9100 + Math.floor(Math.random() * 800), PASSWORD = 'only-for-this-check', state = mkdtempSync(path.join(tmpdir(), 'rank-'));
const site = spawn('npx', ['--yes', 'wrangler@4.86.0', 'dev', '--port', PORT, '--inspector-port', PORT + 1000, '--persist-to', state, '--var', `LIST_PASSWORD:${PASSWORD}`, '--show-interactive-dev-session=false'], { detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
let log = '', gone = false; site.on('exit', () => { gone = true; }); for (const s of [site.stdout, site.stderr]) s.on('data', d => { log += d; });
const HERE = `http://127.0.0.1:${PORT}`, sleep = ms => new Promise(ok => setTimeout(ok, ms)), DAY = 86_400_000, ids = Object.keys(PUZZLES);
let bad = 0, from = 0;
const check = (what, good, seen = '') => { if (!good) bad++; console.log(good ? 'ok  ' : 'BAD ', what, good ? '' : JSON.stringify(seen)); };
const ask = async (what, body, ip = `198.51.${++from >> 8}.${from & 255}`) => { const r = await fetch(`${HERE}/rank/${what}`, { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body), headers: { 'Content-Type': 'text/plain', 'CF-Connecting-IP': ip } }); return { status: r.status, headers: r.headers, ...await r.json() }; };
const join = async (face = 'Agnes', word = 0) => { const p = await ask('join', { face, word, lang: 'pt', device: 'phone' }); return { ...p, who: { id: p.id, key: p.key } }; };
// a puzzle solved without help, without a mistake, in a minute
const run = (n, more = {}) => ({ id: ids[n - 1], at: Date.now() - 1000, ms: 60_000, first: 9000, opens: 1, taps: 20, puts: PUZZLES[ids[n - 1]][2], hand: 'touch', ...more });
const send = (p, runs, more) => ask('send', { ...p.who, now: Date.now(), runs, device: 'phone', lang: 'pt', version: 'check', ...more });
const board = (p, more) => ask('board', { ...p?.who, span: 'all', ...more });

try {
  // the same examples are in scripts/check.mjs of the app
  const examples = [[1, { ms: 60_000 }, 220], [3, { ms: 60_000, lost: 1 }, 680], [5, { ms: 36 * 60_000 }, 1000], [5, { ms: 60 * 60_000, hints: 2 }, 650], [2, { ms: 60_000, wrong: 3, steps: 2 }, 240], [4, { ms: 60_000, steps: 9, wrong: 1 }, 320], [4, { old: 1, lost: 1 }, 420], [2, { ms: 60_000, part: 1 }, 360]];
  for (const [stars, r, all] of examples) check(`points: ${stars} stars ${JSON.stringify(r)}`, Score.of(stars, r).all === all, Score.of(stars, r));
  check('all hundred puzzles are known', ids.length === 100 && Object.values(PUZZLES).every(([, s, n]) => s >= 1 && s <= 5 && n >= 4));

  for (let i = 0; ; i++) { if (await fetch(HERE).then(r => r.ok, () => false)) break; if (gone || i > 160) throw new Error(`the site did not start:\n${log}`); await sleep(250); }

  const a = await join(), b = await join(), c = await join('Zilla', 47);
  check('somebody joins', a.status === 200 && a.id > 0 && a.key.length === 48 && a.face === 'Agnes' && a.nth === 1, a);
  check('the second with the same name is the second', b.nth === 2 && c.nth === 1, b);
  check('every app may ask', a.headers.get('access-control-allow-origin') === '*');
  for (const body of [{ face: 'Bruno', word: 1 }, { face: 'Agnes', word: 48 }, { face: 'Agnes', word: -1 }, { face: 'Agnes', word: '1' }, {}]) check(`no such name: ${JSON.stringify(body)}`, (await ask('join', body)).error === 'name');
  for (const body of ['', '{', '[]', 'null', '7']) check(`not understood: ${JSON.stringify(body)}`, (await ask('board', body)).error === 'json');
  check('nonsense is refused', (await ask('dance', a.who)).error === 'what' && (await fetch(`${HERE}/rank/board`)).status === 405);
  check('a very long letter is refused', (await ask('send', 'x'.repeat(100_001))).error === 'long');
  check('nothing without a key', (await ask('send', { id: a.id, runs: [run(1)] })).error === 'unknown');
  check('nothing with the key of somebody else', (await ask('send', { id: a.id, key: b.key, runs: [run(1)] })).status === 401);

  const s1 = await send(a, [run(1), run(2, { hints: 1 }), { id: 'nonsense', ms: 5 }, null]);
  check('two puzzles are counted, and the unknown one is not', s1.done[ids[0]].points === 220 && Object.keys(s1.done).length === 2 && s1.all.points === s1.week.points && s1.all.solved === 2 && s1.all.place === 1, s1);
  const s2 = await send(a, [run(1, { ms: 5000 }), run(2)]);
  check('only the first solution counts', s2.all.points === s1.all.points && s2.done[ids[0]].first === false, s2);
  const s3 = await send(a, [run(1, { lost: 1 })]);
  check('the lost thing can still be added', s3.all.points === s1.all.points + 20 && s3.week.points === s1.week.points + 20 && s3.all.solved === 2, s3);
  check('but only once', (await send(a, [run(1, { lost: 1 })])).all.points === s3.all.points);
  const s4 = await send(b, [run(1, { ms: 900 }), run(2, { puts: 1 }), run(3, { taps: 1 })]);
  check('what nobody can do gets the plain points only', s4.done[ids[0]].points === 100 && s4.week.points === 0 && s4.all.solved === 3, s4);
  const s5 = await send(c, [run(1, { at: Date.now() - 7 * DAY }), run(2, { at: Date.now() - 7 * DAY, old: 1 })]);
  const monday = Date.now() - (Math.floor((Date.now() + 3 * DAY) / (7 * DAY)) * 7 * DAY - 3 * DAY) < DAY; // until Tuesday the last results of a week may still come in
  check('last week does not count for this week', s5.week.points === 0 && s5.all.points > 220, s5);
  const begun = await join('Pell', 9), half = await send(begun, [run(1, { part: 1, puts: 1, ms: 900 })]);
  check('begun with an old version: points for all but the speed, and for this week', half.done[ids[0]].points === 180 && half.week.points === 180, half);
  const wrongClock = await join('Odda', 3), s6 = await send(wrongClock, [run(1, { at: Date.now() - 400 * DAY })], { now: Date.now() - 400 * DAY });
  check('a phone with a wrong clock plays this week', s6.week.points === 220, s6);
  const odd = await send(wrongClock, [run(4, { ms: 'x', puts: 1e99, taps: -5, wrong: null, at: 'never', hand: '<b>' })]);
  check('odd values do no harm', odd.status === 200 && odd.done[ids[3]].points > 0, odd);

  const b1 = await board(a), all = b1.rows.map(r => r.points);
  check('the list goes down', b1.rows.length === 5 && all.every((v, i) => !i || v <= all[i - 1]) && b1.of === 5, b1);
  for (const p of [a, b, c, wrongClock]) { const x = await board(p); check(`the place of ${p.face} ${p.nth} is where the list has them`, x.rows[x.me.place - 1].id === p.id && x.me.points === x.rows[x.me.place - 1].points, x.me); }
  const w = await board(a, { span: 'week' });
  check('the list of this week', w.rows.length === 3 && w.rows[0].points >= w.rows[1].points && (monday ? w.last?.id === c.id : w.last === null) && w.ends > 0 && w.ends <= 7 * DAY, w);
  check('everybody may look at the list, without keys', (await board(null)).rows.length === 5 && !JSON.stringify(await board(null)).includes(a.key) && !(await board(null)).me);

  // places among many: the tally has to agree with the list
  const crowd = []; for (let i = 0; i < 30; i++) crowd.push(join(['Tove', 'Umber', 'Pell'][i % 3], i));
  const them = await Promise.all(crowd);
  await Promise.all(them.map((p, i) => send(p, Array.from({ length: 1 + i % 7 }, (_, k) => run(1 + (i * 3 + k) % 100, { ms: 60_000 * (1 + i % 9), wrong: i % 2, lost: i % 3 ? 0 : 1 })))));
  const full = await board(a); let off = 0;
  for (const p of them) { const x = await board(p), y = await board(p, { span: 'week' }); await sleep(0); if (x.rows.length === 35 && (x.rows[x.me.place - 1].id !== p.id || y.rows[y.me.place - 1].id !== p.id)) off++; }
  check('thirty more, and everybody stands where the list has them', full.of === 35 && !off, { of: full.of, off });

  const late = await join('Vesper', 30); await send(late, [run(80)]); const lb = await board(late);
  check('whoever has just solved something is on the list at once', lb.rows[lb.me.place - 1]?.id === late.id, lb.me); await ask('gone', late.who);

  const p1 = await ask('puzzle', { ...a.who, puzzle: ids[0] });
  check('the fastest at a puzzle', p1.rows.length > 2 && p1.rows.every((r, i) => !i || r.ms >= p1.rows[i - 1].ms) && !p1.rows.some(r => r.id === b.id) && p1.mine.ms === 60_000 && p1.mine.points === 240, p1);
  const fast = await join('Pell', 40), quick = await send(fast, [run(5, { ms: 20_000 })]);
  check('nobody is compared with only a few others', !('beaten' in quick.done[ids[4]]));
  const eight = await Promise.all(Array.from({ length: 8 }, () => join('Sable', 41))); for (const [i, p] of eight.entries()) await send(p, [run(60, { ms: 60_000 * (i + 2) })]);
  const first = await send(fast, [run(60, { ms: 60_000 })]);
  check('faster than all the others', first.done[ids[59]].others >= 8 && first.done[ids[59]].beaten === 100, first.done);
  for (const p of [fast, ...eight]) await ask('gone', p.who);
  check('an unknown puzzle', (await ask('puzzle', { puzzle: '__proto__' })).error === 'puzzle');
  const card = await ask('player', { ...b.who, player: a.id });
  check('the card of another player, and the duel', card.solved === 2 && card.alone === 1 && card.sure === 2 && card.lost === 1 && card.duel.both === 2 && card.duel.theirs === 2 && card.duel.mine === 0 && card.of === 35 && card.place > 0 && !('key' in card), card);
  check('nobody there', (await ask('player', { ...b.who, player: 999_999 })).error === 'player');

  // clubs
  const club = (await ask('club-new', a.who)).club;
  check('a club has a code', /^[A-Z2-9]{6}$/.test(club), club);
  check('a friend comes in, with small letters and a space', (await ask('club-join', { ...b.who, code: ` ${club.slice(0, 3).toLowerCase()} ${club.slice(3)}` })).club === club);
  check('twice is once', (await ask('club-join', { ...b.who, code: club })).club === club);
  const newcomer = await join('Yarrow', 9); await ask('club-join', { ...newcomer.who, code: club });
  const cb = await board(newcomer, { club, span: 'week' });
  check('the list of the club has everybody, also with nothing', cb.rows.length === 3 && cb.me.place === 3 && cb.rows[0].id === a.id && cb.clubs[0].n === 3 && !cb.clubs[0].mine, cb);
  const [q1, q2] = await Promise.all([join('Eskil', 11), join('Hild', 12)]), hc = (await ask('club-new', q1.who)).club; await ask('club-join', { ...q2.who, code: hc });
  await send(q1, [1, 2, 3].map(n => run(n, { ms: 30_000, wrong: 1, hints: 1 }))); await send(q2, [1, 2, 3].map(n => run(n, { ms: 300_000, lost: 1 })));
  const h = (await board(q1, { club: hc })).honours;
  check('the honours of a club', h.quick === q1.id && h.sure === q2.id && h.alone === q2.id && h.lost === q2.id, h);
  check('nobody is honoured alone', !Object.values(cb.honours).some(Boolean), cb.honours); for (const p of [q1, q2]) await ask('gone', p.who);
  check('nobody else sees it', (await board(c, { club })).error === 'club' && (await board(null, { club })).error === 'club');
  check('only who began it sends people away', (await ask('club-remove', { ...b.who, club, player: a.id })).error === 'owner');
  const club2 = (await ask('club-remove', { ...a.who, club, player: newcomer.id })).club;
  check('and then the code is another one', club2 !== club && (await ask('club-join', { ...newcomer.who, code: club })).error === 'code' && (await board(b, { club: club2 })).rows.length === 2);
  await ask('club-leave', { ...a.who, club: club2 });
  const heir = await board(b, { club: club2 });
  check('whoever began it leaves, and the next one takes over', heir.rows.length === 1 && heir.clubs[0].mine === true, heir);
  for (let i = 0; i < 5; i++) await ask('club-new', c.who);
  check('five clubs are enough', (await ask('club-new', c.who)).error === 'clubs' && (await ask('club-join', { ...c.who, code: club2 })).error === 'clubs');
  const guesses = []; for (let i = 0; i < 12; i++) guesses.push((await ask('club-join', { ...newcomer.who, code: `ABC${i}` }, '203.0.113.9')).error);
  check('nobody can try all codes', guesses[0] === 'code' && guesses.at(-1) === 'slow', guesses.join());
  check('and nobody else on the same connection has to wait for it', (await ask('club-join', { ...wrongClock.who, code: club2 }, '203.0.113.9')).club === club2);

  // two devices
  const pair = await ask('pair', a.who), tv = await ask('link', { code: pair.code.toLowerCase() });
  check('a second device is the same player', tv.id === a.id && tv.key !== a.key && (await board({ who: { id: tv.id, key: tv.key } })).me.points === s3.all.points && (await board(a)).me.points === s3.all.points, tv);
  check('the code works once', (await ask('link', { code: pair.code })).error === 'code');
  const more = []; for (let i = 0; i < 6; i++) more.push(await ask('link', { code: (await ask('pair', a.who)).code }));
  check('a seventh device takes the place of one that is not used, and never of the first', (await board(a)).me && (await board({ who: { id: more[5].id, key: more[5].key } })).me);

  // the same progress on two devices
  const data = { v: 1, done: [ids[0]] }, one = await ask('save-new', { data }), get = (s, rev = 0) => ask('save-get', { skey: s.skey, rev }), put = (s, rev, d) => ask('save-put', { skey: s.skey, rev, data: d });
  check('a copy of the progress begins', one.rev === 1 && one.skey?.length === 48 && !(await get(one, 1)).data && (await get(one)).data.done[0] === ids[0], one);
  check('without its secret there is nothing', (await get({ skey: 'x' })).error === 'nosave' && (await get({})).status === 401 && (await put({}, 1, data)).error === 'nosave' && (await ask('save-gone', {})).error === 'nosave' && (await ask('pair', {})).error === 'unknown');
  const only = await ask('link', { sync: 1, code: (await ask('pair', { skey: one.skey })).code });
  check('a code for the progress alone brings no player', only.save.data.done[0] === ids[0] && only.save.devices === 2 && !only.id && !only.key, only);
  const w1 = await put(one, 1, { v: 1, done: ids.slice(0, 2) }), w2 = await put(only.save, 1, { v: 1, done: [ids[5]] });
  check('nobody writes over what they have not seen', w1.rev === 2 && w2.stale && w2.rev === 2 && w2.data.done.length === 2 && (await put(only.save, 2, { v: 1, done: ids.slice(0, 3) })).rev === 3 && (await get(one, 2)).data.done.length === 3, w2);
  const race = await Promise.all(Array.from({ length: 10 }, (_, i) => put(one, 3, { v: 1, n: i })));
  check('of ten at the same moment one wins', race.filter(x => x.rev === 4 && !x.stale).length === 1 && race.filter(x => x.stale).length === 9, race);
  const both = await ask('link', { sync: 1, code: (await ask('pair', { ...a.who, skey: one.skey })).code });
  check('one code brings the player and the progress', both.id === a.id && both.key && both.save.devices === 3 && both.key !== both.save.skey, both);
  check('a secret of one is none of the other', (await get({ skey: both.key })).error === 'nosave' && (await board({ who: { id: a.id, key: both.save.skey } })).error === 'unknown');
  const other = await ask('save-new', { data }), moved = await ask('link', { sync: 1, code: (await ask('pair', { skey: one.skey })).code, skey: other.skey });
  check('whoever goes over to another copy leaves none behind', moved.save.devices === 4 && (await get(other)).error === 'nosave');
  const again = await ask('link', { sync: 1, code: (await ask('pair', { skey: moved.save.skey })).code, skey: moved.save.skey });
  check('a code typed on the same device harms nothing', again.save.devices === 4 && again.save.same && !moved.save.same && (await get(again.save)).rev === 4, again);
  const many = []; for (let i = 0; i < 6; i++) many.push((await ask('link', { sync: 1, code: (await ask('pair', { skey: one.skey })).code })).save);
  check('six devices, and the one that asks stays', (await get(one)).devices === 6 && (await get(many[5])).devices === 6);
  check('no nonsense, nothing endless', (await put(one, 4, 'x')).error === 'long' && (await put(one, 4, [1])).error === 'long' && (await put(one, 4, { x: 'y'.repeat(260_000) })).error === 'long' && (await put(one, 4, { x: 'y'.repeat(310_000) })).status === 413);
  check('stopped on one, gone for all', (await ask('save-gone', { skey: many[5].skey })).gone && (await get(one)).error === 'nosave' && (await board(a)).me);

  const old = await ask('save-new', { data });
  check('an app that knows nothing of copies gets none', (await ask('link', { code: (await ask('pair', { skey: old.skey })).code })).error === 'code' && (await get(old, 1)).devices === 1);
  const same = await ask('link', { sync: 1, ...a.who, code: (await ask('pair', a.who)).code });
  check('a device that has the player already keeps its key', same.key === a.who.key && same.id === a.id && !same.save, same);
  const stay = await ask('link', { sync: 1, ...b.who, code: (await ask('pair', a.who)).code });
  check('whoever stays somebody else gives the key back', stay.id === a.id && (await ask('drop', { id: a.id, key: stay.key })).dropped && (await board({ who: { id: a.id, key: stay.key } })).error === 'unknown' && (await board(a)).me && (await board(b)).me);
  const solo = await join('Odda', 3), twin = await join('Odda', 4), mine1 = (await send(solo, [run(50)])).done[ids[49]], second = await send(twin, [run(50, { by: solo.id })]);
  check('one solution counts for one player', mine1.points > 0 && second.done[ids[49]].other && second.all.points === 0, second);
  await ask('gone', solo.who); const third = await send(twin, [run(50, { by: solo.id })]);
  check('or for the next one, once the first has gone', third.done[ids[49]].first && third.all.points === mine1.points, third); await ask('gone', twin.who);

  const changed = await ask('change', { ...a.who, face: 'Hild', word: 5 });
  check('another name, the same points', changed.face === 'Hild' && changed.nth === 1 && (await board(a)).rows.some(r => r.face === 'Hild' && r.points === s3.all.points), changed);

  // the owner
  const desk = (where, more = {}) => fetch(HERE + where, { redirect: 'manual', ...more, headers: { Authorization: `Basic ${Buffer.from(`me:${PASSWORD}`).toString('base64')}` } });
  check('the numbers are not for everybody', (await fetch(`${HERE}/desk/ranking`)).status === 401 && (await fetch(`${HERE}/desk/ranking.json`)).status === 401);
  const sum = await (await desk('/desk/ranking.json')).json(), html = await (await desk('/desk/ranking')).text();
  check('the owner sees how people play', sum.players === 36 && sum.puzzles.length > 20 && sum.puzzles[0].ms > 0 && html.includes('36 players') && !html.includes('undefined') && !html.includes('NaN'), sum);
  await desk('/desk/player-remove', { method: 'POST', body: new URLSearchParams({ id: c.id }) });
  check('and deletes a cheat', (await board(c)).error === 'unknown' && (await board(a)).of === 35);

  check('somebody leaves for good, and nothing is left', (await ask('gone', a.who)).gone && (await board(a)).error === 'unknown' && (await board({ who: { id: tv.id, key: tv.key } })).error === 'unknown' && !(await board(null)).rows.some(r => r.id === a.id));
  for (const p of them) await ask('gone', p.who);
  for (const p of [b, wrongClock, newcomer, begun]) await ask('gone', p.who);
  const end = await (await desk('/desk/ranking.json')).json(), empty = await board(null);
  check('when all have gone the lists are empty', end.players === 0 && end.thisWeek === 0 && end.clubs === 0 && end.puzzles.length === 0 && empty.of === 0 && !empty.rows.length, end);

  const joins = []; for (let i = 0; i < 41; i++) joins.push((await ask('join', { face: 'Agnes', word: 1 }, '203.0.113.7')).status);
  check('one connection cannot bring a hundred players', joins[39] === 200 && joins[40] === 429, joins.join());
  const calls = await Promise.all(Array.from({ length: 250 }, () => ask('board', {}, '203.0.113.8')));
  check('or ask without end', calls.filter(x => x.status === 429).length === 10, calls.filter(x => x.status === 429).length);
} catch (error) {
  bad++; console.log('BAD ', error.stack, log.slice(-2000));
} finally {
  try { process.kill(-site.pid, 'SIGTERM'); } catch {}
  await sleep(500); rmSync(state, { recursive: true, force: true });
}
if (/the ranking failed/.test(log)) { bad++; console.log('BAD  the log has errors:\n', log.slice(-3000)); }
console.log(bad ? `\n${bad} went wrong` : '\nThe ranking works');
process.exit(bad ? 1 : 0);
