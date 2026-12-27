/* ============================================================================
   FULL SETTINGS PERSISTENCE (localStorage AUTO-SAVE & RESTORE)
   Saves simulation physics, environment, DMX state, cues, EZND21 & UI layout.
   ============================================================================ */
import { DEFAULT_SIM_CONFIG, DEFAULT_RIG_CONFIG, MAX_FIXTURES, cues } from './config.js';
import { state, fixtures, ensureFixtureStates, getActiveFixture, getDmxByRoleFor, syncStateFromActiveFixture } from './state.js';

export const SETTINGS_STORAGE_KEY = 'mh660_full_settings_v1';
const GOBOS_STORAGE_KEY = 'mh660_custom_gobos_v1';

let saveTimer = null;
let lastSavedAt = null;
let savedUiLayout = null;
const saveListeners = new Set();
const beforeSaveHooks = new Set();

export function onSettingsSaved(cb) {
  saveListeners.add(cb);
}

export function registerBeforeSaveHook(cb) {
  beforeSaveHooks.add(cb);
}

export function getLastSavedAt() {
  return lastSavedAt;
}

function captureUiLayout() {
  const layout = {};
  const ez = document.getElementById('eznd21-window');
  const ezBody = document.getElementById('eznd21-body');
  if (ez) {
    layout.eznd = {
      hidden: ez.classList.contains('hidden'),
      minimized: ezBody ? ezBody.classList.contains('hidden') : false,
      left: ez.style.left || '',
      top: ez.style.top || '',
      right: ez.style.right || ''
    };
  }
  const intWin = document.getElementById('internal-window');
  const intBody = document.getElementById('internal-body');
  if (intWin) {
    layout.internal = {
      hidden: intWin.classList.contains('hidden'),
      minimized: intBody ? intBody.classList.contains('hidden') : false,
      left: intWin.style.left || '',
      top: intWin.style.top || '',
      right: intWin.style.right || ''
    };
  }
  const drawer = document.getElementById('env-drawer');
  if (drawer) layout.envDrawerClosed = drawer.classList.contains('closed');

  const activeTabBtn = document.querySelector('.tab-btn.active');
  if (activeTabBtn && activeTabBtn.dataset.tab) layout.activeTab = activeTabBtn.dataset.tab;
  return layout;
}

export function saveAllSettingsNow() {
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  beforeSaveHooks.forEach(fn => { try { fn(); } catch (e) {} });
  try {
    const cs = state.env.cameraSaved || {};
    const payload = {
      version: 1,
      savedAt: Date.now(),
      sim: { ...state.sim },
      rig: { ...state.rig },
      env: {
        ...state.env,
        cameraSaved: {
          orbit: cs.orbit ? { pos: cs.orbit.pos.slice(0, 3), target: cs.orbit.target.slice(0, 3) } : null,
          spectator: cs.spectator ? { pos: cs.spectator.pos.slice(0, 3), yaw: cs.spectator.yaw, pitch: cs.spectator.pitch } : null,
          flyby: cs.flyby ? { pos: cs.flyby.pos.slice(0, 3), yaw: cs.flyby.yaw, pitch: cs.flyby.pitch } : null
        }
      },
      fixture: {
        power: state.power,
        blackout: state.blackout,
        grandMaster: state.grandMaster,
        consolePatch: state.consolePatch,
        fixtureAddress: state.fixtureAddress,
        mode16Bit: state.mode16Bit,
        lensAngle: state.lensAngle,
        lampOn: state.lampOn,
        internalTab: state.internalTab,
        demoMode: state.demoMode,
        testMode: state.testMode,
        pers: { ...state.pers },
        chaseBpm: state.chaseBpm,
        chaseFade: state.chaseFade,
        activeCue: state.activeCue
      },
      dmx: Array.from(state.dmx),
      fixturesData: fixtures.map(fx => ({ address: fx.fixtureAddress, dmx: Array.from(fx.dmx) })),
      cues: cues.map(c => ({ name: c.name, dmx: c.dmx ? Array.from(c.dmx) : null })),
      uiLayout: captureUiLayout()
    };
    localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(payload));
    lastSavedAt = payload.savedAt;
    saveListeners.forEach(fn => { try { fn(lastSavedAt); } catch (e) {} });
  } catch (e) {
    // Ignore storage quota/privacy mode errors gracefully
  }
}

