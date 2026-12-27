/* ============================================================================
   WEB AUDIO ENGINE: SOUND-TO-LIGHT, 3-BAND SPECTRUM, ADAPTIVE BPM DETECTOR
   Sources: Microphone (no loopback), Audio File (.mp3/.wav/etc.), 124 BPM Test Beat
   Pure DSP analyzer with zero per-frame allocations inside stepAudioEngine().
   ============================================================================ */
import { AUDIO_BAND_EFFECTS, DEFAULT_LIVE_IO_CONFIG } from './config.js';
import { state, getDmxByRole } from './state.js';
import { setDMXByRole, goNextCue } from './consoleUI.js';
import { syncFxUIFromState } from './fxEngine.js';
import { scheduleSave } from './persistence.js';

export const AUDIO_BAND_PRESETS = {
  club: {
    bass: { effect: 'dimmer',       amount: 85, invert: false },
    mid:  { effect: 'fxSize',       amount: 70, invert: false },
    high: { effect: 'prismTrigger', amount: 70, invert: false }
  },
  techno: {
    bass: { effect: 'flash',         amount: 90, invert: false },
    mid:  { effect: 'tiltBounce',    amount: 75, invert: false },
    high: { effect: 'strobeTrigger', amount: 75, invert: false }
  },
  melodic: {
    bass: { effect: 'tiltBounce', amount: 55, invert: false },
    mid:  { effect: 'colorShift', amount: 80, invert: false },
    high: { effect: 'goboSpin',   amount: 85, invert: false }
  },
  reset: {
    bass: { ...DEFAULT_LIVE_IO_CONFIG.audio.bandRoutes.bass },
    mid:  { ...DEFAULT_LIVE_IO_CONFIG.audio.bandRoutes.mid },
    high: { ...DEFAULT_LIVE_IO_CONFIG.audio.bandRoutes.high }
  }
};

const EFFECT_LABELS = Object.fromEntries(AUDIO_BAND_EFFECTS.map(e => [e.id, e.label]));

export function evaluateAudioBandModulation(rtState, cfg, out) {
  const res = out || {};
  res.active = true;
  res.dimMult = 1;
  res.flashAdd = 0;
  res.fxSpeedMult = 1;
  res.fxSizeMult = 1;
  res.dPanDeg = 0;
  res.dTiltDeg = 0;
  res.dColorSlots = 0;
  res.goboSpinAdd = 0;
  res.prismTrigger = false;
  res.strobeTrigger = false;
  res.focusOffset = 0;
  res.beatTriggered = !!rtState.beatTriggered;
  res.bpm = rtState.bpm || 0;

  const routes = cfg?.bandRoutes || DEFAULT_LIVE_IO_CONFIG.audio.bandRoutes;
  const targets = cfg?.targets || {};
  const bandKeys = ['bass', 'mid', 'high'];
  const bandVals = [rtState.bassSmooth || 0, rtState.midSmooth || 0, rtState.highSmooth || 0];

  let hasDimmerRoute = false;
  let hasFxSpeedRoute = false;

  for (let i = 0; i < 3; i++) {
    const r = routes[bandKeys[i]];
    if (!r || !r.effect || r.effect === 'none' || !(r.amount > 0)) continue;
    const amt = Math.max(0, Math.min(1, Number(r.amount) / 100));
    const rawE = Math.max(0, Math.min(1, bandVals[i]));
    const e = r.invert ? (1 - rawE) : rawE;
    const eff = r.effect;

    if (eff === 'dimmer') {
      hasDimmerRoute = true;
      res.dimMult *= (1 - amt) + amt * (0.15 + 0.85 * e);
    } else if (eff === 'flash') {
      res.flashAdd = Math.min(1, res.flashAdd + Math.pow(e, 1.6) * amt * 0.85);
    } else if (eff === 'panSwing') {
      res.dPanDeg += (e - 0.5) * 2 * (amt * 55);
    } else if (eff === 'tiltBounce') {
      res.dTiltDeg += (e - 0.35) * (amt * 48);
    } else if (eff === 'colorShift') {
      res.dColorSlots += e * amt * 6.0;
    } else if (eff === 'goboSpin') {
      res.goboSpinAdd += e * amt * 6.5;
    } else if (eff === 'prismTrigger') {
      if (e >= (1.05 - amt * 0.7)) res.prismTrigger = true;
    } else if (eff === 'strobeTrigger') {
      if (e >= (1.05 - amt * 0.7)) res.strobeTrigger = true;
    } else if (eff === 'fxSpeed') {
      hasFxSpeedRoute = true;
      res.fxSpeedMult += e * amt * 1.8;
    } else if (eff === 'fxSize') {
      res.fxSizeMult = Math.max(0.2, Math.min(2.4, res.fxSizeMult + (e - 0.25) * amt * 1.2));
    } else if (eff === 'focusPulse') {
      res.focusOffset += (e - 0.5) * 2 * (amt * 90);
    }
  }

  // Harmonize with quick toggle checkboxes without double-applying dimmer/fxSpeed
  if (targets.dimmer && !hasDimmerRoute) {
    res.dimMult = 0.35 + 0.65 * (rtState.bassSmooth || 0);
  }
  if (targets.flash) {
    res.flashAdd = Math.min(1, res.flashAdd + (rtState.beatFlash || 0) * 0.65);
  }
  if (targets.fxSpeed && !hasFxSpeedRoute) {
    res.fxSpeedMult = 0.65 + (rtState.bassSmooth || 0) * 1.35;
  }

  return res;
}

