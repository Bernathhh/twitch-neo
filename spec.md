# spec.md — Twitch Neo Technical Specification

## 1. Platform & Build Target
- **App ID:** `tv.twitch.neo` (`assets/appinfo.json`), `type: web`, `vendorExtension.allowCrossDomain: true`, `disableBackHistoryAPI: true`, `enablePigScreenSaver: false`.
- **Runtime:** LG webOS `4.0+` Chromium `53+` (`webpack.config.js` Babel `@babel/preset-env` `targets.chrome: '53'`).
- **Stack:** Vanilla ES Modules + CSS, `hls.js ^1.5.17`, zero JS UI framework. Production bundle: `dist/bundle.js` + `dist/index.html` + `assets/*`.
- **Storage keys (`localStorage`):** `twitch_native_token`, `twitch_native_user`, `twitch_native_proxy_server`, `twitch_neo_preferred_quality`.

## 2. Module Map & Exported Contracts
| File | Exports / Core Symbols | Responsibility |
| :--- | :--- | :--- |
| `src/main.js` | `escapeHtml`, `TwitchNativeApp` | App init, view routing (`home`, `following`, `browse`, `category-streams`, `search`, `settings`, `auth`), OAuth UI, settings binding |
| `src/api/twitch_auth.js` | `getStoredToken`, `saveToken`, `clearToken`, `getStoredUser`, `saveUser`, `requestDeviceCode`, `stopPolling`, `startDeviceFlow` | Twitch TV OAuth Device Flow (`client_id: ue6666qo983tsx6so1t0vnawi233wa`, scope `user:read:follows`) via `twitch.tv/activate` |
| `src/api/twitch_gql.js` | `postGql`, `fetchTopStreams`, `fetchTopGames`, `fetchGameStreams`, `searchChannels`, `fetchPlaybackAccessToken`, `fetchCurrentUser`, `fetchFollowedStreams` | Twitch GQL (`gql.twitch.tv/gql`, `Client-Id: kimne78kx3ncx6brgo4mv6wki5h1ko`) |
| `src/api/reyohoho_proxy.js` | `PROXY_PROVIDERS`, `AD_FREE_BACKUP_URLS`, `REYOHOHO_SERVERS`, `getCurrentProxyServer`, `setCurrentProxyServer`, `testProxyPing`, `hasUltraHdVariants`, `getStreamUrlForResolution`, `fetchAdFreeMasterManifest`, `fetchCleanBackupMediaPlaylist`, `fetchLiveManifest` | Master playlist routing, multi-proxy failover, resolution matching, ad-free backup media fetch |
| `src/player/codecs.js` | `isAv1Codec`, `isHevcCodec`, `cleanHevcCodec`, `checkHevcSupported`, `patchMediaCodecs`, `patchMasterManifest`, `createManifestBlobUrl` | Strips `av01`/`av1`; normalizes Twitch HEVC -> `hvc1.1.6.L150.B0`; clamps AVC `>4.2` -> `2a`; patches `MediaSource` & `ManagedMediaSource` |
| `src/player/adblock_loader.js` | `analyzeAndFilterMediaPlaylist`, `filterAdMediaPlaylist`, `createAdBlockPlaylistLoader` | `Hls.js` `pLoader` wrapper; strips SSAI ad segments/maps/orphan PDT, sends `MarkAdCompleted` beacons once/adId, swaps all-ad pods cleanly |
| `src/player/tv_player.js` | `STORAGE_KEY_QUALITY`, `getPreferredQuality`, `setPreferredQuality`, `TvPlayer` | Fullscreen player, quality selection & toast, Stats for Nerds, buffer/watchdog recovery, codec-safe pipeline restart |
| `src/navigation/spatial_nav.js` | `SpatialNavigation` | 2D geometric D-pad nav (`#sidebar`, `.view-section.active`, modals), Back stack (`pushBackHandler`), text-input key preservation |
| `tools/gen-manifest.cjs` | CLI (`node tools/gen-manifest.cjs <out>`) | Generates `twitch.neo.manifest.json` with IPK filename + SHA-256 |
| `tests/spec-check.mjs` | Automated `spec.md` contract verifier | Enforces version parity, Section 2 symbol exports, Chrome 53 transpile, & core invariants |
| `tests/run-tests.mjs` | Node 22 + Babel CJS VM test harness | Unit tests for `codecs`, `adblock_loader`, `twitch_gql`, `reyohoho_proxy`, `tv_player`, `spatial_nav`, `main` |

## 3. Playback & Two-Layer AdBlock Architecture
1. **Playback Token (`twitch_gql.fetchPlaybackAccessToken`):**
   - Queries `popout` -> `embed` -> `site` **anonymously first** (`token = null`) so Twitch does not target SSAI user ads.
   - Falls back to user OAuth only if anonymous calls fail (e.g. subscriber-only restriction).
