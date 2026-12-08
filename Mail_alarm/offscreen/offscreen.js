import { MSG } from '../shared/constants.js';
import { getCustomRingtone } from '../shared/db.js';

let audioCtx = null;
let masterGain = null;
let compressor = null;
let ringIntervalId = null;
let testTimeoutId = null;
let isRinging = false;
let currentVolume = 0.9;
let activeNodes = [];

let customAudioEl = null;
let customAudioUrl = null;

function ensureAudioContext() {
  if (!audioCtx) {
    audioCtx = new AudioContext();
    compressor = audioCtx.createDynamicsCompressor();
    compressor.threshold.value = -12;
    compressor.knee.value = 18;
    compressor.ratio.value = 6;
    compressor.attack.value = 0.005;
    compressor.release.value = 0.1;

    masterGain = audioCtx.createGain();
    masterGain.gain.value = currentVolume;

    compressor.connect(masterGain);
    masterGain.connect(audioCtx.destination);
  }
  if (audioCtx.state === 'suspended') {
    audioCtx.resume().catch(() => {});
  }
}

function stopActiveNodes() {
  for (const node of activeNodes) {
    try {
      node.stop();
    } catch {
      // Already stopped
    }
    try {
      node.disconnect();
    } catch {
      // Already disconnected
    }
  }
  activeNodes = [];
}

function stopCustomAudio() {
  if (customAudioEl) {
    try {
      customAudioEl.pause();
      customAudioEl.currentTime = 0;
    } catch {
      // Ignore
    }
    customAudioEl = null;
  }
  if (customAudioUrl) {
    URL.revokeObjectURL(customAudioUrl);
    customAudioUrl = null;
  }
}

/**
 * Plays a single 1.2s classic incoming-call ring burst (dual-tone with 18Hz ring modulation).
 */
function playRingBurst(durationSec = 1.2) {
  ensureAudioContext();
  stopActiveNodes();

  const now = audioCtx.currentTime;
  const burstGain = audioCtx.createGain();
  burstGain.gain.setValueAtTime(0.0001, now);
  burstGain.gain.exponentialRampToValueAtTime(0.85, now + 0.025);
  burstGain.gain.setValueAtTime(0.85, now + durationSec - 0.04);
  burstGain.gain.exponentialRampToValueAtTime(0.0001, now + durationSec);
  burstGain.connect(compressor);

  const freqs = [440, 480, 960];
  const oscs = freqs.map((freq, idx) => {
    const osc = audioCtx.createOscillator();
    osc.type = idx === 2 ? 'triangle' : 'sine';
    osc.frequency.setValueAtTime(freq, now);

    const toneGain = audioCtx.createGain();
    toneGain.gain.value = idx === 2 ? 0.25 : 0.45;

    osc.connect(toneGain);
    toneGain.connect(burstGain);
    osc.start(now);
    osc.stop(now + durationSec + 0.02);
    return osc;
  });

  const lfo = audioCtx.createOscillator();
  lfo.type = 'sine';
  lfo.frequency.setValueAtTime(18, now);
  const lfoGain = audioCtx.createGain();
  lfoGain.gain.value = 0.28;
  lfo.connect(lfoGain);
  lfoGain.connect(burstGain.gain);
  lfo.start(now);
  lfo.stop(now + durationSec + 0.02);

  activeNodes = [...oscs, lfo];
}

function startDefaultLoopingRing() {
  isRinging = true;
  ensureAudioContext();
  masterGain.gain.setValueAtTime(currentVolume, audioCtx.currentTime);

  playRingBurst(1.2);
  ringIntervalId = setInterval(() => {
    if (!isRinging) return;
    playRingBurst(1.2);
  }, 2000);
}

async function tryPlayCustomAudio(loop) {
  const record = await getCustomRingtone();
  if (!record || !record.buffer) {
    return false;
  }

  const blob = new Blob([record.buffer], { type: record.mimeType || 'audio/mpeg' });
  customAudioUrl = URL.createObjectURL(blob);
  const audio = new Audio(customAudioUrl);
  audio.loop = loop;
  audio.volume = currentVolume;
  customAudioEl = audio;
  await audio.play();
  return true;
}

async function startLoopingRing(volume, ringtoneMode = 'default') {
  if (typeof volume === 'number') {
    currentVolume = Math.max(0, Math.min(1, volume));
  }
  stopAllAudio();
  isRinging = true;

  if (ringtoneMode === 'custom') {
    try {
      const played = await tryPlayCustomAudio(true);
      if (played) return;
    } catch (err) {
      console.warn('[Mail Ringer] Custom ringtone failed, falling back to default:', err);
      stopCustomAudio();
    }
  }

  startDefaultLoopingRing();
}

function stopAllAudio() {
  isRinging = false;
  if (ringIntervalId !== null) {
    clearInterval(ringIntervalId);
    ringIntervalId = null;
  }
  if (testTimeoutId !== null) {
    clearTimeout(testTimeoutId);
    testTimeoutId = null;
  }
  stopActiveNodes();
  stopCustomAudio();
}

async function playTestSound(volume, ringtoneMode = 'default') {
  if (typeof volume === 'number') {
    currentVolume = Math.max(0, Math.min(1, volume));
  }
  stopAllAudio();

  if (ringtoneMode === 'custom') {
    try {
      const played = await tryPlayCustomAudio(false);
      if (played) {
        testTimeoutId = setTimeout(() => {
          stopCustomAudio();
          testTimeoutId = null;
        }, 2500);
        return;
      }
    } catch (err) {
      console.warn('[Mail Ringer] Custom test sound failed, falling back to default:', err);
      stopCustomAudio();
    }
  }

  ensureAudioContext();
  masterGain.gain.setValueAtTime(currentVolume, audioCtx.currentTime);
  playRingBurst(1.0);
  testTimeoutId = setTimeout(() => {
    stopActiveNodes();
    testTimeoutId = null;
  }, 1100);
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || !message.type) return;

  (async () => {
    switch (message.type) {
      case MSG.OFFSCREEN_PLAY:
        await startLoopingRing(message.volume, message.ringtoneMode);
        sendResponse({ ok: true });
        break;
      case MSG.OFFSCREEN_STOP:
        stopAllAudio();
        sendResponse({ ok: true });
        break;
      case MSG.OFFSCREEN_TEST:
        await playTestSound(message.volume, message.ringtoneMode);
        sendResponse({ ok: true });
        break;
      case MSG.OFFSCREEN_SET_VOLUME:
        currentVolume = Math.max(0, Math.min(1, Number(message.volume ?? 0.9)));
        if (masterGain && audioCtx) {
          masterGain.gain.setTargetAtTime(currentVolume, audioCtx.currentTime, 0.02);
        }
        if (customAudioEl) {
          customAudioEl.volume = currentVolume;
        }
        sendResponse({ ok: true });
        break;
      default:
        break;
    }
  })().catch((err) => {
    sendResponse({ ok: false, error: err?.message || String(err) });
  });

  return true;
});
