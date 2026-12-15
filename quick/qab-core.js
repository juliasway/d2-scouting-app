/* Quick At-Bat core: pure functions shared by the page and the tests. No player data lives in this file. */
"use strict";
var QPOS = ["P", "C", "1B", "2B", "3B", "SS", "SF", "LF", "LCF", "RCF", "RF"];
var DIR_OPTS = [["L", "HL"], ["LC", "HLC"], ["C", "HC"], ["RC", "HRC"], ["R", "HR"]];
var POWER_OPTS = [["Hard", "HHard"], ["Avg", "HAvg"], ["Weak", "HWeak"]];
var TYPE_OPTS = [["Grdr", "Gr"], ["LD", "LD"], ["PF", "PF"]];
var DEPTH_OPTS = [["Inf", "HInf"], ["Gap", "HGap"], ["Long", "HLong"]];
var RESULT_OPTS = [["Hit", "Hit"], ["Out", "Out"], ["E", "Err"], ["FC", "FC"], ["BB", "BB"], ["K", "K"]];
var HIT_OPTS = [["1B", "1B"], ["2B", "2B"], ["3B", "3B"], ["HR", "HRun"]];
var GLOVE_OPTS = [["Clean", "clean"], ["Stop", "stop"], ["Bobble", "bobble"], ["Err", "err"]];
var BALL_OPTS = [["Gr", "Gr"], ["LD", "LD"], ["PF", "PF"]];
var PLAY_OPTS = [["Smart", "smart"], ["Wrong", "wrong"]];
var THROW_OPTS = [["Good", "good"], ["Bad", "bad"], ["Drop", "drop"]];
var RUN_OPTS = [["Fast", "FastR"], ["Avg", "AvgR"], ["Slow", "SlowR"]];
var ARM_OPTS = [["Strong", "strong"], ["Avg", "average"], ["Weak", "weak"]];
var BATS_OPTS = [["R", "R"], ["L", "L"]]; // R always first
// v3 proposal: hustle on the defense side, per defender. Same codes as the D2 Scouting App's Makeup > Hustle.
var HUSTLE_OPTS = [["Low", "LH"], ["Medium", "MH"], ["High", "HH"]];
// v3: a good throw by one of these positions marks her arm Strong.
var STRONG_ARM_POS = ["SS", "3B", "SF", "LF", "LCF", "RCF", "RF"];
// v3: which infielders a ball hit in each direction is most likely to reach. Used to prefill "Gr" (grounder) for that defender
// when the batter's Type is not marked yet. Once Type is marked, every defender gets the batter's Type as before.
var DIR_GROUND_POS = { HL: ["3B", "P"], HLC: ["SS", "3B", "P"], HC: ["P", "C", "SS", "2B"], HRC: ["2B", "1B", "P"], HR: ["1B", "2B", "P"] };
var POS_DIR = { "3B": "HL", LF: "HL", SS: "HLC", LCF: "HLC", P: "HC", C: "HC", SF: "HC", "2B": "HRC", RCF: "HRC", "1B": "HR", RF: "HR" };
var INFIELD = ["P", "C", "1B", "2B", "3B", "SS"];

