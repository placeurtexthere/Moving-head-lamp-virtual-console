/* ============================================================================
   FX ENGINE (SHAPE GENERATOR): CIRCLE, FIGURE-8, WAVES, BALLYHOO, DIM & COLOR
   Pure CPU math with zero per-frame allocations + Wings/Phase symmetry.
   ============================================================================ */
import { state } from './state.js';
import { scheduleSave } from './persistence.js';

export const FX_POS_SHAPES = ['off', 'circle', 'figure8', 'panWave', 'tiltWave', 'ballyhoo'];
export const FX_BEAM_SHAPES = ['off', 'dimWave', 'dimPulse', 'colorWave'];

const POS_LABELS = {
  off: 'KI',
  circle: 'Kör',
  figure8: 'Nyolcas',
  panWave: 'Pan hullám',
  tiltWave: 'Tilt hullám',
  ballyhoo: 'Ballyhoo'
};

const BEAM_LABELS = {
  off: 'KI',
  dimWave: 'Dimmer hullám',
  dimPulse: 'Dimmer pulzus',
  colorWave: 'Szín hullám'
};

export const FX_PRESETS = {
  clubCircle: {
    enabled: true,
    posShape: 'circle', posSize: 42, posSpeed: 0.45, posPhase: 180, posWings: 2,
    beamShape: 'dimWave', beamSize: 65, beamSpeed: 0.70, beamPhase: 180, beamWings: 2
  },
  symEight: {
    enabled: true,
    posShape: 'figure8', posSize: 50, posSpeed: 0.35, posPhase: 140, posWings: 2,
    beamShape: 'off', beamSize: 75, beamSpeed: 0.65, beamPhase: 180, beamWings: 1
  },
  dimWave: {
    enabled: true,
    posShape: 'off',
    beamShape: 'dimPulse', beamSize: 95, beamSpeed: 0.85, beamPhase: 300, beamWings: 1
  },
  ballyhooShow: {
    enabled: true,
    posShape: 'ballyhoo', posSize: 55, posSpeed: 0.55, posPhase: 220, posWings: 2,
    beamShape: 'colorWave', beamSize: 70, beamSpeed: 0.45, beamPhase: 180, beamWings: 2
  }
};

const wingTmp = { phaseNorm: 0, panMirror: 1 };

export function computeWingFactor(idx, count, wings, out = wingTmp) {
  if (count <= 1) {
    out.phaseNorm = 0;
    out.panMirror = 1;
    return out;
  }
  const w = wings === 4 ? 4 : (wings === 2 ? 2 : 1);
  if (w === 1) {
    out.phaseNorm = idx / count;
    out.panMirror = 1;
    return out;
  }
  if (w === 2) {
    const half = (count - 1) * 0.5;
    out.phaseNorm = Math.abs(idx - half) / Math.max(0.5, half);
    out.panMirror = (idx >= count / 2) ? -1 : 1;
    return out;
  }
  // Wings === 4: split rig into two halves, mirror each half internally
  const halfCount = Math.max(1, Math.ceil(count / 2));
  const inFirstHalf = idx < halfCount;
  const gIdx = inFirstHalf ? idx : idx - halfCount;
  const gLen = inFirstHalf ? halfCount : Math.max(1, count - halfCount);
  if (gLen <= 1) {
    out.phaseNorm = 0;
    out.panMirror = inFirstHalf ? 1 : -1;
    return out;
  }
  const subHalf = (gLen - 1) * 0.5;
  out.phaseNorm = Math.abs(gIdx - subHalf) / Math.max(0.5, subHalf);
  out.panMirror = (gIdx >= gLen / 2) ? -1 : 1;
  return out;
}

const DEG2RAD = Math.PI / 180;

