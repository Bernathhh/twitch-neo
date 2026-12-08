/**
 * Multi-Provider Ad-Free Twitch Proxy Manager
 * Integrates Luminous (TTV LOL PRO) and ReYohoho proxies for 100% ad-free 1440p/1080p playback
 */

export const PROXY_PROVIDERS = [
  { id: 'proxy4', name: 'ReYohoho Server 4 (Россия - 1440p)', type: 'usher', url: 'https://proxy4.rte.net.ru/' },
  { id: 'proxy7', name: 'ReYohoho Server 7 (1440p)', type: 'usher', url: 'https://proxy7.rte.net.ru/' },
  { id: 'proxy5', name: 'ReYohoho Server 5 (1440p)', type: 'usher', url: 'https://proxy5.rte.net.ru/' },
  { id: 'proxy6', name: 'ReYohoho Server 6 (1440p)', type: 'usher', url: 'https://proxy6.rte.net.ru/' },
  { id: 'luminous_eu', name: 'Luminous EU (Ad-Free 1080p)', type: 'direct', url: 'https://eu.luminous.dev/playlist/{channel}?allow_source=true&allow_audio_only=true&allow_spectre=false&fast_bread=true&type=any&player=twitchweb' },
  { id: 'luminous_eu2', name: 'Luminous EU 2 (Ad-Free 1080p)', type: 'direct', url: 'https://eu2.luminous.dev/playlist/{channel}?allow_source=true&allow_audio_only=true&allow_spectre=false&fast_bread=true&type=any&player=twitchweb' },
  { id: 'luminous_as', name: 'Luminous AS (Ad-Free 1080p)', type: 'direct', url: 'https://as.luminous.dev/playlist/{channel}?allow_source=true&allow_audio_only=true&allow_spectre=false&fast_bread=true&type=any&player=twitchweb' },
  { id: 'perfprod_as', name: 'PerfProd AS (Ad-Free 1080p)', type: 'direct', url: 'https://lb-as.cdn-perfprod.com/playlist/{channel}.m3u8%3Fplatform%3Dweb%26allow_source%3Dtrue%26allow_audio_only%3Dtrue%26fast_bread%3Dtrue' }
];

export const AD_FREE_BACKUP_URLS = PROXY_PROVIDERS
  .filter(p => p.type === 'direct')
  .map(p => p.url);

export const REYOHOHO_SERVERS = PROXY_PROVIDERS.filter(p => p.type === 'usher');

const STORAGE_KEY_PROXY = 'twitch_native_proxy_server';

export function getCurrentProxyServer() {
  try {
    const saved = localStorage.getItem(STORAGE_KEY_PROXY);
    // If previously saved to Luminous or direct (has ads) or outdated url, auto-migrate to proxy4
    if (saved && (saved.includes('luminous.dev') || saved.includes('usher.ttvnw.net') || !PROXY_PROVIDERS.some(s => s.url === saved))) {
      localStorage.setItem(STORAGE_KEY_PROXY, PROXY_PROVIDERS[0].url);
      return PROXY_PROVIDERS[0].url;
    }
    if (saved && PROXY_PROVIDERS.some(s => s.url === saved)) {
      return saved;
    }
  } catch (e) {
    // fallback
  }
  return PROXY_PROVIDERS[0].url;
}

export function setCurrentProxyServer(url) {
  try {
    localStorage.setItem(STORAGE_KEY_PROXY, url);
  } catch (e) {
    console.error('Failed to set proxy server:', e);
  }
}

/**
 * Ping / health check for proxy server
 */
export async function testProxyPing(serverUrl) {
  const checkUrl = serverUrl.includes('{channel}')
    ? serverUrl.replace('{channel}', 'lofigirl')
    : `${serverUrl}https://usher.ttvnw.net/api/channel/hls/lofigirl.m3u8?allow_source=true&allow_audio_only=true&fast_bread=true`;

  const startTime = Date.now();
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 6000);

  try {
    const res = await fetch(checkUrl, {
      method: 'GET',
      signal: controller.signal
    });

    clearTimeout(timeoutId);
    const latency = Date.now() - startTime;
    return {
      ok: res.ok,
      status: res.status,
      ms: latency
    };
  } catch (err) {
    clearTimeout(timeoutId);
    return {
      ok: false,
      status: 0,
      ms: 0,
      error: err.name === 'AbortError' ? 'Таймаут' : 'Ошибка сети'
    };
  }
}

const AD_FREE_MASTER_CACHE = new Map();
const AD_FREE_CACHE_TTL_MS = 25000;
const BACKUP_AD_MARKER_RE = /(?:stitched-ad|twitch-stitched|twitch-maf-ad|EXT-X-CUE-OUT|EXT-X-DATERANGE:[^\r\n]*CLASS="twitch-(?:stitched-ad|ad))/i;

async function fetchWithTimeout(url, timeoutMs = 4000) {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      method: 'GET',
      signal: controller.signal
    });
  } finally {
    clearTimeout(timeoutId);
  }
}

