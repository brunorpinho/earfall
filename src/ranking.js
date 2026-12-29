// The ranking of the game. The app sends what happened in every solved puzzle, if the player has asked for it, and shows the lists.
// Nobody has a name of their own here: a player is one of the people of the game with a nickname from a list in the app ("Agnes of the Wet Boots"),
// and only the two numbers of that choice are kept. There is no text that a player writes, so there is nothing to moderate.
//
//   POST /rank/<what>   with JSON. The app sends it as plain text, so that no browser has to ask first whether it may (CORS).
//
// what begins with save- is the same progress on several devices: src/saves.js. `skey` is the secret for that.
// The others: join, send, board, puzzle, player, change, club-new, club-join, club-leave, club-remove, pair, link, drop, gone. See Ranking below.
// `id` is the public number of a player, `key` the secret that only their phones know. Here is only its SHA-256.

import { DurableObject } from 'cloudflare:workers';
import { PUZZLES } from './puzzles.js';
import { DEVICES_OF_ONE, Saves } from './saves.js';
import { Score } from './score.js';

export const FACES = ['Agnes', 'Borrik', 'Dagna', 'Eskil', 'Fennick', 'Grusk', 'Hild', 'Ilvane', 'Jory', 'Kettil', 'Lotte', 'Mossgut', 'Nestor', 'Odda', 'Pell', 'Quillon', 'Rurik', 'Sable', 'Tove', 'Umber', 'Vesper', 'Wystan', 'Xanthe', 'Yarrow', 'Zilla'];
export const WORDS = 48; // how many nicknames the app has in T.epithets
const CODE = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'.replace(/[LU]/g, ''); // nothing that looks like something else
const TOP = 50, CLUBS = 5, MEMBERS = 50, KEYS = DEVICES_OF_ONE; // rows of a list, clubs for one player, players in one club, phones and TVs of one player
const DAY = 86_400_000, WEEK = 7 * DAY, PAIR_FOR = 15 * 60_000;
const TEN = 10 * 60_000, GRACE = DAY; // how long a connection is remembered; how long after a week its last results may still come in
const JOINS = 40, CALLS_PER_MINUTE = 240, WRONG_FROM_HERE = 60; // for one connection, which may be a whole school
const WRONG_CODES = 10; // for one player
const LANGS = ['en', 'pt', 'es'], DEVICES = ['phone', 'tablet', 'tv', 'computer'], HANDS = ['touch', 'mouse', 'keys', 'pad'];
// What is kept about a solved puzzle, and how much of it is believed.
const KEEP = {
  ms: DAY, // time with the puzzle on the screen
  first: DAY, // until the first person was put down
  days: 5000, // from the first look to the solution
  opens: 9999, taps: 99999, // how often it was opened, and all taps in it
  puts: 9999, wrong: 9999, lifts: 9999, clash: 9999, // people put down, on a wrong square, taken away, and seen by somebody
  maybes: 9999, crosses: 9999, undos: 9999, restarts: 999,
  hints: 999, steps: 999, checks: 999, rewinds: 999, // the four kinds of help
  clues: 9999, misses: 9999, // the page with the clues, and looks for the lost thing in the wrong place
  lost: 1, part: 1, old: 1, // the lost thing is found; begun before the game could measure; solved before it could
};
const FIELDS = Object.keys(KEEP);
const STARS = Object.fromEntries(Object.values(PUZZLES).map(([number, stars]) => [number, stars]));
const weekOf = t => Math.floor((t + 3 * DAY) / WEEK); // weeks begin on Monday, 00:00 UTC
const weekEnds = w => (w + 1) * WEEK - 3 * DAY;
const counts = (week, now) => now < weekEnds(week) + GRACE; // whoever won a week has won it, so what comes much later is only for the list of all time
const slotOf = ms => Math.round(10 * Math.log2(Math.max(1, ms / 1000))); // times in steps of seven per cent
const whole = (v, max) => Math.min(max, Math.max(0, Math.round(Number(v)) || 0));
const pick = n => { const a = new Uint32Array(n); crypto.getRandomValues(a); return a; };
const code = n => [...pick(n)].map(v => CODE[v % CODE.length]).join('');
const clean = c => String(c ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12);
const no = error => ({ error });