export function computeFixtureFx(fxState, idx, count, posClockRad, beamClockRad, out) {
  const res = out || { dPanDeg: 0, dTiltDeg: 0, dimMult: 1, dColorSlots: 0, hasPos: false, hasBeam: false };
  res.dPanDeg = 0;
  res.dTiltDeg = 0;
  res.dimMult = 1;
  res.dColorSlots = 0;
  res.hasPos = false;
  res.hasBeam = false;

  if (!fxState || !fxState.enabled) return res;

  // Position FX
  const pShape = fxState.posShape;
  const pAmp = Math.max(0, Math.min(90, Number(fxState.posSize) || 0));
  if (pShape && pShape !== 'off' && pAmp > 0.01) {
    const wf = computeWingFactor(idx, count, fxState.posWings, wingTmp);
    const phi = posClockRad + wf.phaseNorm * ((Number(fxState.posPhase) || 0) * DEG2RAD);
    const pm = wf.panMirror;
    res.hasPos = true;

    if (pShape === 'circle') {
      res.dPanDeg = Math.cos(phi) * pAmp * pm;
      res.dTiltDeg = Math.sin(phi) * pAmp * 0.65;
    } else if (pShape === 'figure8') {
      res.dPanDeg = Math.sin(phi) * pAmp * pm;
      res.dTiltDeg = Math.sin(phi * 2) * pAmp * 0.45;
    } else if (pShape === 'panWave') {
      res.dPanDeg = Math.sin(phi) * pAmp * pm;
      res.dTiltDeg = 0;
    } else if (pShape === 'tiltWave') {
      res.dPanDeg = 0;
      res.dTiltDeg = Math.sin(phi) * pAmp * 0.75;
    } else if (pShape === 'ballyhoo') {
      res.dPanDeg = (Math.sin(phi) * 0.72 + Math.sin(phi * 1.618 + 1.1) * 0.28) * pAmp * pm;
      res.dTiltDeg = (Math.cos(phi * 1.31 + 0.4) * 0.65 + Math.sin(phi * 2.13) * 0.35) * pAmp * 0.6;
    } else {
      res.hasPos = false;
    }
  }

  // Beam (Dimmer / Color) FX
  const bShape = fxState.beamShape;
  const bDepth = Math.max(0, Math.min(100, Number(fxState.beamSize) || 0)) * 0.01;
  if (bShape && bShape !== 'off' && bDepth > 0.001) {
    const wf = computeWingFactor(idx, count, fxState.beamWings, wingTmp);
    const bphi = beamClockRad + wf.phaseNorm * ((Number(fxState.beamPhase) || 0) * DEG2RAD);
    res.hasBeam = true;

    if (bShape === 'dimWave') {
      const wave = 0.5 + 0.5 * Math.sin(bphi);
      res.dimMult = Math.max(0, Math.min(1, 1 - bDepth * (1 - wave)));
    } else if (bShape === 'dimPulse') {
      const raw = Math.max(0, Math.sin(bphi));
      const pulse = raw * raw * raw;
      res.dimMult = Math.max(0, Math.min(1, 1 - bDepth * (1 - pulse)));
    } else if (bShape === 'colorWave') {
      res.dColorSlots = Math.sin(bphi) * (bDepth * 4.5);
    } else {
      res.hasBeam = false;
    }
  }

  return res;
}

export function isFxRunning(fxState = state.fx) {
  return Boolean(fxState && fxState.enabled && (fxState.posShape !== 'off' || fxState.beamShape !== 'off'));
}

export function stopAllFx() {
  state.fx.posShape = 'off';
  state.fx.beamShape = 'off';
  syncFxUIFromState();
  scheduleSave();
}