export function createAudioRuntime() {
  return {
    bassRaw: 0,
    midRaw: 0,
    highRaw: 0,
    bassSmooth: 0,
    midSmooth: 0,
    highSmooth: 0,
    fluxAvg: 0,
    lastBeatMs: 0,
    beatIntervals: [],
    bpm: 0,
    beatFlash: 0,
    beatCount: 0,
    beatTriggered: false
  };
}

export function analyzeSpectrumFrame(bins, sampleRate, fftSize, dt, nowMs, cfg, rt) {
  const n = bins.length;
  const hzPerBin = sampleRate / Math.max(1, fftSize);
  const sens = Math.max(0.5, Math.min(3.0, Number(cfg?.sensitivity) || 1.35));
  const smooth = Math.max(0.2, Math.min(0.9, Number(cfg?.smoothing) || 0.65));

  let bassSum = 0, bassCnt = 0;
  let midSum = 0, midCnt = 0;
  let highSum = 0, highCnt = 0;

  for (let i = 0; i < n; i++) {
    const hz = i * hzPerBin;
    const v = bins[i];
    if (hz >= 20 && hz < 180) {
      bassSum += v; bassCnt++;
    } else if (hz >= 180 && hz < 2000) {
      midSum += v; midCnt++;
    } else if (hz >= 2000 && hz <= 12000) {
      highSum += v; highCnt++;
    }
  }

  const bassRaw = bassCnt > 0 ? Math.min(1, (bassSum / (bassCnt * 255)) * sens) : 0;
  const midRaw = midCnt > 0 ? Math.min(1, (midSum / (midCnt * 255)) * sens) : 0;
  const highRaw = highCnt > 0 ? Math.min(1, (highSum / (highCnt * 255)) * sens) : 0;

  const flux = Math.max(0, bassRaw - rt.bassRaw);
  rt.bassRaw = bassRaw;
  rt.midRaw = midRaw;
  rt.highRaw = highRaw;

  rt.bassSmooth = rt.bassSmooth * smooth + bassRaw * (1 - smooth);
  rt.midSmooth = rt.midSmooth * smooth + midRaw * (1 - smooth);
  rt.highSmooth = rt.highSmooth * smooth + highRaw * (1 - smooth);

  const threshold = Math.max(0.08, rt.fluxAvg * 1.45);
  const refractoryOk = rt.lastBeatMs === 0 || (nowMs - rt.lastBeatMs) >= 240;

  if (flux > threshold && bassRaw > 0.25 && refractoryOk) {
    if (rt.lastBeatMs > 0) {
      const interval = nowMs - rt.lastBeatMs;
      if (interval >= 280 && interval <= 1100) {
        rt.beatIntervals.push(interval);
        if (rt.beatIntervals.length > 8) rt.beatIntervals.shift();
        const sorted = rt.beatIntervals.slice().sort((a, b) => a - b);
        const midIdx = sorted.length >> 1;
        const medianMs = (sorted.length % 2 === 1) ? sorted[midIdx] : (sorted[midIdx - 1] + sorted[midIdx]) * 0.5;
        rt.bpm = Math.max(60, Math.min(190, Math.round(60000 / medianMs)));
      }
    }
    rt.lastBeatMs = nowMs;
    rt.beatFlash = 1.0;
    rt.beatCount++;
    rt.beatTriggered = true;
  } else {
    rt.beatTriggered = false;
    rt.beatFlash = Math.max(0, rt.beatFlash - Math.max(0, dt) * 4.5);
  }

  rt.fluxAvg = rt.fluxAvg * 0.90 + flux * 0.10;
  return rt;
}

