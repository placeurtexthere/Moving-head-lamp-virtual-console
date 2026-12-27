/* ============================================================================
   SZIMULÁCIÓ & FIZIKA KONFIGURÁCIÓS ABLAK (MODAL) + AUTO-SAVE VISSZAJELZÉS
   ============================================================================ */
import { DEFAULT_SIM_CONFIG, SIM_PHYSICS_PRESETS } from './config.js';
import { state } from './state.js';
import { applySimulationVisuals } from './stage3d.js';
import { scheduleSave, saveAllSettingsNow, clearAllSavedSettings, onSettingsSaved, getLastSavedAt } from './persistence.js';

const FORMATTERS = {
  panMaxVel:          v => `${Math.round(v)}°/s`,
  panMaxAccel:        v => `${Math.round(v)}°/s²`,
  tiltMaxVel:         v => `${Math.round(v)}°/s`,
  tiltMaxAccel:       v => `${Math.round(v)}°/s²`,
  decelRatio:         v => `${v.toFixed(2)}×`,
  easeInSoftness:     v => `${Math.round(v * 100)}%`,
  softLanding:        v => `${Math.round(v * 100)}%`,
  lampWarmupSpeed:    v => `${(1 / Math.max(0.05, v)).toFixed(1)}s`,
  lampCooldownSec:    v => v <= 0 ? 'KI (0s)' : `${Math.round(v)}s`,
  maxBlurPx:          v => `${Math.round(v)} px`,
  prismSpread:        v => `${v.toFixed(2)}×`,
  prismRadius:        v => `${Math.round(v)} px`,
  spotIntensity:      v => `${Math.round(v)}`,
  volumetricSteps:    v => `${Math.round(v)} lépés`,
  lensGlare:          v => v <= 0.01 ? 'KI (0%)' : `${Math.round(v * 100)}%`,
  exposure:           v => `${v.toFixed(2)}`,
  colorSpeedScale:    v => `${v.toFixed(2)}×`,
  goboRotSpeedScale:  v => `${v.toFixed(2)}×`,
  prismRotSpeedScale: v => `${v.toFixed(2)}×`,
  particleDrift:      v => `${Math.round((v / 0.025) * 100)}%`
};

function detectActivePhysicsPreset() {
  for (const [name, p] of Object.entries(SIM_PHYSICS_PRESETS)) {
    const match = Object.entries(p).every(([k, val]) => Math.abs((state.sim[k] ?? 0) - val) < 0.005);
    if (match) return name;
  }
  return null;
}

export function updateSaveStatusUI(ts = getLastSavedAt()) {
  const el = document.getElementById('sim-save-status');
  if (!el) return;
  if (!ts) {
    el.textContent = 'Automatikus mentés aktív (localStorage)';
    return;
  }
  const d = new Date(ts);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  el.textContent = `✓ Minden beállítás elmentve (${hh}:${mm}:${ss})`;
}

export function syncSimConfigUIToState() {
  document.querySelectorAll('#sim-config-modal [data-simkey]').forEach(input => {
    const key = input.dataset.simkey;
    if (!(key in state.sim)) return;
    const val = state.sim[key];
    if (input.type === 'checkbox') input.checked = Boolean(val);
    else input.value = val;
    const lbl = document.getElementById(`sim-val-${key}`);
    if (lbl) lbl.textContent = FORMATTERS[key] ? FORMATTERS[key](val) : String(val);
  });

  const activePreset = detectActivePhysicsPreset();
  document.querySelectorAll('#sim-config-modal [data-simpreset]').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.simpreset === activePreset);
  });

  updateSaveStatusUI();
}

export function bindSimConfigEvents() {
  const modal = document.getElementById('sim-config-modal');
  const openModal = () => {
    syncSimConfigUIToState();
    modal.classList.remove('hidden');
  };
  const closeModal = () => modal.classList.add('hidden');

  document.getElementById('btn-sim-config').onclick = openModal;
  document.getElementById('btn-close-sim-config').onclick = closeModal;
  modal.addEventListener('click', e => {
    if (e.target.id === 'sim-config-modal') closeModal();
  });
  window.addEventListener('keydown', e => {
    if (e.key === 'Escape') closeModal();
  });

  // Live slider bindings
  document.querySelectorAll('#sim-config-modal [data-simkey]').forEach(input => {
    const onChange = () => {
      const key = input.dataset.simkey;
      if (input.type === 'checkbox') {
        state.sim[key] = Boolean(input.checked);
      } else {
        const val = Number(input.value);
        if (!Number.isFinite(val)) return;
        state.sim[key] = val;
        if (key === 'lampCooldownSec' && state.lampCooldown > val) {
          state.lampCooldown = val;
          if (val <= 0) {
            const box = document.getElementById('lamp-status-box');
            if (box) box.classList.add('hidden');
          }
        }
      }
      applySimulationVisuals();
      syncSimConfigUIToState();
      scheduleSave(150);
    };
    input.addEventListener('input', onChange);
    input.addEventListener('change', onChange);
  });

  // Physics presets
  document.querySelectorAll('#sim-config-modal [data-simpreset]').forEach(btn => {
    btn.onclick = () => {
      const preset = SIM_PHYSICS_PRESETS[btn.dataset.simpreset];
      if (!preset) return;
      Object.assign(state.sim, preset);
      syncSimConfigUIToState();
      saveAllSettingsNow();
    };
  });

  // Reset only simulation/physics parameters to factory defaults
  document.getElementById('btn-sim-reset-physics').onclick = () => {
    Object.assign(state.sim, DEFAULT_SIM_CONFIG);
    applySimulationVisuals();
    syncSimConfigUIToState();
    saveAllSettingsNow();
  };

  // Clear ALL persisted settings (physics, env, DMX, cues, gobos, UI layout) & reload
  document.getElementById('btn-sim-reset-all').onclick = () => {
    clearAllSavedSettings();
    if (typeof location !== 'undefined' && typeof location.reload === 'function') {
      location.reload();
    }
  };

  onSettingsSaved(ts => updateSaveStatusUI(ts));
  syncSimConfigUIToState();
}
