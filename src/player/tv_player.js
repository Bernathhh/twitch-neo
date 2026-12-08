/**
 * TV Video Player Engine
 * Powered by Hls.js with webOS-tuned memory bounds, hardware pipeline protection,
 * and TV OSD controls
 */

import Hls from 'hls.js';
import { fetchPlaybackAccessToken } from '../api/twitch_gql';
import { fetchLiveManifest, fetchCleanBackupMediaPlaylist } from '../api/reyohoho_proxy';
import { createManifestBlobUrl, patchMediaCodecs, isHevcCodec } from './codecs';
import { createAdBlockPlaylistLoader } from './adblock_loader';
import { getStoredToken } from '../api/twitch_auth';

export const STORAGE_KEY_QUALITY = 'twitch_neo_preferred_quality';

export function getPreferredQuality() {
  try {
    return localStorage.getItem(STORAGE_KEY_QUALITY) || 'max'; // Default: 'max' (auto 1440p/Source)
  } catch (e) {
    return 'max';
  }
}

export function setPreferredQuality(val) {
  try {
    localStorage.setItem(STORAGE_KEY_QUALITY, val);
  } catch (e) {
    console.error('Failed to set preferred quality:', e);
  }
}

export class TvPlayer {
  constructor(options = {}) {
    this.options = options;
    this.hls = null;
    this.videoEl = document.getElementById('tv-video');
    this.containerEl = document.getElementById('player-container');
    this.osdEl = document.getElementById('player-osd');
    this.spinnerEl = document.getElementById('player-spinner');
    this.qualityModalEl = document.getElementById('quality-modal');
    this.qualityBackdropEl = document.getElementById('quality-backdrop');
    this.qualityDialogEl = document.getElementById('quality-dialog');
    this.qualityOptionsEl = document.getElementById('quality-options-list');
    this.statsOverlayEl = document.getElementById('stats-overlay');

    // OSD UI Elements
    this.avatarEl = document.getElementById('osd-avatar');
    this.channelNameEl = document.getElementById('osd-channel-name');
    this.gameNameEl = document.getElementById('osd-game-name');
    this.streamTitleEl = document.getElementById('osd-stream-title');
    this.viewersEl = document.getElementById('osd-viewers');
    this.qualityLabelEl = document.getElementById('osd-quality-label');

    // Controls
    this.btnPlayPause = document.getElementById('btn-play-pause');
    this.iconPlay = document.getElementById('icon-play');
    this.iconPause = document.getElementById('icon-pause');
    this.btnQuality = document.getElementById('btn-quality');
    this.btnReload = document.getElementById('btn-reload');
    this.btnStats = document.getElementById('btn-stats');
    this.btnClose = document.getElementById('btn-close-player');

    // Stats elements
    this.statRes = document.getElementById('stat-res');
    this.statFps = document.getElementById('stat-fps');
    this.statBitrate = document.getElementById('stat-bitrate');
    this.statCodec = document.getElementById('stat-codec');
    this.statBuffer = document.getElementById('stat-buffer');
    this.statLatency = document.getElementById('stat-latency');
    this.statDropped = document.getElementById('stat-dropped');
    this.statProxy = document.getElementById('stat-proxy');

    // Quality Toast Notification in corner
    this.qualityToastEl = document.getElementById('quality-toast');
    this.qualityToastValueEl = document.getElementById('quality-toast-value');
    this.toastTimeout = null;
    this.toastHideTimeout = null;
    this.waitingTimeout = null;
    this.restartTimeout = null;
    this.lastPlayheadTime = -1;
    this.lastPlayheadAdvance = 0;
    this.lastShownToastLabel = '';

    this.playSessionId = 0;
    this.mediaRecoveryAttempts = 0;
    this.lastMediaRecoveryTime = 0;
    this.networkErrorAttempts = 0;
    this.lastNetworkErrorTime = 0;
    this.fallbackAttempt = 0;

    this.currentChannel = null;
    this.currentStreamData = null;
    this.currentBlobUrl = null;
    this.currentRawManifest = null;
    this.currentSelectedLevel = -1; // -1 = Auto
    this.osdTimeout = null;
    this.statsInterval = null;
    this.watchdogInterval = null;
    this.isStatsVisible = false;
    this.isQualityDialogVisible = false;
    this.lastUsedProxy = '';
    this.adBlockLoader = createAdBlockPlaylistLoader({
      getStreamContext: () => ({
        channel: this.currentChannel,
        levels: this.hls ? this.hls.levels : []
      }),
      fetchBackupPlaylist: fetchCleanBackupMediaPlaylist,
      onHevcAdBreak: () => this._fallbackToStableQuality()
    });

    // Apply global webOS MSE & codec patches immediately
    patchMediaCodecs();

    this._bindEvents();
    this._startWatchdog();
  }

