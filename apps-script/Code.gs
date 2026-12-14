/**
 * D2 Scouting App sync server (Google Apps Script web app backed by a Google Sheet).
 *
 * Setup (see README.md): create a Google Sheet named "D2 Scouting App Data", Extensions > Apps Script,
 * paste this whole file as Code.gs, set Script properties OWNER_KEY and SCOUT_KEY
 * (Project Settings > Script properties), then Deploy > New deployment > Web app,
 * Execute as: Me, Who has access: Anyone. Copy the /exec URL into SYNC_URL in index.html.
 *
 * API (JSON; the app POSTs text/plain to avoid a CORS preflight):
 *   POST body {k, action: "sync", pkg}  -> stores this device's package, returns {ok, role, state, serverTime}
 *   POST body {k, action: "pull", sc}   -> returns {ok, role, state} without storing
 *   GET  ?k=KEY&action=ping             -> {ok, role}
 *   GET  ?k=KEY&action=pull[&sc=NAME]   -> same as POST pull
 * Keys: OWNER_KEY = Julia's devices (full merge). SCOUT_KEY = scouts: a scout must send a scout name,
 * only her own observations and added players are merged, and she only gets her own data back.
 *
 * Player list: kept OUT of this public file. Paste the private Seed.gs (defines SEED_DATA and SEED_ASOF) as a
 * second script file. Julia's key gets the full seeded list; a scout gets names, teams and book stats only.
 *
 * Storage: sheet "Packages", one row per device (row id = role:deviceId), the package JSON split into
 * cells of at most 45,000 characters. Sheet "Merged" keeps the latest merged state (same chunking); it is also the base
 * for the next merge, so data survives even if a device is wiped and syncs an empty package.
 */
var CHUNK = 45000;
var PKG_SHEET = "Packages";
var MERGED_SHEET = "Merged";
var HEAD = ["rowId", "role", "scout", "dev", "at", "savedAt", "chunks"];

