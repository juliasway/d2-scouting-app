/* Quick At-Bat: record one at-bat at a time from the stands; every saved at-bat syncs into the D2 Scouting App's backend. */
"use strict";
// Same Apps Script /exec URL as the D2 Scouting App. Every request still needs the private key, which is never in this file.
var SYNC_URL = "https://script.google.com/macros/s/AKfycbyom5XiCoRv9sqC5QO2adp7xRYR9swDqb0B1oEAE2xwpMhmFNZ8A0ecSlOnKod9MdQ/exec";
var K_Q = "d2-quick-atbat-v1", K_QSET = "d2-quick-atbat-settings-v1", K_ROSTER = "d2-quick-atbat-roster-v1";
// Read-only: the D2 Scouting App's own saved key, seed and state on this phone (same site), so no second setup is needed.
var K_MAIN_SET = "d2-scouting-settings-v1", K_MAIN_SEED = "d2-scouting-seed-v1", K_MAIN_STATE = "d2-scouting-app-v1";

function unwrap(t) { if (!t) return null; try { var o = JSON.parse(t); return o && o.v === 1 && "data" in o ? { at: o.savedAt || 0, d: o.data } : { at: 0, d: o }; } catch (e) { return null; } }
function rd(key) {
  var a = null, b = null;
  try { a = unwrap(localStorage.getItem(key)); } catch (e) {}
  try { b = unwrap(sessionStorage.getItem(key)); } catch (e) {}
  var w = a && b ? (b.at > a.at ? b : a) : (a || b);
  return w ? w.d : null;
}
function wr(key, data) {
  var w = JSON.stringify({ v: 1, savedAt: Date.now(), data: data }), ok = false;
  try { localStorage.setItem(key, w); ok = localStorage.getItem(key) === w; } catch (e) {}
  try { sessionStorage.setItem(key, w); } catch (e) {}
  return ok;
}
function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
function pad2(n) { return (n < 10 ? "0" : "") + n; }
function todayStr() { var d = new Date(); return d.getFullYear() + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate()); }
function clock(t) { var d = new Date(t), h = d.getHours(), m = d.getMinutes(); return ((h + 11) % 12 + 1) + ":" + pad2(m) + (h < 12 ? " AM" : " PM"); }
function niceDate(s) { var p = String(s || "").split("-"); if (p.length !== 3) return s; var M = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"]; return M[+p[1] - 1] + " " + (+p[2]) + ", " + p[0]; }
function clone(x) { return JSON.parse(JSON.stringify(x)); }
function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }

var Q = Object.assign({ dev: "", games: [], cur: "", bats: {}, added: [], tomb: [], sent: {}, rev: 0, okRev: 0, teamMem: {}, tlRemote: {} }, rd(K_Q) || {});
if (!Q.dev) Q.dev = "qab" + Math.random().toString(36).slice(2, 8) + Date.now().toString(36).slice(-4);
var QSET = Object.assign({ key: "", url: "", scout: null, lastOk: 0, lastErr: "", role: "" }, rd(K_QSET) || {});
var ROSTER = rd(K_ROSTER) || null;
var SAVED_OK = true;
function saveQ() { SAVED_OK = wr(K_Q, Q); }
function saveSet() { wr(K_QSET, QSET); }

function cfg() {
  var m = rd(K_MAIN_SET) || {};
  var scout = QSET.scout;
  if (scout === null || scout === undefined) { var ms = rd(K_MAIN_STATE); scout = ms && typeof ms.scout === "string" ? ms.scout : ""; }
  return { key: QSET.key || m.key || "", url: (QSET.url || m.url || SYNC_URL).trim(), scout: String(scout || "").trim(), fromMain: !QSET.key && !!m.key };
}
(function rosterFromMain() {
  if (ROSTER && ROSTER.players && ROSTER.players.length) return;
  var seed = rd(K_MAIN_SEED);
  if (seed && Array.isArray(seed.players) && seed.players.length) {
    ROSTER = { asOf: seed.asOf || "", at: 0, src: "main", players: buildRoster(seed.players, rd(K_MAIN_STATE), Q.added) };
  }
})();
function roster() {
  var list = ((ROSTER && ROSTER.players) || []).concat(Q.testOn ? testRoster() : []);
  var extra = (Q.added || []).filter(function (a) { return !list.some(function (p) { return p.n.toLowerCase() === a.n.toLowerCase(); }); });
  return extra.length ? list.concat(extra.map(function (a) { return { n: a.n, dn: a.n, t: a.t, pos: [], bats: "" }; })) : list;
}
function pl(n) { var r = roster(); for (var i = 0; i < r.length; i++) if (r[i].n === n) return r[i]; return null; }
function nameOf(n) { var p = pl(n); return p ? p.dn : (n || ""); }
function firstName(n) { return nameOf(n).split(/\s+/)[0]; }