// Runtime Web Audio graph state
let audioCtx = null;
let analyser = null;
let freqBins = null;
let micStream = null;
let sourceNode = null;
let monitorGain = null;
let audioEl = null;
let audioElUrl = null;
let testBeatTimer = null;
let activeSource = 'off'; // 'off' | 'mic' | 'file' | 'test'

const rt = createAudioRuntime();
const audioMod = {
  active: false,
  dimMult: 1,
  flashAdd: 0,
  fxSpeedMult: 1,
  fxSizeMult: 1,
  dPanDeg: 0,
  dTiltDeg: 0,
  dColorSlots: 0,
  goboSpinAdd: 0,
  prismTrigger: false,
  strobeTrigger: false,
  focusOffset: 0,
  beatTriggered: false,
  bpm: 0
};

function resetAudioMod() {
  audioMod.active = false;
  audioMod.dimMult = 1;
  audioMod.flashAdd = 0;
  audioMod.fxSpeedMult = 1;
  audioMod.fxSizeMult = 1;
  audioMod.dPanDeg = 0;
  audioMod.dTiltDeg = 0;
  audioMod.dColorSlots = 0;
  audioMod.goboSpinAdd = 0;
  audioMod.prismTrigger = false;
  audioMod.strobeTrigger = false;
  audioMod.focusOffset = 0;
  audioMod.beatTriggered = false;
  audioMod.bpm = 0;
}

function updateLiveIoTabDot() {
  const dot = document.getElementById('liveio-tab-dot');
  if (!dot) return;
  const anyActive = activeSource !== 'off' || Boolean(document.getElementById('bridge-status')?.dataset?.connected === '1') || Boolean(document.getElementById('midi-status')?.dataset?.connected === '1');
  dot.classList.toggle('hidden', !anyActive);
}

function ensureAudioContext() {
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  if (!AudioCtx) throw new Error('Web Audio API nem támogatott ebben a böngészőben.');
  if (!audioCtx) audioCtx = new AudioCtx();
  if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
  if (!analyser) {
    analyser = audioCtx.createAnalyser();
    analyser.fftSize = 1024;
    analyser.smoothingTimeConstant = 0.25;
    freqBins = new Uint8Array(analyser.frequencyBinCount);
  }
  return audioCtx;
}

function setAudioStatus(text, ok = false, isErr = false) {
  const el = document.getElementById('audio-status');
  if (!el) return;
  el.textContent = text;
  el.className = isErr
    ? 'text-[10px] font-mono-tech text-red-400 truncate'
    : (ok ? 'text-[10px] font-mono-tech text-emerald-400 truncate' : 'text-[10px] font-mono-tech text-gray-400 truncate');
}

export function stopAudio() {
  if (testBeatTimer) {
    clearInterval(testBeatTimer);
    testBeatTimer = null;
  }
  if (sourceNode) {
    try { sourceNode.disconnect(); } catch (e) {}
    sourceNode = null;
  }
  if (monitorGain) {
    try { monitorGain.disconnect(); } catch (e) {}
    monitorGain = null;
  }
  if (micStream) {
    micStream.getTracks().forEach(t => { try { t.stop(); } catch (e) {} });
    micStream = null;
  }
  if (audioEl) {
    try { audioEl.pause(); audioEl.src = ''; } catch (e) {}
    audioEl = null;
  }
  if (audioElUrl) {
    try { URL.revokeObjectURL(audioElUrl); } catch (e) {}
    audioElUrl = null;
  }
  activeSource = 'off';
  resetAudioMod();
  Object.assign(rt, createAudioRuntime());
  setAudioStatus('Inaktív');
  syncAudioUIFromState();
  updateLiveIoTabDot();
}

export async function startMic() {
  stopAudio();
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    setAudioStatus('Mikrofon API nem elérhető', false, true);
    return false;
  }
  try {
    const ctx = ensureAudioContext();
    micStream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
    sourceNode = ctx.createMediaStreamSource(micStream);
    // Do NOT connect microphone to destination to prevent feedback!
    sourceNode.connect(analyser);
    activeSource = 'mic';
    setAudioStatus('Mikrofon aktív (nincs visszahallgatás)', true);
    syncAudioUIFromState();
    updateLiveIoTabDot();
    return true;
  } catch (e) {
    stopAudio();
    setAudioStatus('Mikrofon engedély megtagadva / hiba', false, true);
    return false;
  }
}