/**
 * Returns true if the master playlist exposes >1080p (1440p/4K) or HEVC variants.
 */
export function hasUltraHdVariants(manifestText) {
  if (!manifestText || typeof manifestText !== 'string') return false;
  const lines = manifestText.split(/\r?\n/);
  for (const line of lines) {
    if (!line.startsWith('#EXT-X-STREAM-INF:')) continue;
    const resMatch = line.match(/RESOLUTION=\d+x(\d+)/i);
    if (resMatch && parseInt(resMatch[1], 10) > 1080) {
      return true;
    }
    if (/CODECS="[^"]*(?:hev1|hvc1)/i.test(line)) {
      return true;
    }
  }
  return false;
}

/**
 * Picks the media playlist URL from a master M3U8 closest to targetHeight / targetFps.
 */
export function getStreamUrlForResolution(masterText, targetHeight = 1080, targetFps = 60, baseUrl = '') {
  if (!masterText || typeof masterText !== 'string') return null;
  const lines = masterText.split(/\r?\n/);
  const variants = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line.startsWith('#EXT-X-STREAM-INF:')) continue;

    const resMatch = line.match(/RESOLUTION=\d+x(\d+)/i);
    if (!resMatch) continue;

    let streamUrl = '';
    for (let j = i + 1; j < lines.length; j++) {
      const next = lines[j].trim();
      if (!next || next.startsWith('#')) continue;
      streamUrl = next;
      break;
    }
    if (!streamUrl) continue;

    if (baseUrl) {
      try {
        streamUrl = new URL(streamUrl, baseUrl).toString();
      } catch (_) {}
    }

    const height = parseInt(resMatch[1], 10) || 0;
    const fpsMatch = line.match(/FRAME-RATE=([\d.]+)/i);
    const fps = fpsMatch ? Math.round(parseFloat(fpsMatch[1])) : 30;
    const bwMatch = line.match(/BANDWIDTH=(\d+)/i);
    const bandwidth = bwMatch ? parseInt(bwMatch[1], 10) : 0;

    variants.push({ url: streamUrl, height, fps, bandwidth });
  }

  if (variants.length === 0) return null;

  const desiredHeight = Number(targetHeight) || 0;
  const desiredFps = Number(targetFps) || 60;

  variants.sort((a, b) => {
    if (desiredHeight > 0) {
      const diffA = Math.abs(a.height - desiredHeight);
      const diffB = Math.abs(b.height - desiredHeight);
      if (diffA !== diffB) return diffA - diffB;
    } else if (a.height !== b.height) {
      return b.height - a.height;
    }
    const fpsDiffA = Math.abs(a.fps - desiredFps);
    const fpsDiffB = Math.abs(b.fps - desiredFps);
    if (fpsDiffA !== fpsDiffB) return fpsDiffA - fpsDiffB;
    return b.bandwidth - a.bandwidth;
  });

  return variants[0].url;
}

function isCleanLiveMediaPlaylist(mediaText) {
  if (!mediaText || typeof mediaText !== 'string' || !mediaText.includes('#EXTM3U')) {
    return false;
  }
  if (BACKUP_AD_MARKER_RE.test(mediaText)) {
    return false;
  }
  return /^#EXTINF:/m.test(mediaText);
}

/**
 * Fetch master playlist from ad-free direct endpoints (Luminous UA/AL/KZ, PerfProd MU).
 */
export async function fetchAdFreeMasterManifest(channelLogin, options = {}) {
  const { bypassCache = false, timeoutMs = 3500 } = options;
  const key = String(channelLogin || '').toLowerCase();
  if (!key) return null;

  if (!bypassCache) {
    const cached = AD_FREE_MASTER_CACHE.get(key);
    if (cached && (Date.now() - cached.time < AD_FREE_CACHE_TTL_MS)) {
      return { manifest: cached.manifest, serverUrl: cached.serverUrl };
    }
  }

  for (const template of AD_FREE_BACKUP_URLS) {
    try {
      const fullUrl = template.replace('{channel}', encodeURIComponent(key));
      const res = await fetchWithTimeout(fullUrl, timeoutMs);
      if (res && res.ok) {
        const text = await res.text();
        if (text && text.includes('#EXTM3U') && text.includes('#EXT-X-STREAM-INF')) {
          const result = { manifest: text, serverUrl: template };
          AD_FREE_MASTER_CACHE.set(key, { ...result, time: Date.now() });
          return result;
        }
      }
    } catch (err) {
      console.warn(`[Proxy] Ad-free endpoint ${template} failed:`, err.message);
    }
  }

  return null;
}

/**
 * Fetch a clean ad-free media playlist matching resolution/FPS to replace midroll/preroll ad pods.
 */
