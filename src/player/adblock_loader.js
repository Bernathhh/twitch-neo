/**
 * AdBlock Playlist Interceptor (VAFT / ReYohoho Engine)
 * Strips SSAI stitched ads and Commercial Break slates from Twitch HLS media playlists
 */
import Hls from 'hls.js';
import { isHevcCodec } from './codecs';

const AD_SIGNIFIERS = [
  'stitched-ad',
  'EXT-X-CUE-OUT',
  'twitch-stitched',
  'twitch-maf-ad',
  'X-TV-TWITCH-AD-',
  ',Amazon',
  '|Amazon'
];

function sendAdCompletionBeacon(dateRangeLine, sentBeacons) {
  try {
    const idMatch = dateRangeLine.match(/ID="([^"]+)"/);
    const radMatch = dateRangeLine.match(/X-TV-TWITCH-AD-RADS-TOKEN="([^"]+)"/);
    if (!idMatch || !radMatch) return;

    const stitchedAdId = idMatch[1];
    if (sentBeacons) {
      if (sentBeacons.has(stitchedAdId)) return;
      if (sentBeacons.size > 100) sentBeacons.clear();
      sentBeacons.add(stitchedAdId);
    }

    const radToken = radMatch[1];

    const gqlBody = {
      query: `mutation MarkAdCompleted($input: MarkAdCompletedInput!) { markAdCompleted(input: $input) { error { code } } }`,
      variables: {
        input: {
          adId: stitchedAdId,
          radsToken: radToken
        }
      }
    };
    fetch('https://gql.twitch.tv/gql', {
      method: 'POST',
      headers: {
        'Client-Id': 'kimne78kx3ncx6brgo4mv6wki5h1ko',
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(gqlBody)
    }).catch(() => {});
  } catch (e) {}
}

