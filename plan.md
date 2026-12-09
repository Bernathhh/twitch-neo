# plan.md — Twitch Neo Project Plan

**Current Release:** `v1.0.18` (2026-12-08) • **Tests:** `4 spec checks + 12 unit tests` passing • **Package:** `tv.twitch.neo_1.0.18_all.ipk` (405,080 B)

## Completed Milestones
- **v1.0.0 – v1.0.3 (Core Client & TV UI):** Native webOS client (`tv.twitch.neo`), 10-foot UI, Twitch TV Device OAuth, `SpatialNavigation`, `apps.json`, low-latency Hls.js config, clean hardware pipeline restart on `HEVC <-> AVC` (`c6f55b5`, `ce1718d`).
- **v1.0.4 – v1.0.8 (1440p60 HEVC & Initial AdBlock):** Unthrottled `1440p60` restoration via `popout` token & ReYohoho, quality preference (`max` default), quality toast pill, initial playlist ad interceptor (`1577579`..`1792a15`).
- **v1.0.9 – v1.0.17 (Performance, Stability & Test Suite):** Zero-jank CSS containment grid scroll (`fddf4cd`), spinner debounce & instant startup (`9f93093`), AVC level clamping + removal of variant proxying & usher `auth=` (`f454dbf`), navigation/watchdog/webOS 4+ polish + Node unit test suite (`ecc208f`).
- **v1.0.18 (1080p Zero-Ad Routing & Backup Swap):** Automatic parallel `Luminous`/`PerfProd` routing for `<=1080p` channels, async clean backup media swap in `AdBlockPlaylistLoader`, safe HEVC->AVC stepdown on midroll ad pods (`19c9448`).

## Active Verification Checklist (Requires Real LG webOS TV)
- [ ] Verify `1080p`-only channel (e.g. `nybergdm`) starts cleanly without `"Commercial break in progress"` and shows `eu.luminous.dev` in Stats overlay.
- [ ] Verify `1440p60 HEVC` channel starts at `1440p60 [HEVC]` via `proxy4.rte.net.ru` and handles midroll ad pods without freezes or Commercial Break slate.
- [ ] Verify manual Quality Dialog switching (`1440p HEVC <-> 1080p60 AVC`) and spinner hiding after first buffered frame.
- [ ] Verify fast scrolling in «Отслеживаемые» / «Категории» stays responsive with zero focus loss.

## Planned Backlog (Priority Order)
1. **Live Proxy Health Probe Script (Low-effort, High-value):** Add optional `npm run probe:streams` script in `tools/` to test `gql` + `proxy4..7` + `luminous` + `perfprod` HTTP status & country headers from CLI before releasing.
2. **Smart Recovery Back to 1440p after Midroll (Nice-to-have):** Currently an HEVC midroll drops to `1080p AVC` cleanly for stability; explore timed probe (~120s) to notify or optionally restore `1440p` once ad pod ends, only if `Luminous` isn't already preferred.
3. **Extended Unit Tests:** Cover `twitch_auth.js` device-flow polling states (`authorization_pending`, `slow_down`, `expired_token`) and `TvPlayer` watchdog stall/fatal `MEDIA_ERROR` transitions in `tests/run-tests.mjs`.
4. **Channel-Specific Stream Offline/VOD State & UI Polish:** Check edge cases when a live followed channel goes offline mid-browse or search returns empty state.

## Non-Goals / Guardrails
- No React/Vue/heavy runtime bundles (keep `<500 KB` IPK and fast cold start on webOS).
- Never proxy media `.ts`/`.m4s` video chunks when direct Twitch edge CDN works cleanly.
- Never run `ares-install` or duplicate full changelogs into `README.md`.