2. **Master Manifest Routing (`reyohoho_proxy.fetchLiveManifest`):**
   - Usher providers (`REYOHOHO_SERVERS`, expose 1440p HEVC): `proxy4`, `proxy7`, `proxy5`, `proxy6.rte.net.ru`. Auto-migrates legacy `luminous`/`usher` saved URLs to `proxy4`. Never sends `auth=`.
   - Ad-free direct providers (`AD_FREE_BACKUP_URLS`, cap 1080p60 AVC): `eu.luminous.dev` (`UA`), `eu2.luminous.dev` (`AL`), `as.luminous.dev` (`KZ`), `lb-as.cdn-perfprod.com` (kept `%3F`/`%26` encoded). 25s master cache per channel (`AD_FREE_MASTER_CACHE`).
   - Preferred quality `'1080p'` / `'720p'` -> tries ad-free endpoints first, ReYohoho fallback.
   - Preferred quality `'max'` / `'auto'` -> runs ReYohoho + `fetchAdFreeMasterManifest` in parallel. If ReYohoho exposes `>1080p` or `hev1`/`hvc1` (`hasUltraHdVariants`), returns ReYohoho manifest immediately; otherwise (`<=1080p` channels like AVC 1080p streams), swaps to the ad-free `Luminous`/`PerfProd` manifest with zero extra round-trip.
3. **Playlist Interceptor (`adblock_loader.createAdBlockPlaylistLoader`):**
   - Detects `AD_SIGNIFIERS`: `stitched-ad`, `EXT-X-CUE-OUT`, `twitch-stitched`, `twitch-maf-ad`, `X-TV-TWITCH-AD-`, `,Amazon`, `|Amazon`.
   - Partial ad polls (`liveFound > 0`): strips ad segments/cue tags/`#EXT-X-MAP`/`#EXT-X-TWITCH-PREFETCH:`/orphan `#EXT-X-PROGRAM-DATE-TIME:`, increments `#EXT-X-MEDIA-SEQUENCE` by leading skipped segments, deduplicates `MarkAdCompleted` GQL beacons by `adId`.
   - Full ad pod / commercial break (`liveFound === 0`, `needsBackup: true`):
     - If active level is **HEVC** (`isHevcCodec` or `height >= 1440`): triggers rate-limited (`4s` cooldown) `onHevcAdBreak()` -> `TvPlayer._fallbackToStableQuality()` (steps down cleanly to `1080p AVC`), keeping `<3.5s` `lastCleanText` bridge so Hls.js never throws `LEVEL_EMPTY_ERROR`.
     - If active level is **AVC**: asynchronously calls `fetchCleanBackupMediaPlaylist(channel, height, fps)` and returns clean ad-free TS segments instead of `"Commercial break in progress"`.
   - Resets `lastCleanText` cache immediately on channel change (`recoveryCache.lastChannel !== streamCtx.channel`).

## 4. Video Pipeline, Quality & Recovery (`TvPlayer`)
- **Hls.js tuning:** `enableWorker: false`, `lowLatencyMode: true`, `liveSyncDurationCount: 2`, `liveMaxLatencyDurationCount: 5`, `maxLiveSyncPlaybackRate: 1.06`, `liveDurationInfinity: true`, `maxBufferLength: 8`, `maxMaxBufferLength: 12`, `maxBufferSize: 20MB`, `backBufferLength: 3`, `frontBufferFlushThreshold: 10`, `highBufferWatchdogPeriod: 0`, `nudgeMaxRetry: 0`, timeouts `12s`/`10s`/`10s`.
- **Direct variant loading:** `createManifestBlobUrl` rewrites master codecs only; variant media URLs stay unproxied direct CDN links.
- **Codec safety:** `_selectQualityLevel` checks `prevIsHevc !== nextIsHevc`; crossing `HEVC <-> AVC` runs `_cleanPipelineRestart()` (`hls.destroy()`, `videoEl.removeAttribute('src')`, `videoEl.load()`, `150ms` delay before `_initHls`) so Starfish GStreamer releases hardware context cleanly. Same-codec switches are instant (`hls.currentLevel = idx`).
- **Error & Stall Watchdog:**
  - `watchdogInterval` (1s): 5s frozen `currentTime` -> `startLoad()` + `play()`; 10s -> `_fallbackToStableQuality()` (`1440 -> 1080 -> 720 -> 480`).
  - Fatal Hls errors: `404`/`410` -> offline message; network `<=2` retries `startLoad()`, `3rd` calls `reload()`; 1st `MEDIA_ERROR` -> `recoverMediaError()`, 2nd -> `_fallbackToStableQuality()`.

## 5. UI, Styling & Remote Controls
- **CSS performance (`src/style/grid.css`):** Cards use `contain: layout style paint; content-visibility: auto`, thumbnails `contain: strict`, `decoding="async" loading="lazy"`.
- **webOS Keycodes (`src/navigation/spatial_nav.js`):** Back `461`/`27`/`8` (when outside `<input>`), OK `13`, Arrows `37..40`, Green `404` (Quality modal), Yellow `405` (Stats overlay), Red `403` (Reload), Stop `413` (Close player), Play/Pause `415`/`19`/`406`/`10252`/`179`/`Space` (outside `<input>`).
- **Nav boundary rules:** Vertical `Up` inside `#main-content` never jumps diagonally into `#sidebar`; horizontal `Left` skips to `#sidebar` cleanly; dialog Back handler restores focus to trigger button.

## 6. Build & Distribution
- `npm test`: runs `tests/spec-check.mjs` (`5` `spec.md` contract & Chrome 53 checks) followed by `tests/run-tests.mjs` (`15` unit tests). Enforced on every push via `.githooks/pre-push`. `tests/*` must not be modified without explicit user permission.
- `npm run release`: `webpack --mode=production` -> `ares-package -n dist` -> `node tools/gen-manifest.cjs twitch.neo.manifest.json`.
- `apps.json`: Homebrew Channel repo feed (must keep matching `version`, `ipkUrl`, `manifestUrl`, `ipkHash.sha256`, exact `ipkSize` bytes).