export async function startAudioFile(file) {
  if (!file) return false;
  stopAudio();
  try {
    const ctx = ensureAudioContext();
    audioEl = new Audio();
    audioEl.loop = true;
    audioElUrl = URL.createObjectURL(file);
    audioEl.src = audioElUrl;
    sourceNode = ctx.createMediaElementSource(audioEl);
    monitorGain = ctx.createGain();
    monitorGain.gain.value = state.liveIo.audio.muted ? 0 : 0.75;
    sourceNode.connect(analyser);
    analyser.connect(monitorGain);
    monitorGain.connect(ctx.destination);
    await audioEl.play();
    activeSource = 'file';
    setAudioStatus(`Fájl: ${file.name}`, true);
    syncAudioUIFromState();
    updateLiveIoTabDot();
    return true;
  } catch (e) {
    stopAudio();
    setAudioStatus('Hangfájl lejátszási hiba', false, true);
    return false;
  }
}

function triggerSynthBeat(ctx, destNode, step) {
  const now = ctx.currentTime;
  // 1) BASS kick (40..145 Hz) on every beat
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(145, now);
  osc.frequency.exponentialRampToValueAtTime(42, now + 0.14);
  gain.gain.setValueAtTime(0.95, now);
  gain.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
  osc.connect(gain);
  gain.connect(destNode);
  osc.start(now);
  osc.stop(now + 0.25);

  // 2) MID snare/chord tone (420..900 Hz bandpass) on beats 2 & 4
  if (step === 1 || step === 3) {
    const midOsc = ctx.createOscillator();
    const midBp = ctx.createBiquadFilter();
    const midGain = ctx.createGain();
    midOsc.type = 'sawtooth';
    midOsc.frequency.setValueAtTime(step === 1 ? 520 : 660, now);
    midOsc.frequency.exponentialRampToValueAtTime(340, now + 0.12);
    midBp.type = 'bandpass';
    midBp.frequency.value = 720;
    midBp.Q.value = 1.6;
    midGain.gain.setValueAtTime(0.65, now);
    midGain.gain.exponentialRampToValueAtTime(0.001, now + 0.15);
    midOsc.connect(midBp);
    midBp.connect(midGain);
    midGain.connect(destNode);
    midOsc.start(now);
    midOsc.stop(now + 0.16);
  }

  // 3) HIGH hi-hat burst (>6.5 kHz) on off-downbeat steps
  if (step !== 0) {
    const bufLen = Math.floor(ctx.sampleRate * 0.045);
    const buf = ctx.createBuffer(1, bufLen, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < bufLen; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / bufLen);
    const noise = ctx.createBufferSource();
    noise.buffer = buf;
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 6500;
    const ng = ctx.createGain();
    ng.gain.setValueAtTime(0.36, now);
    ng.gain.exponentialRampToValueAtTime(0.001, now + 0.045);
    noise.connect(hp);
    hp.connect(ng);
    ng.connect(destNode);
    noise.start(now);
  }
}

export function startTestBeat() {
  stopAudio();
  try {
    const ctx = ensureAudioContext();
    const bus = ctx.createGain();
    bus.gain.value = 1.0;
    sourceNode = bus;
    monitorGain = ctx.createGain();
    monitorGain.gain.value = state.liveIo.audio.muted ? 0 : 0.14;
    bus.connect(analyser);
    bus.connect(monitorGain);
    monitorGain.connect(ctx.destination);

    let step = 0;
    const intervalMs = 60000 / 124;
    triggerSynthBeat(ctx, bus, 0);
    testBeatTimer = setInterval(() => {
      if (!audioCtx || activeSource !== 'test') return;
      step = (step + 1) % 4;
      triggerSynthBeat(ctx, bus, step);
    }, intervalMs);

    activeSource = 'test';
    setAudioStatus('Teszt Beat aktív (124 BPM)', true);
    syncAudioUIFromState();
    updateLiveIoTabDot();
    return true;
  } catch (e) {
    stopAudio();
    setAudioStatus('Web Audio indítási hiba', false, true);
    return false;
  }
}

