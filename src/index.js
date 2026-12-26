// The book list: people leave an email on the home page and hear when the book is out.
// Everything else on earfallpuzzles.com is a plain file in site/ and never runs this code.
//
//   POST /book-list             join (the form on the home page)
//   GET  /book-list/names       the list, for the owner (needs LIST_PASSWORD)
//   GET  /book-list/names.csv   the same, as a file
//   POST /book-list/remove      take one address off (needs LIST_PASSWORD)

import { DurableObject } from 'cloudflare:workers';

const PER_MINUTE = 5; // sign-ups from one connection

export class BookList extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec('CREATE TABLE IF NOT EXISTS people (email TEXT PRIMARY KEY, joined TEXT NOT NULL, tester INTEGER NOT NULL)');
    this.recent = new Map(); // connection -> times. Only in memory, never stored.
  }

  join(email, tester, connection) {
    const now = Date.now();
    for (const [who, times] of this.recent) if (now - times.at(-1) > 60_000) this.recent.delete(who);
    const times = (this.recent.get(connection) ?? []).filter(t => now - t < 60_000);
    if (times.length >= PER_MINUTE) return false;
    this.recent.set(connection, [...times, now]);
    // Joining twice keeps the first date, and can add the offer to test but not take it away.
    this.sql.exec(
      'INSERT INTO people VALUES (?, ?, ?) ON CONFLICT (email) DO UPDATE SET tester = MAX(tester, excluded.tester)',
      email, new Date(now).toISOString(), tester ? 1 : 0);
    return true;
  }

  names() {
    return this.sql.exec('SELECT email, joined, tester FROM people ORDER BY joined DESC').toArray();
  }

  remove(email) {
    this.sql.exec('DELETE FROM people WHERE email = ?', email);
  }
}

// Starts with a letter, a digit or _, so that no address can act as a formula in a spreadsheet.
const EMAIL = /^[a-z0-9_][a-z0-9._%+'&~-]*@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/;
const tidy = value => String(value ?? '').trim().toLowerCase();
const safe = text => text.replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);

const HEADERS = {
  'Content-Type': 'text/html; charset=utf-8',
  'Cache-Control': 'no-store',
  'X-Robots-Tag': 'noindex',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Content-Security-Policy': "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
};

const page = (status, title, body, more = {}) => new Response(`<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title} | Earfall</title><link rel="icon" type="image/png" href="/favicon.png">
<style>body{font:18px/1.55 Georgia,serif;color:#2a2338;background:#fffdf6;max-width:34em;margin:0 auto;padding:64px 20px;text-align:center}a{color:inherit}table{width:100%;border-collapse:collapse;text-align:left;font-size:16px}td,th{padding:8px 6px;border-top:1px solid #0002;white-space:nowrap}td:first-child{white-space:normal;overflow-wrap:anywhere}td:last-child{padding-right:0;text-align:right}button{font:inherit;padding:6px 10px;cursor:pointer}</style></head><body>
<h1>${title}</h1>${body}
</body></html>`, { status, headers: { ...HEADERS, ...more } });

const go = where => new Response(null, { status: 303, headers: { Location: where, 'Cache-Control': 'no-store' } });

async function join(request, list) {
  const form = await request.formData().catch(() => new FormData());
  if (form.get('nickname')) return go('/on-the-list'); // people never see this field, so only robots fill it in
  const email = tidy(form.get('email'));
  if (email.length > 254 || !EMAIL.test(email)) {
    return page(400, 'We did not catch that', '<p>It does not look like an email address, so nothing was saved. <a href="/#book">Go back and try again</a>.</p>');
  }
  const connection = request.headers.get('CF-Connecting-IP') ?? 'unknown';
  if (!await list.join(email, form.has('tester'), connection)) {
    return page(429, 'One at a time, please', '<p>Too many people signed up from your connection at once, so this one was not saved. <a href="/#book">Try again in a minute</a>.</p>');
  }
  return go('/on-the-list');
}

// The browser asks for a name and a password. The name can be anything.
async function isOwner(request, env) {
  const [kind, value] = (request.headers.get('Authorization') ?? '').split(' ');
  if (!env.LIST_PASSWORD || kind !== 'Basic' || !value) return false;
  let given;
  try { given = atob(value).replace(/^[^:]*:/, ''); } catch { return false; }
  const hash = text => crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return crypto.subtle.timingSafeEqual(await hash(given), await hash(env.LIST_PASSWORD));
}

async function owner(request, url, list) {
  if (request.method === 'POST' && url.pathname === '/book-list/remove') {
    if (request.headers.get('Origin') !== url.origin) return page(403, 'Not from here', '<p>Use the button on the list itself.</p>');
    await list.remove(tidy((await request.formData()).get('email')));
    return go('/book-list/names');
  }
  const people = await list.names();
  if (url.pathname === '/book-list/names.csv') {
    const rows = people.map(p => `${p.email},${p.joined},${p.tester ? 'yes' : 'no'}\r\n`);
    return new Response(['email,joined,tester\r\n', ...rows].join(''), { headers: { ...HEADERS, 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="book-list.csv"' } });
  }
  if (url.pathname !== '/book-list/names') return page(404, 'Nobody was standing here', '<p><a href="/book-list/names">The list is here</a>.</p>');
  const rows = people.map(p => `<tr><td>${safe(p.email)}</td><td>${p.joined.slice(0, 10)}</td><td>${p.tester ? 'yes' : ''}</td><td><form method="post" action="/book-list/remove"><input type="hidden" name="email" value="${safe(p.email)}"><button>Remove</button></form></td></tr>`);
  const testers = people.filter(p => p.tester).length;
  return page(200, 'The book list', `<p>${people.length} waiting for the book. ${testers} offered to test the game.</p>
${people.length ? `<p><a href="/book-list/names.csv">Download the list</a></p><table><tr><th>Email</th><th>Joined</th><th>Tester</th><th></th></tr>${rows.join('')}</table>` : ''}`);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (!/^\/book-list(\/|$)/.test(url.pathname)) return env.ASSETS.fetch(request);
    const list = env.BOOK_LIST.get(env.BOOK_LIST.idFromName('book'));
    if (url.pathname === '/book-list') {
      if (request.method !== 'POST') return go('/#book');
      try {
        return await join(request, list);
      } catch (error) {
        console.error('joining failed', error);
        return page(500, 'Something went wrong', '<p>Your email was not saved. <a href="/#book">Please try again</a>, or write to <a href="mailto:hello@earfallpuzzles.com">hello@earfallpuzzles.com</a>.</p>');
      }
    }
    if (!await isOwner(request, env)) return page(401, 'Private', '<p>This page is only for whoever keeps the list.</p>', { 'WWW-Authenticate': 'Basic realm="The book list", charset="UTF-8"' });
    return owner(request, url, list);
  },
};
