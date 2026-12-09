# progress.md — Change Log (Reverse Chronological)
<!-- Prepend new entries directly below this header. Keep each entry <= 5 lines. Agents: read lines 1-45 only unless auditing older releases. -->

## 2026-12-09 — Locked Baseline Test Suite & Ask-First Policy
- **Changed:** Expanded baseline to 5 spec checks (`tests/spec-check.mjs`) + 15 unit tests (`tests/run-tests.mjs` covering `twitch_auth` Device OAuth, `_fallbackToStableQuality`, Hls.js bounds, GQL anon playerType order), removed Homebrew `node -v` noise in `.githooks/pre-push`, and locked `tests/*` behind explicit user permission + Ask-First rules in `AGENTS.md`/`agent.md`/`spec.md`.
- **Why:** Freeze tests as an unmodifiable specification baseline and require asking the user before changing tests or contracts.
- **Files:** `tests/spec-check.mjs`, `tests/run-tests.mjs`, `.githooks/pre-push`, `AGENTS.md`, `agent.md`, `spec.md`, `plan.md`, `progress.md`, `.agents/skills/project-memory-sync/SKILL.md`.
- **Verified:** `npm test` (5/5 spec checks + 15/15 unit tests) + live `.githooks/pre-push` on `git push`.

## 2026-12-09 — Automated Spec Tests & Pre-Push Hook (0974f6a)
- **Changed:** Added `tests/spec-check.mjs` verifying `spec.md` §1-§6 contracts (version/manifest parity, exported symbols, Chrome 53 Babel compile, AdBlock/MSE/UI/keycode invariants); wired into `npm test` and `.githooks/pre-push`.
- **Why:** Block pushes automatically whenever code or docs drift from specification.
- **Files:** `tests/spec-check.mjs`, `.githooks/pre-push`, `package.json`, `AGENTS.md`, `agent.md`, `spec.md`, `plan.md`, `progress.md`, `.agents/skills/webos-release/SKILL.md`.
- **Verified:** `npm test` (4/4 spec checks + 12/12 unit tests passed) and live `git push` triggered `.githooks/pre-push`.

## 2026-12-09 — Project Memory & Token-Efficient Docs (760f60e)
- **Changed:** Added `AGENTS.md` (~2.1 KB auto-loaded rules), `agent.md`, `spec.md`, `plan.md`, `progress.md`, `skills.md`, and progressive-disclosure `.agents/skills/*/SKILL.md`.
- **Why:** Preserve architecture, invariants, and history across sessions with minimal token burn.
- **Verified:** Docs verified against source & `git log`; `npm test` 12/12 passed.

## 2026-12-08 — v1.0.18: Eliminate 1080p Commercial Break & Backup Swap (`19c9448`)
- **Changed:** Upgraded `fetchLiveManifest` to run parallel ad-free `Luminous`/`PerfProd` check and route `<=1080p` channels (e.g. `nybergdm`) off DE/FI proxies while keeping `proxy4` for `1440p HEVC`. Added async AVC clean backup swap (`fetchCleanBackupMediaPlaylist`) + HEVC stepdown (`onHevcAdBreak`) and per-channel cache reset in `adblock_loader.js`.
- **Why:** Pure 1080p channels received DE/FI Twitch SSAI commercials when routed through ReYohoho and raw ad playlists leaked through when `liveFound === 0`.
- **Files:** `src/api/reyohoho_proxy.js`, `src/player/adblock_loader.js`, `src/player/tv_player.js`, `tests/run-tests.mjs`, `apps.json`, `README.md`, Desktop `tv.twitch.neo_1.0.18_all.ipk` & manifest.
- **Verified:** `npm test` (12/12 passed), `npm run release` (405,080 B IPK), pushed `main`, published GH release `v1.0.18`.

## 2026-11-24 — v1.0.17: Comprehensive Polish, Watchdog & Unit Tests (`ecc208f`)
- **Changed:** Improved `spatial_nav.js` Back/input handling & diagonal Up prevention, added MSE/watchdog/fatal error recovery in `tv_player.js`, fixed UI button overflow & webOS 4+ CSS compatibility, created Babel+VM test runner `tests/run-tests.mjs`.
- **Verified:** `npm test` (11/11 passed), `npm run release`, GH release `v1.0.17`.

## 2026-11-24 — v1.0.16: Remove Variant Proxying & Usher Auth (`f454dbf`)
- **Changed:** Stopped proxying variant chunklists/segments and removed user auth from ReYohoho `usher` requests; expanded ad beacon dedup + `EXT-X-MAP`/`PDT` filtering in `adblock_loader.js`.
- **Why:** Variant proxying + `auth=` triggered slower startup and Twitch SSAI targeting.

## 2026-11-24 — v1.0.13 – v1.0.15: Default Quality Fix, AVC Level Clamp & VAFT Iteration (`b82162c`..`1b35e41`)
- **Changed:** Fixed default quality downgrade to `160p`, clamped AVC level `>4.2` to `2a` (`avc1.64002a`/`4D402a`) in `codecs.js`, initialized explicit `startLevel` directly in `MANIFEST_PARSED`, synchronized `EXT-X-MEDIA-SEQUENCE` after stripped leading ads.

## 2026-11-23 – 2026-11-24 — v1.0.9 – v1.0.12: Grid Perf, Instant Start & UI Overflow Fix (`fddf4cd`..`d0a9f9a`)
- **Changed:** Added `contain: layout style paint` + `content-visibility: auto` + async image decoding for zero-jank scrolling in Followed/Browse grids (`fddf4cd`), spinner debounce & fast failover (`9f93093`), fixed button label clipping (`d0a9f9a`).

## 2026-11-22 — v1.0.0 – v1.0.8: Initial Build, 1440p60 HEVC, Quality UI & Initial AdBlock (`762255e`..`4bd8a93`)
- **Changed:** Built initial `tv.twitch.neo` app (`webpack` Chrome 53 + `hls.js`), `SpatialNavigation`, TV Device OAuth, `codecs.js` HEVC normalizer & `_cleanPipelineRestart` (`c6f55b5`), `apps.json`, ReYohoho `1440p60` `popout` playback (`1577579`), quality modal auto-focus + toast pill (`c014756`, `681178a`), initial playlist interceptor (`1792a15`).
