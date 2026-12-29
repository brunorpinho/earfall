// The same progress on several devices. Whoever connects two devices has a copy of their progress here, under a secret that only those devices know.
// It has nothing to do with the ranking: whoever is only here is in no list. One code brings both along, though (see `pair` and `link` in ranking.js).
//
// The server never looks into a copy. The app puts two of them together (www/sync.js), and `rev` makes sure that no device writes over something it has not seen.
//
//   save-new { data }          begins a copy:           { skey, rev }
//   save-get { skey, rev }     what is new since rev:   { rev, devices, data? }
//   save-put { skey, rev, data }                        { rev, devices }, or { stale, rev, data } if another device was faster
//   save-gone { skey }         deletes it, for all devices
//
// A copy that only one device knows is of no use once its code has expired. The app deletes it then, and what is left over goes after a day.

const DAY = 86_400_000, UNUSED = 730 * DAY; // two years without any device, and it is deleted
const LONG = 250_000; // letters of one copy. All hundred puzzles with a mark on every square are 126,000.
const BEGUN = 15, TEN = 10 * 60_000; // new copies from one connection, which may be a whole school
const FULL = 4e9; // bytes. The ranking lives in the same place and must never run out of it because of copies (a Durable Object holds 10 GB)
export const DEVICES_OF_ONE = 6;
const no = error => ({ error });
const text = d => (d && typeof d === 'object' && !Array.isArray(d) ? JSON.stringify(d) : '');

export class Saves {
  constructor(home) {
    this.home = home;
    home.sql.exec(`
      CREATE TABLE IF NOT EXISTS saves (id INTEGER PRIMARY KEY AUTOINCREMENT, rev INTEGER NOT NULL, data TEXT NOT NULL, used INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS saves_used ON saves (used);
      CREATE TABLE IF NOT EXISTS save_keys (hash TEXT PRIMARY KEY, save INTEGER NOT NULL, used INTEGER NOT NULL) WITHOUT ROWID;
      CREATE INDEX IF NOT EXISTS save_keys_save ON save_keys (save);
      CREATE TABLE IF NOT EXISTS save_pairs (code TEXT PRIMARY KEY, save INTEGER NOT NULL, until INTEGER NOT NULL) WITHOUT ROWID;`);
  }

  // the number of the copy that this secret opens, or 0
  of(hash, now) {
    const k = hash && this.home.one('SELECT save, used FROM save_keys WHERE hash = ?', hash);
    if (!k) return 0;
    if (now - k.used > DAY) this.use(hash, k.save, now);
    return k.save;
  }
  use(hash, save, now) {
    this.home.sql.exec('UPDATE save_keys SET used = ? WHERE hash = ?', now, hash);
    this.home.sql.exec('UPDATE saves SET used = ? WHERE id = ?', now, save);
  }
  full() { return this.home.sql.databaseSize > FULL; }
  devices(save) { return this.home.one('SELECT COUNT(*) AS n FROM save_keys WHERE save = ?', save).n; }

  call(what, a, hash, fresh, connection, now) {
    if (what === 'save-new') return this.begin(a, fresh, connection, now);
    const save = this.of(hash, now);
    if (!save) return no('nosave'); // sharing was stopped, perhaps on another device
    if (what === 'save-gone') return this.gone(save);
    if (what !== 'save-get' && what !== 'save-put') return no('what');
    const s = this.home.one('SELECT rev, data FROM saves WHERE id = ?', save), devices = this.devices(save);
    if (what === 'save-get') return { rev: s.rev, devices, now, ...(a.rev !== s.rev && { data: JSON.parse(s.data) }) };
    if (a.rev !== s.rev) return { stale: true, rev: s.rev, devices, now, data: JSON.parse(s.data) };
    const data = text(a.data);
    if (!data || data.length > LONG) return no('long');
    if (data.length > s.data.length && this.full()) return no('slow');
    this.home.sql.exec('UPDATE saves SET rev = rev + 1, data = ?, used = ? WHERE id = ?', data, now, save);
    return { rev: s.rev + 1, devices, now };
  }

  begin(a, fresh, connection, now) {
    const data = text(a.data);
    if (!data || data.length > LONG) return no('long');
    if (this.full()) return no('slow');
    if (this.home.tooMany('save', connection, BEGUN, TEN)) return no('slow');
    for (const old of this.home.all('SELECT id FROM saves WHERE used < ? LIMIT 20', now - UNUSED)) this.gone(old.id);
    for (const alone of this.home.all('SELECT id FROM saves s WHERE used < ? AND (SELECT COUNT(*) FROM save_keys WHERE save = s.id) < 2 ORDER BY used LIMIT 20', now - DAY)) this.gone(alone.id);
    const { id } = this.home.one('INSERT INTO saves (rev, data, used) VALUES (1, ?, ?) RETURNING id', data, now);
    this.home.sql.exec('INSERT INTO save_keys (hash, save, used) VALUES (?, ?, ?)', fresh.shash, id, now);
    return { skey: fresh.skey, rev: 1, devices: 1, now };
  }

  gone(save) {
    for (const t of ['save_keys', 'save_pairs']) this.home.sql.exec(`DELETE FROM ${t} WHERE save = ?`, save);
    this.home.sql.exec('DELETE FROM saves WHERE id = ?', save);
    return { gone: true };
  }

  // the code that ranking.js has made opens this copy as well
  pair(save, hash, code, until, now) {
    this.use(hash, save, now + 1); // the one that asks is certainly in use, so it is not the one that has to make room
    this.home.sql.exec('DELETE FROM save_pairs WHERE until < ? OR save = ?', now, save);
    this.home.sql.exec('INSERT INTO save_pairs (code, save, until) VALUES (?, ?, ?)', code, save, until);
  }

  paired(code, now) { return this.home.one('SELECT save FROM save_pairs WHERE code = ? AND until > ?', code, now)?.save ?? 0; }

  // another device comes in. `before` is the secret of a copy that it had until now; without any device left that one is deleted
  link(save, code, before, fresh, now) {
    this.home.sql.exec('DELETE FROM save_pairs WHERE code = ?', code);
    const old = before && this.home.one('SELECT save FROM save_keys WHERE hash = ?', before);
    if (old) {
      this.home.sql.exec('DELETE FROM save_keys WHERE hash = ?', before);
      if (old.save !== save && !this.devices(old.save)) this.gone(old.save);
    }
    this.home.sql.exec('DELETE FROM save_keys WHERE save = ? AND hash NOT IN (SELECT hash FROM save_keys WHERE save = ? ORDER BY used DESC LIMIT ?)', save, save, DEVICES_OF_ONE - 1);
    this.home.sql.exec('INSERT INTO save_keys (hash, save, used) VALUES (?, ?, ?)', fresh.shash, save, now);
    const s = this.home.one('SELECT rev, data FROM saves WHERE id = ?', save);
    return { skey: fresh.skey, rev: s.rev, data: JSON.parse(s.data), devices: this.devices(save), same: old?.save === save };
  }
}