export async function fetchCleanBackupMediaPlaylist(channelLogin, targetHeight = 1080, targetFps = 60) {
  const key = String(channelLogin || '').toLowerCase();
  if (!key) return null;

  const cached = AD_FREE_MASTER_CACHE.get(key);
  let failedCachedTemplate = null;
  if (cached && (Date.now() - cached.time < AD_FREE_CACHE_TTL_MS)) {
    failedCachedTemplate = cached.serverUrl;
    const cachedBaseUrl = cached.serverUrl.replace('{channel}', encodeURIComponent(key));
    const variantUrl = getStreamUrlForResolution(cached.manifest, targetHeight, targetFps, cachedBaseUrl);
    if (variantUrl) {
      try {
        const res = await fetchWithTimeout(variantUrl, 3000);
        if (res && res.ok) {
          const mediaText = await res.text();
          if (isCleanLiveMediaPlaylist(mediaText)) {
            return mediaText;
          }
        }
      } catch (err) {
        console.warn('[AdBlock Backup] Cached variant fetch failed:', err.message);
      }
    }
    AD_FREE_MASTER_CACHE.delete(key);
  }

  const orderedTemplates = [
    ...AD_FREE_BACKUP_URLS.filter(u => u !== failedCachedTemplate),
    ...(failedCachedTemplate ? [failedCachedTemplate] : [])
  ];

  for (const template of orderedTemplates) {
    try {
      const masterUrl = template.replace('{channel}', encodeURIComponent(key));
      const masterRes = await fetchWithTimeout(masterUrl, 3000);
      if (!masterRes || !masterRes.ok) continue;
      const masterText = await masterRes.text();
      if (!masterText || !masterText.includes('#EXTM3U') || !masterText.includes('#EXT-X-STREAM-INF')) {
        continue;
      }

      const variantUrl = getStreamUrlForResolution(masterText, targetHeight, targetFps, masterUrl);
      if (!variantUrl) continue;

      const mediaRes = await fetchWithTimeout(variantUrl, 3000);
      if (!mediaRes || !mediaRes.ok) continue;
      const mediaText = await mediaRes.text();
      if (isCleanLiveMediaPlaylist(mediaText)) {
        AD_FREE_MASTER_CACHE.set(key, { manifest: masterText, serverUrl: template, time: Date.now() });
        return mediaText;
      }
    } catch (err) {
      console.warn(`[AdBlock Backup] Provider ${template} failed:`, err.message);
    }
  }

  return null;
}

/**
 * Fetch live M3U8 master playlist:
 * - For 1080p/720p preference: goes straight to ad-free Luminous/PerfProd first (ReYohoho fallback).
 * - For max/auto: fetches ReYohoho (for 1440p HEVC) in parallel with ad-free Luminous; if ReYohoho
 *   exposes <= 1080p (e.g. 1080p-only channels), automatically returns the ad-free Luminous manifest.
 */
export async function fetchLiveManifest(channelLogin, sig, token, options = {}) {
  const { preferredQuality = 'max' } = options;
  const preferAdFreeDirect = preferredQuality === '1080p' || preferredQuality === '720p';

  if (preferAdFreeDirect) {
    const adFree = await fetchAdFreeMasterManifest(channelLogin);
    if (adFree) return adFree;
  }

  const current = getCurrentProxyServer();
  const usherUrls = REYOHOHO_SERVERS.map(s => s.url);
  const usherServersToTry = usherUrls.includes(current)
    ? [current, ...usherUrls.filter(u => u !== current)]
    : usherUrls;

  // Pre-warm ad-free endpoint in parallel so 1080p-only streams swap with zero extra wait
  const adFreePromise = preferAdFreeDirect
    ? Promise.resolve(null)
    : fetchAdFreeMasterManifest(channelLogin).catch(() => null);

  let lastError = null;

  for (const server of usherServersToTry) {
    try {
      const usherParams = new URLSearchParams({
        sig,
        token,
        allow_source: 'true',
        fast_bread: 'true',
        low_latency: 'true',
        supported_codecs: 'h265,h264'
      });
      // Never append user auth token: user auth triggers Twitch SSAI ad breaks on non-Turbo accounts
      const fullUrl = `${server}https://usher.ttvnw.net/api/channel/hls/${encodeURIComponent(channelLogin)}.m3u8?${usherParams.toString()}`;

      const res = await fetchWithTimeout(fullUrl, 4500);

      if (res.ok) {
        const text = await res.text();
        if (text && text.includes('#EXTM3U')) {
          if (!hasUltraHdVariants(text)) {
            const adFree = await adFreePromise;
            if (adFree && adFree.manifest) {
              console.log(`[Proxy] Max quality is <=1080p for ${channelLogin}; using ad-free manifest`);
              return adFree;
            }
          }
          return {
            manifest: text,
            serverUrl: server
          };
        }
      }
      lastError = new Error(`Proxy ${server} returned HTTP ${res.status}`);
    } catch (err) {
      lastError = err;
      console.warn(`[Proxy] Server ${server} failed, trying next:`, err.message);
    }
  }

  const fallbackAdFree = await adFreePromise;
  if (fallbackAdFree && fallbackAdFree.manifest) {
    return fallbackAdFree;
  }

  throw lastError || new Error('Все серверы AdBlock прокси недоступны в данный момент.');
}
