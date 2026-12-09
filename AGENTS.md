# Twitch Neo — Agent Bootstrap

Standalone LG webOS TV (`4.0+`, Chrome `53+`) native Twitch client (`tv.twitch.neo`). Zero frameworks; plain ES modules + `webpack` + `hls.js`.

## Progressive Context Routing (Low-Token Protocol)
- Do **not** scan the repo or read full files blindly. Use `grep -rn` first, then read `<100`-line slices.
- **Architecture, symbols, APIs, invariants:** read `spec.md`.
- **Roadmap, open tasks, on-TV checklist:** read `plan.md`.
- **Recent changes:** read only lines `1-45` of `progress.md` (reverse-chronological log).
- **Runbooks:** read `skills.md` or invoke matching workspace skill under `.agents/skills/`.

## Non-Negotiable Invariants
1. **No user auth on usher / playback ads:** `fetchPlaybackAccessToken()` queries anonymous (`popout` -> `embed` -> `site`) first; user OAuth is fallback only. `fetchLiveManifest()` must never send `auth=`.
2. **Preserve 1440p HEVC + Ad-Free 1080p:** Keep direct Twitch CDN media URLs (never proxy video chunks through ReYohoho). Use ReYohoho `usher` when `>1080p`/`HEVC` exists; route `<=1080p` streams cleanly via ad-free `Luminous`/`PerfProd`.
3. **Never mix HEVC & AVC on webOS MSE:** Crossing `HEVC <-> AVC` requires `_cleanPipelineRestart()` (150ms hardware release). On HEVC ad break, step down cleanly via `_fallbackToStableQuality()`, never splice AVC backup into HEVC `SourceBuffer`.
4. **Hls.js & CSS performance limits:** Keep `enableWorker: false`, 20 MB / 8–12s buffer bounds, `contain: layout style paint` + `content-visibility: auto` on grids. Transpile target stays `chrome: '53'`.
5. **Tests are locked (`tests/*`):** Do **NOT** modify, weaken, or rewrite files in `tests/` without explicit user approval. Run `npm test` (`spec-check.mjs` + `run-tests.mjs`) before every commit and push (enforced by `.githooks/pre-push`). If a test fails because a spec change is intentional, stop and ask the user first.
6. **Ask first & release hygiene:** Always ask the user whenever requirements, architecture, UX tradeoffs, spec edits, or test changes have any ambiguity. Never run `ares-install`. Do not add per-version changelogs to `README.md` (only bump version badge & `.ipk` filename).

## Toolchain
```sh
# Use nvm Node 22 if system /opt/homebrew node hits libsimdjson dyld errors:
export PATH="$HOME/.nvm/versions/node/v22.23.1/bin:$PATH"
npm test && npm run release
```

## Memory Sync After Every Task
1. Prepend a 3–5 line entry to **top** of `progress.md`.
2. Update `plan.md` / `spec.md` / `skills.md` only if scope, contracts, or workflows changed.