function qLabel(opts, v) { for (var i = 0; i < opts.length; i++) if (opts[i][1] === v) return opts[i][0]; return v || ""; }
function hash36(s) { var h = 5381; s = String(s); for (var i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0; return h.toString(36); }
function emptyBat() { return { dir: "", power: "", kind: "", depth: "", result: "", hit2: "" }; }
function emptyDef(pos, n, auto) { return { pos: pos || "", n: n || "", auto: !!auto, bkup: false, glove: "", ball: "", play: "", thr: "", bag: "", hus: "", ballAuto: "" }; }
// v3: ball type to prefill for a defender when she is added (or the batter's direction / type changes).
// 1) Batter's Type marked -> that type (Gr / LD / PF), for every defender (the v2 behaviour).
// 2) Type not marked, but Direction marked and she is an infielder that direction usually reaches -> "Gr".
function ballPrefill(bat, pos) {
  if (!bat) return "";
  if (bat.kind) return bat.kind;
  if (bat.dir && (DIR_GROUND_POS[bat.dir] || []).indexOf(pos) >= 0) return "Gr";
  return "";
}
function strongArmPos(pos) { return STRONG_ARM_POS.indexOf(pos) >= 0; }
// v3: has this side (batting) saved at least one at-bat that is not deleted?
function sideHasAbs(game, side) { return (game.abs || []).some(function (ab) { return !ab.del && ab.side === side; }); }
// v17: the 2nd and 3rd defenders on a play can be marked Good or Bad catch at the bag (the 1st defender never gets it).
var BAG_OPTS = [["Good catch at bag", "good"], ["Bad catch at bag", "bad"]];
function batHasContent(b) { return !!(b && (b.dir || b.power || b.kind || b.depth || b.result)); }
function halfLabel(ab) { return (ab.half === "B" ? "Bot " : "Top ") + (ab.inning || 1); }

// One at-bat's batter entry -> a v15 hitting play ({type:"H"}), or null when nothing was marked.
function batPlay(b, date) {
  if (!batHasContent(b)) return null;
  var result = b.result === "Hit" && b.hit2 ? b.hit2 : b.result;
  var noBall = result === "K" || result === "BB";
  var p = { type: "H", dir: b.dir || (noBall ? "" : "HNS") };
  if (!noBall) { if (b.depth) p.depth = b.depth; if (b.power) p.power = b.power; if (b.kind) p.kind = b.kind; }
  if (result) p.result = result;
  if (date) p.date = date;
  return p;
}
// One defender entry -> fielding plays (CC / E / GSt / SPl / GTh, and v16 Bkup / Bob) plus a few words for the note.
function defPlays(d, date, idx) {
  var plays = [], words = [];
  var add = function (p) { if (date) p.date = date; plays.push(p); };
  if (d.glove === "clean") { var cc = { type: "CC" }; if (d.ball) cc.hit = d.ball; if (d.thr === "good") cc.throw = "GTh"; add(cc); }
  else if (d.glove === "stop") { add({ type: "GSt" }); if (d.ball) words.push(d.ball === "Gr" ? "stopped a grounder" : d.ball === "LD" ? "stopped a line drive" : "stopped a pop fly"); }
  else if (d.glove === "err") { var e = { type: "E" }; if (d.ball) e.what = d.ball; add(e); }
  else if (d.glove === "bobble") { var bob = { type: "Bob" }; if (d.ball) bob.hit = d.ball; add(bob); }
  if (d.thr === "good" && d.glove !== "clean") add({ type: "GTh" });
  if (d.thr === "bad") add({ type: "E", what: "BadTh" });
  if (d.thr === "drop") add({ type: "E", what: "DroppedTh" });
  if (d.play === "smart") add({ type: "SPl" });
  if (d.play === "wrong") add({ type: "E", what: "IncP" });
  if (d.bkup) add({ type: "Bkup" });
  if (idx > 0 && d.bag === "good") add({ type: "GBag" });
  if (idx > 0 && d.bag === "bad") add({ type: "BBag" });
  return { plays: plays, words: words };
}
function batText(b) {
  if (!batHasContent(b)) return "";
  var r = b.result === "Hit" && b.hit2 ? qLabel(HIT_OPTS, b.hit2) : qLabel(RESULT_OPTS, b.result);
  return [qLabel(DIR_OPTS, b.dir), qLabel(POWER_OPTS, b.power), qLabel(TYPE_OPTS, b.kind), qLabel(DEPTH_OPTS, b.depth), r].filter(Boolean).join(" · ");
}
function defText(d) {
  return [d.bkup ? "Bkup" : "", qLabel(GLOVE_OPTS, d.glove), d.ball, qLabel(PLAY_OPTS, d.play), d.thr ? "Throw " + qLabel(THROW_OPTS, d.thr) : "", d.bag ? qLabel(BAG_OPTS, d.bag) : "", d.hus ? qLabel(HUSTLE_OPTS, d.hus) + " hustle" : ""].filter(Boolean).join(" · ");
}

function sideOfPlayer(game, n) {
  if ((game.lineups.home || []).some(function (x) { return x.n === n; })) return "home";
  if ((game.lineups.away || []).some(function (x) { return x.n === n; })) return "away";
  return "";
}
function oppFor(game, side) { return side === "home" ? game.away : side === "away" ? game.home : ""; }

// Every player touched in a game -> one v15 observation per player per game (id is stable, so re-sending updates it).
// If the main app edited that observation (server copy newer than ours), it is "frozen": game.gen[n] goes up and
// later plays go into a fresh observation, so Julia's edit is never overwritten.
function gameObs(game, scout) {
  var by = {};
  var get = function (n, side) {
    if (!by[n]) by[n] = { n: n, side: side || sideOfPlayer(game, n), items: [] };
    return by[n];
  };
  var gen = game.gen || {}, genAt = game.genAt || {};
  (game.abs || []).forEach(function (ab) {
    if (ab.del) return;
    var bSide = ab.side;
    var fSide = bSide === "home" ? "away" : "home";
    if (ab.n) {
      var bp = batPlay(ab.bat, game.date);
      var line = ab.note ? halfLabel(ab) + " at bat: " + ab.note : "";
      if (bp || line) get(ab.n, bSide).items.push({ u: ab.u, plays: bp ? [bp] : [], pos: [], line: line });
    }
    var shared = (ab.defs || []).filter(function (d) { return d.n; });
    shared.forEach(function (d) {
      var r = defPlays(d, game.date, ab.defs.indexOf(d));
      var others = shared.length > 1 ? " (" + shared.map(function (x) { return x.pos || "?"; }).join("-") + ")" : "";
      var bits = r.words.slice();
      var line = (bits.length || ab.note) ? halfLabel(ab) + " fielding" + (d.pos ? " " + d.pos : "") + others + (bits.length ? ", " + bits.join(", ") : "") + (ab.note ? ": " + ab.note : "") : "";
      get(d.n, fSide).items.push({ u: ab.u, plays: r.plays, pos: d.pos ? [d.pos] : [], line: line, hus: d.hus || "" });
    });
  });
  var prof = game.prof || {};
  Object.keys(prof).forEach(function (n) { var p = prof[n]; if (p && (p.run || p.arm)) get(n).items.push({ u: p.u || 0, plays: [], pos: [], line: "", run: p.run, arm: p.arm }); });
  var out = [];
  Object.keys(by).forEach(function (n) {
    var g = by[n], k = gen[n] || 0, after = genAt[n] || 0;
    var items = g.items.filter(function (it) { return !k || it.u > after; });
    if (!items.length) return;
    var plays = [], pos = [], lines = [], u = 0, run = "", arm = "", hus = "";
    items.forEach(function (it) {
      plays = plays.concat(it.plays);
      it.pos.forEach(function (p) { if (pos.indexOf(p) < 0) pos.push(p); });
      if (it.line) lines.push(it.line);
      if (it.run) run = it.run; if (it.arm) arm = it.arm;
      if (it.hus) hus = it.hus; // v3: the latest hustle mark for this defender in this game
      if (it.u > u) u = it.u;
    });
    pos = QPOS.filter(function (p) { return pos.indexOf(p) >= 0; });
    var id = "qab-" + game.id + "-" + hash36(n) + (k ? "-" + (k + 1) : "");
    out.push({ n: n, obs: { id: id, scout: (scout || "").trim(), date: game.date, opp: oppFor(game, g.side), pos: pos, t: { cc: 0, md: 0, gt: 0, bt: 0, gr: 0, hs: 0 }, plays: plays,
      arm: arm, hands: "", hustle: hus, run: run, morale: false, makeup: [], note: lines.join("\n"), sess: game.sess === "bp" ? "bp" : "", u: u } });
  });
  return out;
}

// The package this device sends: only Quick At-Bat's own observations, bats, added players and deletions.
// Its own device id means it gets its own row on the server and never replaces the main app's row.
function buildPackage(Q, scout) {
  var ps = {}, ids = {};
  (Q.games || []).forEach(function (g) {
    if (g.test || g.gone) return; // v3: TEST games stay on this device; a deleted game's observations become tombstones
    gameObs(g, scout).forEach(function (x) {
      ps[x.n] = ps[x.n] || {};
      (ps[x.n].obs = ps[x.n].obs || []).push(x.obs);
      ids[x.obs.id] = { n: x.n, u: x.obs.u };
    });
  });
  Object.keys(Q.bats || {}).forEach(function (n) {
    var b = Q.bats[n]; if (!b || !b.u || b.test) return; // v3: Bats marked in a TEST game is not sent
    ps[n] = ps[n] || {}; ps[n].bats = b.v; ps[n].u = { bats: b.u };
  });
  var tomb = (Q.tomb || []).slice();
  Object.keys(Q.sent || {}).forEach(function (id) { if (!ids[id] && tomb.indexOf(id) < 0) tomb.push(id); });
  var pkg = { v: 2, k: "d2scout", dev: Q.dev, sc: (scout || "").trim(), at: new Date().toISOString(), ps: ps, added: (Q.added || []).slice(), tomb: tomb, drafts: {}, dd: {} };
  // v16: each team's last-used batting order + positions. A v15 server ignores it (it stays on this device).
  if (Q.teamMem && Object.keys(Q.teamMem).length) {
    var tl = {};
    Object.keys(Q.teamMem).forEach(function (t) { if (!isTestTeam(t)) tl[t] = Q.teamMem[t]; }); // v3: TEST lineups are not sent
    if (Object.keys(tl).length) pkg.tl = tl;
  }
  return { pkg: pkg, ids: ids, tomb: tomb };
}

// After a good sync: remember what the server has, and freeze any observation the main app edited since.
function afterSync(Q, ids, tomb, state) {
  Q.sent = {};
  Object.keys(ids).forEach(function (id) { Q.sent[id] = ids[id]; });
  Q.tomb = tomb.slice();
  var frozen = 0;
  var ps = (state && state.ps) || {};
  Object.keys(ids).forEach(function (id) {
    var n = ids[id].n, list = (ps[n] && ps[n].obs) || [];
    for (var i = 0; i < list.length; i++) {
      if (list[i].id === id && (list[i].u || 0) > ids[id].u) {
        (Q.games || []).forEach(function (g) {
          if (id.indexOf("qab-" + g.id + "-") !== 0) return;
          g.gen = g.gen || {}; g.genAt = g.genAt || {};
          g.gen[n] = (g.gen[n] || 0) + 1; g.genAt[n] = ids[id].u;
        });
        delete Q.sent[id]; frozen++;
      }
    }
  });
  return frozen;
}

// Roster from the server's seed + merged state (or the main app's cached copies). Grades, status and notes are never kept.
function buildRoster(seedPlayers, state, localAdded) {
  var ps = (state && state.ps) || {};
  var list = [], seen = {};
  var push = function (n, t) {
    if (!n || seen[n.toLowerCase()]) return;
    seen[n.toLowerCase()] = 1;
    var p = ps[n] || {};
    var team = p.tm && p.tm.cur ? p.tm.cur : (t || "Returning");
    var dn = typeof p.nm === "string" && p.nm.trim() ? p.nm.trim() : n;
    var pos = [];
    var seedPos = [];
    (seedPlayers || []).forEach(function (s) { if (s.n === n && Array.isArray(s.p)) seedPos = s.p; });
    (Array.isArray(p.p) && p.p.length ? p.p : seedPos).forEach(function (x) { if (QPOS.indexOf(x) >= 0 && pos.indexOf(x) < 0) pos.push(x); });
    var cnt = {};
    (p.obs || []).forEach(function (o) { (o.pos || []).forEach(function (x) { cnt[x] = (cnt[x] || 0) + 1; }); });
    Object.keys(cnt).sort(function (a, b) { return cnt[b] - cnt[a]; }).forEach(function (x) { if (QPOS.indexOf(x) >= 0 && pos.indexOf(x) < 0) pos.push(x); });
    var sd = null; (seedPlayers || []).forEach(function (s) { if (s.n === n) sd = s; });
    list.push({ n: n, dn: dn, t: team, pos: pos, bats: p.bats === "L" || p.bats === "R" ? p.bats : "", avg: avgOf(sd) });
  };
  (seedPlayers || []).forEach(function (s) { push(s.n, s.t); });
  ((state && state.added) || []).forEach(function (a) { push(a.n, a.t); });
  (localAdded || []).forEach(function (a) { push(a.n, a.t); });
  return list;
}
// AVG from Erica's book as the seed carries it: v16 seed "avg" (2026 line, else Career); else the first number of "stat".
function avgOf(s) {
  if (!s) return null;
  var t = typeof s.avg === "string" && s.avg ? s.avg : typeof s.stat === "string" ? s.stat.split("/")[0] : "";
  var m = String(t).trim().match(/^(\d?\.\d+|1\.000|0|1)$/);
  return m ? parseFloat(m[1]) : null;
}
function fmtAvg(a) { return a == null ? "" : a >= 1 ? "1.000" : a.toFixed(3).replace(/^0/, ""); }
function teamsOf(roster) {
  var t = [];
  roster.forEach(function (p) { if (p.t && t.indexOf(p.t) < 0) t.push(p.t); });
  return t.sort();
}
// First game for a team: batting order by AVG, high to low (no AVG at the end); positions = each player's first listed
// position if free, then any other listed position, else blank (the second player at a shared position is left blank).
function prefillLineup(roster, team) {
  var mine = roster.filter(function (p) { return p.t === team; });
  var taken = {}, at = {};
  mine.forEach(function (p) { var f = p.pos[0]; if (f && !taken[f]) { taken[f] = p.n; at[p.n] = f; } });
  mine.forEach(function (p) { if (at[p.n]) return; for (var i = 1; i < p.pos.length; i++) { if (!taken[p.pos[i]]) { taken[p.pos[i]] = p.n; at[p.n] = p.pos[i]; break; } } });
  return mine.slice().sort(function (a, b) {
    var x = a.avg == null ? -1 : a.avg, y = b.avg == null ? -1 : b.avg;
    return y - x || a.dn.localeCompare(b.dn);
  }).map(function (p) { return { n: p.n, pos: at[p.n] || "" }; });
}
// Later games: the team's last-used order and positions. Anyone now on the team who was not in that lineup goes at the end, blank.
function lineupFromMemory(roster, team, mem) {
  var out = [], seen = {};
  (mem.o || []).forEach(function (n) { if (!seen[n]) { seen[n] = 1; out.push({ n: n, pos: (mem.p && mem.p[n]) || "" }); } });
  roster.filter(function (p) { return p.t === team && !seen[p.n]; }).forEach(function (p) { out.push({ n: p.n, pos: "" }); });
  return out;
}
function newerMem(a, b) { return a && b ? ((b.u || 0) > (a.u || 0) ? b : a) : (a || b || null); }
function memOf(lineup) { var p = {}; lineup.forEach(function (x) { if (x.pos) p[x.n] = x.pos; }); return { o: lineup.map(function (x) { return x.n; }), p: p, u: Date.now() }; }
function holderAt(lineup, pos) { for (var i = 0; i < (lineup || []).length; i++) if (lineup[i].pos === pos) return lineup[i].n; return ""; }
function searchRoster(roster, q, preferTeam, limit) {
  var t = String(q || "").trim().toLowerCase();
  if (!t) return [];
  var out = [];
  roster.forEach(function (p) {
    var name = p.dn.toLowerCase(), words = name.split(/\s+/);
    var s = -1;
    if (name.indexOf(t) === 0) s = 3; else if (words.some(function (w) { return w.indexOf(t) === 0; })) s = 2; else if (name.indexOf(t) >= 0) s = 1;
    if (s < 0) return;
    if (preferTeam && p.t === preferTeam) s += 10;
    out.push({ p: p, s: s });
  });
  out.sort(function (a, b) { return b.s - a.s || a.p.dn.localeCompare(b.p.dn); });
  return out.slice(0, limit || 8).map(function (x) { return x.p; });
}
// ---------- v3: fictional TEST teams (made-up names; never part of the real roster or the server) ----------
var TEST_TAG = " (TEST)";
var TEST_TEAMS = {
  "SWAT Team (TEST)": [
    ["Marlow Quince", "P", ".612", "R", "FastR", "strong"], ["Tamsin Ridley", "C", ".588", "R", "AvgR", "strong"],
    ["Odessa Fairweather", "1B", ".571", "L", "SlowR", "average"], ["Petra Hollowell", "2B", ".556", "R", "AvgR", "average"],
    ["Rosalind Teague", "3B", ".543", "R", "AvgR", "strong"], ["Solveig Pemberton", "SS", ".527", "L", "FastR", "strong"],
    ["Ursula Danforth", "SF", ".514", "R", "AvgR", "average"], ["Winifred Callister", "LF", ".498", "R", "SlowR", "weak"],
    ["Yolanda Bexley", "LCF", ".481", "L", "FastR", "average"], ["Beatrix Osgood", "RCF", ".455", "R", "AvgR", "strong"],
    ["Clementine Voss", "RF", ".432", "R", "SlowR", "average"], ["Dorothea Lindgren", "2B", ".405", "L", "AvgR", ""]
  ],
  "Vixens (TEST)": [
    ["Evangeline Crowe", "P", ".604", "L", "FastR", "average"], ["Freya Kingsleigh", "C", ".590", "R", "AvgR", "strong"],
    ["Gwendolyn Tarrant", "1B", ".566", "R", "SlowR", "average"], ["Harriet Mellick", "2B", ".549", "L", "AvgR", "average"],
    ["Imogen Strathmore", "3B", ".533", "R", "AvgR", "strong"], ["Jessamine Corliss", "SS", ".519", "R", "FastR", "strong"],
    ["Kitty Ravencroft", "SF", ".507", "L", "AvgR", "average"], ["Lavinia Thorpe", "LF", ".486", "R", "SlowR", "weak"],
    ["Millicent Carrow", "LCF", ".470", "R", "FastR", "strong"], ["Norah Bellweather", "RCF", ".452", "L", "AvgR", "average"],
    ["Philippa Dorsey", "RF", ".429", "R", "SlowR", "average"], ["Sybil Marchbanks", "SF", ".398", "R", "AvgR", ""]
  ]
};
function isTestTeam(t) { t = String(t || ""); return t.length > TEST_TAG.length && t.slice(-TEST_TAG.length) === TEST_TAG; }
function testTeamNames() { return Object.keys(TEST_TEAMS); }
function isTestName(n) { for (var t in TEST_TEAMS) if (TEST_TEAMS[t].some(function (x) { return x[0] === n; })) return true; return false; }
// Roster entries shaped like buildRoster output, plus test: true and starting run / arm.
function testRoster() {
  var out = [];
  testTeamNames().forEach(function (t) {
    TEST_TEAMS[t].forEach(function (x) { out.push({ n: x[0], dn: x[0], t: t, pos: [x[1]], bats: x[3], avg: x[2] ? parseFloat(x[2]) : null, run: x[4], arm: x[5], test: true }); });
  });
  return out;
}
function isTestGame(g) { return !!(g && (g.test || isTestTeam(g.home) || isTestTeam(g.away))); }

if (typeof module !== "undefined") module.exports = { BAG_OPTS: BAG_OPTS, defText: defText, lineupFromMemory: lineupFromMemory, newerMem: newerMem, memOf: memOf, avgOf: avgOf, fmtAvg: fmtAvg, QPOS: QPOS, batPlay: batPlay, defPlays: defPlays, gameObs: gameObs, buildPackage: buildPackage, afterSync: afterSync, buildRoster: buildRoster, prefillLineup: prefillLineup, holderAt: holderAt, searchRoster: searchRoster, teamsOf: teamsOf, emptyDef: emptyDef, emptyBat: emptyBat, POS_DIR: POS_DIR, ballPrefill: ballPrefill, strongArmPos: strongArmPos, sideHasAbs: sideHasAbs, testRoster: testRoster, isTestTeam: isTestTeam, isTestGame: isTestGame, isTestName: isTestName, TEST_TEAMS: TEST_TEAMS, HUSTLE_OPTS: HUSTLE_OPTS };