export function analyzeAndFilterMediaPlaylist(text, recoveryCache) {
  if (!text || typeof text !== 'string') {
    return { text, hasAdMarkers: false, liveFound: 0, needsBackup: false };
  }
  if (text.includes('#EXT-X-STREAM-INF:')) {
    return { text, hasAdMarkers: false, liveFound: 0, needsBackup: false }; // Pass master manifests unchanged
  }

  let hasAdMarkers = false;
  for (let s = 0; s < AD_SIGNIFIERS.length; s++) {
    if (text.includes(AD_SIGNIFIERS[s])) {
      hasAdMarkers = true;
      break;
    }
  }

  const lines = text.split(/\r?\n/);

  if (!hasAdMarkers) {
    let hasLive = false;
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].startsWith('#EXTINF:') && i + 1 < lines.length && !lines[i + 1].startsWith('#')) {
        hasLive = true;
        break;
      }
    }
    if (hasLive && recoveryCache) {
      recoveryCache.lastCleanText = text;
      recoveryCache.lastCleanTime = Date.now();
    }
    return { text, hasAdMarkers: false, liveFound: hasLive ? 1 : 0, needsBackup: false };
  }

  // Ad detected: strip ad segments, ad init maps, orphaned program-date-time & ad tags
  const cleanLines = [];
  let inCueOut = false;
  let liveFound = 0;
  let skippedBeforeFirstLive = 0;
  let seenFirstLive = false;
  let origMediaSeq = -1;
  let mediaSeqLineIdx = -1;
  let pendingDateTime = null;
  let pendingMapLine = null;
  const sentBeacons = recoveryCache && recoveryCache.sentBeacons;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    if (line.startsWith('#EXT-X-MEDIA-SEQUENCE:')) {
      origMediaSeq = parseInt(line.replace('#EXT-X-MEDIA-SEQUENCE:', '').trim(), 10);
      mediaSeqLineIdx = cleanLines.length;
      cleanLines.push(line);
      continue;
    }

    if (line.includes('EXT-X-CUE-OUT')) {
      inCueOut = true;
      pendingDateTime = null;
      pendingMapLine = null;
      continue;
    }
    if (line.includes('EXT-X-CUE-IN') || (line.startsWith('#EXT-X-DATERANGE:') && line.includes('twitch-stream-source'))) {
      inCueOut = false;
      continue;
    }

    // Skip ad DATERANGE & notify Twitch ad completed once per adId
    if (line.startsWith('#EXT-X-DATERANGE:') && (
      line.includes('stitched') ||
      line.includes('twitch-maf') ||
      line.includes('X-TV-TWITCH-AD') ||
      line.includes('CLASS="twitch-ad') ||
      /\bad\b/i.test(line)
    )) {
      sendAdCompletionBeacon(line, sentBeacons);
      continue;
    }

    // Strip prefetch hints during ad breaks so player doesn't leak upcoming ad chunks
    if (line.startsWith('#EXT-X-TWITCH-PREFETCH:') || line.startsWith('#EXT-X-PRELOAD-HINT:')) {
      continue;
    }

    // Track per-segment program-date-time so skipped ads don't orphan timestamps
    if (line.startsWith('#EXT-X-PROGRAM-DATE-TIME:')) {
      pendingDateTime = line;
      continue;
    }

    // Do not leak ad init segment map into live stream
    if (line.startsWith('#EXT-X-MAP:')) {
      if (inCueOut) continue;
      pendingMapLine = line;
      continue;
    }

    // Avoid leading/ad discontinuity tags when ad chunks were stripped
    if (line.startsWith('#EXT-X-DISCONTINUITY')) {
      if (inCueOut || liveFound === 0) continue;
      cleanLines.push(line);
      continue;
    }

    if (line.startsWith('#EXTINF:')) {
      const isLive = line.includes(',live');
      if (inCueOut || !isLive || line.includes('Amazon')) {
        // Skip ad segment and its URL
        pendingDateTime = null;
        if (!seenFirstLive) {
          skippedBeforeFirstLive++;
        }
        if (i + 1 < lines.length && !lines[i + 1].startsWith('#')) {
          i++;
        }
        continue;
      } else {
        seenFirstLive = true;
        liveFound++;
        if (pendingMapLine) {
          cleanLines.push(pendingMapLine);
          pendingMapLine = null;
        }
        if (pendingDateTime) {
          cleanLines.push(pendingDateTime);
          pendingDateTime = null;
        }
        cleanLines.push(line);
        if (i + 1 < lines.length && !lines[i + 1].startsWith('#')) {
          cleanLines.push(lines[i + 1]);
          i++;
        }
        continue;
      }
    }

    cleanLines.push(line);
  }

  if (liveFound > 0) {
    if (origMediaSeq >= 0 && mediaSeqLineIdx >= 0 && skippedBeforeFirstLive > 0) {
      cleanLines[mediaSeqLineIdx] = `#EXT-X-MEDIA-SEQUENCE:${origMediaSeq + skippedBeforeFirstLive}`;
    }
    const cleanText = cleanLines.join('\n');
    if (recoveryCache) {
      recoveryCache.lastCleanText = cleanText;
      recoveryCache.lastCleanTime = Date.now();
    }
    return { text: cleanText, hasAdMarkers: true, liveFound, needsBackup: false };
  }

  // If ALL segments in this poll were ad segments:
  // Never return an empty playlist (cleanLines without segments causes fatal LEVEL_EMPTY_ERROR).
  // Flag needsBackup so AdBlockPlaylistLoader can seamlessly swap in an ad-free Luminous/PerfProd playlist.
  const fallbackText = (recoveryCache && recoveryCache.lastCleanText && (Date.now() - recoveryCache.lastCleanTime < 3500))
    ? recoveryCache.lastCleanText
    : text;

  return { text: fallbackText, hasAdMarkers: true, liveFound: 0, needsBackup: true };
}

export function filterAdMediaPlaylist(text, recoveryCache) {
  return analyzeAndFilterMediaPlaylist(text, recoveryCache).text;
}

function findActiveLevel(streamCtx, context) {
  if (!streamCtx || !Array.isArray(streamCtx.levels) || !context) return null;
  if (typeof context.level === 'number' && streamCtx.levels[context.level]) {
    return streamCtx.levels[context.level];
  }
  if (context.url) {
    return streamCtx.levels.find((lvl) => {
      if (!lvl) return false;
      if (lvl.uri === context.url) return true;
      if (Array.isArray(lvl.url)) return lvl.url.includes(context.url);
      return lvl.url === context.url;
    }) || null;
  }
  return null;
}