// Setup link, same as the main app: #k=KEY&u=URL&s=ScoutName (read once, saved, removed from the address bar).
(function readHash() {
  var h = location.hash.replace(/^#/, ""); if (!h) return;
  var p = {}; h.split("&").forEach(function (part) { var i = part.indexOf("="); if (i > 0) p[decodeURIComponent(part.slice(0, i))] = decodeURIComponent(part.slice(i + 1)); });
  if (!p.k && !p.u && p.s === undefined) return;
  if (p.k) QSET.key = p.k.trim(); if (p.u) QSET.url = p.u.trim(); if (p.s !== undefined) QSET.scout = p.s.trim().slice(0, 40);
  saveSet();
  try { history.replaceState(null, "", location.pathname + location.search); } catch (e) { location.hash = ""; }
})();

// ---------- game helpers ----------
function curGame() { for (var i = 0; i < Q.games.length; i++) if (Q.games[i].id === Q.cur) return Q.games[i]; return null; }
function batSide(g) { return g.half === "B" ? "home" : "away"; }
function fldSide(g) { return g.half === "B" ? "away" : "home"; }
function teamName(g, side) { return side === "home" ? g.home : g.away; }
function upNext(g, side) {
  var lu = g.lineups[side] || []; if (!lu.length) return "";
  // v3 fix: until this side has saved an at-bat, the leadoff batter is whoever is #1 in the current order,
  // even if the order was changed after the game was created.
  if (!sideHasAbs(g, side)) return lu[0].n;
  return lu[(g.next[side] || 0) % lu.length].n;
}
// Keep the empty at-bat form on the current leadoff / up-next batter after the lineup changes.
function refreshFormBatter(g) {
  if (!g || UI.editId) return;
  var side = batSide(g);
  if (!sideHasAbs(g, side)) g.next[side] = 0;
  if (!UI.form || formEmpty(UI.form)) UI.form = newForm(g);
}
function newForm(g) { return { n: g ? upNext(g, batSide(g)) : "", bat: emptyBat(), auto: {}, defs: [], note: "" }; }
function formEmpty(f) { return !f || (!batHasContent(f.bat) && !f.defs.length && !f.note.trim()); }

var UI = { view: Q.cur && curGame() && !curGame().ended && !curGame().gone ? "ab" : "home", side: "", pick: "", q: "", form: null, editId: "", delAsk: "", msg: "", setup: null, drag: null, resetAsk: "" };
if (UI.view === "ab") UI.form = newForm(curGame());

// ---------- sync ----------
var syncing = false, retryT = null, retryMs = 10000, again = false, soonT = null;
function pendingCount() { var c = 0; Q.games.forEach(function (g) { if (g.test) return; g.abs.forEach(function (ab) { if ((ab.rev || 0) > Q.okRev) c++; }); }); if (!c && Q.rev > Q.okRev) c = 1; return c; }
function bump() { Q.rev = (Q.rev || 0) + 1; return Q.rev; }
function retry() { clearTimeout(retryT); retryT = setTimeout(syncNow, retryMs); retryMs = Math.min(retryMs * 2, 5 * 60 * 1000); }
function syncSoon(ms) { clearTimeout(soonT); soonT = setTimeout(syncNow, ms); }
function updateRoster(seed, state) {
  if (!seed || !Array.isArray(seed.players) || !seed.players.length) return;
  ROSTER = { asOf: seed.asOf || "", at: Date.now(), src: "server", players: buildRoster(seed.players, state, Q.added) };
  if (state && state.tl && typeof state.tl === "object") { Q.tlRemote = state.tl; saveQ(); }
  wr(K_ROSTER, ROSTER);
}
function post(body, cb) {
  var c = cfg(), ctrl = new AbortController(), t = setTimeout(function () { try { ctrl.abort(); } catch (e) {} }, 25000);
  fetch(c.url, { method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" }, body: JSON.stringify(body), redirect: "follow", cache: "no-store", signal: ctrl.signal })
    .then(function (r) { return r.json(); })
    .then(function (j) { clearTimeout(t); cb(null, j); })
    .catch(function (e) { clearTimeout(t); cb(navigator.onLine === false ? "offline" : (e && e.name === "AbortError" ? "timeout" : "network")); });
}
function syncNow() {
  var c = cfg();
  if (!c.key) { render(); return; }
  if (syncing) { again = true; return; }
  clearTimeout(retryT); clearTimeout(soonT);
  syncing = true; render();
  var rev = Q.rev, b = buildPackage(Q, c.scout);
  post({ k: c.key, action: "sync", pkg: b.pkg }, function (err, j) {
    if (err || !j || !j.ok) {
      QSET.lastErr = err || (j && j.error) || "no_response";
      if (QSET.lastErr !== "bad_key" && QSET.lastErr !== "scout_name_required") retry();
    } else {
      QSET.role = j.role || ""; QSET.lastErr = ""; QSET.lastOk = Date.now(); retryMs = 10000;
      var fz = afterSync(Q, b.ids, b.tomb, j.state);
      Q.okRev = Math.max(Q.okRev || 0, rev);
      updateRoster(j.seed, j.state);
      saveQ();
      if (fz) flash("An entry was edited in the D2 app, so it was left alone. New plays go into a new entry.");
    }
    syncing = false; saveSet(); render();
    if (again || (!QSET.lastErr && Q.rev > rev)) { again = false; syncSoon(300); }
  });
}
function pullRoster(manual) {
  var c = cfg(); if (!c.key) { if (manual) flash("Connect first (Settings)."); return; }
  post({ k: c.key, action: "pull", sc: c.scout }, function (err, j) {
    if (!err && j && j.ok) { updateRoster(j.seed, j.state); QSET.role = j.role || ""; saveSet(); if (manual) flash("Roster updated"); }
    else if (manual) flash("Could not reach the sync server (" + (err || (j && j.error) || "error") + ").");
    render();
  });
}
window.addEventListener("online", function () { if (pendingCount()) syncNow(); });
document.addEventListener("visibilitychange", function () { if (document.visibilityState === "visible" && pendingCount()) syncNow(); });

function syncPill() {
  var c = cfg(), n = pendingCount();
  if (!c.key) return '<button class="pill err" data-act="nav" data-v="settings">Not connected</button>';
  if (syncing) return '<button class="pill wait" data-act="syncnow">Syncing…</button>';
  if (QSET.lastErr === "bad_key") return '<button class="pill err" data-act="nav" data-v="settings">Key not accepted</button>';
  if (n) return '<button class="pill wait" data-act="syncnow" id="syncPill">' + n + " waiting" + (QSET.lastErr ? " · " + (QSET.lastErr === "offline" ? "offline" : "retrying") : "") + "</button>";
  return '<button class="pill ok" data-act="syncnow" id="syncPill">✓ Synced' + (QSET.lastOk ? " " + clock(QSET.lastOk) : "") + "</button>";
}

// ---------- rendering ----------
var toastT = null;
function flash(m) { UI.msg = m; clearTimeout(toastT); toastT = setTimeout(function () { UI.msg = ""; render(); }, 2600); render(); }
function chipRow(act, opts, cur, extra, cls) {
  return '<div class="chips">' + opts.map(function (o) {
    return '<button class="chip' + (cls ? " " + cls : "") + (cur === o[1] ? " on" : "") + (extra && extra.auto === o[1] ? " auto" : "") + '" data-act="' + act + '" data-v="' + esc(o[1]) + '"' + (extra && extra.i !== undefined ? ' data-i="' + extra.i + '"' : "") + ">" + esc(o[0]) + "</button>";
  }).join("") + "</div>";
}
function grp(label, inner) { return '<div class="grp"><div class="gl">' + label + "</div>" + inner + "</div>"; }

function viewHome() {
  var c = cfg(), h = "";
  // v3: header like the main D2 Scouting App's home header (same picture size), with the softball-player detective girl.
  h += '<div class="hero mini" id="qabHomeHead"><img src="qab-hero.jpg" alt="Retro detective girl in a softball cap and jersey, holding a glove and a softball"><div class="hero-txt"><h1>Quick At-Bat</h1><div class="ver">D2 Scouting · from the stands</div></div></div>';
  if (!c.key) h += '<div class="warnbox">Not connected yet. Open your D2 Scouting App setup link on this phone first, or paste your key in Settings.</div>';
  else if (c.fromMain) h += '<div class="note">Connected using the key saved in the D2 Scouting App on this phone.</div>';
  var n = roster().length;
  h += '<div class="card"><div class="h">Rosters</div><div class="row"><div style="flex:1">' + (n ? n + " players" + (ROSTER && ROSTER.at ? " · updated " + clock(ROSTER.at) : ROSTER && ROSTER.src === "main" ? " · from the D2 app on this phone" : "") : "Not loaded yet") + '</div><button class="tb" data-act="roster">Refresh</button></div></div>';
  var open = Q.games.filter(function (g) { return !g.ended && !g.gone; }), done = Q.games.filter(function (g) { return g.ended && !g.gone; });
  open.forEach(function (g) { h += gameCard(g, "Resume"); });
  h += '<button class="btn" data-act="nav" data-v="setup" style="margin:0 0 14px">＋ New game</button>';
  if (done.length) { h += '<div class="h">Finished games</div>'; done.slice(-6).reverse().forEach(function (g) { h += gameCard(g, "Open"); }); }
  h += testCard();
  h += '<div class="row" style="margin-top:14px"><button class="tb" data-act="tomain">Open D2 Scouting App</button><button class="tb" data-act="nav" data-v="settings">Settings</button></div>';
  return h;
}
function gameCard(g, label) {
  var live = g.abs.filter(function (a) { return !a.del; }), wait = g.test ? 0 : live.filter(function (a) { return (a.rev || 0) > Q.okRev; }).length;
  return '<div class="grow"><button class="ab' + (wait ? " wait" : "") + (g.test ? " test" : "") + '" data-act="open" data-v="' + g.id + '"><div class="t1">' + esc(g.away) + " at " + esc(g.home) + (g.test ? ' <span class="tag test">TEST</span>' : "") + '</div><div class="t2">' + niceDate(g.date) + (g.sess === "bp" ? " · Batting practice" : "") + " · " + live.length + " at-bat" + (live.length === 1 ? "" : "s") + " · " + (g.test ? "test only, not synced" : wait ? wait + " waiting to sync" : "all synced") + " · " + label + '</div></button><button class="x gdel" data-act="gdel" data-v="' + g.id + '" aria-label="Delete this game">🗑</button></div>' +
    (UI.gdelAsk === g.id ? confirmGameDelete(g) : "");
}
function confirmGameDelete(g) {
  var live = g.abs.filter(function (a) { return !a.del; }).length;
  return '<div class="warnbox">Delete the whole game ' + esc(g.away) + " at " + esc(g.home) + " (" + niceDate(g.date) + ", " + live + " at-bat" + (live === 1 ? "" : "s") + ")? " + (g.test ? "This is a TEST game; nothing was synced." : "Its entries are removed from the D2 Scouting App on the next sync.") + '<div class="row" style="margin-top:8px;flex-wrap:nowrap"><button class="btn warn" data-act="gdel" data-v="' + g.id + '" data-yes="1">Yes, delete game</button><button class="btn ghost" data-act="gdelcancel">Cancel</button></div></div>';
}
function testCard() {
  var h = '<div class="card testcard"><div class="h">Test teams (made-up players)</div>';
  if (!Q.testOn) {
    h += '<div class="sub">Load two fictional teams, SWAT Team (TEST) and Vixens (TEST), to try the app. They are kept apart from the real rosters, and test games never sync.</div><button class="btn ghost" data-act="testload" style="margin-top:8px">Load test teams</button>';
  } else {
    h += '<div class="sub">Loaded. Start a new game with <b>SWAT Team (TEST)</b> and <b>Vixens (TEST)</b>. Test games stay on this device only.</div>';
    testTeamNames().forEach(function (t) {
      h += '<div class="mini" style="margin-top:8px;font-weight:800">' + esc(t) + '</div><div class="mini">' + TEST_TEAMS[t].map(function (x) { return esc(x[0]) + " (" + x[1] + ", " + fmtAvg(parseFloat(x[2])) + ", bats " + x[3] + ")"; }).join(" · ") + "</div>";
    });
    h += '<div class="row" style="margin-top:10px;flex-wrap:nowrap"><button class="btn ghost" data-act="nav" data-v="setup">New test game</button>' +
      (UI.testClearAsk ? '<button class="btn warn" data-act="testclear" data-yes="1">Tap again to clear</button>' : '<button class="btn ghost" data-act="testclear">Clear test data</button>') + "</div>";
  }
  return h + "</div>";
}
function teamSelect(id, cur, teams) {
  var known = teams.indexOf(cur) >= 0 || !cur;
  return '<select id="' + id + '" data-chg="' + id + '" style="width:100%"><option value="">Pick a team</option>' + teams.map(function (t) { return '<option' + (t === cur ? " selected" : "") + ">" + esc(t) + "</option>"; }).join("") + '<option value="__other"' + (!known ? " selected" : "") + ">Other (type it)</option></select>" + (!known || UI.setup[id + "Other"] ? '<input type="text" data-in="' + id + 'Txt" placeholder="Team name" value="' + esc(known ? "" : cur) + '" style="margin-top:6px">' : "");
}
function viewSetup() {
  var s = UI.setup || (UI.setup = { date: todayStr(), away: "", home: "", sess: "" });
  var teams = teamsOf(roster()).filter(function (t) { return t !== "Subs" && t !== "Returning" && (Q.testOn || !isTestTeam(t)); });
  var h = '<div class="card"><div class="h">New game</div>';
  h += '<label class="fld">Date</label><input type="date" data-in="date" value="' + esc(s.date) + '">';
  h += '<label class="fld">Away (bats first)</label>' + teamSelect("away", s.away, teams);
  h += '<label class="fld">Home</label>' + teamSelect("home", s.home, teams);
  h += grp("Session", chipRow("sess", [["Game", ""], ["Batting practice", "bp"]], s.sess));
  h += "</div>";
  if (!roster().length) h += '<div class="note">No roster on this phone yet, so lineups will start empty. You can add players as they bat.</div>';
  h += '<button class="btn" data-act="start"' + (s.away && s.home && s.away !== s.home ? "" : " disabled") + ">Start game and set lineups</button>";
  return h;
}
function gameBar(g) {
  return (g.test ? '<div class="testbar">TEST GAME · made-up players · not synced to the D2 Scouting App</div>' : "") + '<div class="gamebar"><div class="who">' + esc(g.away) + " at " + esc(g.home) + "<br>Batting: <b>" + esc(teamName(g, batSide(g))) + '</b></div><div class="inn"><button class="tb" data-act="inn" data-v="-1" aria-label="Previous half inning">◀</button><span id="innLabel">' + (g.half === "B" ? "Bot " : "Top ") + g.inning + '</span><button class="tb" data-act="inn" data-v="1" aria-label="Next half inning">▶</button></div></div>' +
    '<div class="tabs"><button data-act="nav" data-v="ab" class="' + (UI.view === "ab" ? "on" : "") + '">At-bat</button><button data-act="nav" data-v="lineup" class="' + (UI.view === "lineup" ? "on" : "") + '">Lineups</button><button data-act="nav" data-v="log" class="' + (UI.view === "log" ? "on" : "") + '">Log (' + g.abs.filter(function (a) { return !a.del; }).length + ")</button></div>";
}
function fieldSvg() {
  return '<svg viewBox="0 0 100 90" preserveAspectRatio="none" aria-hidden="true"><path d="M50 84 L2 36 Q50 -14 98 36 Z" fill="var(--grass)" stroke="var(--line)" stroke-width=".6"/><path d="M50 84 L72 62 L50 40 L28 62 Z" fill="var(--dirt)" stroke="var(--line)" stroke-width=".6"/><path d="M50 84 L2 36 M50 84 L98 36" stroke="#fff" stroke-width=".7" opacity=".9"/></svg>';
}
var FIELD_AT = { LF: [14, 33], LCF: [34, 17], RCF: [66, 17], RF: [86, 33], SF: [50, 35], SS: [37, 51], "3B": [21, 64], "2B": [63, 51], "1B": [79, 64], P: [50, 70], C: [50, 91] };
function viewAb(g) {
  var f = UI.form || (UI.form = newForm(g)), bs = batSide(g), fs = fldSide(g), lu = g.lineups[bs] || [];
  var h = gameBar(g);
  if (UI.editId) { var e = g.abs.filter(function (a) { return a.id === UI.editId; })[0]; h += '<div class="note"><b>Editing</b> ' + esc(e ? halfLabel(e) : "") + ' at-bat. Every name stays editable: tap it to change.</div>'; }
  var idx = -1; lu.forEach(function (x, i) { if (x.n === f.n) idx = i; });
  var p = f.n ? pl(f.n) : null, prof = (g.prof || {})[f.n] || {}, bats = f.n && Q.bats[f.n] ? Q.bats[f.n].v : (p && p.bats) || "";
  // v3: once both Bats and Run speed are chosen, this section moves to the bottom of the at-bat screen.
  var profDone = !!(f.n && bats && prof.run);
  h += '<div class="abgrid' + (profDone ? " profbottom" : "") + '">';
  h += '<div class="card a-bat"><div class="h">Batter · ' + esc(teamName(g, bs)) + (idx >= 0 ? " · #" + (idx + 1) + " in order" : "") + '</div><div class="row"><button class="tb" data-act="batstep" data-v="-1" aria-label="Previous batter">◀</button><button class="namebtn" id="batterName" data-act="pick" data-v="batter" style="font-size:22px">' + (f.n ? esc(nameOf(f.n)) : "Tap to pick the batter") + '<small>tap to change</small></button><button class="tb" data-act="batstep" data-v="1" aria-label="Next batter">▶</button></div>';
  h += "</div>";
  var profHtml = !f.n ? "" : '<div class="card a-prof" id="profCard"><div class="h">Batter · ' + esc(nameOf(f.n)) + (profDone ? ' <span class="mini">· bats ' + esc(bats) + " · " + esc(qLabel(RUN_OPTS, prof.run).toLowerCase()) + " runner · tap to change</span>" : "") + '</div><div class="row" style="flex-wrap:nowrap"><div style="flex:0 0 128px">' + grp("Bats", chipRow("bats", BATS_OPTS, bats, null, "sm")) + '</div><div style="flex:1">' + grp("Run speed", chipRow("run", RUN_OPTS, prof.run || "", null, "sm")) + "</div></div></div>";
  if (!profDone) h += profHtml;
  h += '<div class="card a-off"><div class="h">Offense</div>';
  h += grp("Direction", chipRow("bat", DIR_OPTS.map(function (o) { return [o[0], "dir:" + o[1]]; }), "dir:" + f.bat.dir, { auto: f.auto.dir ? "dir:" + f.bat.dir : "" }));
  h += grp("Power", chipRow("bat", POWER_OPTS.map(function (o) { return [o[0], "power:" + o[1]]; }), "power:" + f.bat.power));
  h += grp("Type", chipRow("bat", TYPE_OPTS.map(function (o) { return [o[0], "kind:" + o[1]]; }), "kind:" + f.bat.kind));
  h += grp("Depth", chipRow("bat", DEPTH_OPTS.map(function (o) { return [o[0], "depth:" + o[1]]; }), "depth:" + f.bat.depth, { auto: f.auto.depth ? "depth:" + f.bat.depth : "" }));
  h += grp("Result", chipRow("bat", RESULT_OPTS.map(function (o) { return [o[0], "result:" + o[1]]; }), "result:" + f.bat.result));
  if (f.bat.result === "Hit") h += grp('Hit type <span class="mini">(optional)</span>', chipRow("bat", HIT_OPTS.map(function (o) { return [o[0], "hit2:" + o[1]]; }), "hit2:" + f.bat.hit2, null, "sm"));
  if (f.auto.dir || f.auto.depth) h += '<div class="mini" style="margin-top:6px">Outlined in gold = filled in from the first position you tapped. Tap to change.</div>';
  h += "</div>";
  var flu = g.lineups[fs] || [];
  h += '<div class="card a-def"><div class="h">Defense · ' + esc(teamName(g, fs)) + '</div><div class="sub">Tap the positions involved, in order (up to 3). The player set at that position fills in.</div><div class="field" id="field">' + fieldSvg();
  QPOS.forEach(function (pos) {
    var at = FIELD_AT[pos], ords = [];
    f.defs.forEach(function (d, i) { if (d.pos === pos) ords.push(i + 1); });
    var who = holderAt(flu, pos);
    h += '<button class="fp' + (ords.length ? " on" : "") + '" style="left:' + at[0] + "%;top:" + at[1] + '%" data-act="fpos" data-v="' + pos + '" id="fp-' + pos + '"><b>' + pos + "</b><i>" + (who ? esc(firstName(who)) : "—") + "</i>" + (ords.length ? '<span class="ord">' + ords.join(",") + "</span>" : "") + "</button>";
  });
  h += "</div>";
  f.defs.forEach(function (d, i) {
    var dp = (g.prof || {})[d.n] || {};
    h += '<div class="def" id="def' + i + '"><div class="defh"><span class="num">' + (i + 1) + '</span><select data-chg="dpos" data-i="' + i + '" aria-label="Position">' + QPOS.map(function (x) { return "<option" + (x === d.pos ? " selected" : "") + ">" + x + "</option>"; }).join("") + '</select><button class="namebtn" data-act="pick" data-v="def:' + i + '">' + (d.n ? esc(nameOf(d.n)) : "Nobody set at " + esc(d.pos) + " — pick") + "<small>" + (d.auto && d.n ? "from lineup · tap to edit" : "tap to edit") + '</small></button><button class="x" data-act="defdel" data-i="' + i + '" aria-label="Remove">✕</button></div>';
    h += '<div class="row" style="margin-top:8px"><button class="chip sm' + (d.bkup ? " on" : "") + '" style="flex:0 0 auto;padding:8px 14px" data-act="dset" data-i="' + i + '" data-v="bkup:1">Bkup</button></div>';
    h += grp("Glove", chipRow("dset", GLOVE_OPTS.map(function (o) { return [o[0], "glove:" + o[1]]; }), "glove:" + d.glove, { i: i }, "sm"));
    h += grp("Ball", chipRow("dset", BALL_OPTS.map(function (o) { return [o[0], "ball:" + o[1]]; }), "ball:" + d.ball, { i: i }, "sm"));
    h += '<div class="row" style="flex-wrap:nowrap;gap:10px"><div style="flex:2">' + grp("Play", chipRow("dset", PLAY_OPTS.map(function (o) { return [o[0], "play:" + o[1]]; }), "play:" + d.play, { i: i }, "sm")) + '</div><div style="flex:3">' + grp("Throw", chipRow("dset", THROW_OPTS.map(function (o) { return [o[0], "thr:" + o[1]]; }), "thr:" + d.thr, { i: i }, "sm")) + "</div></div>";
    if (i > 0) h += grp("Catch at the bag <span class=\"mini\">(optional)</span>", chipRow("dset", BAG_OPTS.map(function (o) { return [o[0], "bag:" + o[1]]; }), "bag:" + (d.bag || ""), { i: i }, "bag"));
    h += grp('Hustle <span class="mini">(this play · proposal)</span>', chipRow("dset", HUSTLE_OPTS.map(function (o) { return [o[0], "hus:" + o[1]]; }), "hus:" + (d.hus || ""), { i: i }, "sm"));
    if (d.n) h += grp('Arm strength <span class="mini">(general, for ' + esc(firstName(d.n)) + ")</span>", chipRow("arm", ARM_OPTS, dp.arm || "", { i: i }, "sm"));
    h += "</div>";
  });
  h += "</div>";
  h += '<div class="card a-note"><label class="fld" for="abNote" style="margin-top:0">Notes about the play (optional)</label><textarea id="abNote" data-in="note" placeholder="Anything worth remembering">' + esc(f.note) + "</textarea></div>";
  h += "</div>";
  if (profDone) h += profHtml;
  if (UI.editId) h += '<button class="btn ' + (UI.delAsk === UI.editId ? "warn" : "ghost") + '" data-act="del" data-v="' + UI.editId + '" style="margin:0 0 12px">' + (UI.delAsk === UI.editId ? "Tap again to delete this at-bat" : "Delete this at-bat") + "</button>";
  h += '<div class="savebar">' + (UI.editId ? '<button class="btn ghost" data-act="canceledit">Cancel</button><button class="btn" data-act="save" id="saveBtn">Save changes</button>' : '<button class="btn ghost" data-act="clear">Clear</button><button class="btn" data-act="save" id="saveBtn">Save at-bat</button>') + "</div>";
  return h;
}
function wide() { return window.innerWidth >= 760; }
function luList(g, side) {
  var lu = g.lineups[side] || [], h = "";
  var src = (g.luSrc || {})[side];
  h += '<div class="note" style="margin:0 0 8px">' + (src === "memory" ? "Batting order and positions from " + esc(teamName(g, side)) + "’s last game." : src === "avg" ? "First game for " + esc(teamName(g, side)) + ": batting order by AVG (Erica’s book), high to low. No AVG goes last." : "Set the order and positions.") + "</div>";
  var cnt = {}; lu.forEach(function (x) { if (x.pos) cnt[x.pos] = (cnt[x.pos] || 0) + 1; });
  var dup = Object.keys(cnt).filter(function (k) { return cnt[k] > 1; });
  if (dup.length) h += '<div class="warnbox">Two players are set at ' + dup.join(", ") + ". The defense tap will use the first one.</div>";
  var nxt = lu.length ? (g.next[side] || 0) % lu.length : -1;
  h += '<ul class="lu" data-side="' + side + '" id="lineup-' + side + '">';
  lu.forEach(function (x, i) {
    var p = pl(x.n), avg = p && p.avg != null ? fmtAvg(p.avg) : "";
    h += '<li data-row="' + i + '" class="' + (i === nxt ? "up" : "") + '"><button class="handle" data-drag="' + i + '" data-s="' + side + '" aria-label="Drag to reorder">≡</button><button class="ord2" data-act="luup" data-s="' + side + '" data-i="' + i + '">' + (i + 1) + '</button><button class="nm" data-act="pick" data-s="' + side + '" data-v="lu:' + i + '">' + esc(nameOf(x.n)) + (i === nxt ? ' <span class="tag up">up</span>' : "") + '<small class="avg">' + (avg ? "AVG " + avg : "no AVG") + '</small></button><select data-chg="lupos" data-s="' + side + '" data-i="' + i + '" aria-label="Position"><option value="">—</option>' + QPOS.map(function (q) { return "<option" + (q === x.pos ? " selected" : "") + ">" + q + "</option>"; }).join("") + '</select><button class="x" data-act="ludel" data-s="' + side + '" data-i="' + i + '" aria-label="Remove">✕</button></li>';
  });
  h += "</ul>";
  if (!lu.length) h += '<div class="note">No players yet for this team. Add them as they come up.</div>';
  h += '<button class="btn" data-act="pick" data-s="' + side + '" data-v="luadd" style="margin:8px 0">＋ Add batter</button>';
  h += UI.resetAsk === side ? '<button class="btn warn" data-act="lureset" data-s="' + side + '" data-v="yes">Tap again to re-sort by AVG</button>' : '<button class="btn ghost" data-act="lureset" data-s="' + side + '">Re-sort by AVG</button>';
  return h;
}
function viewLineup(g) {
  var h = gameBar(g);
  h += '<div class="sub" style="margin:0 0 8px">Drag ≡ to change the batting order. Tap a name to swap in a sub, tap the number to make her up next. Positions feed the defense taps. Each team’s next game starts from this lineup.</div>';
  if (wide()) {
    h += '<div class="lugrid">' + ["away", "home"].map(function (s2) { return '<div><div class="h">' + esc(teamName(g, s2)) + " · " + (batSide(g) === s2 ? "batting" : "fielding") + "</div>" + luList(g, s2) + "</div>"; }).join("") + "</div>";
    return h;
  }
  var side = UI.side || batSide(g);
  h += '<div class="tabs">' + ["away", "home"].map(function (s2) { return '<button data-act="luside" data-v="' + s2 + '" class="' + (side === s2 ? "on" : "") + '">' + esc(teamName(g, s2)) + ' <span class="mini" style="color:inherit">' + (batSide(g) === s2 ? "batting" : "fielding") + "</span></button>"; }).join("") + "</div>";
  return h + luList(g, side);
}
function viewLog(g) {
  var h = gameBar(g), list = g.abs.filter(function (a) { return !a.del; }).slice().reverse();
  var n = pendingCount();
  h += '<div class="card"><div class="row"><div style="flex:1"><b>' + (n ? n + " waiting to sync" : "Everything is synced") + "</b><div class=\"sub\">" + (QSET.lastOk ? "Last sync " + clock(QSET.lastOk) : "Not synced yet") + (QSET.lastErr ? " · " + esc(errText(QSET.lastErr)) : "") + '</div></div></div><div class="row" style="margin-top:10px;flex-wrap:nowrap"><button class="btn ghost" data-act="syncnow" id="syncNowBtn">Sync now</button><button class="btn" data-act="endgame" id="endBtn">' + (g.ended ? "Reopen game" : "End game") + "</button></div></div>";
  if (!list.length) h += '<div class="note">No at-bats yet.</div>';
  list.forEach(function (ab) {
    var wait = !g.test && (ab.rev || 0) > Q.okRev;
    var defs = (ab.defs || []).map(function (d) { return (d.pos || "?") + " " + (d.n ? firstName(d.n) : "?") + (defText(d) ? " (" + defText(d) + ")" : ""); }).join(" → ");
    h += '<div class="grow"><button class="ab' + (wait ? " wait" : "") + '" data-act="edit" data-v="' + ab.id + '"><div class="t1">' + halfLabel(ab) + " · " + esc(nameOf(ab.n) || "No batter") + ' <span class="tag ' + (wait ? "wait" : g.test ? "test" : "ok") + '">' + (g.test ? "TEST" : wait ? "waiting" : "✓ synced") + '</span></div><div class="t2">' + esc(batText(ab.bat) || "No offense marks") + (defs ? "<br>D: " + esc(defs) : "") + (ab.note ? "<br>“" + esc(ab.note) + "”" : "") + "</div></button>" +
      '<div class="acts"><button class="tb" data-act="edit" data-v="' + ab.id + '">Edit</button><button class="tb delbtn" data-act="del" data-v="' + ab.id + '">Delete</button></div></div>';
    if (UI.delAsk === ab.id) h += '<div class="warnbox">Delete this entry: ' + halfLabel(ab) + " · " + esc(nameOf(ab.n) || "No batter") + "? " + (g.test ? "" : "It is removed from the D2 Scouting App on the next sync.") + '<div class="row" style="margin-top:8px;flex-wrap:nowrap"><button class="btn warn" data-act="del" data-v="' + ab.id + '">Yes, delete entry</button><button class="btn ghost" data-act="delcancel">Cancel</button></div></div>';
  });
  h += '<div class="card" style="margin-top:14px"><div class="h">This game</div>' + (UI.gdelAsk === g.id ? confirmGameDelete(g) : '<button class="btn ghost delbtn" data-act="gdel" data-v="' + g.id + '">Delete this whole game</button>') + "</div>";
  return h;
}
function errText(e) { return e === "offline" ? "offline, will retry" : e === "timeout" ? "server slow, will retry" : e === "network" ? "no connection, will retry" : e === "bad_key" ? "key not accepted" : e === "scout_name_required" ? "scout name needed" : e + ", will retry"; }
function viewSettings() {
  var c = cfg();
  var h = '<div class="card"><div class="h">Sync</div><div class="sub">' + (c.key ? (c.fromMain ? "Using the key from the D2 Scouting App on this phone." : "Using the key saved here.") : "No key yet.") + (QSET.role ? " Role: " + esc(QSET.role) + "." : "") + "</div>";
  h += '<label class="fld">Key (leave blank to use the D2 app’s)</label><input type="password" data-in="setKey" autocomplete="off" value="' + esc(QSET.key) + '">';
  h += '<label class="fld">Scout name (blank = Julia)</label><input type="text" data-in="setScout" value="' + esc(QSET.scout == null ? "" : QSET.scout) + '">';
  h += '<label class="fld">Sync address (optional, built in)</label><input type="url" data-in="setUrl" value="' + esc(QSET.url) + '" placeholder="built in">';
  h += '<button class="btn" data-act="setsave" style="margin-top:12px">Save and sync</button></div>';
  h += '<div class="card"><div class="h">Safety copy</div><div class="sub">Every at-bat is kept on this phone even after it syncs.</div><button class="btn ghost" data-act="export" style="margin-top:8px">Download this phone’s at-bats (JSON)</button><div class="mini" style="margin-top:8px">Device ' + esc(Q.dev) + "</div></div>";
  return h;
}
function sheetHtml(g) {
  if (!UI.pick) return "";
  var pick = UI.pick, title = "Find a player", prefer = "";
  if (g) {
    if (pick === "batter") { title = "Batter"; prefer = teamName(g, batSide(g)); }
    else if (pick.indexOf("def:") === 0) { title = "Defender"; prefer = teamName(g, fldSide(g)); }
    else { var s = UI.side || batSide(g); title = pick === "luadd" ? "Add batter · " + teamName(g, s) : "Swap in · " + teamName(g, s); prefer = teamName(g, s); }
  }
  var h = '<div class="sheet" data-act="pickclose"><div class="in" data-stop="1"><div class="row"><div class="big" style="flex:1;font-size:20px">' + esc(title) + '</div><button class="tb" data-act="pickclose">Close</button></div>';
  h += '<input type="search" id="pickQ" data-in="pickQ" placeholder="Type a name" autocomplete="off" autocapitalize="words" value="' + esc(UI.q) + '" style="margin-top:10px"><div id="pickRes">' + pickResults(prefer) + "</div></div></div>";
  return h;
}
function pickResults(prefer) {
  var g = curGame(), h = "";
  var list = UI.q.trim() ? searchRoster(roster(), UI.q, prefer, 8) : roster().filter(function (p) { return p.t === prefer; }).slice(0, 14);
  if (!UI.q.trim() && list.length) h += '<div class="mini" style="margin-top:8px">' + esc(prefer) + " roster</div>";
  list.forEach(function (p) { h += '<button class="res' + (p.t === prefer ? " mine" : "") + '" data-act="pickres" data-v="' + esc(p.n) + '"><b>' + esc(p.dn) + "</b><span>" + esc(p.t) + (p.pos.length ? " · " + esc(p.pos.join("/")) : "") + "</span></button>"; });
  if (UI.q.trim().length >= 3 && !roster().some(function (p) { return p.dn.toLowerCase() === UI.q.trim().toLowerCase(); })) {
    h += '<button class="res" data-act="picknew"><b>＋ Add “' + esc(UI.q.trim()) + '” as a new player</b><span>' + esc(prefer || "No team") + " · syncs to the D2 app’s player list</span></button>";
  }
  return h;
}
function render() {
  var g = curGame(), title = "Quick At-Bat", back = "";
  var body = "";
  if (UI.view === "setup") { body = viewSetup(); back = "home"; title = "New game"; }
  else if (UI.view === "settings") { body = viewSettings(); back = "home"; title = "Settings"; }
  else if (g && UI.view === "ab") { body = viewAb(g); back = "home"; }
  else if (g && UI.view === "lineup") { body = viewLineup(g); back = "home"; }
  else if (g && UI.view === "log") { body = viewLog(g); back = "home"; }
  else { UI.view = "home"; body = viewHome(); }
  if (g && g.gone && UI.view !== "home" && UI.view !== "settings" && UI.view !== "setup") { UI.view = "home"; body = viewHome(); }
  var top = '<div class="topbar">' + (back ? '<button class="tb" data-act="nav" data-v="' + back + '" aria-label="Back">‹</button>' : "") + "<h1>" + esc(title) + "</h1>" + syncPill() + "</div>";
  var warn = SAVED_OK ? "" : '<div class="warnbox">This phone could not save. Free up storage before going on.</div>';
  var focusId = document.activeElement && document.activeElement.id, selS = null;
  if (focusId === "pickQ") selS = document.activeElement.selectionStart;
  document.getElementById("app").innerHTML = top + warn + body + sheetHtml(g) + (UI.msg ? '<div class="toast" role="status">' + esc(UI.msg) + "</div>" : "");
  if (UI.pick) { var q = document.getElementById("pickQ"); if (q) { q.focus(); try { if (selS != null) q.setSelectionRange(selS, selS); } catch (e) {} } }
}

// ---------- v3 helpers ----------
function f(x) { return x || {}; }
// Direction or Type changed: redo the ball prefill on defenders whose ball was prefilled (never one she picked herself).
function reprefillBalls(form) {
  (form.defs || []).forEach(function (d) {
    if (d.ball && d.ball !== d.ballAuto) return;
    var bp = ballPrefill(form.bat, d.pos);
    d.ball = bp; d.ballAuto = bp;
  });
}
// A good throw by SS, 3B or an outfielder marks that fielder's arm Strong (general trait, same as tapping Strong).
function markStrongArm(g, d) {
  if (!d || !d.n || !strongArmPos(d.pos)) return;
  g.prof = g.prof || {};
  var p = g.prof[d.n] || (g.prof[d.n] = {});
  if (p.arm === "strong") return;
  var was = p.arm ? qLabel(ARM_OPTS, p.arm) : "";
  p.arm = "strong"; p.u = Date.now(); bump(); saveQ(); if (!g.test) syncSoon(4000);
  flash(firstName(d.n) + " (" + d.pos + "): arm set to Strong" + (was ? ", was " + was : ""));
}
// After an entry is deleted, work out who is up next for each side from the entries still there.
function recomputeNext(g) {
  ["away", "home"].forEach(function (side) {
    var lu = g.lineups[side] || []; if (!lu.length) { g.next[side] = 0; return; }
    var last = null;
    (g.abs || []).forEach(function (ab) { if (!ab.del && ab.side === side) last = ab; });
    if (!last) { g.next[side] = 0; return; }
    var idx = -1; lu.forEach(function (x, i) { if (x.n === last.n) idx = i; });
    if (idx >= 0) g.next[side] = (idx + 1) % lu.length;
  });
}
// Delete a whole game. Real games: every observation Quick At-Bat sent for it becomes a tombstone on the next sync.
function deleteGame(gd) {
  var wasCur = Q.cur === gd.id;
  if (gd.test) Q.games = Q.games.filter(function (x) { return x.id !== gd.id; });
  else { gd.gone = Date.now(); gd.abs.forEach(function (ab) { ab.del = true; ab.rev = bump(); }); bump(); }
  if (wasCur) { Q.cur = ""; UI.view = "home"; UI.form = null; UI.editId = ""; }
  UI.gdelAsk = ""; saveQ();
  flash("Game deleted" + (gd.test ? "" : ". Syncing…"));
  if (!gd.test) syncNow();
}
function clearTestData() {
  var names = {};
  testRoster().forEach(function (p) { names[p.n] = 1; });
  Q.games = Q.games.filter(function (g) { return !g.test; });
  if (Q.cur && !curGame()) Q.cur = "";
  Object.keys(Q.bats || {}).forEach(function (n) { if (names[n] || Q.bats[n].test) delete Q.bats[n]; });
  Object.keys(Q.teamMem || {}).forEach(function (t) { if (isTestTeam(t)) delete Q.teamMem[t]; });
  Q.testOn = false; UI.testClearAsk = ""; saveQ();
  UI.view = "home"; UI.form = null;
  flash("Test teams and test games cleared");
}

// ---------- actions ----------
function startGame() {
  var s = UI.setup, r = roster();
  var g = { id: uid(), date: s.date || todayStr(), home: s.home, away: s.away, sess: s.sess, half: "T", inning: 1, created: Date.now(), ended: 0,
    lineups: { home: [], away: [] }, luSrc: {}, next: { home: 0, away: 0 }, abs: [], prof: {}, gen: {}, genAt: {} };
  ["home", "away"].forEach(function (side) {
    var team = teamName(g, side), mem = newerMem((Q.teamMem || {})[team], (Q.tlRemote || {})[team]);
    if (mem && mem.o && mem.o.length) { g.lineups[side] = lineupFromMemory(r, team, mem); g.luSrc[side] = "memory"; }
    else { g.lineups[side] = prefillLineup(r, team); g.luSrc[side] = "avg"; }
  });
  g.test = isTestGame(g);
  Q.games.push(g); Q.cur = g.id;
  rememberLineup(g, "home"); rememberLineup(g, "away");
  saveQ();
  UI.setup = null; UI.view = "lineup"; UI.side = fldSide(g); UI.form = newForm(g);
  flash("Lineups are ready. Adjust anything, then go to At-bat.");
}
// Remember this team's current order + positions for its next game (on this device, and synced as tl when the server is v16).
function rememberLineup(g, side) {
  var team = teamName(g, side); if (!team) return;
  if (g.test && !isTestTeam(team)) return; // a real team in a test game keeps its real remembered lineup
  Q.teamMem = Q.teamMem || {};
  Q.teamMem[team] = memOf(g.lineups[side] || []);
  if (g.test) { saveQ(); return; } // v3: test lineups stay local and never mark anything as waiting to sync
  bump(); saveQ(); syncSoon(5000);
}
function stepHalf(g, d) {
  var k = (g.inning - 1) * 2 + (g.half === "B" ? 1 : 0) + d;
  if (k < 0) return;
  g.inning = Math.floor(k / 2) + 1; g.half = k % 2 ? "B" : "T"; saveQ();
  if (!UI.editId) refreshFormBatter(g);
  else if (!UI.editId && UI.form) UI.form.n = UI.form.n || upNext(g, batSide(g));
}
function addDefender(g, pos) {
  var f = UI.form;
  if (f.defs.length >= 3) { flash("Up to 3 positions. Remove one to add another."); return; }
  var n = holderAt(g.lineups[fldSide(g)], pos);
  var d = emptyDef(pos, n, true);
  var bp = ballPrefill(f.bat, pos);
  if (bp) { d.ball = bp; d.ballAuto = bp; }
  f.defs.push(d);
  if (f.defs.length === 1) {
    if (!f.bat.dir && POS_DIR[pos]) { f.bat.dir = POS_DIR[pos]; f.auto.dir = 1; }
    if (!f.bat.depth && INFIELD.indexOf(pos) >= 0) { f.bat.depth = "HInf"; f.auto.depth = 1; }
  }
}
function saveAb(g) {
  var f = UI.form;
  if (!f.n) { flash("Pick the batter first."); return; }
  if (formEmpty(f)) { flash("Nothing marked yet."); return; }
  f.defs.forEach(function (d) { if (!d.ball && d.glove && f.bat.kind) d.ball = f.bat.kind; });
  var rec = { n: f.n, bat: clone(f.bat), defs: f.defs.map(function (d, i) { return { pos: d.pos, n: d.n, bkup: d.bkup, glove: d.glove, ball: d.ball, play: d.play, thr: d.thr, bag: i > 0 ? (d.bag || "") : "", hus: d.hus || "" }; }), note: f.note.trim() };
  if (UI.editId) {
    var ab = g.abs.filter(function (a) { return a.id === UI.editId; })[0];
    if (ab) { Object.assign(ab, rec, { u: Date.now(), rev: bump() }); }
    UI.editId = ""; UI.form = newForm(g); UI.view = "log"; saveQ(); flash("Changes saved"); if (!g.test) syncNow(); return;
  }
  var side = batSide(g), lu = g.lineups[side];
  var idx = -1; lu.forEach(function (x, i) { if (x.n === f.n) idx = i; });
  if (idx < 0) { idx = lu.length ? (g.next[side] || 0) % lu.length : 0; lu.splice(idx, 0, { n: f.n, pos: "" }); rememberLineup(g, side); }
  g.next[side] = (idx + 1) % lu.length;
  g.abs.push(Object.assign({ id: uid(), side: side, inning: g.inning, half: g.half }, rec, { u: Date.now(), rev: bump() }));
  saveQ();
  UI.form = newForm(g);
  flash("Saved · " + firstName(f.n) + ". Up next: " + (firstName(UI.form.n) || "—"));
  if (!g.test) syncNow();
  window.scrollTo(0, 0);
}
function setProf(g, n, field, v) {
  g.prof = g.prof || {};
  var p = g.prof[n] || {};
  p[field] = p[field] === v ? "" : v; p.u = Date.now();
  g.prof[n] = p; bump(); saveQ(); if (!g.test) syncSoon(4000);
}
function pickDone(n) {
  var g = curGame(), pick = UI.pick;
  UI.pick = ""; UI.q = "";
  if (!g) return;
  if (pick === "batter") { UI.form.n = n; }
  else if (pick.indexOf("def:") === 0) { var d = UI.form.defs[+pick.slice(4)]; if (d) { d.n = n; d.auto = false; } }
  else if (pick === "luadd") { var s = UI.side || batSide(g); g.lineups[s].push({ n: n, pos: "" }); rememberLineup(g, s); flash(firstName(n) + " added at #" + g.lineups[s].length + ". Drag to move her."); }
  else if (pick.indexOf("lu:") === 0) { var s2 = UI.side || batSide(g), i = +pick.slice(3); if (g.lineups[s2][i]) { g.lineups[s2][i].n = n; rememberLineup(g, s2); } }
}
document.addEventListener("click", function (ev) {
  var t = ev.target.closest("[data-act]");
  if (!t) return;
  if (t.getAttribute("data-act") === "pickclose" && ev.target !== t && !ev.target.closest(".tb") && ev.target.closest("[data-stop]")) return;
  if (t.disabled) return;
  var act = t.getAttribute("data-act"), v = t.getAttribute("data-v"), i = +(t.getAttribute("data-i") || 0), g = curGame();
  if (t.getAttribute("data-s")) UI.side = t.getAttribute("data-s");
  if (act !== "del") UI.delAsk = "";
  if (act !== "gdel") UI.gdelAsk = "";
  if (act !== "testclear") UI.testClearAsk = "";
  if (act !== "lureset") UI.resetAsk = "";
  switch (act) {
    case "nav": UI.view = v; if (v === "ab" && g) { if (!UI.form) UI.form = newForm(g); else if (!sideHasAbs(g, batSide(g))) refreshFormBatter(g); } if (v === "home") { UI.editId = ""; } window.scrollTo(0, 0); break;
    case "open": Q.cur = v; saveQ(); g = curGame(); UI.editId = ""; UI.form = newForm(g); UI.view = g.ended ? "log" : "ab"; break;
    case "sess": UI.setup.sess = v; break;
    case "start": startGame(); return;
    case "roster": pullRoster(true); return;
    case "tomain": if (window.parent && window.parent !== window) { try { window.parent.postMessage({ qab: "main" }, location.origin); return; } catch (e) {} } location.href = "../"; return;
    case "syncnow": syncNow(); return;
    case "inn": stepHalf(g, +v); break;
    case "bat": var kv = v.split(":"), k = kv[0], val = kv[1]; UI.form.bat[k] = UI.form.bat[k] === val ? "" : val; if (k === "result" && UI.form.bat.result !== "Hit") UI.form.bat.hit2 = ""; if (UI.form.auto[k]) delete UI.form.auto[k];
      if (k === "dir" || k === "kind") reprefillBalls(UI.form); break;
    case "bats": var n0 = UI.form.n; var cur = Q.bats[n0] ? Q.bats[n0].v : ((pl(n0) && pl(n0).bats) || ""); var nv = cur === v ? "" : v;
      Q.bats[n0] = { v: nv, u: Date.now() }; if (g && g.test) Q.bats[n0].test = true;
bump(); saveQ(); if (!(g && g.test)) syncSoon(4000); break;
    case "run": setProf(g, UI.form.n, "run", v); break;
    case "arm": var dd = UI.form.defs[i]; if (dd && dd.n) setProf(g, dd.n, "arm", v); break;
    case "fpos": addDefender(g, v); break;
    case "dset": var kv2 = v.split(":"), d = UI.form.defs[i]; if (kv2[0] === "bkup") d.bkup = !d.bkup; else d[kv2[0]] = d[kv2[0]] === kv2[1] ? "" : kv2[1];
      if (kv2[0] === "ball") d.ballAuto = "";
      if (kv2[0] === "thr" && d.thr === "good") markStrongArm(g, d);
      break;
    case "defdel": UI.form.defs.splice(i, 1); if (UI.form.defs[0]) UI.form.defs[0].bag = ""; break;
    case "batstep": var lu = g.lineups[batSide(g)]; if (lu.length) { var ix = -1; lu.forEach(function (x, j) { if (x.n === UI.form.n) ix = j; }); ix = ix < 0 ? (g.next[batSide(g)] || 0) : (ix + (+v) + lu.length) % lu.length; UI.form.n = lu[ix % lu.length].n; } break;
    case "pick": UI.pick = v; UI.q = ""; break;
    case "pickclose": UI.pick = ""; UI.q = ""; break;
    case "pickres": pickDone(v); break;
    case "picknew": var nm = UI.q.trim().replace(/\s+/g, " ").slice(0, 60), s = UI.pick === "batter" ? batSide(g) : UI.pick.indexOf("def:") === 0 ? fldSide(g) : (UI.side || batSide(g));
      if (nm && g && g.test) { flash("Test games can't add new players to the D2 app. Pick a TEST player."); break; }
      if (nm) { Q.added.push({ n: nm, t: teamName(g, s) }); bump(); saveQ(); pickDone(nm); } break;
    case "save": saveAb(g); return;
    case "clear": UI.form = newForm(g); break;
    case "canceledit": UI.editId = ""; UI.form = newForm(g); UI.view = "log"; break;
    case "luside": UI.side = v; break;
    case "luup": { var su = UI.side || batSide(g);
      if (!sideHasAbs(g, su) && i > 0) { flash("The game hasn't started for " + teamName(g, su) + " yet, so #1 leads off. Drag her to the top to lead off."); break; }
      g.next[su] = i; saveQ(); if (!UI.editId && formEmpty(UI.form)) UI.form = newForm(g); break; }
    case "ludel": var sd = UI.side || batSide(g); g.lineups[sd].splice(i, 1); if ((g.next[sd] || 0) > i) g.next[sd]--; if (!sideHasAbs(g, sd)) g.next[sd] = 0; rememberLineup(g, sd); if (sd === batSide(g)) refreshFormBatter(g); break;
    case "lureset": var sr = UI.side || batSide(g); if (v === "yes") { g.lineups[sr] = prefillLineup(roster(), teamName(g, sr)); g.luSrc = g.luSrc || {}; g.luSrc[sr] = "avg"; g.next[sr] = 0; rememberLineup(g, sr); if (sr === batSide(g)) refreshFormBatter(g); UI.resetAsk = ""; flash("Re-sorted by AVG"); return; } UI.resetAsk = sr; break;
    case "edit": var ab = g.abs.filter(function (a) { return a.id === v; })[0]; if (!ab) break;
      { UI.editId = v; UI.form = { n: ab.n, bat: clone(ab.bat), auto: {}, defs: ab.defs.map(function (d) { return Object.assign(emptyDef(), d); }), note: ab.note || "" }; UI.view = "ab"; window.scrollTo(0, 0); } break;
    case "del": var ab2 = g.abs.filter(function (a) { return a.id === v; })[0]; if (UI.delAsk === v && ab2) { ab2.del = true; ab2.u = Date.now(); ab2.rev = bump(); recomputeNext(g); saveQ(); UI.delAsk = ""; UI.editId = ""; UI.form = newForm(g); UI.view = "log"; flash("Entry deleted"); if (!g.test) syncNow(); return; } UI.delAsk = v; break;
    case "delcancel": UI.delAsk = ""; break;
    case "gdel": var gd = Q.games.filter(function (x) { return x.id === v; })[0]; if (!gd) break;
      if (t.getAttribute("data-yes") && UI.gdelAsk === v) { deleteGame(gd); return; }
      UI.gdelAsk = v; break;
    case "gdelcancel": UI.gdelAsk = ""; break;
    case "testload": Q.testOn = true; saveQ(); flash("Test teams loaded: SWAT Team (TEST) and Vixens (TEST)"); return;
    case "testclear": if (UI.testClearAsk && t.getAttribute("data-yes")) { clearTestData(); return; } UI.testClearAsk = "1"; break;
    case "endgame": if (g.ended) { g.ended = 0; saveQ(); break; } g.ended = Date.now(); saveQ(); if (g.test) { flash("Test game ended. Nothing was synced."); return; } syncNow(); flash(pendingCount() ? "Game ended. Syncing the rest…" : "Game ended. Everything is synced."); return;
    case "setsave": saveSet(); QSET.lastErr = ""; syncNow(); pullRoster(false); flash("Saved"); return;
    case "export": var blob = new Blob([JSON.stringify({ exported: new Date().toISOString(), games: Q.games, bats: Q.bats, added: Q.added }, null, 1)], { type: "application/json" }); var a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = "quick-at-bats-" + todayStr() + ".json"; document.body.appendChild(a); a.click(); setTimeout(function () { a.remove(); }, 1000); return;
  }
  render();
});
document.addEventListener("input", function (ev) {
  var t = ev.target, k = t.getAttribute && t.getAttribute("data-in"); if (!k) return;
  if (k === "note") UI.form.note = t.value;
  else if (k === "pickQ") { UI.q = t.value; var g = curGame(), pick = UI.pick, pref = ""; if (g) pref = pick === "batter" ? teamName(g, batSide(g)) : pick.indexOf("def:") === 0 ? teamName(g, fldSide(g)) : teamName(g, UI.side || batSide(g)); document.getElementById("pickRes").innerHTML = pickResults(pref); }
  else if (k === "date") UI.setup.date = t.value;
  else if (k === "awayTxt" || k === "homeTxt") { UI.setup[k.slice(0, 4)] = t.value.trim(); var b = document.querySelector('[data-act="start"]'); if (b) b.disabled = !(UI.setup.away && UI.setup.home && UI.setup.away !== UI.setup.home); }
  else if (k === "setKey") QSET.key = t.value.trim();
  else if (k === "setScout") QSET.scout = t.value.trim().slice(0, 40);
  else if (k === "setUrl") QSET.url = t.value.trim();
});
document.addEventListener("change", function (ev) {
  var t = ev.target, k = t.getAttribute && t.getAttribute("data-chg"); if (!k) return;
  var g = curGame(), i = +(t.getAttribute("data-i") || 0);
  if (k === "away" || k === "home") { if (t.value === "__other") { UI.setup[k + "Other"] = true; UI.setup[k] = ""; } else { UI.setup[k + "Other"] = false; UI.setup[k] = t.value; } }
  else if (k === "lupos") { var ls = t.getAttribute("data-s") || UI.side || batSide(g); g.lineups[ls][i].pos = t.value; rememberLineup(g, ls); }
  else if (k === "dpos") { var d = UI.form.defs[i]; d.pos = t.value; if (d.auto || !d.n) { d.n = holderAt(g.lineups[fldSide(g)], d.pos); d.auto = true; } reprefillBalls(UI.form); }
  render();
});
// ---------- drag to reorder the batting order (touch + mouse) ----------
document.addEventListener("pointerdown", function (ev) {
  var h = ev.target.closest("[data-drag]"); if (!h) return;
  ev.preventDefault();
  var li = h.closest("li"), ul = li.parentNode, rows = Array.prototype.slice.call(ul.children);
  var from = +h.getAttribute("data-drag"), rh = li.getBoundingClientRect().height + 6;
  UI.drag = { from: from, to: from, y0: ev.clientY, li: li, rows: rows, rh: rh, id: ev.pointerId, side: h.getAttribute("data-s") };
  li.classList.add("drag");
  try { h.setPointerCapture(ev.pointerId); } catch (e) {}
});
document.addEventListener("pointermove", function (ev) {
  var D = UI.drag; if (!D) return;
  var dy = ev.clientY - D.y0; D.li.style.transform = "translateY(" + dy + "px)";
  var to = Math.max(0, Math.min(D.rows.length - 1, D.from + Math.round(dy / D.rh)));
  D.to = to;
  D.rows.forEach(function (r, j) { r.classList.toggle("drop", j !== D.from && j === (to > D.from ? to + 1 : to)); });
});
function endDrag() {
  var D = UI.drag; if (!D) return; UI.drag = null;
  var g = curGame(); if (!g) return;
  var side = D.side || UI.side || batSide(g), lu = g.lineups[side];
  if (D.to !== D.from) {
    var upN = upNext(g, side);
    var m = lu.splice(D.from, 1)[0]; lu.splice(D.to, 0, m);
    // v3 fix: before this side has batted, #1 is the leadoff. After that, "up next" follows the same player.
    if (!sideHasAbs(g, side)) g.next[side] = 0; else lu.forEach(function (x, j) { if (x.n === upN) g.next[side] = j; });
    rememberLineup(g, side);
    if (side === batSide(g)) refreshFormBatter(g);
  }
  render();
}
document.addEventListener("pointerup", endDrag);
var lastWide = wide();
window.addEventListener("resize", function () { if (wide() !== lastWide && !UI.drag) { lastWide = wide(); var ae = document.activeElement; if (!(ae && (ae.tagName === "INPUT" || ae.tagName === "TEXTAREA"))) render(); } });
document.addEventListener("pointercancel", endDrag);

if ("serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "localhost") && !/[?&]nosw/.test(location.search) && !(window.parent && window.parent !== window)) { navigator.serviceWorker.register("./sw.js", { scope: "./" }).catch(function () {}); }
render();
if (pendingCount()) syncNow(); else if (cfg().key && (!ROSTER || !ROSTER.at || Date.now() - ROSTER.at > 30 * 60 * 1000)) pullRoster(false);