  _bindEvents() {
    this.btnPlayPause.addEventListener('click', () => this.togglePlayPause());
    this.btnQuality.addEventListener('click', () => this.toggleQualityDialog());
    this.btnReload.addEventListener('click', () => this.reload());
    this.btnStats.addEventListener('click', () => this.toggleStats());
    this.btnClose.addEventListener('click', () => this.close());
    if (this.qualityBackdropEl) {
      this.qualityBackdropEl.addEventListener('click', () => this.closeQualityDialog());
    }

    const hideSpinnerNow = () => {
      clearTimeout(this.waitingTimeout);
      this.hideSpinner();
    };

    // Video events: hide spinner immediately on any valid playback signal
    this.videoEl.addEventListener('playing', () => {
      hideSpinnerNow();
      this.lastPlayheadAdvance = Date.now();
      this.iconPlay.classList.add('hidden');
      this.iconPause.classList.remove('hidden');

      // Show toast on first playback if not already shown for active level
      if (this.hls) {
        const lvlIdx = this.hls.currentLevel >= 0 ? this.hls.currentLevel : this.hls.loadLevel;
        const lvl = lvlIdx >= 0 ? this.hls.levels[lvlIdx] : null;
        if (lvl) {
          const fullLabel = this._formatLevelToast(lvl);
          if (fullLabel && this.lastShownToastLabel !== fullLabel) {
            this.showQualityToast(fullLabel);
          }
        }
      }
    });

    this.videoEl.addEventListener('timeupdate', () => {
      const cur = this.videoEl.currentTime;
      if (cur > 0 && Math.abs(cur - this.lastPlayheadTime) > 0.05) {
        this.lastPlayheadTime = cur;
        this.lastPlayheadAdvance = Date.now();
        if (!this.videoEl.paused) {
          hideSpinnerNow();
        }
      }
    });

    this.videoEl.addEventListener('canplay', hideSpinnerNow);
    this.videoEl.addEventListener('canplaythrough', hideSpinnerNow);
    this.videoEl.addEventListener('loadeddata', hideSpinnerNow);

    this.videoEl.addEventListener('pause', () => {
      clearTimeout(this.waitingTimeout);
      this.iconPlay.classList.remove('hidden');
      this.iconPause.classList.add('hidden');
    });

    // Only show spinner if playback is genuinely stalled (no progress for at least 1800ms)
    // Micro-buffer syncs and regular fragment transitions must never flicker the spinner
    this.videoEl.addEventListener('waiting', () => {
      clearTimeout(this.waitingTimeout);
      this.waitingTimeout = setTimeout(() => {
        const stalledTime = Date.now() - (this.lastPlayheadAdvance || 0);
        if (this.isOpen() && !this.videoEl.paused && stalledTime >= 1800) {
          this.showSpinner();
        }
      }, 1800);
    });

    // Reset OSD timer on user activity inside player
    this.containerEl.addEventListener('mousemove', () => this.showOsd());
    this.containerEl.addEventListener('click', (e) => {
      if (e.target === this.containerEl || e.target === this.videoEl) {
        this.toggleOsd();
      }
    });
  }

  _formatLevelRes(lvl) {
    if (!lvl) return 'Auto';
    if (!lvl.height && (lvl.name === 'audio_only' || (!lvl.videoCodec && lvl.audioCodec) || (lvl.bitrate && lvl.bitrate <= 200000))) {
      return 'Аудио';
    }
    return lvl.height
      ? `${lvl.height}p${lvl.frameRate && lvl.frameRate >= 50 ? Math.round(lvl.frameRate) : ''}`
      : (lvl.name || 'Custom');
  }

  _formatLevelToast(lvl) {
    if (!lvl) return '';
    const res = this._formatLevelRes(lvl);
    const isHevc = isHevcCodec(lvl.videoCodec || lvl.codecs) || (lvl.height && lvl.height >= 1440);
    return `${res}${isHevc ? ' [HEVC]' : ''}`;
  }

  showSpinner() {
    this.spinnerEl.classList.remove('hidden');
  }

  hideSpinner() {
    clearTimeout(this.waitingTimeout);
    this.spinnerEl.classList.add('hidden');
  }