export function createAdBlockPlaylistLoader(options = {}) {
  const { getStreamContext, fetchBackupPlaylist, onHevcAdBreak } = options;
  const recoveryCache = {
    lastChannel: '',
    lastCleanText: '',
    lastCleanTime: 0,
    sentBeacons: new Set(),
    lastHevcFallbackTime: 0
  };

  return class AdBlockPlaylistLoader extends Hls.DefaultConfig.loader {
    constructor(config) {
      super(config);
      const origLoad = this.load.bind(this);
      const origAbort = typeof this.abort === 'function' ? this.abort.bind(this) : null;
      let loaderAborted = false;

      if (origAbort) {
        this.abort = (...args) => {
          loaderAborted = true;
          return origAbort(...args);
        };
      }

      this.load = (context, cfg, callbacks) => {
        loaderAborted = false;
        const origSuccess = callbacks.onSuccess;
        callbacks.onSuccess = (response, stats, ctx, networkDetails) => {
          if (!response || typeof response.data !== 'string' || !response.data.includes('#EXTM3U')) {
            origSuccess(response, stats, ctx, networkDetails);
            return;
          }

          const streamCtx = getStreamContext ? getStreamContext() : null;
          if (streamCtx && streamCtx.channel && recoveryCache.lastChannel !== streamCtx.channel) {
            recoveryCache.lastChannel = streamCtx.channel;
            recoveryCache.lastCleanText = '';
            recoveryCache.lastCleanTime = 0;
            recoveryCache.lastHevcFallbackTime = 0;
          }

          const result = analyzeAndFilterMediaPlaylist(response.data, recoveryCache);
          if (!result.needsBackup) {
            response.data = result.text;
            origSuccess(response, stats, ctx, networkDetails);
            return;
          }

          const activeLevel = findActiveLevel(streamCtx, context);
          const lvlCodecs = activeLevel ? (activeLevel.videoCodec || activeLevel.codecs || '') : '';
          const isHevc = activeLevel
            ? (isHevcCodec(lvlCodecs) || (activeLevel.height && activeLevel.height >= 1440))
            : false;

          if (isHevc) {
            response.data = result.text;
            const now = Date.now();
            if (onHevcAdBreak && (now - recoveryCache.lastHevcFallbackTime > 4000)) {
              recoveryCache.lastHevcFallbackTime = now;
              console.warn('[AdBlock] Ad pod hit on HEVC level; stepping down to AVC for clean backup...');
              Promise.resolve().then(() => {
                if (!loaderAborted) onHevcAdBreak();
              });
            }
            origSuccess(response, stats, ctx, networkDetails);
            return;
          }

          if (fetchBackupPlaylist && streamCtx && streamCtx.channel) {
            const targetHeight = (activeLevel && activeLevel.height) || 1080;
            const targetFps = (activeLevel && activeLevel.frameRate) ? Math.round(activeLevel.frameRate) : 60;

            fetchBackupPlaylist(streamCtx.channel, targetHeight, targetFps)
              .then((backupText) => {
                if (loaderAborted) return;
                if (backupText && backupText.includes('#EXTM3U')) {
                  const backupResult = analyzeAndFilterMediaPlaylist(backupText, recoveryCache);
                  if (!backupResult.needsBackup) {
                    response.data = backupResult.text;
                    recoveryCache.lastCleanText = backupResult.text;
                    recoveryCache.lastCleanTime = Date.now();
                    origSuccess(response, stats, ctx, networkDetails);
                    return;
                  }
                }
                response.data = result.text;
                origSuccess(response, stats, ctx, networkDetails);
              })
              .catch(() => {
                if (loaderAborted) return;
                response.data = result.text;
                origSuccess(response, stats, ctx, networkDetails);
              });
            return;
          }

          response.data = result.text;
          origSuccess(response, stats, ctx, networkDetails);
        };
        origLoad(context, cfg, callbacks);
      };
    }
  };
}