export function syncFxUIFromState() {
  const fx = state.fx;
  const running = isFxRunning(fx);

  const tabDot = document.getElementById('fx-tab-dot');
  if (tabDot) tabDot.classList.toggle('hidden', !running);

  const enBtn = document.getElementById('btn-fx-enable');
  if (enBtn) {
    enBtn.textContent = fx.enabled ? 'FX: AKTÍV' : 'FX: SZÜNET';
    enBtn.className = fx.enabled
      ? 'px-2.5 py-1.5 rounded text-xs font-bold bg-emerald-900/60 hover:bg-emerald-800/70 border border-emerald-500/50 text-emerald-300'
      : 'px-2.5 py-1.5 rounded text-xs font-bold bg-[#252a36] hover:bg-[#313849] border border-[#3a4254] text-gray-300';
  }

  const bpmBtn = document.getElementById('btn-fx-bpm-sync');
  if (bpmBtn) {
    bpmBtn.classList.toggle('cyan-active', !!fx.posBpmSync);
    bpmBtn.textContent = fx.posBpmSync ? `BPM Sync (${state.chaseBpm})` : 'BPM Sync: KI';
  }

  document.querySelectorAll('[data-fx-pos]').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.fxPos === fx.posShape);
  });
  document.querySelectorAll('[data-fx-beam]').forEach(btn => {
    btn.classList.toggle('cyan-active', btn.dataset.fxBeam === fx.beamShape);
  });
  document.querySelectorAll('[data-fx-pos-wings]').forEach(btn => {
    btn.classList.toggle('active', Number(btn.dataset.fxPosWings) === fx.posWings);
  });
  document.querySelectorAll('[data-fx-beam-wings]').forEach(btn => {
    btn.classList.toggle('cyan-active', Number(btn.dataset.fxBeamWings) === fx.beamWings);
  });

  const setSlider = (id, val, lblId, text) => {
    const el = document.getElementById(id);
    if (el) el.value = val;
    const lbl = document.getElementById(lblId);
    if (lbl) lbl.textContent = text;
  };
  setSlider('fx-pos-size', fx.posSize, 'fx-pos-size-val', `${Math.round(fx.posSize)}°`);
  setSlider('fx-pos-speed', fx.posSpeed, 'fx-pos-speed-val', `${Number(fx.posSpeed).toFixed(2)} Hz`);
  setSlider('fx-pos-phase', fx.posPhase, 'fx-pos-phase-val', `${Math.round(fx.posPhase)}°`);
  setSlider('fx-beam-size', fx.beamSize, 'fx-beam-size-val', `${Math.round(fx.beamSize)}%`);
  setSlider('fx-beam-speed', fx.beamSpeed, 'fx-beam-speed-val', `${Number(fx.beamSpeed).toFixed(2)} Hz`);
  setSlider('fx-beam-phase', fx.beamPhase, 'fx-beam-phase-val', `${Math.round(fx.beamPhase)}°`);

  const badge = document.getElementById('fx-status-badge');
  if (badge) {
    if (!fx.enabled) {
      badge.textContent = 'SZÜNETELTETVE (FX ki van kapcsolva)';
      badge.className = 'text-[10px] font-mono-tech rounded border border-[#3a4254] bg-[#12151d] px-2 py-1 text-amber-300';
    } else if (!running) {
      badge.textContent = 'Inaktív — válassz alakzatot vagy sablont';
      badge.className = 'text-[10px] font-mono-tech rounded border border-[#2a2f3c] bg-[#12151d] px-2 py-1 text-gray-400';
    } else {
      const parts = [];
      if (fx.posShape !== 'off') parts.push(`Pozíció: ${POS_LABELS[fx.posShape] || fx.posShape} (${Math.round(fx.posSize)}°, W${fx.posWings})`);
      if (fx.beamShape !== 'off') parts.push(`Fény: ${BEAM_LABELS[fx.beamShape] || fx.beamShape} (${Math.round(fx.beamSize)}%, W${fx.beamWings})`);
      badge.textContent = parts.join(' | ');
      badge.className = 'text-[10px] font-mono-tech rounded border border-[#ff7a18]/50 bg-[#ff7a18]/10 px-2 py-1 text-[#ffb074]';
    }
  }
}