  showOsd() {
    if (!this.isOpen()) return;
    this.osdEl.classList.remove('hidden');
    this.osdEl.classList.add('visible');
    clearTimeout(this.osdTimeout);
    this.osdTimeout = setTimeout(() => {
      if (!this.isQualityDialogVisible) {
        this.hideOsd();
      }
    }, 4500);
  }

  hideOsd() {
    if (this.isQualityDialogVisible) return;
    clearTimeout(this.osdTimeout);
    this.osdEl.classList.remove('visible');
    this.osdEl.classList.add('hidden');
  }

  showQualityToast(label) {
    if (!this.qualityToastEl || !this.qualityToastValueEl) return;
    if (!label || label === '-' || label === 'Auto') return;

    this.lastShownToastLabel = label;

    let formatted = label;
    if (formatted.includes('[HEVC]')) {
      formatted = formatted.replace('[HEVC]', '<span class="hevc-badge">HEVC</span>');
    }

    clearTimeout(this.toastTimeout);
    clearTimeout(this.toastHideTimeout);

    this.qualityToastValueEl.innerHTML = formatted;
    this.qualityToastEl.classList.remove('hidden');
    this.qualityToastEl.classList.remove('toast-hide');

    this.toastTimeout = setTimeout(() => {
      if (this.qualityToastEl) {
        this.qualityToastEl.classList.add('toast-hide');
        this.toastHideTimeout = setTimeout(() => {
          if (this.qualityToastEl && this.qualityToastEl.classList.contains('toast-hide')) {
            this.qualityToastEl.classList.add('hidden');
          }
        }, 400);
      }
    }, 3800);
  }

  toggleOsd() {
    if (this.osdEl.classList.contains('visible')) {
      this.hideOsd();
    } else {
      this.showOsd();
    }
  }

  togglePlayPause() {
    if (this.videoEl.paused) {
      if (this.hls && this.videoEl.buffered.length === 0) {
        this.hls.startLoad(-1);
      }
      this.videoEl.play().catch(() => {});
    } else {
      this.videoEl.pause();
    }
    this.showOsd();
  }

  toggleStats() {
    this.isStatsVisible = !this.isStatsVisible;
    if (this.isStatsVisible) {
      this.statsOverlayEl.classList.remove('hidden');
      this._startStatsLoop();
    } else {
      this.statsOverlayEl.classList.add('hidden');
      this._stopStatsLoop();
    }
    this.showOsd();
  }

  _startStatsLoop() {
    this._stopStatsLoop();
    this.statsInterval = setInterval(() => {
      this._updateStats();
    }, 1000);
    this._updateStats();
  }

  _stopStatsLoop() {
    if (this.statsInterval) {
      clearInterval(this.statsInterval);
      this.statsInterval = null;
    }
  }

