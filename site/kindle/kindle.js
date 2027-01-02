/* Earfall on Kindle, a test with one puzzle. Old Kindles know no newer JavaScript than ES5, so there is none here. */
(function () {
  var P = {"cells":[{"l":"23.964%","t":"8.099%","n":"B1"},{"l":"41.982%","t":"8.099%","n":"C1"},{"l":"60%","t":"8.099%","n":"D1"},{"l":"78.018%","t":"8.099%","n":"E1"},{"l":"23.964%","t":"25.704%","n":"B2"},{"l":"41.982%","t":"25.704%","n":"C2"},{"l":"78.018%","t":"25.704%","n":"E2"},{"l":"5.946%","t":"43.31%","n":"A3"},{"l":"23.964%","t":"43.31%","n":"B3"},{"l":"60%","t":"43.31%","n":"D3"},{"l":"78.018%","t":"43.31%","n":"E3"},{"l":"5.946%","t":"60.915%","n":"A4"},{"l":"23.964%","t":"60.915%","n":"B4"},{"l":"41.982%","t":"60.915%","n":"C4"},{"l":"60%","t":"60.915%","n":"D4"},{"l":"78.018%","t":"60.915%","n":"E4"},{"l":"5.946%","t":"78.521%","n":"A5"},{"l":"23.964%","t":"78.521%","n":"B5"},{"l":"41.982%","t":"78.521%","n":"C5"},{"l":"78.018%","t":"78.521%","n":"E5"}],"sight":[[4,8,12],[2,3,5],[1,3],[1,2,6,10],[0,5,8,12],[1,4],[3,10],[8,11],[0,4,7,12],[10,14],[3,6,9],[7,12,13,14,15],[0,4,8,11,13,14,15],[11,12,14,15,18],[9,11,12,13,15],[11,12,13,14,19],[17,18],[16,18],[13,16,17],[15]],"sol":{"Agnes":12,"Fennick":7,"Jory":19,"Lotte":18},"why":{"Agnes":{},"Fennick":{"0":"From B1, Fennick could not see the harp.","1":"From C1, Fennick could not see the harp.","2":"From D1, Fennick could not see the harp.","3":"From E1, Fennick could not see the harp.","6":"From E2, Fennick could not see the harp.","8":"From B3, Fennick could not see the harp.","9":"From D3, Fennick could not see the harp.","10":"From E3, Fennick could not see the harp.","12":"From B4, Fennick could not see the harp.","13":"From C4, Fennick could not see the harp.","14":"From D4, Fennick could not see the harp.","15":"From E4, Fennick could not see the harp.","16":"From A5, Fennick could not see the harp.","17":"From B5, Fennick could not see the harp.","18":"From C5, Fennick could not see the harp.","19":"From E5, Fennick could not see the harp."},"Jory":{"0":"From B1, Jory could not see the beehive.","1":"From C1, Jory could not see the beehive.","2":"From D1, Jory could not see the beehive.","3":"From E1, Jory could not see the beehive.","4":"From B2, Jory could not see the beehive.","5":"From C2, Jory could not see the beehive.","6":"From E2, Jory could not see the beehive.","7":"From A3, Jory could not see the beehive.","8":"From B3, Jory could not see the beehive.","10":"From E3, Jory could not see the beehive.","11":"From A4, Jory could not see the beehive.","12":"From B4, Jory could not see the beehive.","13":"From C4, Jory could not see the beehive.","15":"From E4, Jory could not see the beehive."},"Lotte":{"0":"There is no picnic blanket at B1.","1":"There is no picnic blanket at C1.","2":"There is no picnic blanket at D1.","3":"There is no picnic blanket at E1.","4":"There is no picnic blanket at B2.","5":"There is no picnic blanket at C2.","6":"There is no picnic blanket at E2.","7":"There is no picnic blanket at A3.","8":"There is no picnic blanket at B3.","9":"There is no picnic blanket at D3.","10":"There is no picnic blanket at E3.","11":"There is no picnic blanket at A4.","12":"There is no picnic blanket at B4.","13":"There is no picnic blanket at C4.","14":"There is no picnic blanket at D4.","15":"There is no picnic blanket at E4.","16":"There is no picnic blanket at A5.","17":"There is no picnic blanket at B5.","19":"There is no picnic blanket at E5."}},"hints":["Lotte tells you what she was on. Find that spot on the map.","Lotte says she was on the picnic blanket, and the map only has one, at C5. That puts Lotte on C5.","Agnes heard Lotte at C5, so she was one square from C5 and out of Lotte's view, which leaves B4 and D4. From D4 the lantern at D2 is in view, and the number on it says nobody saw it. Agnes has to be at B4."],"steps":["Lotte is at C5. Her own clue leaves no other square.","Agnes heard Lotte, so Lotte has an alibi.","Lotte heard Agnes too, because Lotte's ears are just as good. Agnes has an alibi.","Agnes is at B4. Her own clue, a number on the map and Lotte's square leave no other square out of view of Lotte.","Fennick is at A3. His own clue and a number on the map leave no other square out of view of Agnes.","Jory is at E5. His own clue and a number on the map leave no other square out of view of Lotte and Agnes.","Agnes is bound to hear Fennick, so Fennick has an alibi. That leaves Jory."],"people":[{"n":"Agnes","c":"I heard Lotte buzzing."},{"n":"Fennick","c":"I could see the harp."},{"n":"Jory","c":"I could see the beehive."},{"n":"Lotte","c":"I was on the picnic blanket."}],"culprit":"Jory","answer":"Jory ate the pie."};
  var on = {}, past = [], who = null, tips = 0, ending = false, done = false, cells = [], men = {};
  function $(id) { return document.getElementById(id); }
  function tap(el, f) { el.onclick = function (e) { if (e && e.preventDefault) e.preventDefault(); f(); return false; }; }
  function low(n) { return n.toLowerCase(); }
  function wide() { return window.innerWidth || document.documentElement.clientWidth; }
  function high() { return window.innerHeight || document.documentElement.clientHeight; }

  /* The whole puzzle fits on one screen, because scrolling is slow on e-ink. */
  function fit() { document.body.style.fontSize = Math.max(11, Math.min(wide() / 30, high() / 39.5)).toFixed(2) + 'px'; }

  function say(html) { $('say').innerHTML = html; }
  function person(n) { var i; for (i = 0; i < P.people.length; i++) if (P.people[i].n === n) return P.people[i]; }
  function at(i) { var n; for (n in on) if (on[n] === i) return n; return null; }
  function copy() { var c = {}, n; for (n in on) c[n] = on[n]; return c; }
  function count() { var k = 0, n; for (n in on) k++; return k; }
  function wrong() { var k = 0, n; for (n in on) if (on[n] !== P.sol[n]) k++; return k; }

  /* Only what has changed is drawn again: every change flashes on e-ink. */
  function put(el, key, cls, html) { if (el._key === key) return; el._key = key; el.className = cls; if (el._html !== html) { el._html = html; el.innerHTML = html; } }
  function paint() {
    var seen = {}, n, i, k, p, h;
    for (n in on) for (k = 0; k < P.sight[on[n]].length; k++) seen[P.sight[on[n]][k]] = 1;
    for (i = 0; i < cells.length; i++) {
      p = at(i);
      h = p ? '<img src="/kindle/' + low(p) + '.png" alt=""><b>' + p + '</b>' : seen[i] && !done ? '<u></u>' : '';
      put(cells[i], h + (p && p === who ? '!' : ''), 'cell' + (p && p === who ? ' mine' : ''), h);
    }
    for (n in men) put(men[n], (n === who ? '!' : '') + (n in on ? on[n] : ''), 'man' + (n === who ? ' pick' : ''), '<img src="/kindle/' + low(n) + '.png" alt=""><span>' + n + '</span><i>' + (n in on ? P.cells[on[n]].n : '') + '</i>');
  }
  function clue(n) { say('<b>' + n + ':</b> \u201c' + person(n).c + '\u201d'); }

  function choose(n) {
    if (done) return;
    if (ending) {
      if (n !== P.culprit) { say('No. Somebody heard ' + n + ', so ' + n + ' has an alibi. <b>Who did nobody hear?</b>'); return; }
      done = true; who = n; paint();
      say('<b>' + P.answer + '</b> Nobody heard a thing. Except you.');
      $('tools').innerHTML = '<a class="btn wide" id="again" href="#again">Play again</a>';
      tap($('again'), function () { window.location.reload(); });
      return;
    }
    who = n; clue(n); paint();
  }
  function place(i) {
    var p = at(i);
    if (done || ending) return;
    if (p && p !== who) { choose(p); return; }
    if (!who) { say('First tap one of the four people below.'); return; }
    past.push(copy());
    if (p === who) { delete on[who]; clue(who); paint(); return; }
    on[who] = i;
    if (count() === P.people.length) { check(); paint(); return; }
    clue(who); paint();
  }
  function check() {
    var k = wrong(), n, odd = '';
    if (!k) { ending = true; who = null; say('<b>Everybody is in the right place.</b> Now tap the one whom nobody heard.'); return; }
    for (n in on) if (!odd && P.why[n][on[n]]) odd = ' ' + P.why[n][on[n]];
    say('<b>Not quite.</b> ' + (k === 1 ? 'One person is' : k + ' people are') + ' in the wrong square.' + odd);
  }

  function start() {
    var i, c, box = $('cells'), row = $('folk'), m;
    fit(); window.onresize = fit;
    for (i = 0; i < P.cells.length; i++) {
      c = document.createElement('a'); c.href = '#' + P.cells[i].n; c.className = 'cell'; c._key = ''; c._html = '';
      c.style.left = P.cells[i].l; c.style.top = P.cells[i].t; c.setAttribute('aria-label', P.cells[i].n);
      box.appendChild(c); cells.push(c);
      (function (k) { tap(cells[k], function () { place(k); }); }(i));
    }
    for (i = 0; i < P.people.length; i++) {
      m = document.createElement('a'); m.href = '#' + P.people[i].n; row.appendChild(m); men[P.people[i].n] = m;
      (function (n) { tap(men[n], function () { choose(n); }); }(P.people[i].n));
    }
    paint();
    say('Tap a person to read the clue, then tap a square. Stripes: in somebody\u2019s view, so nobody can be there.');
    tap($('start'), function () { $('intro').className = 'page off'; $('play').className = 'page'; window.scrollTo(0, 0); });
    tap($('rules'), function () { $('play').className = 'page off'; $('intro').className = 'page'; $('start').innerHTML = 'Back to the map'; window.scrollTo(0, 0); });
    tap($('clues'), function () { var h = [], k; for (k = 0; k < P.people.length; k++) h.push('<b>' + P.people[k].n + ':</b> ' + P.people[k].c); say(h.join('<br>')); });
    tap($('undo'), function () { if (ending) { ending = false; } if (past.length) { on = past.pop(); paint(); } if (who) clue(who); else say('Tap a person, then a square.'); });
    tap($('hint'), function () { var all = P.hints.concat(P.steps); if (ending) { say('Look for the one with nobody in the eight squares around.'); return; } say(all[Math.min(tips, all.length - 1)]); tips++; });
    $('info').innerHTML = 'For the test, please photograph this line: screen ' + wide() + ' x ' + high() + ', ' + (window.devicePixelRatio || 1) + 'x, ' + ('fetch' in window ? 'new' : 'old') + ' browser. ' + navigator.userAgent;
  }
  start();
}());
