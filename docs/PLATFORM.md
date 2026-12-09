# start.ng platform notes

The [official start.ng documentation](https://start.ng/docs.md) defines the hosting,
identity and leaderboard contracts. Sky Combat uses the manual connect-page integration.
The game generates its own interface and posts messages to the start.ng connection frame.

## How a game is hosted

- A start.ng game is a **static website** in a **public GitHub repo**. There is no
  server code and the game never handles passwords.
- start.ng **never runs a build**. It looks for `index.html` at the repo top, then in
  `dist/`, `build/`, `docs/`, `out/` — in that order.
- A source `index.html` that loads `/src/main.js` is refused with **`needs_build`**.
- The game is served at `<name>.start.ng`, and **every push to the published branch
  is eligible for an automatic update** after the platform validates it.

## Rules for files

| Rule | Detail |
| --- | --- |
| Served types | `html htm css js mjs json map txt svg png jpg jpeg gif webp avif ico woff woff2 ttf otf mp3 ogg wav mp4 webm wasm` |
| Anything else | **Skipped** (and listed in the publish reply) |
| Size | ≤ 2,000 files, ≤ 100 MB total, ≤ 25 MB per file |
| Left out | hidden files and folders, `node_modules`, symlinks |
| Paths | **relative only** (`./game.js`, `assets/hero.png`) |
| Safety | files are scanned for known malware patterns before going live |

## Leaderboard

`startng.json` sits next to `index.html` and declares 1–5 columns:

| Field | Meaning |
| --- | --- |
| `key` | what the game sends: lowercase letters, digits and `_`, starting with a letter, ≤ 24 chars |
| `label` | the column title, ≤ 30 chars |
| `order` | `"highest"` (default) or `"lowest"` |
| `format` | optional: `"number"` (default) or `"time"` (seconds, shown as `m:ss`) |

- Players are ranked by the **first** stat; the rest break ties, then whoever got there first.
- A run is a set of **whole numbers, 0 – 1,000,000,000**. Missing or extra keys are refused (422).
- Only a signed-in player's **best run** is kept. Guests can read the board but not save.
- Scores go to start.ng. `localStorage` is per-browser and is for personal bests and
  progression only — other players never see it.

**This game declares three columns:**

```json
{ "leaderboard": { "stats": [
  { "key": "distance", "label": "Distance (m)", "order": "highest" },
  { "key": "coins",    "label": "Coins",        "order": "highest" },
  { "key": "kills",    "label": "Shootdowns",   "order": "highest" }
] } }
```

Distance is the headline statistic; coins and shootdowns break ties.

## Players

start.ng owns sign-in, and every game shows the player's character.

- **Connect page (used here):** a hidden `https://start.ng/connect` iframe, talked to
  with `postMessage`. Messages: `startng:whoami` → `startng:user`,
  `startng:score` → `startng:scoreSaved`, `startng:leaderboard` → `startng:leaderboardData`.
- **Every reply must be checked** against `e.origin === 'https://start.ng'` **and**
  `e.source === frame.contentWindow`, and matched by `requestId`.
- The connect page only answers games served from `*.start.ng`, so local play must
  fall back to offline/guest without stalling.
- `GET /games/{game}/player` (HTTP API) returns `{ id, name, style }` — **no `face` and
  no `account`**. Sky Combat uses the connect page to display the documented face and account.
- Guests see the guest look and a passive sign-in link. A player who opens `?guest` can
  go straight into a flight.
- The game refreshes on focus and visibility changes. It records the signed-in pilot when
  a flight starts, then refreshes identity before saving the frozen result. A guest flight or
  a flight whose account changed stays local.
- The ranked payload contains distance in metres, collected coins and kills. Wallet payouts,
  local records and aircraft purchases stay on the device.
- The board can use the public HTTP endpoint for read-only access outside the game host.
  A failed request shows an unavailable state with a retry. Normal play continues offline.

## Publishing

```
POST https://api.start.ng/games/check     same body as publish; publishes nothing
POST https://api.start.ng/games/publish   { "repo_url": "...", "name": "...", "branch": "..." }
```

- First publish of a repo → **202** with an `approve_url` a human opens **once**.
- After approval, subsequent updates can return **200**. Pushes must still pass the platform checks.
- `name` is optional and defaults to the repo name. `sky-combat-game` would publish as
  `sky-combat-game`, so the name is passed explicitly: **`sky-combat`** → `sky-combat.start.ng`.
- Errors worth knowing: `needs_build`, `no_index`, `password_field`, `obfuscated_code`,
  `hidden_program`, `malware`, `file_too_big`, `too_many_files`, `repo_too_big`,
  `name_taken`, `repo_linked`, `rate_limited`.
- Warnings worth knowing: `no_cover`, `no_start_ng_player`, `external_script`,
  `insecure_link`, `leaves_start_ng`.

## Decisions this project makes because of the above

1. **No `index.html` at the repo root.** Vite's entry is `src/index.html`
   (`root: 'src'`), so the only `index.html` start.ng can find is the built
   `dist/index.html`. This avoids the documented `needs_build` refusal.
2. **`base: './'`** in `vite.config.js`, so every emitted path is relative.
3. **`dist/` is committed**, and `.gitignore` deliberately does not exclude it.
4. **No `.glb`/`.gltf` files are shipped** — they are not on the served-type list.
   See [ASSETS.md](ASSETS.md).
5. **Three.js is bundled**, not loaded from a CDN, so there is no `external_script`
   warning and no dependency on another host.
6. **`startng.json` and `cover.png` live in `public/`**, which Vite copies into
   `dist/` so they sit next to the built `index.html`.
7. **Platform navigation is player-initiated.** The menu links to start.ng, sign-in uses
   the platform return link, and results link to the X composer with the game's start.ng page.
8. **`__PACKED_MODELS__` is injected at build time** so the game only fetches model
   payloads that exist. A speculative fetch would log a 404 in the player's console.

## Checklist before publishing

- [x] Built `index.html` committed, in `dist/`, runs with no build step
- [x] Relative paths; every file type on the served list; no secrets
- [x] `startng.json` with the three columns, copied into `dist/`
- [x] `cover.png` (16:10, 1600×1000) next to `index.html`
- [x] Public GitHub repo, pushed
- [x] `startng:whoami` on load with origin, frame source and request ID checked
- [x] Profile card with the player's face, name and `@account`
- [x] Guest look, sign-in link and public leaderboard
- [x] Visible start.ng back link and Share on X from results
- [ ] `POST /games/check` clean — run `npm run startng:check`
- [ ] Published with `npm run startng:publish`, `approve_url` opened once