function updateAudioMatrixMeters() {
  const modal = document.getElementById('audio-matrix-modal');
  if (!modal || modal.classList.contains('hidden')) return;
  const pairs = [
    ['bass', rt.bassSmooth],
    ['mid',  rt.midSmooth],
    ['high', rt.highSmooth]
  ];
  for (let i = 0; i < pairs.length; i++) {
    const [key, val] = pairs[i];
    const pct = Math.round(Math.max(0, Math.min(1, val)) * 100);
    const bar = document.getElementById(`am-bar-${key}`);
    const lbl = document.getElementById(`am-val-${key}`);
    if (bar) bar.style.width = `${pct}%`;
    if (lbl) lbl.textContent = `${pct}%`;
  }
}

function drawAudioMeter() {
  updateAudioMatrixMeters();
  const panel = document.getElementById('panel-liveio');
  if (!panel || panel.classList.contains('hidden')) return;
  const canvas = document.getElementById('audio-meter-canvas');
  if (!canvas || !canvas.getContext) return;
  const ctx = canvas.getContext('2d');
  const w = canvas.width, h = canvas.height;
  ctx.fillStyle = '#0c0e14';
  ctx.fillRect(0, 0, w, h);

  if (freqBins && activeSource !== 'off') {
    const bars = 32;
    const bw = w / bars;
    for (let i = 0; i < bars; i++) {
      const idx = Math.min(freqBins.length - 1, Math.floor(Math.pow(i / bars, 1.7) * (freqBins.length * 0.65)));
      const val = freqBins[idx] / 255;
      const bh = Math.max(1, val * (h - 4));
      ctx.fillStyle = i < 6 ? '#ff7a18' : (i < 18 ? '#00d2ff' : '#34d399');
      ctx.fillRect(i * bw + 1, h - bh, Math.max(1, bw - 2), bh);
    }
  }

  // 3-band overlay indicators (right corner thin bars)
  const bands = [
    [rt.bassSmooth, '#ff7a18', 'B'],
    [rt.midSmooth, '#00d2ff', 'M'],
    [rt.highSmooth, '#34d399', 'H']
  ];
  bands.forEach(([v, col], idx) => {
    const x = w - 34 + idx * 11;
    ctx.fillStyle = '#181c26';
    ctx.fillRect(x, 4, 8, h - 8);
    const bh = Math.max(1, v * (h - 8));
    ctx.fillStyle = col;
    ctx.fillRect(x, h - 4 - bh, 8, bh);
  });

  const bpmEl = document.getElementById('audio-bpm-val');
  if (bpmEl) bpmEl.textContent = rt.bpm > 0 ? `${rt.bpm} BPM` : '-- BPM';
  const led = document.getElementById('audio-beat-led');
  if (led) {
    led.className = rt.beatFlash > 0.35
      ? 'w-2.5 h-2.5 rounded-full bg-[#ff7a18] shadow-[0_0_8px_#ff7a18]'
      : 'w-2.5 h-2.5 rounded-full bg-[#2a3040]';
  }
}

export function stepAudioEngine(dt) {
  if (activeSource === 'off' || !analyser || !freqBins || !audioCtx) {
    resetAudioMod();
    return audioMod;
  }

  const cfg = state.liveIo.audio;
  const targets = cfg.targets || {};
  analyser.getByteFrequencyData(freqBins);
  analyzeSpectrumFrame(freqBins, audioCtx.sampleRate, analyser.fftSize, dt, performance.now(), cfg, rt);

  drawAudioMeter();

  const divider = [1, 2, 4].includes(cfg.beatDivider) ? cfg.beatDivider : 1;
  if (rt.beatTriggered && (rt.beatCount % divider === 0)) {
    if (targets.color) {
      const curCol = getDmxByRole('color');
      const nextSlot = (Math.floor(curCol / 11) + 1) % 12;
      setDMXByRole('color', nextSlot * 11, { silentSave: true });
    }
    if (targets.cue) {
      goNextCue();
    }
  }
  if (targets.bpmSync && rt.beatTriggered && rt.bpm > 0) {
    const clampedBpm = Math.max(20, Math.min(180, rt.bpm));
    if (Math.abs(state.chaseBpm - clampedBpm) >= 1) {
      state.chaseBpm = clampedBpm;
      const s = document.getElementById('chase-bpm');
      const v = document.getElementById('chase-bpm-val');
      if (s) s.value = clampedBpm;
      if (v) v.textContent = clampedBpm;
      syncFxUIFromState();
    }
  }

  return evaluateAudioBandModulation(rt, cfg, audioMod);
}

