---
name: twitch-stream-debug
description: >-
  Diagnose Twitch Neo stream startup, 1440p/1080p quality drops, Commercial break slates, and HEVC/AVC MSE errors.
  Use when debugging playback issues, proxy routes, GQL tokens, or AdBlock playlist filtering.
---

# twitch-stream-debug

## Triage Order (Lowest Token Cost First)
1. Check `spec.md` sections 3–4 instead of re-reading full source files.
2. Probe live endpoints with `curl` / `python3` before editing heuristics:
   - GQL anonymous `streamPlaybackAccessToken` (`Client-Id: kimne78kx3ncx6brgo4mv6wki5h1ko`, `playerType: popout`).
   - ReYohoho (`https://proxy4.rte.net.ru/https://usher.ttvnw.net/api/channel/hls/<ch>.m3u8?...&supported_codecs=h265,h264`) for `>1080p` / `hev1`.
   - Ad-free backup (`https://eu.luminous.dev/playlist/<ch>?allow_source=true&allow_audio_only=true&allow_spectre=false&fast_bread=true&type=any&player=twitchweb`, `lb-as.cdn-perfprod.com` keeping `%3F`/`%26` encoded) for `<=1080p` / AVC swaps.
3. Verify failure layer:
   - Wrong variant ceiling (`1440p` dropped or `160p` selected) -> check `twitch_gql.js` anonymous token, `reyohoho_proxy.hasUltraHdVariants`, `tv_player._pickBestLevelForHeight`.
   - `"Commercial break in progress"` -> check `fetchLiveManifest` routing + `adblock_loader.analyzeAndFilterMediaPlaylist` (`AD_SIGNIFIERS`, `liveFound === 0`, async `fetchBackupPlaylist`).
   - Decoder freeze / green artifacts -> check `codecs.js` normalization & `tv_player._cleanPipelineRestart` (`prevIsHevc !== nextIsHevc`).
4. Add regression test in `tests/run-tests.mjs` and run `npm test`.