export function scheduleSave(delayMs = 180) {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    saveTimer = null;
    saveAllSettingsNow();
  }, delayMs);
}

function mergeNumericFields(target, source, defaults) {
  if (!source || typeof source !== 'object') return;
  for (const key of Object.keys(defaults)) {
    const val = source[key];
    if (typeof defaults[key] === 'number' && typeof val === 'number' && Number.isFinite(val)) {
      target[key] = val;
    } else if (typeof defaults[key] === 'boolean' && typeof val === 'boolean') {
      target[key] = val;
    } else if (typeof defaults[key] === 'string' && typeof val === 'string') {
      target[key] = val;
    }
  }
}

export function loadSavedSettings() {
  try {
    const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return false;
    const data = JSON.parse(raw);
    if (!data || typeof data !== 'object') return false;

    if (data.sim) mergeNumericFields(state.sim, data.sim, DEFAULT_SIM_CONFIG);
    if (data.rig) {
      mergeNumericFields(state.rig, data.rig, DEFAULT_RIG_CONFIG);
      state.rig.count = Math.max(1, Math.min(MAX_FIXTURES, Math.round(Number(state.rig.count) || 1)));
      if (!['line', 'arc', 'grid'].includes(state.rig.layout)) state.rig.layout = 'line';
      state.rig.spacing = Math.max(0.5, Math.min(3.5, Number(state.rig.spacing) || 1.6));
      if (!['all', 'fan', 'wave', 'individual'].includes(state.rig.controlMode)) state.rig.controlMode = 'all';
      state.rig.selectedIdx = Math.max(-1, Math.min(state.rig.count - 1, Math.round(Number(state.rig.selectedIdx) ?? -1)));
    }
    ensureFixtureStates(state.rig.count);
    if (data.env) {
      mergeNumericFields(state.env, data.env, state.env);
      state.env.cameraFov = Math.max(25, Math.min(110, Math.round(Number(state.env.cameraFov) || 48)));
      if (!['stage', 'closeup', 'target', 'pov', 'spectator', 'flyby', 'top'].includes(state.env.cameraMode)) {
        state.env.cameraMode = 'stage';
      }
      const isVec3 = v => Array.isArray(v) && v.length >= 3 && v.slice(0, 3).every(n => typeof n === 'number' && Number.isFinite(n));
      const sc = data.env.cameraSaved;
      state.env.cameraSaved = { orbit: null, spectator: null, flyby: null };
      if (sc && typeof sc === 'object') {
        if (sc.orbit && isVec3(sc.orbit.pos) && isVec3(sc.orbit.target)) {
          state.env.cameraSaved.orbit = {
            pos: sc.orbit.pos.slice(0, 3),
            target: sc.orbit.target.slice(0, 3)
          };
        }
        if (sc.spectator && isVec3(sc.spectator.pos) && Number.isFinite(sc.spectator.yaw) && Number.isFinite(sc.spectator.pitch)) {
          state.env.cameraSaved.spectator = {
            pos: sc.spectator.pos.slice(0, 3),
            yaw: sc.spectator.yaw,
            pitch: sc.spectator.pitch
          };
        }
        if (sc.flyby && isVec3(sc.flyby.pos) && Number.isFinite(sc.flyby.yaw) && Number.isFinite(sc.flyby.pitch)) {
          state.env.cameraSaved.flyby = {
            pos: sc.flyby.pos.slice(0, 3),
            yaw: sc.flyby.yaw,
            pitch: sc.flyby.pitch
          };
        }
      }
    }

    if (data.fixture && typeof data.fixture === 'object') {
      const f = data.fixture;
      if (typeof f.power === 'boolean') state.power = f.power;
      if (typeof f.blackout === 'boolean') state.blackout = f.blackout;
      if (typeof f.grandMaster === 'number') state.grandMaster = Math.max(0, Math.min(255, Math.round(f.grandMaster)));
      if (typeof f.consolePatch === 'number') state.consolePatch = Math.max(1, Math.min(496, Math.round(f.consolePatch)));
      if (typeof f.fixtureAddress === 'number') state.fixtureAddress = Math.max(1, Math.min(498, Math.round(f.fixtureAddress)));
      if (typeof f.mode16Bit === 'boolean') state.mode16Bit = f.mode16Bit;
      if (f.lensAngle === 12 || f.lensAngle === 18) state.lensAngle = f.lensAngle;
      if (typeof f.lampOn === 'boolean') {
        state.lampOn = f.lampOn;
        state.lampIntensity = f.lampOn ? 1.0 : 0.0;
        fixtures.forEach(fx => { fx.lampOn = f.lampOn; fx.lampIntensity = f.lampOn ? 1.0 : 0.0; });
      }
      if (f.internalTab === 'opt' || f.internalTab === 'mot' || f.internalTab === 'flt') state.internalTab = f.internalTab;
      if (typeof f.demoMode === 'number') state.demoMode = Math.max(0, Math.min(3, Math.round(f.demoMode)));
      if (typeof f.testMode === 'boolean') state.testMode = f.testMode;
      if (f.pers && typeof f.pers === 'object') {
        if (typeof f.pers.rPAn === 'boolean') state.pers.rPAn = f.pers.rPAn;
        if (typeof f.pers.rTil === 'boolean') state.pers.rTil = f.pers.rTil;
        if (typeof f.pers.dISP === 'number') state.pers.dISP = Math.max(0, Math.min(2, Math.round(f.pers.dISP)));
      }
      if (typeof f.chaseBpm === 'number') state.chaseBpm = Math.max(20, Math.min(180, Math.round(f.chaseBpm)));
      if (typeof f.chaseFade === 'boolean') state.chaseFade = f.chaseFade;
      if (typeof f.activeCue === 'number') state.activeCue = f.activeCue;
    }

    if (Array.isArray(data.dmx) && data.dmx.length >= 17) {
      for (let i = 1; i <= 16; i++) {
        const v = Number(data.dmx[i]);
        if (Number.isFinite(v)) state.dmx[i] = Math.max(0, Math.min(255, Math.round(v)));
      }
    }

    // Restore per-fixture DMX & address (with backwards compatibility for single-lamp saves)
    if (Array.isArray(data.fixturesData) && data.fixturesData.length > 0) {
      fixtures.forEach((fx, idx) => {
        const fd = data.fixturesData[idx];
        if (!fd) return;
        if (typeof fd.address === 'number') fx.fixtureAddress = Math.max(1, Math.min(498, Math.round(fd.address)));
        if (Array.isArray(fd.dmx) && fd.dmx.length >= 17) {
          for (let i = 1; i <= 16; i++) {
            const v = Number(fd.dmx[i]);
            if (Number.isFinite(v)) fx.dmx[i] = Math.max(0, Math.min(255, Math.round(v)));
          }
        }
      });
    } else if (fixtures[0]) {
      fixtures[0].fixtureAddress = state.fixtureAddress;
      for (let i = 1; i <= 16; i++) fixtures[0].dmx[i] = state.dmx[i];
    }

    // Initialize every fixture's physical angles from its restored DMX (prevents startup jump)
    fixtures.forEach(fx => {
      let pDeg = ((getDmxByRoleFor(fx.dmx, 'pan') - 128) / 127.5) * 265 + (getDmxByRoleFor(fx.dmx, 'panFine') / 255) * 2.07;
      let tDeg = ((getDmxByRoleFor(fx.dmx, 'tilt') - 128) / 127.5) * 140 + (getDmxByRoleFor(fx.dmx, 'tiltFine') / 255) * 1.09;
      if (state.pers.rPAn) pDeg = -pDeg;
      if (state.pers.rTil) tDeg = -tDeg;
      fx.panDeg = fx.targetPanDeg = Math.max(-265, Math.min(265, pDeg));
      fx.tiltDeg = fx.targetTiltDeg = Math.max(-140, Math.min(140, tDeg));
      fx.panVel = 0;
      fx.tiltVel = 0;
      fx.focusDmx = getDmxByRoleFor(fx.dmx, 'focus');

      const chCol = getDmxByRoleFor(fx.dmx, 'color');
      if (chCol <= 127) fx.colorWheelPos = chCol / 11.0;

      const chPr = getDmxByRoleFor(fx.dmx, 'prism');
      fx.prismPos = chPr >= 96 ? 1.0 : 0.0;
      fx.prismActive = fx.prismPos >= 0.5;

      if (chPr >= 160) {
        fx.goboWheelPos = 1 + (Math.floor((chPr - 160) / 6) % 6);
      } else {
        const chGob = getDmxByRoleFor(fx.dmx, 'gobo');
        if (chGob < 224) fx.goboWheelPos = Math.min(6, Math.floor(chGob / 32));
      }

      const chGRot = getDmxByRoleFor(fx.dmx, 'goboRot');
      if (chGRot <= 127) fx.goboAngle = (chGRot / 127) * Math.PI * 2;

      const chSh = getDmxByRoleFor(fx.dmx, 'shutter');
      fx.shutterOpenAmount = chSh < 32 ? 0.0 : 1.0;

      fx.dimmerVal = (getDmxByRoleFor(fx.dmx, 'dimmer') / 255) * (state.grandMaster / 255);
    });

    const activeFx = getActiveFixture();
    if (activeFx) {
      for (let i = 1; i <= 16; i++) state.dmx[i] = activeFx.dmx[i];
    }
    syncStateFromActiveFixture();

    if (Array.isArray(data.cues) && data.cues.length === cues.length) {
      data.cues.forEach((sc, idx) => {
        if (!sc) return;
        if (typeof sc.name === 'string') cues[idx].name = sc.name;
        if (Array.isArray(sc.dmx) && sc.dmx.length >= 17) {
          cues[idx].dmx = sc.dmx.slice(0, 17).map(n => Math.max(0, Math.min(255, Math.round(Number(n) || 0))));
        } else if (sc.dmx === null) {
          cues[idx].dmx = null;
        }
      });
    }

    savedUiLayout = data.uiLayout || null;
    lastSavedAt = data.savedAt || null;
    return true;
  } catch (e) {
    return false;
  }
}