var SEED = []; // Player list is NOT in the public code. It arrives from the sync server after setup and is cached on the device.
var SEED_ASOF = "";
const POS = ["P", "C", "1B", "2B", "3B", "SS", "SF", "LF", "LCF", "RCF", "RF"];
const TEAMS = ["Bat Girls", "Gems", "Hurricanes", "Just4Fun", "Panthers", "Valkyries", "Subs"];
// v15 (Dec 14, 2026): Winter 2027 D2 teams, plus D1 / D3 player labels for the Add a player list.
const WINTER_TEAMS = ["Hurricanes", "Panthers", "Sassy Bats", "Sandlot Sisters", "Thunderbolts", "Wicked Witches"];
const ADD_TEAMS = WINTER_TEAMS.concat(["D1 Player", "D3 Player", "Returning"]);
const OPP_TEAMS = TEAMS.concat(WINTER_TEAMS.filter((t) => TEAMS.indexOf(t) < 0));
const FALL_SEASON = "Fall 2026";
const WINTER_SEASON = "Winter 2027";
const WINTER_START = "2027-01-01";
const APP_VERSION = "v18";
const STATUS_LABEL = { need_scout: "Need to scout", rated: "Rated", not_in_plan: "Not in my plan", unrated: "Unrated" };
const CC_HIT = ["Gr", "LD", "PF"];
const CC_TH = ["GTh", "ETh"];
const E_WHAT = ["Gr", "PF", "LD", "DroppedTh", "BadTh", "IncP", "IncBR"];
const E_REC = ["GRec", "BRec", "none"];
const SINGLES = ["GSt", "SPl", "GBR", "GTh"];
// v16 (Dec 14, 2026): defense marks from the paper form / Quick At-Bat. Bkup = backed up the play; Bob = bobble (not an error), may carry hit Gr/LD/PF.
// Bkup / Bob are neutral: they do not count as good or bad plays.
// v17 (Dec 14, 2026): GBag / BBag = good / bad catch at the bag (2nd or 3rd defender on a play). GBag counts as a good play, BBag as a bad play (Bkup / Bob stay neutral).
const DEF_MARKS = ["Bkup", "Bob", "GBag", "BBag"];
function defMarkLabel(k) { return k === "Bkup" ? "Backed up" : k === "Bob" ? "Bobble" : k === "GBag" ? "Good catch at bag" : k === "BBag" ? "Bad catch at bag" : k; }
function defMarkShort(k) { return k === "Bob" ? "Bobble" : k === "GBag" ? "Good bag catch" : k === "BBag" ? "Bad bag catch" : k; }
const PITCH = ["BB", "K"];
// v14 (Dec 12, 2026): five spray zones. Legacy HL/HC/HR keep their keys and land in the Left / Center / Right zones.
const H_DIR = ["HL", "HLC", "HC", "HRC", "HR", "HA", "HNS"];
const H_ZONES = ["HL", "HLC", "HC", "HRC", "HR"];
const H_DEPTH = ["HInf", "HGap", "HLong"];
const H_POWER = ["HHard", "HAvg", "HWeak"];
// v14: 1B / 2B / 3B / HRun (home run; shown as "HR") sit beside the generic Hit. "HRun" avoids clashing with the HR (hits right) direction key.
const H_RESULT = ["Hit", "1B", "2B", "3B", "HRun", "Out", "Err", "FC", "EFC", "K", "BB"]; // Err / FC split from legacy EFC (Dec 12, 2026); EFC still loads
const H_RESULT_PICK = ["Hit", "1B", "2B", "3B", "HRun", "Out", "K", "BB", "Err", "FC"];
const H_HITS = ["Hit", "1B", "2B", "3B", "HRun"];
// v14: batted-ball (hit) type, optional: Grounder, Line drive, Fly ball, Pop fly.
const H_KIND = ["Gr", "LD", "Fly", "PF"]; // "Fly" kept only so any entry that stored it still loads and displays
const H_KIND_PICK = ["Gr", "LD", "PF"]; // Dec 12, 2026: Fly ball removed from the buttons (duplicated Pop fly)
const HUSTLE = ["LH", "MH", "HH"];
const RUN = ["FastR", "AvgR", "SlowR"];
const MAKEUP = [
    { k: "selfCrit", label: "Self-Critical" },
    { k: "critOthers", label: "Critical of Others" },
    { k: "sunshine", label: "Ray of Sunshine" },
    { k: "blackCloud", label: "Little Black Cloud" },
];
const MAKEUP_KEYS = MAKEUP.map((x) => x.k);
const OLD_SPEED = { fast: "FastR", avg: "AvgR", slow: "SlowR" };
const LEGEND = [
    ["CC", "Clean catch"], ["E", "Error"],
    ["Gr", "Grounder"], ["LD", "Line drive"], ["PF", "Pop fly"],
    ["GTh", "Good throw"], ["ETh", "Error throw"], ["DroppedTh", "Dropped throw"], ["BadTh", "Bad throw"],
    ["IncP", "Incorrect play"], ["IncBR", "Incorrect baserunning"],
    ["GRec", "Good recovery"], ["BRec", "Bad recovery"], ["Neither", "No recovery either way (after an E)"],
    ["Done", "Log the play with the choices made so far and stop (no further step)"],
    ["GSt", "Good stop"], ["SPl", "Smart play"], ["GBR", "Good baserunning"],
    ["Bkup", "Backed up the play"], ["Bobble", "Bobbled the ball (not an error)"],
    ["GBag", "Good catch at the bag (2nd or 3rd defender)"], ["BBag", "Bad catch at the bag (2nd or 3rd defender)"],
    ["HL", "Hits left"], ["HLC", "Hits left-center"], ["HC", "Hits center"], ["HRC", "Hits right-center"], ["HR", "Hits right"], ["HA", "Hits anywhere / all fields"],
    ["Not Sure", "direction tendency not known yet"],
    ["HInf", "Hits to infield"], ["HGap", "Hits between infield and outfield"], ["HLong", "Hits deep / long"],
    ["HHard", "Hits hard"], ["HAvg", "Hits average"], ["HWeak", "Hits weak"],
    ["Fly", "Fly ball (hit type)"],
    ["Hit", "The at-bat was a hit (type not noted)"], ["1B", "Single"], ["2B", "Double"], ["3B", "Triple"], ["HR (result)", "Home run"], ["Out", "The at-bat was an out"], ["Error", "Reached on error"], ["FC", "Fielder's choice"], ["Error/FC", "Older entries: error or fielder's choice (no longer a button)"],
    ["BB", "Walk"], ["K", "Strikeout"],
    ["LH", "Low hustle"], ["MH", "Medium hustle"], ["HH", "High hustle"],
    ["FastR", "Fast runner"], ["AvgR", "Average runner"], ["SlowR", "Slow runner"],
    ["Morale Asset - Yes", "notably positive, non-complainer"],
    ["Self-Critical", "tends to be hard on herself"],
    ["Critical of Others", "tends to be critical of teammates or others"],
    ["Ray of Sunshine", "notably upbeat, lifts the team"],
    ["Little Black Cloud", "tends to bring the mood down"],
];
function recLabel(k) { return k === "none" ? "Neither" : k; }
function hitDirLabel(k) { return k === "HNS" ? "Not Sure" : k; }
function hitResultLabel(k) { return k === "K" ? "Struck out" : k === "BB" ? "Walked" : k === "EFC" ? "Error/FC" : k === "Err" ? "Error" : k === "FC" ? "FC" : k === "HRun" ? "Home run" : k; }
function hitResultButton(k) { return k === "K" ? "Struck Out" : k === "BB" ? "Walked" : k === "EFC" ? "Error/FC" : k === "Err" ? "Error" : k === "HRun" ? "HR" : k; }
function hitKindLabel(k) { return k === "Gr" ? "Grounder" : k === "LD" ? "Line drive" : k === "Fly" ? "Fly ball" : k === "PF" ? "Pop fly" : k; }
function isHitResult(k) { return H_HITS.indexOf(k) >= 0; }
function hitZoneShort(k) { return k === "HL" ? "L" : k === "HLC" ? "LC" : k === "HC" ? "C" : k === "HRC" ? "RC" : k === "HR" ? "R" : ""; }
function hitDirPlain(k) {
    if (k === "HL")
        return "Left field";
    if (k === "HLC")
        return "Left-center";
    if (k === "HRC")
        return "Right-center";
    if (k === "HC")
        return "Center field";
    if (k === "HR")
        return "Right field";
    if (k === "HA")
        return "All fields";
    if (k === "HNS")
        return "Not Sure";
    return k || "—";
}
function hitDirButton(k) {
    if (k === "HL")
        return "Hits left";
    if (k === "HLC")
        return "Left-center";
    if (k === "HRC")
        return "Right-center";
    if (k === "HC")
        return "Hits center";
    if (k === "HR")
        return "Hits right";
    if (k === "HA")
        return "All fields";
    if (k === "HNS")
        return "Not Sure";
    return k;
}
function hitDepthLabel(k) { return k === "HInf" ? "Infield" : k === "HGap" ? "Gap" : k === "HLong" ? "Long" : k; }
function hitPowerLabel(k) { return k === "HHard" ? "Hard" : k === "HAvg" ? "Average" : k === "HWeak" ? "Weak" : k; }
function hustleLabel(k) { return k === "LH" ? "Low" : k === "MH" ? "Medium" : k === "HH" ? "High" : k; }
function runLabel(k) { return k === "FastR" ? "Fast" : k === "AvgR" ? "Average" : k === "SlowR" ? "Slow" : k; }
function armLabel(k) { return k === "strong" ? "Strong" : k === "average" ? "Average" : k === "weak" ? "Weak" : k; }
function makeupLabel(k) {
    for (const x of MAKEUP) {
        if (x.k === k)
            return x.label;
    }
    return k;
}
function cleanMakeup(v) {
    if (!Array.isArray(v))
        return [];
    const out = [];
    for (const k of MAKEUP_KEYS) {
        if (v.indexOf(k) >= 0 && out.indexOf(k) < 0)
            out.push(k);
    }
    return out;
}
function toggleMakeup(list, k) {
    const cur = (list || []).slice();
    const i = cur.indexOf(k);
    if (i >= 0)
        cur.splice(i, 1);
    else if (MAKEUP_KEYS.indexOf(k) >= 0)
        cur.push(k);
    return cleanMakeup(cur);
}
function playButtonLabel(k) {
    if (k === "CC")
        return "Clean catch";
    if (k === "E")
        return "Error";
    if (DEF_MARKS.indexOf(k) >= 0)
        return defMarkLabel(k);
    if (k === "GSt")
        return "Good stop";
    if (k === "SPl")
        return "Smart play";
    if (k === "GTh")
        return "Good throw";
    if (k === "GBR")
        return "Good baserunning";
    if (k === "BB")
        return "Walk";
    if (k === "K")
        return "Strikeout";
    return hitDirButton(k) !== k ? hitDirButton(k) : hitDepthLabel(k) !== k ? hitDepthLabel(k) : hitPowerLabel(k) !== k ? hitPowerLabel(k) : k;
}
function emptyRead() { return { u: 0 }; }
function cleanRead(raw) {
    if (!raw || typeof raw !== "object")
        return null;
    const r = raw;
    const out = { u: typeof r.u === "number" && isFinite(r.u) && r.u > 0 ? r.u : 0 };
    const dir = oneOf(r.hitDir, H_DIR, "");
    const depth = oneOf(r.hitDepth, H_DEPTH, "");
    const power = oneOf(r.hitPower, H_POWER, "");
    const arm = oneOf(r.arm, ["strong", "average", "weak"], "");
    const run = oneOf(r.run, RUN, oneOf(typeof r.speed === "string" ? OLD_SPEED[r.speed] : "", RUN, ""));
    if (dir)
        out.hitDir = dir;
    if (depth)
        out.hitDepth = depth;
    if (power)
        out.hitPower = power;
    if (typeof r.hitNote === "string" && r.hitNote.trim())
        out.hitNote = r.hitNote.trim().slice(0, 500);
    if (typeof r.fieldNote === "string" && r.fieldNote.trim())
        out.fieldNote = r.fieldNote.trim().slice(0, 500);
    if (typeof r.pitchNote === "string" && r.pitchNote.trim())
        out.pitchNote = r.pitchNote.trim().slice(0, 500);
    if (arm)
        out.arm = arm;
    if (run)
        out.run = run;
    if (cleanMorale(r.morale))
        out.morale = true;
    const mk = cleanMakeup(r.makeup);
    if (mk.length)
        out.makeup = mk;
    if (!readHasContent(out) && !out.u)
        return null;
    return out;
}
function readHasContent(r) {
    if (!r)
        return false;
    return !!(r.hitDir || r.hitDepth || r.hitPower || (r.hitNote && r.hitNote.trim()) || (r.fieldNote && r.fieldNote.trim()) || (r.pitchNote && r.pitchNote.trim()) || r.arm || r.run || r.morale || (r.makeup && r.makeup.length));
}
function readTendencyText(r) {
    if (!r || !r.hitDir)
        return "";
    const parts = [hitDirPlain(r.hitDir)];
    if (r.hitDepth)
        parts.push(hitDepthLabel(r.hitDepth).toLowerCase());
    if (r.hitPower)
        parts.push(hitPowerLabel(r.hitPower).toLowerCase());
    return parts.join("; ");
}
// Legacy tallies: older observations only. Shown read-only and still counted in the suggested grade.
const TALLIES = [
    { k: "cc", label: "Clean catch", good: true },
    { k: "md", label: "Missed / dropped", good: false },
    { k: "gt", label: "Good throw", good: true },
    { k: "bt", label: "Bad throw", good: false },
    { k: "gr", label: "Good range / hustle", good: true },
    { k: "hs", label: "Hesitated / afraid of ball", good: false },
];
const LS_KEY = "d2-scouting-app-v1";
const PS_FIELDS = ["st", "g", "p", "likes", "qs", "read", "bats", "nm", "tm"];
function rowId(name) { return "scout-" + name.replace(/[^a-zA-Z0-9]/g, "-"); }
function pad2(n) { return (n < 10 ? "0" : "") + n; }
function today() { const d = new Date(); return d.getFullYear() + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate()); }
function newDraft() { return { date: today(), opp: "", pos: [], plays: [], arm: "", hustle: "", run: "", morale: false, makeup: [], note: "", u: 0 }; }
function playLabel(p) {
    if (p.type === "CC")
        return ["CC", p.hit, p.throw].filter((x) => !!x).join(" · ");
    if (p.type === "E")
        return ["E", p.what, p.rec ? recLabel(p.rec) : ""].filter((x) => !!x).join(" · ");
    if (p.type === "Bob")
        return ["Bobble", p.hit].filter((x) => !!x).join(" · ");
    if (p.type === "Bkup")
        return "Bkup";
    if (p.type === "GBag" || p.type === "BBag")
        return defMarkLabel(p.type);
    if (p.type === "H")
        return [p.dir ? hitDirLabel(p.dir) : "", p.depth, p.power, p.kind || "", p.result ? hitResultLabel(p.result) : ""].filter((x) => !!x).join(" · ") || "H";
    return p.type;
}
function playDateOf(p, fallback) {
    return p.date && p.date.trim() ? p.date : fallback;
}
function playDateSet(plays, fallback) {
    const ds = [];
    for (const p of plays) {
        const d = playDateOf(p, fallback);
        if (d && ds.indexOf(d) < 0)
            ds.push(d);
    }
    return ds;
}
function groupPlaysByDate(plays, fallback) {
    const order = [];
    const map = {};
    for (const p of plays) {
        const d = playDateOf(p, fallback) || "No date";
        if (!map[d]) {
            map[d] = [];
            order.push(d);
        }
        map[d].push(p);
    }
    return order.map((date) => ({ date, plays: map[date] }));
}
function draftHasContent(d) {
    if (!d)
        return false;
    return d.plays.length > 0 || d.pos.length > 0 || !!d.arm || !!d.hustle || !!d.run || !!d.morale || (d.makeup && d.makeup.length > 0) || d.note.trim().length > 0 || !!d.opp || (d.date !== "" && d.date !== today());
}
// BP fix (Dec 14, 2026): a draft whose only change is "Batting practice" is still kept (before, it was dropped as empty,
// so tapping Batting practice before logging anything else did nothing). Saving still needs draftHasContent.
function draftKeep(d) {
    if (!d)
        return false;
    return draftHasContent(d) || d.sess === "bp";
}
function draftBadge(d) {
    if (!draftHasContent(d) || !d)
        return "";
    const n = d.plays.length;
    return n === 0 ? "Draft" : "Draft · " + n + " play" + (n === 1 ? "" : "s");
}
function applyPlayDate(out, p) {
    if (typeof p.date === "string" && p.date.trim())
        out.date = p.date.trim();
    return out;
}
function cleanPosList(v) {
    if (typeof v === "string")
        return POS.indexOf(v) >= 0 ? [v] : [];
    if (!Array.isArray(v))
        return [];
    return POS.filter((x) => v.indexOf(x) >= 0);
}
// ---------- storage and cleaning ----------
function oneOf(v, opts, d) { return typeof v === "string" && opts.indexOf(v) >= 0 ? v : d; }
function cleanMorale(v) { return v === true; }
function cleanPlay(x) {
    if (!x || typeof x !== "object")
        return null;
    const p = x;
    if (p.type === "CC") {
        const hit = oneOf(p.hit, CC_HIT, "");
        const th = oneOf(p.throw, CC_TH, "");
        const out = { type: "CC" };
        if (hit)
            out.hit = hit;
        if (th)
            out.throw = th;
        return applyPlayDate(out, p);
    }
    if (p.type === "E") {
        const what = oneOf(p.what, E_WHAT, "");
        const rec = oneOf(p.rec, E_REC, "");
        const out = { type: "E" };
        if (what)
            out.what = what;
        if (rec)
            out.rec = rec;
        return applyPlayDate(out, p);
    }
    if (p.type === "H") {
        const dir = oneOf(p.dir, H_DIR, "");
        // v15: a strikeout or walk has no batted ball, so it may be logged with no direction.
        if (!dir && !(p.result === "K" || p.result === "BB"))
            return null;
        const out = { type: "H", dir: dir || "" };
        const depth = oneOf(p.depth, H_DEPTH, "");
        const power = oneOf(p.power, H_POWER, "");
        const result = oneOf(p.result, H_RESULT, "");
        const kind = oneOf(p.kind, H_KIND, "");
        if (depth)
            out.depth = depth;
        if (power)
            out.power = power;
        if (kind)
            out.kind = kind;
        if (result)
            out.result = result;
        return applyPlayDate(out, p);
    }
    if (typeof p.type === "string" && DEF_MARKS.indexOf(p.type) >= 0) {
        const out = { type: p.type };
        const hit = p.type === "Bob" ? oneOf(p.hit, CC_HIT, "") : "";
        if (hit)
            out.hit = hit;
        return applyPlayDate(out, p);
    }
    if (typeof p.type === "string" && SINGLES.indexOf(p.type) >= 0)
        return applyPlayDate({ type: p.type }, p);
    if (typeof p.type === "string" && PITCH.indexOf(p.type) >= 0)
        return applyPlayDate({ type: p.type }, p);
    return null;
}
function cleanDraft(raw) {
    if (!raw || typeof raw !== "object")
        return null;
    const d = raw;
    const plays = [];
    if (Array.isArray(d.plays)) {
        for (const x of d.plays) {
            const c = cleanPlay(x);
            if (c && plays.length < 500)
                plays.push(c);
        }
    }
    const out = {
        date: typeof d.date === "string" ? d.date : "",
        opp: typeof d.opp === "string" ? d.opp : "",
        pos: cleanPosList(d.pos),
        plays,
        arm: oneOf(d.arm, ["strong", "average", "weak"], ""),
        hustle: oneOf(d.hustle, HUSTLE, ""),
        run: oneOf(d.run, RUN, ""),
        morale: cleanMorale(d.morale),
        makeup: cleanMakeup(d.makeup),
        note: typeof d.note === "string" ? d.note : "",
        sess: d.sess === "bp" ? "bp" : "",
        u: typeof d.u === "number" && isFinite(d.u) && d.u > 0 ? d.u : 0,
    };
    return draftKeep(out) ? out : null;
}
function cleanObs(o) {
    if (!o || typeof o !== "object")
        return null;
    const t = {};
    const rt = (o.t || {});
    const plays = [];
    if (Array.isArray(o.plays)) {
        for (const x of o.plays) {
            const c = cleanPlay(x);
            if (c && plays.length < 500)
                plays.push(c);
        }
    }
    const run = oneOf(o.run, RUN, oneOf(typeof o.speed === "string" ? OLD_SPEED[o.speed] : "", RUN, ""));
    for (const x of TALLIES) {
        const v = rt[x.k];
        t[x.k] = typeof v === "number" && isFinite(v) && v > 0 ? Math.min(99, Math.round(v)) : 0;
    }
    return {
        id: typeof o.id === "string" && o.id ? o.id : typeof o.id === "number" ? String(o.id) : newObsId(""),
        scout: typeof o.scout === "string" ? o.scout.trim().slice(0, 40) : "",
        date: typeof o.date === "string" ? o.date : "", opp: typeof o.opp === "string" ? o.opp : "",
        pos: cleanPosList(o.pos), t, plays,
        arm: oneOf(o.arm, ["strong", "average", "weak"], ""), hands: oneOf(o.hands, ["sure", "ok", "shaky"], ""),
        hustle: oneOf(o.hustle, HUSTLE, ""), run, morale: cleanMorale(o.morale), makeup: cleanMakeup(o.makeup), note: typeof o.note === "string" ? o.note : "",
        sess: o.sess === "bp" ? "bp" : "",
        u: typeof o.u === "number" && isFinite(o.u) && o.u > 0 ? o.u : 0,
    };
}
function cleanPS(r) {
    const out = {};
    if (!r || typeof r !== "object")
        return out;
    if (typeof r.st === "string" && STATUS_LABEL[r.st])
        out.st = r.st;
    if (typeof r.g === "string" && ["", "A", "B", "C"].indexOf(r.g) >= 0)
        out.g = r.g;
    if (Array.isArray(r.p))
        out.p = r.p.filter((x) => POS.indexOf(x) >= 0);
    if (typeof r.likes === "string")
        out.likes = r.likes;
    if (r.bats === "L" || r.bats === "R" || r.bats === "")
        out.bats = r.bats;
    if (typeof r.nm === "string")
        out.nm = r.nm.trim().slice(0, 80);
    if (r.tm && typeof r.tm === "object") {
        const tm = {};
        if (typeof r.tm.cur === "string")
            tm.cur = r.tm.cur.trim().slice(0, 40);
        if (Array.isArray(r.tm.hist)) {
            tm.hist = r.tm.hist.filter((h) => h && typeof h.season === "string" && typeof h.team === "string").slice(0, 20).map((h) => ({ season: h.season.slice(0, 40), team: h.team.slice(0, 40) }));
        }
        if (tm.cur !== undefined || tm.hist)
            out.tm = tm;
    }
    if (Array.isArray(r.obs)) {
        const list = [];
        for (const o of r.obs) {
            const c = cleanObs(o);
            if (c)
                list.push(c);
        }
        out.obs = list;
    }
    if (Array.isArray(r.qs)) {
        out.qs = r.qs.filter((q) => q && typeof q.text === "string" && typeof q.id === "string").map((q) => ({ id: q.id, text: q.text, done: !!q.done }));
    }
    const rd = cleanRead(r.read);
    if (rd)
        out.read = rd;
    if (r.u && typeof r.u === "object") {
        const u = {};
        for (const f of PS_FIELDS) {
            const v = r.u[f];
            if (typeof v === "number" && isFinite(v) && v > 0)
                u[f] = v;
        }
        if (out.read && out.read.u && !u.read)
            u.read = out.read.u;
        if (Object.keys(u).length > 0)
            out.u = u;
    }
    return out;
}
// v16: tl = each team's last-used batting order and positions (written by Quick At-Bat). { team: { o: [player keys], p: { key: POS }, u: time } }.
// Owner devices only; per team the newer u wins. Older apps simply drop it.
function cleanTL(raw) {
    const out = {};
    if (!raw || typeof raw !== "object")
        return out;
    for (const team of Object.keys(raw).slice(0, 40)) {
        const v = raw[team];
        if (!v || typeof v !== "object" || typeof v.u !== "number" || !isFinite(v.u) || v.u <= 0 || !Array.isArray(v.o))
            continue;
        const o = v.o.filter((n) => typeof n === "string" && n.trim()).slice(0, 40).map((n) => n.slice(0, 80));
        const p = {};
        if (v.p && typeof v.p === "object") {
            for (const n of o) {
                if (typeof v.p[n] === "string" && POS.indexOf(v.p[n]) >= 0)
                    p[n] = v.p[n];
            }
        }
        out[team.slice(0, 40)] = { o, p, u: v.u };
    }
    return out;
}
function cleanState(raw) {
    const out = { ps: {}, added: [], drafts: {}, dev: "", scout: "", tomb: [], tl: {} };
    if (!raw || typeof raw !== "object")
        return out;
    const o = raw;
    if (typeof o.dev === "string")
        out.dev = o.dev.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 24);
    if (typeof o.scout === "string")
        out.scout = o.scout.slice(0, 40);
    if (Array.isArray(o.tomb)) {
        for (const t of o.tomb) {
            const id = typeof t === "number" ? String(t) : t;
            if (typeof id === "string" && id && out.tomb.indexOf(id) < 0 && out.tomb.length < 5000)
                out.tomb.push(id);
        }
    }
    if (Array.isArray(o.added)) {
        for (const a of o.added) {
            if (!a || typeof a.n !== "string")
                continue;
            const n = a.n.trim();
            const low = n.toLowerCase();
            if (!n || SEED.some((s) => s.n.toLowerCase() === low) || out.added.some((x) => x.n.toLowerCase() === low))
                continue;
            out.added.push({ n, t: typeof a.t === "string" ? a.t : "" });
        }
    }
    if (o.ps && typeof o.ps === "object") {
        for (const k of Object.keys(o.ps))
            out.ps[k] = cleanPS(o.ps[k]);
    }
    if (o.drafts && typeof o.drafts === "object") {
        for (const k of Object.keys(o.drafts)) {
            const c = cleanDraft(o.drafts[k]);
            if (c)
                out.drafts[k] = c;
        }
    }
    out.tl = cleanTL(o.tl);
    return out;
}
function newDevId() { return "d" + Math.random().toString(36).slice(2, 8) + Date.now().toString(36).slice(-4); }
function newObsId(dev) { return (dev || "x") + "-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 6); }
function emptyState() { return { ps: {}, added: [], drafts: {}, dev: "", scout: "", tomb: [], tl: {} }; }
function isJulia(s) { const t = (s || "").trim().toLowerCase(); return t === "" || t === "julia"; }
function sameScout(a, b) {
    const x = (a || "").trim().toLowerCase();
    const y = (b || "").trim().toLowerCase();
    if (isJulia(x) && isJulia(y))
        return true;
    return x === y && x !== "";
}
function psGet(p, f) { return p[f]; }
// Fields that exist locally but have no updatedAt (saved before sync existed) are stamped once with the current time.
function stampLegacy(s) {
    const now = Date.now();
    let changed = false;
    const ps = {};
    for (const k of Object.keys(s.ps)) {
        const p = s.ps[k];
        const u = Object.assign({}, (p.u || {}));
        let ch = false;
        for (const f of PS_FIELDS) {
            if (psGet(p, f) !== undefined && !u[f]) {
                u[f] = now;
                ch = true;
            }
        }
        ps[k] = ch ? Object.assign(Object.assign({}, p), { u }) : p;
        if (ch)
            changed = true;
    }
    return changed ? Object.assign(Object.assign({}, s), { ps }) : s;
}
// Per-player merge: observations are a union by id minus tombstones; for the same id the newer updatedAt (u) wins (missing u = 0, ties keep a).
// Other fields: newest updatedAt wins (ties keep a).
// When full is false (a scout's package) only observations are taken from b, and a scout may update only observations whose scout is that scout.
function mergePS(a, b, full, tomb, scout) {
    const x = a || {};
    const y = b || {};
    const out = {};
    const o = out;
    const u = {};
    for (const f of PS_FIELDS) {
        const xv = psGet(x, f);
        const yv = psGet(y, f);
        const xt = (x.u || {})[f] || 0;
        const yt = (y.u || {})[f] || 0;
        if (xv !== undefined && (!full || yv === undefined || xt >= yt)) {
            o[f] = xv;
            if (xt)
                u[f] = xt;
        }
        else if (full && yv !== undefined) {
            o[f] = yv;
            if (yt)
                u[f] = yt;
        }
    }
    const byId = {};
    const order = [];
    const take = (ob, fromB) => {
        if (tomb[ob.id])
            return;
        const cur = byId[ob.id];
        if (!cur) {
            byId[ob.id] = ob;
            order.push(ob.id);
            return;
        }
        if (!fromB)
            return;
        if ((ob.u || 0) <= (cur.u || 0))
            return;
        if (!full && !sameScout(cur.scout, scout))
            return;
        byId[ob.id] = ob;
    };
    for (const ob of (x.obs || []))
        take(ob, false);
    for (const ob of (y.obs || [])) {
        const incoming = !full && scout && !(ob.scout || "").trim() ? Object.assign(Object.assign({}, ob), { scout }) : ob;
        take(incoming, true);
    }
    if (x.obs !== undefined || y.obs !== undefined)
        out.obs = order.map((id) => byId[id]);
    if (Object.keys(u).length > 0)
        out.u = u;
    return out;
}
function mergeStates(a, b, full, scout) {
    const tomb = a.tomb.slice();
    if (full) {
        for (const id of b.tomb) {
            if (tomb.indexOf(id) < 0)
                tomb.push(id);
        }
    }
    const tset = {};
    for (const id of tomb)
        tset[id] = true;
    const names = Object.keys(a.ps);
    for (const k of Object.keys(b.ps)) {
        if (names.indexOf(k) < 0)
            names.push(k);
    }
    const ps = {};
    for (const k of names)
        ps[k] = mergePS(a.ps[k], b.ps[k], full, tset, scout);
    const added = a.added.slice();
    for (const x of b.added) {
        if (!added.some((y) => y.n.toLowerCase() === x.n.toLowerCase()))
            added.push(x);
    }
    const tl = Object.assign({}, a.tl || {});
    if (full) {
        const btl = b.tl || {};
        for (const t of Object.keys(btl)) {
            if (!tl[t] || (btl[t].u || 0) > (tl[t].u || 0))
                tl[t] = btl[t];
        }
    }
    return Object.assign(Object.assign({}, a), { ps, added, tomb, tl });
}
function countObs(s) {
    let n = 0;
    for (const k of Object.keys(s.ps))
        n += (s.ps[k].obs || []).length;
    return n;
}
function parsePackage(text) {
    const t = text.trim().replace(/^```[a-zA-Z]*\s*/, "").replace(/\s*```$/, "");
    try {
        const raw = JSON.parse(t);
        if (!raw || typeof raw !== "object")
            return null;
        if (!("ps" in raw) && !("added" in raw))
            return null;
        return { st: cleanState(raw), scout: typeof raw.sc === "string" ? raw.sc.trim() : "" };
    }
    catch (err) {
        return null;
    }
}
function eff(s, ps) {
    const x = ps || {};
    return {
        st: x.st !== undefined ? x.st : s.st,
        g: x.g !== undefined ? x.g : s.g,
        p: x.p !== undefined ? x.p : s.p,
        likes: x.likes !== undefined ? x.likes : "",
        bats: x.bats === "L" || x.bats === "R" ? x.bats : "",
        nm: typeof x.nm === "string" ? x.nm : "",
        tm: x.tm && typeof x.tm === "object" ? x.tm : null,
        obs: x.obs !== undefined ? x.obs : [],
        qs: x.qs !== undefined ? x.qs : s.q.map((text, i) => ({ id: "s" + i, text, done: false })),
        read: x.read ? x.read : null,
    };
}
function topKey(c) {
    let best = "";
    let bv = 0;
    for (const k of Object.keys(c)) {
        if (c[k] > bv) {
            bv = c[k];
            best = k;
        }
    }
    return best;
}
function cv(c, k) { return c[k] || 0; }
function fmt1(x) { return x % 1 === 0 ? String(x) : x.toFixed(1); }
function tallyPlays(plays) {
    const c = {};
    const add = (k) => { c[k] = (c[k] || 0) + 1; };
    for (const p of plays) {
        add(p.type);
        if (p.type === "CC") {
            if (p.hit)
                add("CC." + p.hit);
            if (p.throw)
                add("CC." + p.throw);
            else
                add("CC.noThrow");
        }
        else if (p.type === "E") {
            if (p.what)
                add("E." + p.what);
            if (p.rec)
                add("E." + p.rec);
            else
                add("E.noRec");
        }
        else if (p.type === "Bob") {
            if (p.hit)
                add("Bob." + p.hit);
        }
        else if (p.type === "H") {
            if (p.dir)
                add("H." + p.dir);
            if (p.depth)
                add("H." + p.depth);
            if (p.power)
                add("H." + p.power);
            if (p.kind)
                add("H.k." + p.kind);
            if (p.result)
                add("H." + p.result);
        }
    }
    return c;
}
function subCounts(c, pre, keys) {
    return keys.filter((k) => cv(c, pre + "." + k) > 0).map((k) => recLabel(k) + " " + cv(c, pre + "." + k)).join(", ");
}
function playsText(c) {
    const parts = [];
    if (cv(c, "CC") > 0) {
        const extra = [subCounts(c, "CC", CC_HIT), subCounts(c, "CC", CC_TH), cv(c, "CC.noThrow") > 0 ? "no throw " + cv(c, "CC.noThrow") : ""].filter((s) => s.length > 0).join("; ");
        parts.push("CC " + cv(c, "CC") + (extra ? " (" + extra + ")" : ""));
    }
    if (cv(c, "E") > 0) {
        const extra = [subCounts(c, "E", E_WHAT), subCounts(c, "E", E_REC), cv(c, "E.noRec") > 0 ? "no recovery " + cv(c, "E.noRec") : ""].filter((s) => s.length > 0).join("; ");
        parts.push("E " + cv(c, "E") + (extra ? " (" + extra + ")" : ""));
    }
    for (const k of SINGLES) {
        if (cv(c, k) > 0)
            parts.push(k + " " + cv(c, k));
    }
    for (const k of DEF_MARKS) {
        if (cv(c, k) > 0) {
            const extra = k === "Bob" ? subCounts(c, "Bob", CC_HIT) : "";
            parts.push(defMarkShort(k) + " " + cv(c, k) + (extra ? " (" + extra + ")" : ""));
        }
    }
    for (const k of PITCH) {
        if (cv(c, k) > 0)
            parts.push(k + " " + cv(c, k));
    }
    return parts.join(" · ");
}
function hitsText(c) {
    if (cv(c, "H") <= 0)
        return "";
    const labelOf = (k) => k === "HNS" ? "Not Sure" : k === "EFC" ? "Error/FC" : k === "Err" ? "Error" : k === "HRun" ? "Home run" : k;
    const groups = [H_DIR, H_DEPTH, H_POWER, H_KIND.map((k) => "k." + k), H_RESULT].map((keys) => keys.filter((k) => cv(c, "H." + k) > 0).map((k) => labelOf(k.replace(/^k\./, "")) + " " + cv(c, "H." + k)).join(", "));
    const extra = groups.filter((s) => s.length > 0).join("; ");
    return "At-bats " + cv(c, "H") + (extra ? " (" + extra + ")" : "");
}
function tendencyPhrase(items, n, kind) {
    const ranked = items.map((it) => ({ label: it.label, n: it.n, p: it.n / n })).sort((a, b) => b.p - a.p || a.label.localeCompare(b.label));
    const even = kind === "depth" ? "mixed depth" : "Sprays to all fields";
    if (ranked[0].p < 0.45 && ranked[0].p - ranked[2].p <= 0.15)
        return even;
    if (ranked[0].p - ranked[1].p <= 0.10 && ranked[1].p - ranked[2].p >= 0.10) {
        return kind === "depth" ? ("mix of " + ranked[0].label + " and " + ranked[1].label) : ("Sprays to " + ranked[0].label + " and " + ranked[1].label);
    }
    if (ranked[0].p >= 0.5)
        return (kind === "depth" ? "mostly " : "Mostly ") + ranked[0].label;
    return (kind === "depth" ? "tends toward " : "Tends toward ") + ranked[0].label;
}
const ZONE_NAME = { HL: "left field", HLC: "left-center", HC: "center field", HRC: "right-center", HR: "right field" };
const ZONE_SPOT = { HL: "left", HLC: "left-center", HC: "center", HRC: "right-center", HR: "right" };
const ZONE_TITLE = { HL: "Left", HLC: "Left-center", HC: "Center", HRC: "Right-center", HR: "Right" };
function tendencyPhrase(items, n, kind) {
    const ranked = items.map((it) => ({ label: it.label, n: it.n, p: it.n / n })).sort((a, b) => b.p - a.p || a.label.localeCompare(b.label));
    const even = kind === "depth" ? "mixed depth" : "Sprays to all fields";
    const last = ranked[ranked.length - 1];
    if (ranked[0].p < 0.45 && ranked[0].p - last.p <= 0.15)
        return even;
    if (ranked[0].p - ranked[1].p <= 0.10 && ranked[1].p - ranked[2].p >= 0.10) {
        return kind === "depth" ? ("mix of " + ranked[0].label + " and " + ranked[1].label) : ("Sprays to " + ranked[0].label + " and " + ranked[1].label);
    }
    if (ranked[0].p >= 0.5)
        return (kind === "depth" ? "mostly " : "Mostly ") + ranked[0].label;
    return (kind === "depth" ? "tends toward " : "Tends toward ") + ranked[0].label;
}
// v14: five zones. Same wording rules as before; adjacent zones that together hold most balls read as one lean.
function sprayNote5(z, dirN, inf, gap, long, depthN) {
    if (dirN < 3)
        return "Not enough at-bats yet";
    const items = H_ZONES.map((k) => ({ k, label: ZONE_NAME[k], n: z[k] || 0 }));
    const ranked = items.slice().sort((a, b) => b.n - a.n || H_ZONES.indexOf(a.k) - H_ZONES.indexOf(b.k));
    let dirPart;
    const top = ranked[0].n / dirN;
    if (top >= 0.5)
        dirPart = "Mostly " + ranked[0].label;
    else {
        let best = null;
        for (let i = 0; i < 4; i++) {
            const n2 = items[i].n + items[i + 1].n;
            if (!best || n2 > best.n)
                best = { n: n2, a: items[i], b: items[i + 1] };
        }
        if (best && best.n / dirN >= 0.6 && best.a.n > 0 && best.b.n > 0)
            dirPart = "Sprays to " + best.a.label + " and " + best.b.label;
        else if (top < 0.35)
            dirPart = "Sprays to all fields";
        else
            dirPart = "Tends toward " + ranked[0].label;
    }
    const depthPart = depthN >= 3 ? tendencyPhrase([{ label: "infield", n: inf }, { label: "gap", n: gap }, { label: "long", n: long }], depthN, "depth") : "";
    return [dirPart, depthPart].filter((s) => !!s).join("; ");
}
function sprayNote(left, center, right, dirN, inf, gap, long, depthN) {
    return sprayNote5({ HL: left, HC: center, HR: right }, dirN, inf, gap, long, depthN);
}
function sprayStats(plays) {
    let left = 0, lc = 0, center = 0, rc = 0, right = 0, ha = 0, hns = 0, total = 0;
    let inf = 0, gap = 0, long = 0, depthN = 0;
    let hard = 0, avg = 0, weak = 0, powerN = 0;
    let hit = 0, s1 = 0, s2 = 0, s3 = 0, hr = 0, out = 0, efc = 0, err = 0, fc = 0, k = 0, bb = 0, resultN = 0, unknown = 0;
    const kinds = {};
    for (const p of plays) {
        if (p.type !== "H")
            continue;
        total += 1;
        if (p.dir === "HL")
            left += 1;
        else if (p.dir === "HLC")
            lc += 1;
        else if (p.dir === "HC")
            center += 1;
        else if (p.dir === "HRC")
            rc += 1;
        else if (p.dir === "HR")
            right += 1;
        else if (p.dir === "HA")
            ha += 1;
        else if (p.dir === "HNS")
            hns += 1;
        if (p.depth === "HInf") { inf += 1; depthN += 1; }
        else if (p.depth === "HGap") { gap += 1; depthN += 1; }
        else if (p.depth === "HLong") { long += 1; depthN += 1; }
        if (p.power === "HHard") { hard += 1; powerN += 1; }
        else if (p.power === "HAvg") { avg += 1; powerN += 1; }
        else if (p.power === "HWeak") { weak += 1; powerN += 1; }
        if (p.kind)
            kinds[p.kind] = (kinds[p.kind] || 0) + 1;
        if (p.result === "Hit") { hit += 1; resultN += 1; }
        else if (p.result === "1B") { s1 += 1; resultN += 1; }
        else if (p.result === "2B") { s2 += 1; resultN += 1; }
        else if (p.result === "3B") { s3 += 1; resultN += 1; }
        else if (p.result === "HRun") { hr += 1; resultN += 1; }
        else if (p.result === "Out") { out += 1; resultN += 1; }
        else if (p.result === "EFC") { efc += 1; resultN += 1; }
        else if (p.result === "Err") { err += 1; resultN += 1; }
        else if (p.result === "FC") { fc += 1; resultN += 1; }
        else if (p.result === "K") { k += 1; resultN += 1; }
        else if (p.result === "BB") { bb += 1; }
        else
            unknown += 1;
    }
    const dirN = left + lc + center + rc + right;
    const hitsAll = hit + s1 + s2 + s3 + hr;
    const z = { HL: left, HLC: lc, HC: center, HRC: rc, HR: right };
    return { total, left, lc, center, rc, right, z, dirN, ha, hns, inf, gap, long, depthN, hard, avg, weak, powerN, kinds,
        hit, s1, s2, s3, hr, hitsAll, out, efc, err, fc, k, bb, pa: resultN + bb, ab: resultN, resultN, unknown, hitRate: resultN > 0 ? hitsAll / resultN : null,
        note: sprayNote5(z, dirN, inf, gap, long, depthN) };
}
// v15 batting line from logged at-bats. K = at-bat, no hit. Walk = not an at-bat, counts in OBP. Error and FC are at-bats without a hit.
function fmt3(x) { const t = x.toFixed(3); return t.replace(/^0/, ""); }
function battingLine(s) {
    if (!s.pa)
        return "";
    const ab = s.ab;
    const parts = [s.hitsAll + " for " + ab];
    if (ab > 0)
        parts.push("AVG " + fmt3(s.hitsAll / ab));
    if (s.pa > 0)
        parts.push("OBP " + fmt3((s.hitsAll + s.bb) / s.pa));
    return parts.join(" · ");
}
function seasonOf(date) { return date && date >= WINTER_START ? WINTER_SEASON : FALL_SEASON; }
function sprayPct(part, whole) { return whole > 0 ? String(Math.round((part / whole) * 100)) + "%" : "—"; }
function sprayCountLab(name, part, whole) {
    return name + " " + (whole > 0 ? Math.round((part / whole) * 100) + "% (" + part + ")" : "(" + part + ")");
}
function polarX(cx, r, deg) { return cx + r * Math.sin(deg * Math.PI / 180); }
function polarY(cy, r, deg) { return cy - r * Math.cos(deg * Math.PI / 180); }
function fanPath(cx, cy, r, a0, a1) {
    const x0 = polarX(cx, r, a0), y0 = polarY(cy, r, a0), x1 = polarX(cx, r, a1), y1 = polarY(cy, r, a1);
    return "M " + cx + " " + cy + " L " + x0.toFixed(1) + " " + y0.toFixed(1) + " A " + r + " " + r + " 0 0 1 " + x1.toFixed(1) + " " + y1.toFixed(1) + " Z";
}
function arcPath(cx, cy, r, a0, a1) {
    const x0 = polarX(cx, r, a0), y0 = polarY(cy, r, a0), x1 = polarX(cx, r, a1), y1 = polarY(cy, r, a1);
    return "M " + x0.toFixed(1) + " " + y0.toFixed(1) + " A " + r + " " + r + " 0 0 1 " + x1.toFixed(1) + " " + y1.toFixed(1);
}
const SPRAY_DOT = { HHard: "#C2410C", HAvg: "#2563EB", HWeak: "#9CA3AF" };
// v14 field: five wedges (L, LC, C, RC, R), infield arc, dashed Gap/Long split (front half / back half of the outfield), one dot per ball in play.
function sprayChartSvg(s, plays) {
    const cx = 160, cy = 228, R = 190, Rin = 80, Rmid = 135;
    const zones = H_ZONES.map((k, i) => ({ k, a0: -45 + i * 18, a1: -27 + i * 18, n: s.z[k] || 0 }));
    const denom = s.dirN;
    let g = "";
    for (const w of zones) {
        const share = denom > 0 ? w.n / denom : 0;
        const op = (0.06 + 0.5 * share).toFixed(2);
        g += '<path d="' + fanPath(cx, cy, R, w.a0, w.a1) + '" fill="var(--teal)" fill-opacity="' + op + '" stroke="var(--navy)" stroke-width="0.8" stroke-opacity="0.55"></path>';
    }
    g += '<path d="' + fanPath(cx, cy, Rin, -45, 45) + '" fill="var(--soft)" fill-opacity="0.7" stroke="none"></path>';
    g += '<path d="' + arcPath(cx, cy, Rin, -45, 45) + '" fill="none" stroke="var(--navy)" stroke-width="1.6"></path>';
    g += '<path class="gapline" d="' + arcPath(cx, cy, Rmid, -45, 45) + '" fill="none" stroke="var(--navy)" stroke-width="1.2" stroke-dasharray="5 4" stroke-opacity="0.8"></path>';
    g += '<path d="' + arcPath(cx, cy, R, -45, 45) + '" fill="none" stroke="var(--navy)" stroke-width="1.6"></path>';
    const lx = polarX(cx, R, -45).toFixed(1), ly = polarY(cy, R, -45).toFixed(1);
    const rx = polarX(cx, R, 45).toFixed(1), ry = polarY(cy, R, 45).toFixed(1);
    g += '<path d="M ' + cx + " " + cy + " L " + lx + " " + ly + " M " + cx + " " + cy + " L " + rx + " " + ry + '" fill="none" stroke="var(--navy)" stroke-width="1.6"></path>';
    g += '<polygon points="' + cx + "," + (cy + 3) + " " + (cx - 7) + "," + (cy - 6) + " " + cx + "," + (cy - 12) + " " + (cx + 7) + "," + (cy - 6) + '" fill="var(--navy)"></polygon>';
    // depth labels just outside the right foul line
    [["Infield", 50], ["Gap", 108], ["Long", 163]].forEach((d) => {
        g += '<text x="' + polarX(cx, d[1], 52).toFixed(1) + '" y="' + polarY(cy, d[1], 52).toFixed(1) + '" font-size="10" font-weight="700" fill="var(--sub)" text-anchor="start">' + d[0] + "</text>";
    });
    // dots
    const band = { HInf: [30, 72], HGap: [88, 128], HLong: [142, 182] };
    const groups = {};
    const order = [];
    for (const p of (plays || [])) {
        if (p.type !== "H" || H_ZONES.indexOf(p.dir) < 0)
            continue;
        const key = p.dir + "|" + (p.depth || "");
        if (!groups[key]) { groups[key] = []; order.push(key); }
        groups[key].push(p);
    }
    let dots = "";
    for (const key of order) {
        const list = groups[key];
        const zi = H_ZONES.indexOf(key.split("|")[0]);
        const a0 = -45 + zi * 18;
        const depth = key.split("|")[1];
        const b = band[depth] || null;
        list.forEach((p, j) => {
            const m = list.length;
            const ang = a0 + 18 * ((j + 1) / (m + 1));
            const r = b ? b[0] + (b[1] - b[0]) * (m === 1 ? 0.5 : 0.2 + 0.6 * ((j % 3) / 2)) : Rmid;
            const x = polarX(cx, r, ang).toFixed(1), y = polarY(cy, r, ang).toFixed(1);
            const col = SPRAY_DOT[p.power || ""];
            if (col)
                dots += '<circle class="dot" cx="' + x + '" cy="' + y + '" r="5" fill="' + col + '" stroke="#fff" stroke-width="1.4"></circle>';
            else
                dots += '<circle class="dot" cx="' + x + '" cy="' + y + '" r="4.5" fill="#fff" stroke="var(--navy)" stroke-width="1.6"></circle>';
        });
    }
    let labels = "";
    for (const w of zones) {
        const mid = (w.a0 + w.a1) / 2;
        const tx = polarX(cx, R + 13, mid).toFixed(1), ty = (polarY(cy, R + 13, mid) + 4).toFixed(1);
        const pct = denom > 0 ? Math.round((w.n / denom) * 100) + "%" : "—";
        labels += '<text x="' + tx + '" y="' + ty + '" text-anchor="middle" font-size="12" font-weight="700" fill="var(--text)">' + hitZoneShort(w.k) + " " + pct + "</text>";
    }
    const aria = "Spray chart: " + H_ZONES.map((k) => sprayCountLab(ZONE_TITLE[k], s.z[k] || 0, s.dirN)).join(", ");
    return '<svg viewBox="0 0 320 240" width="100%" height="auto" role="img" aria-label="' + aria.replace(/"/g, "") + '" preserveAspectRatio="xMidYMid meet">' + g + dots + labels + "</svg>";
}
function sprayLegendHtml() {
    const sw = (c, t, hollow) => '<span class="lg"><span class="lgdot" style="background:' + (hollow ? "#fff" : c) + ";border-color:" + (hollow ? "var(--navy)" : "#fff") + '"></span>' + t + "</span>";
    return '<div class="spray-legend">' + sw(SPRAY_DOT.HHard, "Hard") + sw(SPRAY_DOT.HAvg, "Average") + sw(SPRAY_DOT.HWeak, "Weak") + sw("", "Power not noted", true) + '<span class="lg">┄ Gap | Long split</span></div>';
}
function sprayChartHtml(plays, compact) {
    const s = sprayStats(plays);
    if (s.total <= 0)
        return "";
    const cls = compact ? "spray compact" : "spray";
    let h = '<div class="' + cls + '" data-spray="1">';
    if (!compact)
        h += sprayChartSvg(s, plays) + sprayLegendHtml();
    h += '<div class="spray-labs">' + H_ZONES.filter((k) => !compact || (s.z[k] || 0) > 0 || k === "HL" || k === "HC" || k === "HR").map((k) => sprayCountLab(ZONE_TITLE[k], s.z[k] || 0, s.dirN)).join(" · ") + "</div>";
    const extra = [];
    if (s.ha > 0)
        extra.push("All fields " + s.ha);
    if (s.hns > 0)
        extra.push("Not Sure " + s.hns);
    if (extra.length)
        h += '<div class="spray-extra">' + extra.join(" · ") + "</div>";
    if (s.depthN > 0)
        h += '<div class="spray-split">' + [sprayCountLab("Infield", s.inf, s.depthN), sprayCountLab("Gap", s.gap, s.depthN), sprayCountLab("Long", s.long, s.depthN)].join(" · ") + "</div>";
    if (s.powerN > 0)
        h += '<div class="spray-split">' + [sprayCountLab("Hard", s.hard, s.powerN), sprayCountLab("Average", s.avg, s.powerN), sprayCountLab("Weak", s.weak, s.powerN)].join(" · ") + "</div>";
    const kb = H_KIND.filter((k) => s.kinds[k]).map((k) => k + " " + s.kinds[k]);
    if (kb.length)
        h += '<div class="spray-split">Hit types: ' + kb.join(" · ") + "</div>";
    if (s.resultN > 0 || s.unknown > 0) {
        const bits = [];
        if (s.hit > 0)
            bits.push("Hit " + s.hit);
        if (s.s1 > 0)
            bits.push("1B " + s.s1);
        if (s.s2 > 0)
            bits.push("2B " + s.s2);
        if (s.s3 > 0)
            bits.push("3B " + s.s3);
        if (s.hr > 0)
            bits.push("HR " + s.hr);
        if (s.k > 0)
            bits.push("Struck out " + s.k);
        if (s.out > 0)
            bits.push("Out " + s.out);
        if (s.err > 0)
            bits.push("Error " + s.err);
        if (s.fc > 0)
            bits.push("FC " + s.fc);
        if (s.efc > 0)
            bits.push("E-FC " + s.efc);
        if (s.bb > 0)
            bits.push("Walked " + s.bb);
        if (s.unknown > 0)
            bits.push("Result unknown " + s.unknown);
        if (s.hitRate !== null)
            bits.push("Hit rate " + Math.round(s.hitRate * 100) + "%");
        const line = battingLine(s);
        if (line)
            bits.push(line);
        h += '<div class="spray-split">' + bits.join(" · ") + "</div>";
    }
    if (!compact || s.dirN >= 3)
        h += '<div class="spray-note">' + s.note + "</div>";
    h += "</div>";
    return h;
}
// ---------- v14 Player Summary: plain-English scouting takeaways from logged balls in play ----------
function spotName(dir, depth) {
    const z = ZONE_SPOT[dir] || "";
    if (depth === "HGap")
        return "the " + z + " gap";
    if (depth === "HLong")
        return "deep " + z;
    if (depth === "HInf")
        return z === "center" ? "the infield up the middle" : "the infield, " + z + " side";
    return z === "center" || z === "left-center" || z === "right-center" ? z : z + " field";
}
function capFirst(t) { return t ? t.charAt(0).toUpperCase() + t.slice(1) : t; }
function pctOf(a, b) { return b > 0 ? Math.round((a / b) * 100) : 0; }
function powerPhrase(list) {
    let hard = 0, avg = 0, weak = 0;
    list.forEach((p) => { if (p.power === "HHard") hard++; else if (p.power === "HAvg") avg++; else if (p.power === "HWeak") weak++; });
    const n = hard + avg + weak;
    if (n === 0)
        return "";
    if (hard / n >= 0.5)
        return "hard " + pctOf(hard, n) + "% of the time";
    if ((hard + avg) / n >= 0.5)
        return "average to hard " + pctOf(hard + avg, n) + "% of the time";
    return "weak " + pctOf(weak, n) + "% of the time";
}
function sideLean(list) {
    let l = 0, c = 0, r = 0;
    list.forEach((p) => { if (p.dir === "HL" || p.dir === "HLC") l += p.dir === "HL" ? 1 : 0.75; if (p.dir === "HLC" || p.dir === "HC" || p.dir === "HRC") c += p.dir === "HC" ? 1 : 0.25; if (p.dir === "HR" || p.dir === "HRC") r += p.dir === "HR" ? 1 : 0.75; });
    const n = list.length;
    if (!n)
        return "";
    if (l / n >= 0.55 && l > r)
        return "left";
    if (r / n >= 0.55 && r > l)
        return "right";
    if (c / n >= 0.5)
        return "middle";
    return "";
}
function playerSummary(plays) {
    const bip = (plays || []).filter((p) => p.type === "H" && H_ZONES.indexOf(p.dir) >= 0);
    const N = bip.length;
    if (N < 2)
        return { ready: false, n: N, lines: ["Log 2+ at-bats with spray direction to generate a hitting summary."], infield: "", outfield: "" };
    const lines = [];
    const groups = {};
    const order = [];
    bip.forEach((p) => { const k = p.dir + "|" + (p.depth || ""); if (!groups[k]) { groups[k] = []; order.push(k); } groups[k].push(p); });
    order.sort((a, b) => groups[b].length - groups[a].length || H_ZONES.indexOf(a.split("|")[0]) - H_ZONES.indexOf(b.split("|")[0]));
    const k1 = order[0];
    const g1 = groups[k1];
    const pw = powerPhrase(g1);
    let l1 = "Hits to " + spotName(k1.split("|")[0], k1.split("|")[1]) + " most often (" + g1.length + " of " + N + ", " + pctOf(g1.length, N) + "%)" + (pw ? ", " + pw : "") + ".";
    if (order.length > 1) {
        const k2 = order[1];
        l1 += " " + capFirst(spotName(k2.split("|")[0], k2.split("|")[1]).replace(/^the /, "")) + " otherwise (" + groups[k2].length + ").";
    }
    lines.push(l1);
    const inf = bip.filter((p) => p.depth === "HInf");
    const of = bip.filter((p) => p.depth === "HGap" || p.depth === "HLong");
    const infWeak = inf.filter((p) => p.power === "HWeak").length;
    const infHard = inf.filter((p) => p.power === "HHard").length;
    const infPow = inf.filter((p) => !!p.power).length;
    if (inf.length) {
        let t = "Infield balls: " + inf.length + " of " + N + ".";
        if (infPow && infWeak / infPow >= 0.5)
            t += " Usually weak (" + infWeak + " of " + infPow + "), likely mis-hits.";
        else if (infPow && infHard / infPow >= 0.5)
            t += " Usually hard (" + infHard + " of " + infPow + ").";
        else if (infPow)
            t += " Mixed contact.";
        const il = sideLean(inf);
        if (inf.length >= 2 && il && il !== "middle")
            t += " Mostly to the " + il + " side.";
        lines.push(t);
    }
    const gapN = of.filter((p) => p.depth === "HGap").length;
    const longN = of.length - gapN;
    if (of.length >= 2) {
        if (gapN / of.length >= 0.6)
            lines.push("Outfield balls drop in front (gap " + gapN + " of " + of.length + ").");
        else if (longN / of.length >= 0.6)
            lines.push("Outfield balls go deep (long " + longN + " of " + of.length + ").");
        else
            lines.push("Outfield balls split between gap (" + gapN + ") and long (" + longN + ").");
    }
    const s = sprayStats(plays || []);
    if (s.powerN >= 2)
        lines.push("Contact overall: hard " + pctOf(s.hard, s.powerN) + "%, average " + pctOf(s.avg, s.powerN) + "%, weak " + pctOf(s.weak, s.powerN) + "%.");
    if (s.resultN > 0) {
        const r = [];
        if (s.s1) r.push("1B " + s.s1);
        if (s.s2) r.push("2B " + s.s2);
        if (s.s3) r.push("3B " + s.s3);
        if (s.hr) r.push("HR " + s.hr);
        if (s.hit) r.push("Hit " + s.hit);
        if (s.out) r.push("Out " + s.out);
        if (s.err) r.push("Error " + s.err);
        if (s.fc) r.push("FC " + s.fc);
        if (s.efc) r.push("E-FC " + s.efc);
        if (s.k) r.push("Struck out " + s.k);
        if (s.bb) r.push("Walked " + s.bb);
        lines.push("Results: " + r.join(", ") + " · hit rate " + pctOf(s.hitsAll, s.resultN) + "%" + (battingLine(s) ? " · " + battingLine(s) : "") + ".");
    }
    // Positioning
    const lean = sideLean(bip);
    const iLean = inf.length >= 2 ? sideLean(inf) : lean;
    let infDepth = "normal depth";
    if (infPow && infWeak / infPow >= 0.5)
        infDepth = "in";
    else if (infPow && infHard / infPow >= 0.5)
        infDepth = "back";
    const allPow = s.powerN;
    let ofDepth = "normal depth";
    if ((of.length >= 2 && longN / of.length >= 0.5) || (allPow >= 2 && s.hard / allPow >= 0.6))
        ofDepth = "deep";
    else if (of.length >= 2 && gapN / of.length >= 0.6 && (!allPow || s.hard / allPow < 0.5))
        ofDepth = "shallow";
    const leanTxt = (x, verb) => x === "left" ? ", " + verb + " left" : x === "right" ? ", " + verb + " right" : x === "middle" ? ", pinched toward the middle" : ", straight up";
    const infield = "Infield should play " + infDepth + leanTxt(iLean, "shading toward the") + ".";
    const outfield = "Outfield should play " + ofDepth + leanTxt(lean, "bearing") + ".";
    if (N < 5)
        lines.push("Small sample: " + N + " balls in play so far.");
    return { ready: true, n: N, lines, infield, outfield };
}
function subObj(c, pre, keys) {
    const o = {};
    for (const k of keys)
        o[recLabel(k)] = cv(c, pre + "." + k);
    return o;
}
function structCounts(c) {
    return {
        CC: { total: cv(c, "CC"), hit: subObj(c, "CC", CC_HIT), throw: subObj(c, "CC", CC_TH), no_throw: cv(c, "CC.noThrow") },
        E: { total: cv(c, "E"), what: subObj(c, "E", E_WHAT), recovery: subObj(c, "E", E_REC), no_recovery: cv(c, "E.noRec") },
        GSt: cv(c, "GSt"), SPl: cv(c, "SPl"), GBR: cv(c, "GBR"), GTh: cv(c, "GTh"), Bkup: cv(c, "Bkup"), Bobble: { total: cv(c, "Bob"), hit: subObj(c, "Bob", CC_HIT) }, GoodBagCatch: cv(c, "GBag"), BadBagCatch: cv(c, "BBag"), BB: cv(c, "BB"), K: cv(c, "K"), H: { total: cv(c, "H"), dir: subObj(c, "H", H_DIR), depth: subObj(c, "H", H_DEPTH), power: subObj(c, "H", H_POWER), kind: subObj(c, "H.k", H_KIND), result: { Hit: cv(c, "H.Hit"), "1B": cv(c, "H.1B"), "2B": cv(c, "H.2B"), "3B": cv(c, "H.3B"), HR: cv(c, "H.HRun"), Out: cv(c, "H.Out"), "Error": cv(c, "H.Err"), FC: cv(c, "H.FC"), "Error/FC": cv(c, "H.EFC") } },
    };
}
function legacyText(t) {
    const s = TALLIES.filter((x) => (t[x.k] || 0) > 0).map((x) => x.label + " " + t[x.k]).join(" · ");
    return s ? "Legacy tallies: " + s : "";
}
function summarize(obs) {
    const tot = { cc: 0, md: 0, gt: 0, bt: 0, gr: 0, hs: 0 };
    const arm = {};
    const hands = {};
    const hustle = {};
    const run = {};
    const played = {};
    const all = [];
    const scouts = {};
    let moraleN = 0;
    const makeupN = {};
    for (const o of obs) {
        const sn = isJulia(o.scout) ? "Julia" : o.scout.trim();
        scouts[sn] = (scouts[sn] || 0) + 1;
        for (const x of TALLIES)
            tot[x.k] += o.t[x.k] || 0;
        for (const p of o.plays)
            all.push(p);
        if (o.arm)
            arm[o.arm] = (arm[o.arm] || 0) + 1;
        if (o.hands)
            hands[o.hands] = (hands[o.hands] || 0) + 1;
        if (o.hustle)
            hustle[o.hustle] = (hustle[o.hustle] || 0) + 1;
        if (o.run)
            run[o.run] = (run[o.run] || 0) + 1;
        if (o.morale)
            moraleN += 1;
        for (const k of cleanMakeup(o.makeup))
            makeupN[k] = (makeupN[k] || 0) + 1;
        for (const pos of o.pos)
            played[pos] = (played[pos] || 0) + 1;
    }
    const c = tallyPlays(all);
    // Good: CC with GTh or with no throw, GSt, SPl, GBR, plus half credit for E with GRec. Bad: CC with ETh, E with BRec, Neither, or no recovery choice. Legacy tallies still count.
    let good = tot.cc + tot.gt + tot.gr;
    let bad = tot.md + tot.bt + tot.hs;
    for (const p of all) {
        if (p.type === "CC") {
            if (p.throw === "ETh")
                bad += 1;
            else
                good += 1;
        }
        else if (p.type === "E") {
            if (p.rec === "GRec") {
                good += 0.5;
                bad += 0.5;
            }
            else
                bad += 1;
        }
        else if (SINGLES.indexOf(p.type) >= 0)
            good += 1;
        else if (p.type === "GBag")
            good += 1; // v17: good catch at bag is a good fielding play
        else if (p.type === "BBag")
            bad += 1; // v17: bad catch at bag is a bad fielding play
    }
    const n = good + bad;
    const share = (good + 2) / (n + 4);
    let suggested = "";
    let why = "";
    if (n < 8) {
        why = "Needs at least 8 plays (" + n + " so far).";
    }
    else {
        suggested = share >= 0.8 ? "A" : share >= 0.62 ? "B" : "C";
        why = fmt1(good) + " good plays of " + n + " (" + Math.round((good / n) * 100) + "%; an E with GRec counts half).";
    }
    const playedTxt = Object.keys(played).sort((a, b) => played[b] - played[a]).map((k) => k + " (" + played[k] + ")").join(", ");
    return { tot, c, good, bad, n, share, arm: topKey(arm), hands: topKey(hands), hustle: topKey(hustle), run: topKey(run), played: playedTxt, scouts, suggested, why, morale: moraleN, makeup: makeupN };
}

// ---------- Sync core (shared by the app and the Apps Script server; pure functions) ----------
// Draft sync rule: drafts sync per player (Julia's devices together; each scout's devices together).
// For each player the newest of { every device's draft (by draft.u), the newest draft deletion (dd[player]) } wins.
// A draft is deleted (dd[player] = time) when it is saved as an observation, cleared, or emptied.
// So a draft started on the iPhone shows up on the iPad, and once saved on either one it disappears everywhere.
function cleanDD(raw) {
  const out = {};
  if (raw && typeof raw === "object") {
    for (const k of Object.keys(raw)) {
      const v = raw[k];
      if (typeof v === "number" && isFinite(v) && v > 0) out[k] = v;
    }
  }
  return out;
}
function mergeDrafts(aDrafts, aDD, bDrafts, bDD) {
  const dd = Object.assign({}, aDD || {});
  const bdd = bDD || {};
  for (const k of Object.keys(bdd)) { if (!dd[k] || bdd[k] > dd[k]) dd[k] = bdd[k]; }
  const A = aDrafts || {};
  const B = bDrafts || {};
  const names = Object.keys(A);
  for (const k of Object.keys(B)) { if (names.indexOf(k) < 0) names.push(k); }
  const drafts = {};
  for (const k of names) {
    const a = A[k];
    const b = B[k];
    let best = a && b ? ((b.u || 0) > (a.u || 0) ? b : a) : (a || b);
    if (best && (dd[k] || 0) >= (best.u || 0) && dd[k]) best = null;
    if (best) drafts[k] = best;
  }
  return { drafts, dd };
}
function cleanDrafts(raw) {
  const out = {};
  if (raw && typeof raw === "object") {
    for (const k of Object.keys(raw)) { const c = cleanDraft(raw[k]); if (c) out[k] = c; }
  }
  return out;
}
// Server-side fold of stored packages. rows: [{ role: "owner"|"scout", scout: string, at: string, pkg: object }]
// Owner rows with a blank / "Julia" scout name are Julia's devices: full merge (fields, tombstones, observations).
// Other rows are scouts: only their own observations (scout forced to the row's scout name) and added players.
function foldPackages(rows) {
  const sorted = rows.slice().sort((x, y) => String(x.at || "").localeCompare(String(y.at || "")));
  let st = emptyState();
  let od = { drafts: {}, dd: {} };
  const sd = {};
  for (const r of sorted) {
    const pkg = r.pkg || {};
    const p = cleanState(pkg);
    const scout = (r.scout || "").trim();
    const full = r.role === "owner" && isJulia(scout);
    if (!full) {
      for (const k of Object.keys(p.ps)) {
        p.ps[k] = { obs: (p.ps[k].obs || []).map((o) => Object.assign({}, o, { scout: scout })) };
      }
      p.tomb = [];
    }
    st = mergeStates(st, p, full, full ? undefined : scout);
    const drafts = cleanDrafts(pkg.drafts);
    const dd = cleanDD(pkg.dd);
    if (full) od = mergeDrafts(od.drafts, od.dd, drafts, dd);
    else {
      const key = scout.toLowerCase();
      const cur = sd[key] || { drafts: {}, dd: {} };
      sd[key] = mergeDrafts(cur.drafts, cur.dd, drafts, dd);
    }
  }
  st.dev = ""; st.scout = "";
  return { state: st, ownerDrafts: od, scoutDrafts: sd };
}
// What the server sends back. Julia (owner key, blank scout name) gets everything plus her drafts.
// A scout gets only her own observations, the added players, and her own drafts (no grades, status, questions or other scouts' notes).
function responseFor(fold, role, scout) {
  const sc = (scout || "").trim();
  if (role === "owner" && isJulia(sc)) {
    return Object.assign({}, fold.state, { drafts: fold.ownerDrafts.drafts, dd: fold.ownerDrafts.dd });
  }
  const ps = {};
  for (const k of Object.keys(fold.state.ps)) {
    const mine = (fold.state.ps[k].obs || []).filter((o) => sameScout(o.scout, sc));
    if (mine.length) ps[k] = { obs: mine };
  }
  const d = fold.scoutDrafts[sc.toLowerCase()] || { drafts: {}, dd: {} };
  return { ps, added: fold.state.added, drafts: d.drafts, dd: d.dd, dev: "", scout: "", tomb: [] };
}
// Client side: fold the server response into this device's data. Local data is always kept first; newer edits win.
function applyRemoteState(local, remoteRaw, full, scout) {
  const remote = cleanState(remoteRaw);
  const merged = mergeStates(local, remote, full, full ? undefined : scout);
  const d = mergeDrafts(local.drafts, local.dd || {}, cleanDrafts(remoteRaw && remoteRaw.drafts), cleanDD(remoteRaw && remoteRaw.dd));
  merged.drafts = d.drafts;
  merged.dd = d.dd;
  return merged;
}


function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
function roleFor_(k) {
  var props = PropertiesService.getScriptProperties();
  var owner = props.getProperty("OWNER_KEY") || "";
  var scout = props.getProperty("SCOUT_KEY") || "";
  if (k && owner && k === owner) return "owner";
  if (k && scout && k === scout) return "scout";
  return "";
}
function sheet_(name, head) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName(name);
  if (!sh) {
    sh = ss.insertSheet(name);
    if (head) sh.getRange(1, 1, 1, head.length).setValues([head]);
  }
  return sh;
}
function chunks_(text) {
  var out = [];
  for (var i = 0; i < text.length; i += CHUNK) out.push(text.substring(i, i + CHUNK));
  if (!out.length) out.push("");
  return out;
}
function readRows_() {
  var sh = sheet_(PKG_SHEET, HEAD);
  var last = sh.getLastRow();
  if (last < 2) return [];
  var width = Math.max(sh.getLastColumn(), HEAD.length);
  var vals = sh.getRange(2, 1, last - 1, width).getValues();
  var rows = [];
  for (var i = 0; i < vals.length; i++) {
    var v = vals[i];
    if (!v[0]) continue;
    var n = Number(v[6]) || 0;
    var text = "";
    for (var c = 0; c < n; c++) text += String(v[HEAD.length + c] || "");
    var pkg = null;
    try { pkg = JSON.parse(text); } catch (err) { pkg = null; }
    if (!pkg) continue;
    rows.push({ rowId: String(v[0]), role: String(v[1]), scout: String(v[2] || ""), dev: String(v[3]), at: String(v[4] || ""), pkg: pkg, line: i + 2 });
  }
  return rows;
}
function writeRow_(rowId, role, scout, dev, at, pkg) {
  var sh = sheet_(PKG_SHEET, HEAD);
  var parts = chunks_(JSON.stringify(pkg));
  var values = [rowId, role, scout, dev, at, new Date().toISOString(), parts.length].concat(parts);
  var last = sh.getLastRow();
  var line = 0;
  if (last >= 2) {
    var ids = sh.getRange(2, 1, last - 1, 1).getValues();
    for (var i = 0; i < ids.length; i++) { if (String(ids[i][0]) === rowId) { line = i + 2; break; } }
  }
  if (!line) line = last + 1;
  var width = Math.max(sh.getLastColumn(), values.length);
  var padded = values.slice();
  while (padded.length < width) padded.push("");
  sh.getRange(line, 1, 1, width).setValues([padded]);
}
function readMerged_() {
  var sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(MERGED_SHEET);
  if (!sh || sh.getLastRow() < 2) return null;
  var width = sh.getLastColumn();
  var v = sh.getRange(2, 1, 1, width).getValues()[0];
  var n = Number(v[1]) || 0;
  var text = "";
  for (var c = 0; c < n; c++) text += String(v[2 + c] || "");
  try { return JSON.parse(text); } catch (err) { return null; }
}
function saveMerged_(state) {
  var sh = sheet_(MERGED_SHEET, ["savedAt", "chunks"]);
  var parts = chunks_(JSON.stringify(state));
  var values = [new Date().toISOString(), parts.length].concat(parts);
  sh.getRange(2, 1, 1, Math.max(sh.getLastColumn(), values.length)).clearContent();
  sh.getRange(2, 1, 1, values.length).setValues([values]);
}
function seedFor_(role, scout) {
  var list = typeof SEED_DATA !== "undefined" && SEED_DATA ? SEED_DATA : [];
  var asOf = typeof SEED_ASOF !== "undefined" ? SEED_ASOF : "";
  if (role === "owner" && isJulia(scout)) return { asOf: asOf, players: list };
  return { asOf: asOf, players: list.map(function (s) { return { n: s.n, t: s.t, st: "unrated", g: "", p: [], q: [], sn: "", stat: s.stat || "" }; }) };
}
function handle_(req) {
  if (typeof SEED_DATA !== "undefined" && SEED_DATA) SEED = SEED_DATA;
  var role = roleFor_(String(req.k || ""));
  if (!role) return { ok: false, error: "bad_key" };
  var action = String(req.action || "ping");
  if (action === "ping") return { ok: true, role: role, serverTime: Date.now() };
  var pkg = req.pkg && typeof req.pkg === "object" ? req.pkg : null;
  var scout = String(pkg ? (pkg.sc || "") : (req.sc || "")).trim().slice(0, 40);
  if (role === "scout" && isJulia(scout)) return { ok: false, error: "scout_name_required", role: role };
  var lock = LockService.getScriptLock();
  lock.waitLock(25000);
  try {
    if (action === "sync") {
      if (!pkg) return { ok: false, error: "no_package", role: role };
      var dev = String(pkg.dev || "").replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 24);
      if (!dev) return { ok: false, error: "no_device_id", role: role };
      writeRow_(role + ":" + dev, role, scout, dev, String(pkg.at || new Date().toISOString()), pkg);
    } else if (action !== "pull") {
      return { ok: false, error: "bad_action", role: role };
    }
    // The last merged state is the base, so nothing is lost if a device is reset and sends an empty package.
    var rows = readRows_();
    var base = readMerged_();
    if (base) rows.unshift({ rowId: "merged", role: "owner", scout: "", dev: "", at: "", pkg: base });
    var fold = foldPackages(rows);
    if (action === "sync") {
      try { saveMerged_(Object.assign({}, fold.state, { drafts: fold.ownerDrafts.drafts, dd: fold.ownerDrafts.dd })); } catch (err) { /* backup copy only */ }
    }
    return { ok: true, role: role, state: responseFor(fold, role, scout), seed: seedFor_(role, scout), serverTime: Date.now() };
  } finally {
    lock.releaseLock();
  }
}
function doPost(e) {
  var req = {};
  try { req = JSON.parse((e && e.postData && e.postData.contents) || "{}"); } catch (err) { return json_({ ok: false, error: "bad_json" }); }
  try { return json_(handle_(req)); } catch (err) { return json_({ ok: false, error: "server_error", detail: String(err) }); }
}
function doGet(e) {
  var p = (e && e.parameter) || {};
  try { return json_(handle_({ k: p.k, action: p.action || "ping", sc: p.sc })); } catch (err) { return json_({ ok: false, error: "server_error", detail: String(err) }); }
}