export function syncAudioUIFromState() {
  const cfg = state.liveIo.audio;
  const sens = document.getElementById('audio-sens');
  const sensVal = document.getElementById('audio-sens-val');
  if (sens) sens.value = cfg.sensitivity;
  if (sensVal) sensVal.textContent = `${Number(cfg.sensitivity).toFixed(2)}×`;

  const sm = document.getElementById('audio-smooth');
  const smVal = document.getElementById('audio-smooth-val');
  if (sm) sm.value = cfg.smoothing;
  if (smVal) smVal.textContent = `${Math.round(cfg.smoothing * 100)}%`;

  document.querySelectorAll('[data-audio-div]').forEach(b => {
    b.classList.toggle('cyan-active', Number(b.dataset.audioDiv) === cfg.beatDivider);
  });

  const tMap = [
    ['audio-t-dimmer', 'dimmer'],
    ['audio-t-flash', 'flash'],
    ['audio-t-color', 'color'],
    ['audio-t-cue', 'cue'],
    ['audio-t-fx', 'fxSpeed'],
    ['audio-t-bpm', 'bpmSync']
  ];
  tMap.forEach(([id, key]) => {
    const el = document.getElementById(id);
    if (el) el.checked = !!cfg.targets[key];
  });

  const muteBtn = document.getElementById('btn-audio-mute');
  if (muteBtn) {
    muteBtn.textContent = cfg.muted ? '🔇' : '🔊';
    muteBtn.classList.toggle('active', !!cfg.muted);
  }
  if (monitorGain && activeSource !== 'off') {
    monitorGain.gain.value = cfg.muted ? 0 : (activeSource === 'test' ? 0.14 : 0.75);
  }

  const btnMic = document.getElementById('btn-audio-mic');
  const btnFile = document.getElementById('btn-audio-file');
  const btnTest = document.getElementById('btn-audio-test');
  if (btnMic) btnMic.classList.toggle('cyan-active', activeSource === 'mic');
  if (btnFile) btnFile.classList.toggle('cyan-active', activeSource === 'file');
  if (btnTest) btnTest.classList.toggle('active', activeSource === 'test');

  // Sync 3-band routing modal controls & compact summary badge
  const routes = cfg.bandRoutes || DEFAULT_LIVE_IO_CONFIG.audio.bandRoutes;
  const bandMeta = [['bass', 'Mély'], ['mid', 'Közép'], ['high', 'Magas']];
  const sumParts = [];
  bandMeta.forEach(([key, label]) => {
    const r = routes[key] || { effect: 'none', amount: 70, invert: false };
    const effEl = document.getElementById(`am-eff-${key}`);
    const amtEl = document.getElementById(`am-amt-${key}`);
    const amtVal = document.getElementById(`am-amt-${key}-val`);
    const invEl = document.getElementById(`am-inv-${key}`);
    if (effEl) effEl.value = r.effect;
    if (amtEl) amtEl.value = r.amount;
    if (amtVal) amtVal.textContent = `${Math.round(r.amount)}%`;
    if (invEl) invEl.checked = !!r.invert;
    if (r.effect && r.effect !== 'none') {
      const shortEff = (EFFECT_LABELS[r.effect] || r.effect).split(' (')[0];
      sumParts.push(`${label}→${shortEff}${r.invert ? '⁻¹' : ''}`);
    }
  });
  const sumEl = document.getElementById('audio-routes-summary');
  if (sumEl) sumEl.textContent = sumParts.length ? sumParts.join(' | ') : 'Nincs aktív sáv-hozzárendelés';

  updateLiveIoTabDot();
}