export function restoreSavedUiLayout() {
  if (!savedUiLayout) return;
  const applyWin = (winId, bodyId, cfg) => {
    if (!cfg) return;
    const win = document.getElementById(winId);
    const body = document.getElementById(bodyId);
    if (win) {
      win.classList.toggle('hidden', !!cfg.hidden);
      if (cfg.left) { win.style.left = cfg.left; win.style.right = 'auto'; }
      else if (cfg.right) { win.style.right = cfg.right; }
      if (cfg.top) win.style.top = cfg.top;
    }
    if (body) body.classList.toggle('hidden', !!cfg.minimized);
  };
  applyWin('eznd21-window', 'eznd21-body', savedUiLayout.eznd);
  applyWin('internal-window', 'internal-body', savedUiLayout.internal);

  if (typeof savedUiLayout.envDrawerClosed === 'boolean') {
    const drawer = document.getElementById('env-drawer');
    if (drawer) drawer.classList.toggle('closed', savedUiLayout.envDrawerClosed);
  }
  if (savedUiLayout.activeTab && ['faders', 'palettes', 'cues'].includes(savedUiLayout.activeTab)) {
    const tab = savedUiLayout.activeTab;
    ['faders', 'palettes', 'cues'].forEach(t => {
      const p = document.getElementById(`panel-${t}`);
      const b = document.getElementById(`tab-${t}`);
      if (p) p.classList.toggle('hidden', t !== tab);
      if (b) b.classList.toggle('active', t === tab);
    });
  }
}

export function clearAllSavedSettings() {
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  try {
    localStorage.removeItem(SETTINGS_STORAGE_KEY);
    localStorage.removeItem(GOBOS_STORAGE_KEY);
  } catch (e) {}
  lastSavedAt = null;
}