  _updateStats() {
    if (!this.isStatsVisible) return;

    if (this.videoEl.videoWidth) {
      this.statRes.textContent = `${this.videoEl.videoWidth}x${this.videoEl.videoHeight}`;
    } else {
      this.statRes.textContent = '-';
    }

    const lvlIdx = this.hls
      ? (this.hls.currentLevel >= 0 ? this.hls.currentLevel : this.hls.loadLevel)
      : -1;
    if (this.hls && lvlIdx >= 0 && this.hls.levels[lvlIdx]) {
      const level = this.hls.levels[lvlIdx];
      this.statFps.textContent = level.frameRate ? `${Math.round(level.frameRate)} fps` : '-';
      this.statBitrate.textContent = level.bitrate ? `${(level.bitrate / 1000000).toFixed(1)} Mbps` : '-';
      this.statCodec.textContent = level.videoCodec || level.codecs || (level.height >= 1440 ? 'HEVC' : 'AVC');
    } else {
      this.statFps.textContent = '-';
      this.statBitrate.textContent = '-';
      this.statCodec.textContent = '-';
    }

    // Buffer length
    let bufferSec = 0;
    try {
      const ct = this.videoEl.currentTime;
      for (let i = 0; i < this.videoEl.buffered.length; i++) {
        if (this.videoEl.buffered.start(i) <= ct && ct <= this.videoEl.buffered.end(i)) {
          bufferSec = this.videoEl.buffered.end(i) - ct;
          break;
        }
      }
    } catch (e) {
      // ignore
    }
    this.statBuffer.textContent = bufferSec.toFixed(1);

    if (this.statLatency) {
      if (this.hls && typeof this.hls.latency === 'number' && !isNaN(this.hls.latency)) {
        this.statLatency.textContent = this.hls.latency.toFixed(1);
      } else {
        this.statLatency.textContent = '-';
      }
    }

    // Dropped frames
    if (this.videoEl.getVideoPlaybackQuality) {
      const q = this.videoEl.getVideoPlaybackQuality();
      this.statDropped.textContent = `${q.droppedVideoFrames} / ${q.totalVideoFrames}`;
    }

    this.statProxy.textContent = this.lastUsedProxy
      ? this.lastUsedProxy.replace(/^https?:\/\//, '').split('/')[0]
      : 'ReYohoho';
  }

  /**
   * Watchdog to prevent decoder lockups and safely recover stalls on Smart TV
   */
  _startWatchdog() {
    let lastTime = -1;
    let stallSeconds = 0;

    this.watchdogInterval = setInterval(() => {
      if (!this.isOpen() || this.videoEl.paused || this.videoEl.ended) {
        lastTime = -1;
        stallSeconds = 0;
        return;
      }

      const cur = this.videoEl.currentTime;
      if (cur > 0 && Math.abs(cur - lastTime) < 0.04) {
        stallSeconds++;

        // At 5 seconds: attempt gentle play + reload check without mutating currentTime
        if (stallSeconds === 5) {
          console.warn('[TvPlayer] Watchdog detected stall, gentle recovery kick...');
          if (this.hls && this.videoEl.readyState < 3) {
            this.hls.startLoad();
          }
          this.videoEl.play().catch(() => {});
        }

        // At 10 seconds: unrecoverable stall or decoder lock -> step down to stable quality
        if (stallSeconds >= 10) {
          console.warn('[TvPlayer] Unrecoverable stall on current level. Falling back to lower quality...');
          stallSeconds = 0;
          lastTime = -1;
          this._fallbackToStableQuality();
        }
      } else {
        lastTime = cur;
        stallSeconds = 0;
      }
    }, 1000);
  }

  _pickBestLevelForHeight(levels, targetHeight, exact = false) {
    let bestIdx = -1;
    let bestH = 0;
    let bestFps = 0;
    let bestBitrate = 0;

    for (let i = 0; i < levels.length; i++) {
      const lvl = levels[i];
      const h = lvl.height || 0;
      if (h === 0) continue; // ignore audio-only
      if (exact ? h !== targetHeight : h > targetHeight) continue;

      const fps = lvl.frameRate || 0;
      const b = lvl.bitrate || 0;
      if (h > bestH || (h === bestH && (fps > bestFps || (fps === bestFps && b > bestBitrate)))) {
        bestH = h;
        bestFps = fps;
        bestBitrate = b;
        bestIdx = i;
      }
    }
    return bestIdx;
  }

  _fallbackToStableQuality() {
    if (!this.hls || !this.hls.levels || this.hls.levels.length === 0) return;

    const activeIdx = this.currentSelectedLevel >= 0
      ? this.currentSelectedLevel
      : (this.hls.currentLevel >= 0 ? this.hls.currentLevel : this.hls.loadLevel);
    const activeHeight = activeIdx >= 0 && this.hls.levels[activeIdx] ? (this.hls.levels[activeIdx].height || 9999) : 9999;

    // Pick highest stable AVC level strictly below current failing height (1440 -> 1080 -> 720 -> 480)
    const ceiling = activeHeight > 1080 ? 1080 : (activeHeight > 720 ? 720 : 480);
    let targetIdx = this._pickBestLevelForHeight(this.hls.levels, ceiling, false);

    if (targetIdx === -1 || targetIdx === activeIdx) {
      targetIdx = this._pickBestLevelForHeight(this.hls.levels, 1080, false);
    }

    if (targetIdx !== -1 && targetIdx !== activeIdx && this.fallbackAttempt < 2) {
      this.fallbackAttempt++;
      const resLabel = this._formatLevelRes(this.hls.levels[targetIdx]);
      this._selectQualityLevel(targetIdx, resLabel);
    } else if (this.fallbackAttempt < 3) {
      this.fallbackAttempt++;
      this.reload();
    } else {
      this.hideSpinner();
      this.streamTitleEl.textContent = 'Ошибка декодирования видеопотока. Нажмите «Обновить» для повтора.';
      this.showOsd();
    }
  }

  toggleQualityDialog() {
    if (this.isQualityDialogVisible) {
      this.closeQualityDialog(true);
    } else {
      this.openQualityDialog();
    }
  }

  openQualityDialog() {
    if (!this.hls || !this.hls.levels || this.hls.levels.length === 0) return;
    this.isQualityDialogVisible = true;
    clearTimeout(this.osdTimeout);

    if (this.qualityModalEl) {
      this.qualityModalEl.classList.remove('hidden');
    }
    this.qualityDialogEl.classList.remove('hidden');
    this.qualityOptionsEl.innerHTML = '';

    let activeOptionBtn = null;

    // Specific levels: Highest resolution first (e.g. 1440p60 -> 1080p60 -> 720p60 -> 480p -> audio)
    const sortedIndices = [...Array(this.hls.levels.length).keys()].sort((a, b) => {
      const lvlA = this.hls.levels[a];
      const lvlB = this.hls.levels[b];
      const heightA = lvlA.height || 0;
      const heightB = lvlB.height || 0;
      if (heightB !== heightA) return heightB - heightA;
      return (lvlB.bitrate || 0) - (lvlA.bitrate || 0);
    });

    sortedIndices.forEach((idx) => {
      const lvl = this.hls.levels[idx];
      const optBtn = document.createElement('button');
      const isSelected = this.currentSelectedLevel === idx;
      optBtn.className = `dialog-option nav-focusable ${isSelected ? 'active' : ''}`;

      const resLabel = this._formatLevelRes(lvl);
      const isHevc = isHevcCodec(lvl.videoCodec || lvl.codecs) || (lvl.height && lvl.height >= 1440);
      const tagLabel = isHevc ? ' [HEVC]' : '';
      const bitrateLabel = lvl.bitrate ? ` • ${(lvl.bitrate / 1000000).toFixed(1)} Mbps` : '';
      optBtn.innerHTML = `<span>${resLabel}${tagLabel}${bitrateLabel}</span>${isSelected ? '<span class="opt-check">✓</span>' : ''}`;

      optBtn.addEventListener('click', () => {
        this._selectQualityLevel(idx, resLabel);
      });

      if (isSelected) {
        activeOptionBtn = optBtn;
      }
      this.qualityOptionsEl.appendChild(optBtn);
    });

    // Auto option at the bottom
    const autoBtn = document.createElement('button');
    const isAutoActive = this.currentSelectedLevel === -1;
    autoBtn.className = `dialog-option nav-focusable ${isAutoActive ? 'active' : ''}`;
    autoBtn.innerHTML = `<span>Авто (Рекомендуется)</span>${isAutoActive ? '<span class="opt-check">✓</span>' : ''}`;
    autoBtn.addEventListener('click', () => {
      this._selectQualityLevel(-1, 'Auto');
    });
    if (isAutoActive) {
      activeOptionBtn = autoBtn;
    }
    this.qualityOptionsEl.appendChild(autoBtn);

    // Focus top element (highest resolution: 1440p) so remote users need 0 extra clicks to select maximum quality
    const topOption = this.qualityOptionsEl.firstElementChild;
    if (this.options.onOpenDialog) {
      this.options.onOpenDialog(topOption || activeOptionBtn);
    }
  }

  closeQualityDialog(restoreFocus = true) {
    this.isQualityDialogVisible = false;
    if (this.qualityModalEl) {
      this.qualityModalEl.classList.add('hidden');
    }
    this.qualityDialogEl.classList.add('hidden');
    this.qualityOptionsEl.innerHTML = '';

    if (restoreFocus && this.isOpen()) {
      if (this.options.onCloseDialog) {
        this.options.onCloseDialog(this.btnQuality);
      } else if (this.btnQuality) {
        this.btnQuality.focus();
      }
      this.showOsd();
    }
  }

  /**
   * Safe quality selection with pipeline reinitialization when crossing codec boundaries (AVC <-> HEVC)
   * on LG webOS Starfish GStreamer
   */
  _selectQualityLevel(idx, resLabel) {
    this.closeQualityDialog(true);

    if (this.currentSelectedLevel === idx) {
      return;
    }

    const activeIdx = this.currentSelectedLevel >= 0
      ? this.currentSelectedLevel
      : (this.hls ? (this.hls.currentLevel >= 0 ? this.hls.currentLevel : this.hls.loadLevel) : -1);
    const prevLevel = this.hls && activeIdx >= 0 ? this.hls.levels[activeIdx] : null;
    const nextLevel = this.hls && idx >= 0 ? this.hls.levels[idx] : null;

    this.currentSelectedLevel = idx;
    this.qualityLabelEl.textContent = resLabel;
    this.showQualityToast(this._formatLevelToast(nextLevel) || resLabel);

    if (idx === -1) {
      // Auto
      if (this.hls) {
        this.hls.currentLevel = -1;
      }
      return;
    }

    // Check if crossing codec boundary (HEVC <-> AVC)
    const prevIsHevc = prevLevel ? (isHevcCodec(prevLevel.videoCodec || prevLevel.codecs) || (prevLevel.height && prevLevel.height >= 1440)) : false;
    const nextIsHevc = nextLevel ? (isHevcCodec(nextLevel.videoCodec || nextLevel.codecs) || (nextLevel.height && nextLevel.height >= 1440)) : false;
    const isCodecCross = prevLevel && nextLevel && (prevIsHevc !== nextIsHevc);

    if (isCodecCross && this.currentBlobUrl) {
      console.log(`[TvPlayer] Codec boundary switch (${prevIsHevc ? 'HEVC' : 'AVC'} -> ${nextIsHevc ? 'HEVC' : 'AVC'}), clean hardware pipeline restart...`);
      this.showSpinner();
      this._cleanPipelineRestart(this.currentBlobUrl, idx);
    } else if (this.hls) {
      // Same codec (AVC -> AVC or HEVC -> HEVC): instant seamless level switch
      console.log(`[TvPlayer] Instant level switch to ${idx} (${resLabel})...`);
      this.hls.currentLevel = idx;
    }
  }

  _cleanPipelineRestart(blobUrl, startLevelIdx) {
    clearTimeout(this.restartTimeout);
    const sessionId = this.playSessionId;

    if (this.hls) {
      this.hls.destroy();
      this.hls = null;
    }

    // Clean video element state
    this.videoEl.pause();
    this.videoEl.removeAttribute('src');
    this.videoEl.load();

    // Give webOS hardware decoder 150ms to release the hardware pipeline context
    this.restartTimeout = setTimeout(() => {
      if (sessionId !== this.playSessionId || !this.isOpen()) return;
      this._initHls(blobUrl, startLevelIdx);
    }, 150);
  }

  /**
   * Launch a stream
   */
  async playStream(streamData) {
    const sessionId = ++this.playSessionId;
    clearTimeout(this.restartTimeout);
    clearTimeout(this.waitingTimeout);

    if (this.hls) {
      this.hls.destroy();
      this.hls = null;
    }

    this.currentStreamData = streamData;
    this.currentChannel = streamData.userLogin;
    this.currentSelectedLevel = -1; // reset to auto
    this.lastPlayheadTime = -1;
    this.lastPlayheadAdvance = 0;
    this.lastShownToastLabel = '';
    this.mediaRecoveryAttempts = 0;
    this.lastMediaRecoveryTime = 0;
    this.networkErrorAttempts = 0;
    this.lastNetworkErrorTime = 0;
    this.fallbackAttempt = 0;

    // Show player
    this.containerEl.classList.remove('hidden');
    this.showSpinner();
    this.showOsd();

    // Populate OSD metadata
    this.avatarEl.src = streamData.userAvatar || '';
    this.channelNameEl.textContent = streamData.userName || streamData.userLogin;
    this.gameNameEl.textContent = streamData.gameName ? `• ${streamData.gameName}` : '';
    this.streamTitleEl.textContent = streamData.title || '';
    this.viewersEl.textContent = streamData.viewers ? `${streamData.viewers.toLocaleString('ru-RU')} зрителей` : '';
    this.qualityLabelEl.textContent = 'Auto';

    if (streamData.isLive === false) {
      this.hideSpinner();
      this.streamTitleEl.textContent = 'Канал сейчас не в эфире (Offline)';
      this.showOsd();
      return;
    }

    try {
      // 1. Fetch playback access token (anonymous first to prevent SSAI ad targeting, with token fallback)
      const authToken = getStoredToken();
      const { sig, token } = await fetchPlaybackAccessToken(this.currentChannel, authToken);
      if (sessionId !== this.playSessionId || !this.isOpen()) return;

      // 2. Fetch live master playlist via ReYohoho / Ad-Free proxy
      const { manifest, serverUrl } = await fetchLiveManifest(this.currentChannel, sig, token, {
        preferredQuality: getPreferredQuality()
      });
      if (sessionId !== this.playSessionId || !this.isOpen()) return;

      this.lastUsedProxy = serverUrl;
      this.currentRawManifest = manifest;

      // 3. Patch codecs and create direct CDN blob URL (direct variant loading eliminates commercial breaks and proxy lag)
      if (this.currentBlobUrl) {
        URL.revokeObjectURL(this.currentBlobUrl);
      }
      this.currentBlobUrl = createManifestBlobUrl(manifest);

      // 4. Initialize Hls.js with TV-safe limits (start in auto mode so MANIFEST_PARSED selects optimal level)
      this._initHls(this.currentBlobUrl, -1);
    } catch (err) {
      if (sessionId !== this.playSessionId || !this.isOpen()) return;
      console.error('[TvPlayer] Playback start failed:', err);
      this.hideSpinner();
      this.streamTitleEl.textContent = `Ошибка загрузки стрима: ${err.message}. Нажмите кнопку перезагрузки для повтора.`;
      this.showOsd();
    }
  }

  _initHls(srcUrl, startLevel = -1) {
    if (this.hls) {
      this.hls.destroy();
      this.hls = null;
    }

    if (Hls.isSupported()) {
      this.hls = new Hls({
        // AdBlock: Playlist loader interceptor to strip stitched ads and Commercial Break slates
        pLoader: this.adBlockLoader,

        // CRITICAL FOR WEBOS:
        // 1. enableWorker: false eliminates worker thread IPC overhead on ARM dual/quad-core TV CPUs
        enableWorker: false,

        // 2. Ultra Low-Latency tuning for Twitch Live streams
        lowLatencyMode: true,
        liveSyncDurationCount: 2,          // 2 segments (4s) behind live edge: instant start without lag
        liveMaxLatencyDurationCount: 5,    // 5 segments max latency before gentle catchup
        maxLiveSyncPlaybackRate: 1.06,
        liveDurationInfinity: true,

        // 3. Memory-safe buffer limits (prevents TV RAM exhaustion and dropped frames on 1440p)
        maxBufferLength: 8,
        maxMaxBufferLength: 12,
        maxBufferSize: 20 * 1024 * 1024,   // 20 MB buffer cap
        backBufferLength: 3,               // Aggressively flush passed frames for GPU memory
        liveBackBufferLength: 3,
        frontBufferFlushThreshold: 10,

        // 4. Disable Hls.js internal nudging (which triggers synchronous IPC SeekTo deadlocks on webOS)
        highBufferWatchdogPeriod: 0,
        nudgeMaxRetry: 0,

        // Network timeouts
        fragLoadingTimeOut: 12000,
        manifestLoadingTimeOut: 10000,
        levelLoadingTimeOut: 10000,

        startLevel: startLevel
      });

      this.hls.loadSource(srcUrl);
      this.hls.attachMedia(this.videoEl);

      // Hide spinner immediately when first media fragment is buffered in hardware pipeline
      this.hls.on(Hls.Events.FRAG_BUFFERED, () => {
        clearTimeout(this.waitingTimeout);
        this.hideSpinner();
        this.networkErrorAttempts = 0;
      });

      this.hls.on(Hls.Events.MANIFEST_PARSED, (_event, data) => {
        console.log('[TvPlayer] Manifest parsed with levels:', data.levels.length);

        let targetLevel = startLevel;
        if (targetLevel === -1 || !data.levels[targetLevel]) {
          const pref = getPreferredQuality();
          if (pref === 'max') {
            // Find highest resolution level (1440p60 if available, else 1080p60)
            let bestIdx = this._pickBestLevelForHeight(data.levels, 9999, false);
            if (bestIdx === -1) bestIdx = data.levels.length - 1;
            targetLevel = bestIdx;
          } else if (pref === '1080p') {
            let bestIdx = this._pickBestLevelForHeight(data.levels, 1080, true);
            if (bestIdx === -1) {
              bestIdx = this._pickBestLevelForHeight(data.levels, 9999, false);
            }
            if (bestIdx !== -1) targetLevel = bestIdx;
          } else if (pref === '720p') {
            let bestIdx = this._pickBestLevelForHeight(data.levels, 720, true);
            if (bestIdx === -1) {
              bestIdx = this._pickBestLevelForHeight(data.levels, 720, false);
            }
            if (bestIdx !== -1) targetLevel = bestIdx;
          }
        }

        if (targetLevel >= 0 && data.levels[targetLevel]) {
          this.hls.currentLevel = targetLevel;
          this.currentSelectedLevel = targetLevel;

          const lvl = data.levels[targetLevel];
          this.qualityLabelEl.textContent = this._formatLevelRes(lvl);
          this.showQualityToast(this._formatLevelToast(lvl));
        }

        this.videoEl.play().catch(e => {
          console.warn('[TvPlayer] Autoplay prevented, waiting for user action:', e);
        });
      });

      this.hls.on(Hls.Events.LEVEL_SWITCHED, (_event, data) => {
        const lvl = this.hls ? this.hls.levels[data.level] : null;
        if (lvl) {
          const res = this._formatLevelRes(lvl);
          const fullLabel = this._formatLevelToast(lvl);
          if (this.currentSelectedLevel === -1) {
            this.qualityLabelEl.textContent = `Auto (${res})`;
          } else {
            this.qualityLabelEl.textContent = res;
          }
          if (fullLabel && this.lastShownToastLabel !== fullLabel) {
            this.showQualityToast(fullLabel);
          }
        }
      });

      this.hls.on(Hls.Events.ERROR, (_event, data) => {
        console.warn('[TvPlayer] Hls error:', data.type, data.details, data.fatal);
        if (data.fatal) {
          const now = Date.now();
          switch (data.type) {
            case Hls.ErrorTypes.NETWORK_ERROR: {
              const httpStatus = data.response && data.response.code;
              if (now - this.lastNetworkErrorTime > 15000) {
                this.networkErrorAttempts = 0;
              }
              this.lastNetworkErrorTime = now;
              this.networkErrorAttempts++;

              if (httpStatus === 404 || httpStatus === 410) {
                console.error('[TvPlayer] Stream returned HTTP', httpStatus);
                this.hideSpinner();
                this.streamTitleEl.textContent = 'Трансляция завершена или недоступна. Нажмите «Обновить» или «Назад».';
                this.showOsd();
              } else if (this.networkErrorAttempts <= 2 && this.hls) {
                console.log(`[TvPlayer] Fatal network error (${this.networkErrorAttempts}/2), retrying startLoad...`);
                this.hls.startLoad();
              } else if (this.networkErrorAttempts === 3) {
                console.warn('[TvPlayer] Persistent network error, refreshing manifest/proxy...');
                this.reload();
              } else {
                this.hideSpinner();
                this.streamTitleEl.textContent = 'Потеряно соединение с сервером стрима. Нажмите «Обновить».';
                this.showOsd();
              }
              break;
            }
            case Hls.ErrorTypes.MEDIA_ERROR: {
              if (now - this.lastMediaRecoveryTime > 10000) {
                this.mediaRecoveryAttempts = 0;
              }
              this.lastMediaRecoveryTime = now;
              this.mediaRecoveryAttempts++;

              if (this.mediaRecoveryAttempts === 1 && this.hls) {
                console.log('[TvPlayer] Fatal media error, attempting recoverMediaError...');
                this.hls.recoverMediaError();
              } else {
                console.warn('[TvPlayer] Repeated media error, stepping down quality...');
                this._fallbackToStableQuality();
              }
              break;
            }
            default:
              console.error('[TvPlayer] Unrecoverable error, falling back to stable quality...');
              this._fallbackToStableQuality();
              break;
          }
        }
      });
    } else if (this.videoEl.canPlayType('application/vnd.apple.mpegurl')) {
      this.videoEl.src = srcUrl;
      this.videoEl.play().catch(() => {});
    }
  }

  reload() {
    if (this.currentStreamData) {
      this.playStream(this.currentStreamData);
    }
  }

  close() {
    this.playSessionId++;
    clearTimeout(this.restartTimeout);
    clearTimeout(this.waitingTimeout);
    clearTimeout(this.osdTimeout);
    clearTimeout(this.toastTimeout);
    clearTimeout(this.toastHideTimeout);

    this._stopStatsLoop();
    this.isStatsVisible = false;
    if (this.statsOverlayEl) {
      this.statsOverlayEl.classList.add('hidden');
    }

    if (this.isQualityDialogVisible) {
      this.closeQualityDialog(false);
    }

    if (this.qualityToastEl) {
      this.qualityToastEl.classList.add('toast-hide');
      this.qualityToastEl.classList.add('hidden');
    }

    if (this.osdEl) {
      this.osdEl.classList.remove('visible');
      this.osdEl.classList.add('hidden');
    }

    if (this.hls) {
      this.hls.destroy();
      this.hls = null;
    }

    if (this.currentBlobUrl) {
      URL.revokeObjectURL(this.currentBlobUrl);
      this.currentBlobUrl = null;
    }

    this.videoEl.pause();
    this.videoEl.removeAttribute('src');
    this.videoEl.load();

    this.lastPlayheadTime = -1;
    this.lastPlayheadAdvance = 0;
    this.containerEl.classList.add('hidden');
    this.currentChannel = null;
    this.currentStreamData = null;

    if (this.options.onClose) {
      this.options.onClose();
    }
  }

  isOpen() {
    return !this.containerEl.classList.contains('hidden');
  }
}