export function bindFxUI() {
  document.querySelectorAll('[data-fx-pos]').forEach(btn => {
    btn.onclick = () => {
      state.fx.posShape = btn.dataset.fxPos;
      if (state.fx.posShape !== 'off') state.fx.enabled = true;
      syncFxUIFromState();
      scheduleSave();
    };
  });

  document.querySelectorAll('[data-fx-beam]').forEach(btn => {
    btn.onclick = () => {
      state.fx.beamShape = btn.dataset.fxBeam;
      if (state.fx.beamShape !== 'off') state.fx.enabled = true;
      syncFxUIFromState();
      scheduleSave();
    };
  });

  document.querySelectorAll('[data-fx-pos-wings]').forEach(btn => {
    btn.onclick = () => {
      state.fx.posWings = Number(btn.dataset.fxPosWings) || 1;
      syncFxUIFromState();
      scheduleSave();
    };
  });

  document.querySelectorAll('[data-fx-beam-wings]').forEach(btn => {
    btn.onclick = () => {
      state.fx.beamWings = Number(btn.dataset.fxBeamWings) || 1;
      syncFxUIFromState();
      scheduleSave();
    };
  });

  const bindSlider = (id, key, parseFn, fmtFn, lblId) => {
    const el = document.getElementById(id);
    if (!el) return;
    const handler = () => {
      state.fx[key] = parseFn(el.value);
      const lbl = document.getElementById(lblId);
      if (lbl) lbl.textContent = fmtFn(state.fx[key]);
      syncFxUIFromState();
      scheduleSave();
    };
    el.addEventListener('input', handler);
    el.addEventListener('change', handler);
  };

  bindSlider('fx-pos-size', 'posSize', v => Math.max(0, Math.min(90, Number(v) || 0)), v => `${Math.round(v)}°`, 'fx-pos-size-val');
  bindSlider('fx-pos-speed', 'posSpeed', v => Math.max(0.05, Math.min(2.5, Number(v) || 0.45)), v => `${v.toFixed(2)} Hz`, 'fx-pos-speed-val');
  bindSlider('fx-pos-phase', 'posPhase', v => Math.max(0, Math.min(360, Number(v) || 0)), v => `${Math.round(v)}°`, 'fx-pos-phase-val');
  bindSlider('fx-beam-size', 'beamSize', v => Math.max(0, Math.min(100, Number(v) || 0)), v => `${Math.round(v)}%`, 'fx-beam-size-val');
  bindSlider('fx-beam-speed', 'beamSpeed', v => Math.max(0.05, Math.min(3.0, Number(v) || 0.65)), v => `${v.toFixed(2)} Hz`, 'fx-beam-speed-val');
  bindSlider('fx-beam-phase', 'beamPhase', v => Math.max(0, Math.min(360, Number(v) || 0)), v => `${Math.round(v)}°`, 'fx-beam-phase-val');

  const enBtn = document.getElementById('btn-fx-enable');
  if (enBtn) {
    enBtn.onclick = () => {
      state.fx.enabled = !state.fx.enabled;
      syncFxUIFromState();
      scheduleSave();
    };
  }

  const stopBtn = document.getElementById('btn-fx-stop');
  if (stopBtn) stopBtn.onclick = stopAllFx;

  const bpmBtn = document.getElementById('btn-fx-bpm-sync');
  if (bpmBtn) {
    bpmBtn.onclick = () => {
      state.fx.posBpmSync = !state.fx.posBpmSync;
      syncFxUIFromState();
      scheduleSave();
    };
  }

  document.querySelectorAll('[data-fx-preset]').forEach(btn => {
    btn.onclick = () => {
      const preset = FX_PRESETS[btn.dataset.fxPreset];
      if (!preset) return;
      Object.assign(state.fx, preset);
      syncFxUIFromState();
      scheduleSave();
    };
  });

  syncFxUIFromState();
}