export class Ranking extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS players (id INTEGER PRIMARY KEY, face INTEGER NOT NULL, word INTEGER NOT NULL, nth INTEGER NOT NULL, lang TEXT, device TEXT, version TEXT, joined INTEGER NOT NULL, seen INTEGER NOT NULL,
        points INTEGER NOT NULL DEFAULT 0, solved INTEGER NOT NULL DEFAULT 0, reached INTEGER NOT NULL DEFAULT 0);
      CREATE UNIQUE INDEX IF NOT EXISTS players_name ON players (face, word, nth);
      CREATE INDEX IF NOT EXISTS players_top ON players (points DESC, reached, id);
      CREATE TABLE IF NOT EXISTS keys (hash TEXT PRIMARY KEY, player INTEGER NOT NULL, used INTEGER NOT NULL) WITHOUT ROWID;
      CREATE INDEX IF NOT EXISTS keys_player ON keys (player);
      CREATE TABLE IF NOT EXISTS results (player INTEGER NOT NULL, puzzle INTEGER NOT NULL, at INTEGER NOT NULL, got INTEGER NOT NULL, week INTEGER NOT NULL, points INTEGER NOT NULL, hand TEXT, device TEXT, ${FIELDS.map(f => `${f} INTEGER NOT NULL DEFAULT 0`).join(', ')}, PRIMARY KEY (player, puzzle)) WITHOUT ROWID;
      CREATE INDEX IF NOT EXISTS results_time ON results (puzzle, ms) WHERE old = 0 AND part = 0 AND hints + steps + checks + rewinds = 0;
      CREATE TABLE IF NOT EXISTS weeks (week INTEGER NOT NULL, player INTEGER NOT NULL, points INTEGER NOT NULL, solved INTEGER NOT NULL, reached INTEGER NOT NULL, PRIMARY KEY (week, player)) WITHOUT ROWID;
      CREATE INDEX IF NOT EXISTS weeks_top ON weeks (week, points DESC, reached, player);
      CREATE TABLE IF NOT EXISTS tally (board INTEGER NOT NULL, slot INTEGER NOT NULL, n INTEGER NOT NULL, PRIMARY KEY (board, slot)) WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS times (puzzle INTEGER NOT NULL, slot INTEGER NOT NULL, n INTEGER NOT NULL, PRIMARY KEY (puzzle, slot)) WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS clubs (code TEXT PRIMARY KEY, word INTEGER NOT NULL, owner INTEGER NOT NULL, made INTEGER NOT NULL) WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS members (club TEXT NOT NULL, player INTEGER NOT NULL, joined INTEGER NOT NULL, PRIMARY KEY (club, player)) WITHOUT ROWID;
      CREATE INDEX IF NOT EXISTS members_player ON members (player);
      CREATE TABLE IF NOT EXISTS pairs (code TEXT PRIMARY KEY, player INTEGER NOT NULL, until INTEGER NOT NULL) WITHOUT ROWID;`);
    this.saves = new Saves(this);
    this.counts = new Map(); // what a connection has done lately. Only in memory, never stored.
    this.tops = new Map(); // the first rows of the big lists, for a few seconds
  }

  all(q, ...v) { return this.sql.exec(q, ...v).toArray(); }
  one(q, ...v) { return this.all(q, ...v)[0]; }

  // true if this connection has done this too often
  tooMany(what, connection, limit, during, count = true) {
    const now = Date.now(), k = `${what} ${connection}`;
    if (now - (this.swept ?? 0) > 30_000) { this.swept = now; for (const [key, c] of this.counts) if (c.until < now) this.counts.delete(key); }
    let c = this.counts.get(k);
    if (!c || c.until < now) this.counts.set(k, c = { n: 0, until: now + during });
    if (c.n >= limit) return true;
    if (count) c.n++;
    return false;
  }

  // The one way in. hash belongs to the key that came along; `fresh` is a new key and its hash, for whoever needs one.
  // shash belongs to the secret of a copy of the progress.
  call(what, a, hash, fresh, connection, shash) {
    if (this.tooMany('call', connection, CALLS_PER_MINUTE, 60_000)) return no('slow');
    const now = Date.now();
    if (what === 'join') return this.join(a, fresh, connection, now);
    if (what === 'link') return this.link(a, fresh, connection, now, shash, hash);
    if (what.startsWith('save-')) return this.saves.call(what, a, shash, fresh, connection, now);
    const known = hash ? this.one('SELECT player, used FROM keys WHERE hash = ?', hash) : null, me = known && known.player === a.id ? known.player : 0;
    if (a.key && !me) return no('unknown'); // the player was deleted, perhaps on another phone
    if (me && now - known.used > DAY) this.sql.exec('UPDATE keys SET used = ? WHERE hash = ?', now, hash);
    if (what === 'board') return this.board(me, a, now);
    if (what === 'puzzle') return this.puzzle(me, a);
    if (what === 'pair') return this.pair(me, hash, now, shash);
    if (!me) return no('unknown');
    switch (what) {
      case 'send': return this.send(me, a, now);
      case 'player': return this.player(me, a);
      case 'change': return this.change(me, a);
      case 'club-new': return this.clubNew(me, now);
      case 'club-join': return this.clubJoin(me, a, connection, now);
      case 'club-leave': return this.clubLeave(me, me, a);
      case 'club-remove': return this.clubLeave(me, whole(a.player, 1e15), a);
      case 'drop': this.sql.exec('DELETE FROM keys WHERE hash = ?', hash); return { dropped: true }; // this device stays somebody else
      case 'gone': return this.gone(me);
    }
    return no('what');
  }

  // ---- players ----

  name(p) { return { id: p.id, face: FACES[p.face], word: p.word, nth: p.nth }; }
  self(id) { return this.name(this.one('SELECT id, face, word, nth FROM players WHERE id = ?', id)); }

  choice(a) {
    const face = FACES.indexOf(a.face), word = Number.isInteger(a.word) && a.word >= 0 && a.word < WORDS ? a.word : -1;
    return face < 0 || word < 0 ? null : { face, word };
  }

  // the second Agnes of the Wet Boots is Agnes of the Wet Boots II
  nth({ face, word }) { return this.one('SELECT COALESCE(MAX(nth), 0) + 1 AS n FROM players WHERE face = ? AND word = ?', face, word).n; }

  join(a, fresh, connection, now) {
    const c = this.choice(a);
    if (!c) return no('name');
    if (this.tooMany('join', connection, JOINS, TEN)) return no('slow');
    let id; do { const [a, b] = pick(2); id = a * 1024 + b % 1024; } while (id < 1e6 || this.one('SELECT 1 FROM players WHERE id = ?', id)); // by chance, so that it says nothing about when somebody came
    this.sql.exec('INSERT INTO players (id, face, word, nth, lang, device, joined, seen) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', id, c.face, c.word, this.nth(c), LANGS.includes(a.lang) ? a.lang : null, DEVICES.includes(a.device) ? a.device : null, now, now);
    this.sql.exec('INSERT INTO keys (hash, player, used) VALUES (?, ?, ?)', fresh.hash, id, now);
    this.count(0, 0, 1);
    this.tops.clear();
    return { ...this.self(id), key: fresh.key };
  }

  change(me, a) {
    const c = this.choice(a), old = this.one('SELECT face, word FROM players WHERE id = ?', me);
    if (!c) return no('name');
    if (c.face !== old.face || c.word !== old.word) this.sql.exec('UPDATE players SET face = ?, word = ?, nth = ? WHERE id = ?', c.face, c.word, this.nth(c), me);
    this.tops.clear();
    return this.self(me);
  }

  // Another phone or a TV: one shows a code, the other one types it. The code brings along what the first one has: a player, a copy of the progress, or both.
  pair(me, hash, now, shash) {
    const save = this.saves.of(shash, now);
    if (shash && !save) return no('nosave');
    if (!me && !save) return no('unknown');
    const c = code(8), until = now + PAIR_FOR;
    if (me) {
      this.sql.exec('UPDATE keys SET used = ? WHERE hash = ?', now + 1, hash); // the one that asks is certainly in use, so it is not the one that has to make room
      this.sql.exec('DELETE FROM pairs WHERE until < ? OR player = ?', now, me);
      this.sql.exec('INSERT INTO pairs (code, player, until) VALUES (?, ?, ?)', c, me, until);
    }
    if (save) this.saves.pair(save, shash, c, until, now);
    return { code: c, until };
  }

  link(a, fresh, connection, now, shash, hash) {
    if (this.tooMany('code', connection, WRONG_FROM_HERE, TEN, false)) return no('slow');
    // `sync` says that the app knows about copies. One that does not would not know what to do with it
    const c = clean(a.code), p = this.one('SELECT player FROM pairs WHERE code = ? AND until > ?', c, now), save = a.sync ? this.saves.paired(c, now) : 0;
    if (!p && !save) { this.tooMany('code', connection, WRONG_FROM_HERE, TEN); return no('code'); }
    const out = { now };
    if (p) {
      this.sql.exec('DELETE FROM pairs WHERE code = ?', c);
      if (hash && this.one('SELECT player FROM keys WHERE hash = ?', hash)?.player === p.player) Object.assign(out, this.self(p.player), { key: a.key }); // this device has the player already, and keeps its key
      else {
        // a seventh device takes the place of the one that has not been used for the longest time
        this.sql.exec('DELETE FROM keys WHERE player = ? AND hash NOT IN (SELECT hash FROM keys WHERE player = ? ORDER BY used DESC LIMIT ?)', p.player, p.player, KEYS - 1);
        this.sql.exec('INSERT INTO keys (hash, player, used) VALUES (?, ?, ?)', fresh.hash, p.player, now);
        Object.assign(out, this.self(p.player), { key: fresh.key });
      }
    }
    if (save) out.save = this.saves.link(save, c, shash, fresh, now);
    return out;
  }

  gone(me) {
    const p = this.one('SELECT points FROM players WHERE id = ?', me);
    if (!p) return { gone: true };
    this.count(0, p.points, -1);
    for (const w of this.all('SELECT DISTINCT week FROM results WHERE player = ?', me)) {
      const r = this.one('SELECT points FROM weeks WHERE week = ? AND player = ?', w.week, me);
      if (r) this.count(w.week, r.points, -1);
      this.sql.exec('DELETE FROM weeks WHERE week = ? AND player = ?', w.week, me);
    }
    for (const r of this.all('SELECT puzzle, ms FROM results WHERE player = ? AND old = 0 AND part = 0', me)) this.sql.exec('UPDATE times SET n = n - 1 WHERE puzzle = ? AND slot = ?', r.puzzle, slotOf(r.ms));
    for (const m of this.all('SELECT club FROM members WHERE player = ?', me)) this.clubLeave(me, me, { club: m.club });
    for (const t of ['results', 'keys', 'pairs', 'members']) this.sql.exec(`DELETE FROM ${t} WHERE player = ?`, me);
    this.sql.exec('DELETE FROM players WHERE id = ?', me);
    this.tops.clear();
    return { gone: true };
  }

  // ---- points ----

  // How many players have how many points, in hundreds. With it nobody has to count the whole list to know their place.
  count(board, points, n) { this.sql.exec('INSERT INTO tally (board, slot, n) VALUES (?, ?, ?) ON CONFLICT (board, slot) DO UPDATE SET n = n + excluded.n', board, Math.floor(points / 100), n); }

  add(me, week, points, solved, now) {
    const p = this.one('SELECT points FROM players WHERE id = ?', me);
    this.count(0, p.points, -1); this.count(0, p.points + points, 1);
    this.sql.exec('UPDATE players SET points = points + ?, solved = solved + ?, reached = ? WHERE id = ?', points, solved, now, me);
    if (!week) return;
    const w = this.one('SELECT points FROM weeks WHERE week = ? AND player = ?', week, me);
    if (w) this.count(week, w.points, -1);
    this.count(week, (w?.points ?? 0) + points, 1);
    this.sql.exec('INSERT INTO weeks (week, player, points, solved, reached) VALUES (?, ?, ?, ?, ?) ON CONFLICT (week, player) DO UPDATE SET points = points + excluded.points, solved = solved + excluded.solved, reached = excluded.reached', week, me, points, solved, now);
  }

  // Solved puzzles. Only the first solution counts, whatever comes later. The one thing that can still be added is the lost thing.
  // An answer for every puzzle that needs no second try; the app keeps the others.
  send(me, a, now) {
    const runs = Array.isArray(a.runs) ? a.runs.slice(0, 200) : [], off = Number.isFinite(a.now) ? now - a.now : 0, done = {};
    const device = DEVICES.includes(a.device) ? a.device : null;
    for (const run of runs) {
      const puzzle = Object.hasOwn(PUZZLES, run?.id) && PUZZLES[run.id];
      if (!puzzle) continue;
      const [number, stars, people] = puzzle, r = Object.fromEntries(FIELDS.map(f => [f, whole(run[f], KEEP[f])]));
      const before = this.one('SELECT * FROM results WHERE player = ? AND puzzle = ?', me, number);
      if (before) {
        if (r.lost && !before.lost) {
          before.lost = 1;
          const more = Score.of(stars, before).all - before.points;
          this.sql.exec('UPDATE results SET lost = 1, misses = ?, points = points + ? WHERE player = ? AND puzzle = ?', r.misses, more, me, number);
          this.add(me, counts(before.week, now) ? before.week : 0, more, 0, now);
          before.points += more;
        }
        done[run.id] = { points: before.points, first: false };
        continue;
      }
      // Devices share their puzzles, and may still be two players. Every solution counts for one of them, the one that had it first (`by`), as long as that player exists.
      const by = whole(run.by, 1e15);
      if (by && by !== me && this.one('SELECT 1 FROM results WHERE player = ? AND puzzle = ?', by, number)) { done[run.id] = { points: 0, first: false, other: true }; continue; }
      // Nobody can do it like this, so the time and the rest of it are not believed. The puzzle itself still counts.
      // A puzzle that was begun before the game could measure had people on it already, so there it says nothing.
      if (!r.old && !r.part && (r.ms < people * 700 || r.puts < people || r.taps < r.puts)) Object.assign(r, { old: 1 });
      const at = Math.min(now, Math.max(Date.UTC(2026, 11, 1), whole(run.at, 1e14) + off || now)); // the clock of the phone may be wrong, but it knows how long ago it was
      const week = r.old || !counts(weekOf(at), now) ? 0 : weekOf(at), points = Score.of(stars, r).all;
      this.sql.exec(`INSERT INTO results (player, puzzle, at, got, week, points, hand, device, ${FIELDS.join(', ')}) VALUES (${Array(8 + FIELDS.length).fill('?').join(', ')})`, me, number, at, now, week, points, HANDS.includes(run.hand) ? run.hand : null, device, ...FIELDS.map(f => r[f]));
      if (!r.old && !r.part) this.sql.exec('INSERT INTO times (puzzle, slot, n) VALUES (?, ?, 1) ON CONFLICT (puzzle, slot) DO UPDATE SET n = n + 1', number, slotOf(r.ms));
      this.add(me, week, points, 1, now);
      done[run.id] = { points, first: true, ...(!r.old && !r.part && this.beaten(number, r.ms)) };
    }
    this.sql.exec('UPDATE players SET seen = ?, lang = COALESCE(?, lang), device = COALESCE(?, device), version = ? WHERE id = ?', now, LANGS.includes(a.lang) ? a.lang : null, device, String(a.version ?? '').slice(0, 20), me);
    return { done, week: this.place(me, weekOf(now)), all: this.place(me, 0) };
  }

  // how many of the others needed longer, in per cent
  beaten(puzzle, ms) {
    const s = slotOf(ms), t = this.one('SELECT SUM(n) AS n, SUM(CASE WHEN slot > ? THEN n ELSE 0 END) AS slower, SUM(CASE WHEN slot = ? THEN n ELSE 0 END) AS same FROM times WHERE puzzle = ?', s, s, puzzle);
    const others = (t?.n ?? 0) - 1;
    return others < 5 ? {} : { others, beaten: Math.round(100 * (t.slower + (t.same - 1) / 2) / others) };
  }

  // Where somebody stands: { place, of, points, solved }. week 0 is the list of all time.
  place(me, week) {
    const [table, key, where] = week ? ['weeks', 'player', 'week = ? AND '] : ['players', 'id', '? = 0 AND '];
    const p = this.one(`SELECT points, solved, reached FROM ${table} WHERE ${where}${key} = ?`, week, me), n = this.one('SELECT COALESCE(SUM(n), 0) AS n FROM tally WHERE board = ?', week).n;
    if (!p) return { place: 0, of: n, points: 0, solved: 0 };
    const slot = Math.floor(p.points / 100), above = this.one('SELECT COALESCE(SUM(n), 0) AS n FROM tally WHERE board = ? AND slot > ?', week, slot).n;
    const close = this.one(`SELECT COUNT(*) AS n FROM ${table} WHERE ${where}points < ? AND points >= ? AND (points > ? OR reached < ? OR reached = ? AND ${key} < ?)`, week, (slot + 1) * 100, p.points, p.points, p.reached, p.reached, me).n;
    return { place: above + close + 1, of: n, points: p.points, solved: p.solved };
  }

  // ---- lists ----

  rows(week, club) {
    const k = `${week} ${club}`, kept = this.tops.get(k);
    if (kept && kept.until > Date.now()) return kept.rows;
    const only = club ? `JOIN members m ON m.player = p.id AND m.club = ?` : '';
    // in a club everybody is on the list, also whoever has not solved anything this week
    const q = week ? (club ? `SELECT p.id, face, word, nth, COALESCE(w.points, 0) AS points, COALESCE(w.solved, 0) AS solved FROM players p ${only} LEFT JOIN weeks w ON w.week = ? AND w.player = p.id ORDER BY COALESCE(w.points, 0) DESC, w.reached, m.joined, p.id LIMIT ${TOP}`
      : `SELECT p.id, face, word, nth, w.points, w.solved FROM weeks w JOIN players p ON p.id = w.player WHERE w.week = ? ORDER BY w.points DESC, w.reached, w.player LIMIT ${TOP}`)
      : `SELECT p.id, face, word, nth, points, solved FROM players p ${only} ${club ? '' : 'WHERE points > 0'} ORDER BY points DESC, reached, ${club ? 'm.joined, ' : ''}p.id LIMIT ${TOP}`;
    const rows = this.all(q, ...(club ? [club] : []), ...(week ? [week] : [])).map(r => ({ ...this.name(r), points: r.points, solved: r.solved }));
    if (this.tops.size > 500) this.tops.clear();
    if (!club) this.tops.set(k, { rows, until: Date.now() + 10_000 });
    return rows;
  }

  board(me, a, now) {
    const week = a.span === 'week' ? weekOf(now) : 0;
    const clubs = me ? this.all('SELECT c.code, c.word, c.owner = ? AS mine, (SELECT COUNT(*) FROM members WHERE club = c.code) AS n FROM members m JOIN clubs c ON c.code = m.club WHERE m.player = ? ORDER BY m.joined', me, me).map(c => ({ ...c, mine: !!c.mine })) : [];
    const club = a.club ? clean(a.club) : '';
    if (club && !clubs.some(c => c.code === club)) return { ...no('club'), clubs };
    const rows = this.rows(week, club), out = { span: week ? 'week' : 'all', club, rows, clubs, ends: weekEnds(weekOf(now)) - now };
    if (week) out.last = this.last(week - 1, club); // who won last week
    if (!me) return { ...out, of: this.one('SELECT COALESCE(SUM(n), 0) AS n FROM tally WHERE board = ?', week).n };
    out.me = { ...this.self(me), ...this.place(me, week) };
    const own = rows[out.me.place - 1]; // whoever asks has just solved something, and the kept list does not know it yet
    if (!club && out.me.points && out.me.place <= TOP && (own?.id !== me || own.points !== out.me.points)) { this.tops.delete(`${week} `); out.rows = this.rows(week, ''); }
    if (club) { out.me.place = rows.findIndex(r => r.id === me) + 1; out.of = rows.length; out.honours = this.honours(week, club); } else out.of = out.me.of;
    return out;
  }

  // Who is best at what in a club, for whoever has solved three puzzles there. With many players and puzzles this reads a lot, so it is kept for a minute.
  honours(week, club) {
    const k = `honours ${week} ${club}`, kept = this.tops.get(k);
    if (kept && kept.until > Date.now()) return kept.rows;
    const by = new Map();
    for (const r of this.all(`SELECT r.player, r.puzzle, r.ms, r.part, r.wrong, r.hints + r.steps + r.checks + r.rewinds AS help, r.lost FROM members m JOIN results r ON r.player = m.player WHERE m.club = ? AND r.old = 0 ${week ? 'AND r.week = ?' : ''}`, club, ...(week ? [week] : []))) {
      const p = by.get(r.player) ?? { n: 0, timed: 0, pace: 0, sure: 0, alone: 0, lost: 0 };
      by.set(r.player, p);
      p.n++; p.sure += !r.wrong; p.alone += !r.help; p.lost += r.lost;
      if (!r.part) { p.timed++; p.pace += r.ms / 60000 / Score.par[STARS[r.puzzle]]; } // three minutes for one star are as good as eighteen for five
    }
    const best = (enough, of) => { let top = 0, who = null; for (const [id, p] of by) if (enough(p) && of(p) > top) { top = of(p); who = id; } return who; };
    const rows = by.size < 2 ? {} : { quick: best(p => p.timed > 2, p => p.timed / p.pace), sure: best(p => p.n > 2, p => p.sure && p.sure / p.n + p.n / 1e6), alone: best(p => p.n > 2, p => p.alone && p.alone / p.n + p.n / 1e6), lost: best(p => p.lost > 0, p => p.lost) };
    this.tops.set(k, { rows, until: Date.now() + 60_000 });
    return rows;
  }

  last(week, club) {
    const r = this.one(`SELECT p.id, face, word, nth, w.points, w.solved FROM weeks w JOIN players p ON p.id = w.player ${club ? 'JOIN members m ON m.player = p.id AND m.club = ?' : ''} WHERE w.week = ? ORDER BY w.points DESC, w.reached, w.player LIMIT 1`, ...(club ? [club] : []), week);
    return r ? { ...this.name(r), points: r.points, solved: r.solved } : null;
  }

  // the ten fastest without any help, and the time of whoever asks
  puzzle(me, a) {
    const p = Object.hasOwn(PUZZLES, a.puzzle) && PUZZLES[a.puzzle];
    if (!p) return no('puzzle');
    const rows = this.all('SELECT p.id, face, word, nth, r.ms, r.points FROM results r JOIN players p ON p.id = r.player WHERE r.puzzle = ? AND r.old = 0 AND r.part = 0 AND r.hints + r.steps + r.checks + r.rewinds = 0 ORDER BY r.ms LIMIT 10', p[0]).map(r => ({ ...this.name(r), ms: r.ms, points: r.points }));
    const mine = me && this.one('SELECT ms, points, old, part FROM results WHERE player = ? AND puzzle = ?', me, p[0]);
    return { rows, ...(mine && { mine: { points: mine.points, ...(!mine.old && !mine.part && { ms: mine.ms, ...this.beaten(p[0], mine.ms) }) } }) };
  }

  // one player, and how the two compare on the puzzles that both have solved
  player(me, a) {
    const id = whole(a.player, 1e15), p = this.one('SELECT id, face, word, nth, points, solved FROM players WHERE id = ?', id);
    if (!p) return no('player');
    const s = this.one(`SELECT COUNT(*) AS seen, COALESCE(SUM(hints + steps + checks + rewinds = 0), 0) AS alone, COALESCE(SUM(wrong = 0), 0) AS sure, COALESCE(SUM(part = 0), 0) AS timed, COALESCE(SUM(CASE WHEN part = 0 THEN ms END), 0) AS ms, COALESCE(SUM(taps), 0) AS taps FROM results WHERE player = ? AND old = 0`, id);
    const { lost, best } = this.one('SELECT COALESCE(SUM(lost), 0) AS lost, COALESCE(MAX(points), 0) AS best FROM results WHERE player = ?', id);
    const out = { ...this.name(p), points: p.points, solved: p.solved, ...s, lost, best, place: this.place(id, 0).place, of: this.place(id, 0).of, week: this.place(id, weekOf(Date.now())) };
    if (id !== me) out.duel = this.one(`SELECT COUNT(*) AS both, COALESCE(SUM(a.points > b.points), 0) AS mine, COALESCE(SUM(a.points < b.points), 0) AS theirs FROM results a JOIN results b ON b.puzzle = a.puzzle AND b.player = ? WHERE a.player = ?`, id, me);
    return out;
  }

  // ---- clubs: a list for friends. Whoever has the code is in. ----

  clubNew(me, now) {
    if (this.one('SELECT COUNT(*) AS n FROM members WHERE player = ?', me).n >= CLUBS) return no('clubs');
    let c; do c = code(6); while (this.one('SELECT 1 FROM clubs WHERE code = ?', c));
    this.sql.exec('INSERT INTO clubs (code, word, owner, made) VALUES (?, ?, ?, ?)', c, pick(1)[0] % WORDS, me, now);
    this.sql.exec('INSERT INTO members (club, player, joined) VALUES (?, ?, ?)', c, me, now);
    return { club: c };
  }

  clubJoin(me, a, connection, now) {
    if (this.tooMany('code', connection, WRONG_FROM_HERE, TEN, false) || this.tooMany('club', me, WRONG_CODES, TEN, false)) return no('slow');
    const c = clean(a.code);
    if (!this.one('SELECT 1 FROM clubs WHERE code = ?', c)) { this.tooMany('code', connection, WRONG_FROM_HERE, TEN); this.tooMany('club', me, WRONG_CODES, TEN); return no('code'); }
    if (this.one('SELECT 1 FROM members WHERE club = ? AND player = ?', c, me)) return { club: c };
    if (this.one('SELECT COUNT(*) AS n FROM members WHERE player = ?', me).n >= CLUBS) return no('clubs');
    if (this.one('SELECT COUNT(*) AS n FROM members WHERE club = ?', c).n >= MEMBERS) return no('full');
    this.sql.exec('INSERT INTO members (club, player, joined) VALUES (?, ?, ?)', c, me, now);
    return { club: c };
  }

  // Everybody can leave. Whoever began the club can also send somebody away; then the code changes, or they would simply come back.
  clubLeave(me, who, a) {
    const club = clean(a.club), c = this.one('SELECT owner FROM clubs WHERE code = ?', club);
    if (!c || !this.one('SELECT 1 FROM members WHERE club = ? AND player = ?', club, me)) return no('club');
    if (who !== me && c.owner !== me) return no('owner');
    this.sql.exec('DELETE FROM members WHERE club = ? AND player = ?', club, who);
    const next = this.one('SELECT player FROM members WHERE club = ? ORDER BY joined, player LIMIT 1', club);
    if (!next) this.sql.exec('DELETE FROM clubs WHERE code = ?', club);
    else if (c.owner === who) this.sql.exec('UPDATE clubs SET owner = ? WHERE code = ?', next.player, club);
    if (who === me) return { club: '' };
    let fresh; do fresh = code(6); while (this.one('SELECT 1 FROM clubs WHERE code = ?', fresh));
    this.sql.exec('UPDATE clubs SET code = ? WHERE code = ?', fresh, club);
    this.sql.exec('UPDATE members SET club = ? WHERE club = ?', fresh, club);
    return { club: fresh };
  }

  // ---- for the owner ----

  summary() {
    const week = weekOf(Date.now());
    return {
      players: this.one('SELECT COUNT(*) AS n FROM players').n, shared: this.one('SELECT COUNT(*) AS n FROM (SELECT save FROM save_keys GROUP BY save HAVING COUNT(*) > 1)').n, thisWeek: this.one('SELECT COUNT(*) AS n FROM weeks WHERE week = ?', week).n, clubs: this.one('SELECT COUNT(*) AS n FROM clubs').n,
      languages: this.all('SELECT lang, COUNT(*) AS n FROM players GROUP BY lang ORDER BY n DESC'), devices: this.all('SELECT device, COUNT(*) AS n FROM players GROUP BY device ORDER BY n DESC'),
      top: this.all(`SELECT id, face, word, nth, points, solved, joined, seen FROM players ORDER BY points DESC, reached LIMIT ${TOP}`).map(p => ({ ...this.name(p), points: p.points, solved: p.solved, joined: p.joined, seen: p.seen })),
      puzzles: this.all(`SELECT puzzle, COUNT(*) AS solved, SUM(old = 0) AS measured, ${['ms', 'first', 'days', 'opens', 'taps', 'puts', 'wrong', 'clash', 'maybes', 'crosses', 'undos', 'restarts', 'hints', 'steps', 'checks', 'rewinds', 'clues', 'misses'].map(f => `ROUND(AVG(CASE WHEN old = 0${/^(ms|first|days)$/.test(f) ? ' AND part = 0' : ''} THEN ${f} END), 1) AS ${f}`).join(', ')},
        ROUND(100.0 * SUM(old = 0 AND hints + steps + checks + rewinds = 0) / MAX(1, SUM(old = 0))) AS alone, ROUND(100.0 * SUM(lost) / COUNT(*)) AS lost FROM results GROUP BY puzzle ORDER BY puzzle`),
    };
  }
}

const hash = async text => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))].map(b => b.toString(16).padStart(2, '0')).join('');
const secret = () => [...crypto.getRandomValues(new Uint8Array(24))].map(b => b.toString(16).padStart(2, '0')).join('');
const STATUS = { unknown: 401, nosave: 401, owner: 403, slow: 429, broken: 500 };
const HEADERS = { 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }; // anybody may ask: a key is needed for everything that matters, and there are no cookies
const answer = (body, status = body.error ? STATUS[body.error] ?? 400 : 200) => Response.json(body, { status, headers: HEADERS });

export async function rank(request, url, env, connection) {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: { ...HEADERS, 'Access-Control-Allow-Methods': 'POST', 'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Max-Age': '86400' } });
  if (request.method !== 'POST') return answer(no('what'), 405);
  const what = url.pathname.slice('/rank/'.length), longest = what.startsWith('save-') ? 300_000 : 100_000;
  if (+(request.headers.get('Content-Length') ?? 0) > longest) return answer(no('long'), 413);
  try {
    const text = await request.text();
    if (text.length > longest) return answer(no('long'), 413);
    let a; try { a = JSON.parse(text); } catch { return answer(no('json')); }
    if (!a || typeof a !== 'object' || Array.isArray(a)) return answer(no('json'));
    let fresh = null;
    if (what === 'join' || what === 'link' || what === 'save-new') { const [key, skey] = [secret(), secret()]; fresh = { key, hash: await hash(key), skey, shash: await hash(skey) }; }
    const known = k => (typeof k === 'string' && k ? hash(k) : null);
    return answer(await env.RANKING.get(env.RANKING.idFromName('all')).call(what, a, await known(a.key), fresh, connection, await known(a.skey)));
  } catch (error) {
    console.error('the ranking failed', error);
    return answer(no('broken'));
  }
}
