# D2 Scouting App

A small phone web app for scouting softball players. It's one static `index.html` with no build step and no outside libraries. It works offline, saves on every tap, and syncs between devices through a Google Apps Script web app.

**This repository has no player data and no keys.** The player list and all notes live in a private Google Sheet and Apps Script project. The app downloads them only after it is given a valid key.

## Files

| File | Purpose |
|---|---|
| `index.html` | The whole app (HTML, CSS and JS) |
| `manifest.webmanifest`, `icon-*.png`, `hero.jpg` | Home-screen app icon and art |
| `sw.js` | Offline cache. **Bump `CACHE` (d2-scouting-v1 → v2 …) on every deploy** |
| `.nojekyll` | Tells GitHub Pages to serve the files as they are |
| `apps-script/Code.gs` | The sync server, pasted into Apps Script (see below) |

## Run locally

```
python3 -m http.server 8741
# open http://localhost:8741/
```

## Publish on GitHub Pages

1. Create a **public** repository named `d2-scouting-app`.
2. Commit the files above. Never commit `keys.txt`, `Seed.gs`, or screenshots; `.gitignore` already excludes `keys.txt` and `shots/`.
3. Go to Settings → Pages → Build and deployment → Source: **Deploy from a branch** → Branch `main`, folder `/ (root)` → Save.
4. The site will be at `https://<user>.github.io/d2-scouting-app/`. All paths are relative, so it works under that project path.

## Set up sync (Apps Script)

1. In Google Drive, create a Google Sheet named **D2 Scouting App Data**.
2. Open Extensions → Apps Script and replace `Code.gs` with `apps-script/Code.gs`.
3. Add a second script file named `Seed.gs` and paste in the **private** seed file. It is kept outside this repo.
4. Open Project Settings → Script properties and add `OWNER_KEY` and `SCOUT_KEY`. Their values are in the private `keys.txt`.
5. Choose Deploy → New deployment → type **Web app** → Execute as **Me** → Who has access **Anyone** → Deploy. Authorize it, then copy the `/exec` URL.
6. Anyone can reach the URL, but every request must carry a valid key. Wrong keys get `bad_key`.

## Connect a device

The Apps Script `/exec` URL is already built into the app, so a device only needs its key. Open a setup link once. The app saves the key, then removes it from the address bar:

```
https://juliasway.github.io/d2-scouting-app/#k=<OWNER_KEY>                    (owner devices)
https://juliasway.github.io/d2-scouting-app/#k=<SCOUT_KEY>&s=<ScoutName>     (a scout)
```

The full links (with the real keys) are in the private `keys.txt`. You can also paste the key into **Settings**. The sync-address field is optional; leave it blank to use the built-in URL, or fill it in to override. On an iPhone, open the link in Safari, tap Share, then Add to Home Screen.

The live site is https://juliasway.github.io/d2-scouting-app/.

## How data is kept safe

- Every change is saved right away to three places on the device (localStorage, sessionStorage, window.name) and to a separate backup key. Each save is read back to check it. If the check fails, a red "not saved" warning appears.
- Sync never deletes local data. The server merges every device's package into a **Merged** sheet, so a wiped device gets everything back.
- Settings → **Download backup** saves a JSON file. **Restore from backup** asks first and then *merges*; it never overwrites.

## Merge rules

- Observations are joined by id. For the same id, the newer `u` (updated time) wins. Only owner devices can delete.
- Player fields (status, grade, positions, likes, questions): the newer per-field time wins.
- Scouts can only add or edit their own observations and add players. They see only their own observations and drafts.
- Drafts (unsaved work on a player): for each player, the newest of each device's draft, or the latest "draft finished or cleared" time, wins. Owner devices share drafts with each other. Each scout's devices share hers. Scout drafts never reach the owner.

## v16 (December 2026)

- **Bkup and Bobble** are real fielding marks. They are buttons in the Fielding section and show in summaries, history and play edits. A Bobble can carry the ball type (Gr/LD/PF) and counts as neither a good nor a bad play.
- **Team lineups (`tl`)**: each team's last-used batting order and positions sync as a top-level `tl` block (owner only, newest per team wins). Scouts never receive it. v15 clients simply ignore it.
- **Quick At-Bat** lives in `quick/` (https://juliasway.github.io/d2-scouting-app/quick/): a big-tap page for recording one at-bat and its defenders from the stands, on iPhone or iPad. It has its own service worker (scope `quick/`, cache `d2-quick-atbat-v1`), and the main `sw.js` skips `/quick/` paths so the two never clash. It syncs through the same Apps Script web app with its own device id; entries edited in the main app are never overwritten. The roster comes from the server at runtime, so the page itself contains no player data.
- Connect Quick At-Bat once with `https://juliasway.github.io/d2-scouting-app/quick/#k=<OWNER_KEY>`. On iPhone and iPad, a Home Screen app keeps its own storage, so open the setup link inside the Home Screen app (or paste the key in its Settings).
- `apps-script/Code.gs` must be the v16 version before the v16 site goes live. An older server strips Bkup/Bobble and drops `tl`.
- `sw.js` cache names follow the app version (`d2-scouting-v16`).