export function bindAudioUI() {
  const bMic = document.getElementById('btn-audio-mic');
  if (bMic) bMic.onclick = () => startMic();

  const bTest = document.getElementById('btn-audio-test');
  if (bTest) bTest.onclick = () => startTestBeat();

  const bStop = document.getElementById('btn-audio-stop');
  if (bStop) bStop.onclick = () => stopAudio();

  const bFile = document.getElementById('btn-audio-file');
  const inFile = document.getElementById('input-audio-file');
  if (bFile && inFile) {
    bFile.onclick = () => { inFile.value = ''; inFile.click(); };
    inFile.addEventListener('change', () => {
      const f = inFile.files && inFile.files[0];
      if (f) startAudioFile(f);
    });
  }

  const bMute = document.getElementById('btn-audio-mute');
  if (bMute) {
    bMute.onclick = () => {
      state.liveIo.audio.muted = !state.liveIo.audio.muted;
      syncAudioUIFromState();
      scheduleSave();
    };
  }

  const sens = document.getElementById('audio-sens');
  if (sens) {
    const onSens = () => {
      state.liveIo.audio.sensitivity = Math.max(0.5, Math.min(3.0, Number(sens.value) || 1.35));
      syncAudioUIFromState();
      scheduleSave();
    };
    sens.addEventListener('input', onSens);
    sens.addEventListener('change', onSens);
  }

  const sm = document.getElementById('audio-smooth');
  if (sm) {
    const onSm = () => {
      state.liveIo.audio.smoothing = Math.max(0.2, Math.min(0.9, Number(sm.value) || 0.65));
      syncAudioUIFromState();
      scheduleSave();
    };
    sm.addEventListener('input', onSm);
    sm.addEventListener('change', onSm);
  }

  document.querySelectorAll('[data-audio-div]').forEach(b => {
    b.onclick = () => {
      state.liveIo.audio.beatDivider = Number(b.dataset.audioDiv) || 1;
      syncAudioUIFromState();
      scheduleSave();
    };
  });

  const tMap = [
    ['audio-t-dimmer', 'dimmer'],
    ['audio-t-flash', 'flash'],
    ['audio-t-color', 'color'],
    ['audio-t-cue', 'cue'],
    ['audio-t-fx', 'fxSpeed'],
    ['audio-t-bpm', 'bpmSync']
  ];
  tMap.forEach(([id, key]) => {
    const el = document.getElementById(id);
    if (!el) return;
    el.addEventListener('change', () => {
      state.liveIo.audio.targets[key] = !!el.checked;
      scheduleSave();
    });
  });

  // Audio Frequency-Band Routing Matrix Modal bindings
  const modal = document.getElementById('audio-matrix-modal');
  const openBtn = document.getElementById('btn-audio-matrix');
  const closeBtn = document.getElementById('btn-close-audio-matrix');
  if (openBtn && modal) {
    openBtn.onclick = () => {
      syncAudioUIFromState();
      modal.classList.remove('hidden');
      updateAudioMatrixMeters();
    };
  }
  if (closeBtn && modal) {
    closeBtn.onclick = () => modal.classList.add('hidden');
  }
  if (modal) {
    modal.addEventListener('click', ev => {
      if (ev.target === modal) modal.classList.add('hidden');
    });
  }

  ['bass', 'mid', 'high'].forEach(key => {
    const effEl = document.getElementById(`am-eff-${key}`);
    if (effEl && effEl.options && effEl.options.length === 0) {
      AUDIO_BAND_EFFECTS.forEach(eff => {
        const opt = document.createElement('option');
        opt.value = eff.id;
        opt.textContent = eff.label;
        effEl.appendChild(opt);
      });
    }
    if (effEl) {
      effEl.addEventListener('change', () => {
        state.liveIo.audio.bandRoutes[key].effect = effEl.value;
        syncAudioUIFromState();
        scheduleSave();
      });
    }
    const amtEl = document.getElementById(`am-amt-${key}`);
    if (amtEl) {
      const onAmt = () => {
        state.liveIo.audio.bandRoutes[key].amount = Math.max(0, Math.min(100, Math.round(Number(amtEl.value) || 0)));
        syncAudioUIFromState();
        scheduleSave();
      };
      amtEl.addEventListener('input', onAmt);
      amtEl.addEventListener('change', onAmt);
    }
    const invEl = document.getElementById(`am-inv-${key}`);
    if (invEl) {
      invEl.addEventListener('change', () => {
        state.liveIo.audio.bandRoutes[key].invert = !!invEl.checked;
        syncAudioUIFromState();
        scheduleSave();
      });
    }
  });

  document.querySelectorAll('[data-am-preset]').forEach(btn => {
    btn.onclick = () => {
      const preset = AUDIO_BAND_PRESETS[btn.dataset.amPreset];
      if (!preset) return;
      ['bass', 'mid', 'high'].forEach(k => {
        state.liveIo.audio.bandRoutes[k] = { ...preset[k] };
      });
      syncAudioUIFromState();
      scheduleSave();
    };
  });

  syncAudioUIFromState();
}
