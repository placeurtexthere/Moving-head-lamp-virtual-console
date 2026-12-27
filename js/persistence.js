/* ============================================================================
   FULL SETTINGS PERSISTENCE (localStorage AUTO-SAVE & RESTORE)
   Saves simulation physics, environment, DMX state, cues, EZND21 & UI layout.
   ============================================================================ */
import { DEFAULT_SIM_CONFIG, DEFAULT_RIG_CONFIG, DEFAULT_FX_CONFIG, DEFAULT_LIVE_IO_CONFIG, AUDIO_BAND_EFFECTS, MAX_FIXTURES, cues } from './config.js';
import { state, fixtures, ensureFixtureStates, getActiveFixture, getDmxByRoleFor, syncStateFromActiveFixture } from './state.js';
import { installedGobos, setInstalledGobos, persistInstalledGobos, GOBO_BY_ID } from './gobos.js';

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

function buildShowPayload() {
  const cs = state.env.cameraSaved || {};
  return {
    format: 'mh660-showfile',
    version: 2,
    savedAt: Date.now(),
    sim: { ...state.sim },
    rig: { ...state.rig },
    fx: { ...state.fx },
    liveIo: {
      audio: {
        ...state.liveIo.audio,
        targets: { ...state.liveIo.audio.targets },
        bandRoutes: {
          bass: { ...state.liveIo.audio.bandRoutes.bass },
          mid:  { ...state.liveIo.audio.bandRoutes.mid },
          high: { ...state.liveIo.audio.bandRoutes.high }
        }
      },
      midiMappings: state.liveIo.midiMappings.map(m => ({ kind: m.kind, ch: m.ch, num: m.num, target: m.target })),
      bridge: { ...state.liveIo.bridge }
    },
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
      activeCue: state.activeCue,
      cueFadeSec: state.cueFadeSec
    },
    dmx: Array.from(state.dmx),
    fixturesData: fixtures.map(fx => ({ address: fx.fixtureAddress, dmx: Array.from(fx.dmx) })),
    cues: cues.map(c => ({
      name: c.name,
      fadeSec: Math.max(0, Math.min(8, Number(c.fadeSec ?? 1.5) || 0)),
      dmx: c.dmx ? Array.from(c.dmx) : null,
      fixturesDmx: Array.isArray(c.fixturesDmx) ? c.fixturesDmx.map(arr => Array.isArray(arr) ? Array.from(arr) : null) : null
    })),
    goboSlots: [...installedGobos],
    uiLayout: captureUiLayout()
  };
}

export function saveAllSettingsNow() {
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  beforeSaveHooks.forEach(fn => { try { fn(); } catch (e) {} });
  try {
    const payload = buildShowPayload();
    localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(payload));
    lastSavedAt = payload.savedAt;
    saveListeners.forEach(fn => { try { fn(lastSavedAt); } catch (e) {} });
  } catch (e) {
    // Ignore storage quota/privacy mode errors gracefully
  }
}

export function exportShowJSON() {
  beforeSaveHooks.forEach(fn => { try { fn(); } catch (e) {} });
  return JSON.stringify(buildShowPayload(), null, 2);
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

const VALID_FX_POS = ['off', 'circle', 'figure8', 'panWave', 'tiltWave', 'ballyhoo'];
const VALID_FX_BEAM = ['off', 'dimWave', 'dimPulse', 'colorWave'];

function applySettingsData(data) {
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
  if (data.fx && typeof data.fx === 'object') {
    mergeNumericFields(state.fx, data.fx, DEFAULT_FX_CONFIG);
    if (!VALID_FX_POS.includes(state.fx.posShape)) state.fx.posShape = 'off';
    if (!VALID_FX_BEAM.includes(state.fx.beamShape)) state.fx.beamShape = 'off';
    state.fx.posSize = Math.max(0, Math.min(90, Number(state.fx.posSize) || 0));
    state.fx.posSpeed = Math.max(0.05, Math.min(2.5, Number(state.fx.posSpeed) || 0.45));
    state.fx.posPhase = Math.max(0, Math.min(360, Number(state.fx.posPhase) || 0));
    state.fx.posWings = [1, 2, 4].includes(state.fx.posWings) ? state.fx.posWings : 1;
    state.fx.beamSize = Math.max(0, Math.min(100, Number(state.fx.beamSize) || 0));
    state.fx.beamSpeed = Math.max(0.05, Math.min(3.0, Number(state.fx.beamSpeed) || 0.65));
    state.fx.beamPhase = Math.max(0, Math.min(360, Number(state.fx.beamPhase) || 0));
    state.fx.beamWings = [1, 2, 4].includes(state.fx.beamWings) ? state.fx.beamWings : 1;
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
    if (typeof f.cueFadeSec === 'number' && Number.isFinite(f.cueFadeSec)) {
      state.cueFadeSec = Math.max(0, Math.min(8, f.cueFadeSec));
    }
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
      if (typeof sc.fadeSec === 'number' && Number.isFinite(sc.fadeSec)) {
        cues[idx].fadeSec = Math.max(0, Math.min(8, sc.fadeSec));
      } else if (typeof cues[idx].fadeSec !== 'number') {
        cues[idx].fadeSec = 1.5;
      }
      if (Array.isArray(sc.dmx) && sc.dmx.length >= 17) {
        cues[idx].dmx = sc.dmx.slice(0, 17).map(n => Math.max(0, Math.min(255, Math.round(Number(n) || 0))));
      } else if (sc.dmx === null) {
        cues[idx].dmx = null;
      }
      if (Array.isArray(sc.fixturesDmx)) {
        cues[idx].fixturesDmx = sc.fixturesDmx.map(arr =>
          (Array.isArray(arr) && arr.length >= 17)
            ? arr.slice(0, 17).map(n => Math.max(0, Math.min(255, Math.round(Number(n) || 0))))
            : null
        );
      } else if (sc.fixturesDmx === null) {
        cues[idx].fixturesDmx = null;
      }
    });
  }

  if (Array.isArray(data.goboSlots) && data.goboSlots.length === 6 && data.goboSlots.every(id => GOBO_BY_ID[id])) {
    setInstalledGobos(data.goboSlots);
    persistInstalledGobos();
  }

  if (data.liveIo && typeof data.liveIo === 'object' && !Array.isArray(data.liveIo)) {
    const lio = data.liveIo;
    if (lio.audio && typeof lio.audio === 'object' && !Array.isArray(lio.audio)) {
      const a = lio.audio;
      if (typeof a.sensitivity === 'number' && Number.isFinite(a.sensitivity)) state.liveIo.audio.sensitivity = Math.max(0.5, Math.min(3.0, a.sensitivity));
      if (typeof a.smoothing === 'number' && Number.isFinite(a.smoothing)) state.liveIo.audio.smoothing = Math.max(0.2, Math.min(0.9, a.smoothing));
      if ([1, 2, 4].includes(a.beatDivider)) state.liveIo.audio.beatDivider = a.beatDivider;
      if (typeof a.muted === 'boolean') state.liveIo.audio.muted = a.muted;
      if (a.targets && typeof a.targets === 'object' && !Array.isArray(a.targets)) {
        for (const tk of Object.keys(DEFAULT_LIVE_IO_CONFIG.audio.targets)) {
          if (typeof a.targets[tk] === 'boolean') state.liveIo.audio.targets[tk] = a.targets[tk];
        }
      }
      if (a.bandRoutes && typeof a.bandRoutes === 'object' && !Array.isArray(a.bandRoutes)) {
        const validEffs = new Set(AUDIO_BAND_EFFECTS.map(e => e.id));
        for (const bk of ['bass', 'mid', 'high']) {
          const br = a.bandRoutes[bk];
          if (!br || typeof br !== 'object' || Array.isArray(br)) continue;
          if (typeof br.effect === 'string' && validEffs.has(br.effect)) state.liveIo.audio.bandRoutes[bk].effect = br.effect;
          if (typeof br.amount === 'number' && Number.isFinite(br.amount)) state.liveIo.audio.bandRoutes[bk].amount = Math.max(0, Math.min(100, Math.round(br.amount)));
          if (typeof br.invert === 'boolean') state.liveIo.audio.bandRoutes[bk].invert = br.invert;
        }
      }
    }
    if (Array.isArray(lio.midiMappings)) {
      state.liveIo.midiMappings = lio.midiMappings
        .filter(m => m && typeof m === 'object' && (m.kind === 'cc' || m.kind === 'note') &&
          Number.isInteger(m.ch) && m.ch >= 0 && m.ch <= 15 &&
          Number.isInteger(m.num) && m.num >= 0 && m.num <= 127 &&
          typeof m.target === 'string' && m.target.length > 0)
        .map(m => ({ kind: m.kind, ch: m.ch, num: m.num, target: m.target }));
    }
    if (lio.bridge && typeof lio.bridge === 'object' && !Array.isArray(lio.bridge)) {
      const b = lio.bridge;
      if (typeof b.url === 'string' && b.url.trim()) state.liveIo.bridge.url = b.url.trim();
      if (b.protocol === 'artnet' || b.protocol === 'sacn') state.liveIo.bridge.protocol = b.protocol;
      if (['out', 'in', 'both'].includes(b.direction)) state.liveIo.bridge.direction = b.direction;
      if (typeof b.universe === 'number' && Number.isFinite(b.universe)) state.liveIo.bridge.universe = Math.max(0, Math.min(15, Math.round(b.universe)));
    }
  }

  savedUiLayout = data.uiLayout || null;
  lastSavedAt = data.savedAt || null;
  return true;
}

export function loadSavedSettings() {
  try {
    const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return false;
    const data = JSON.parse(raw);
    return applySettingsData(data);
  } catch (e) {
    return false;
  }
}

const isPlainObj = v => Boolean(v && typeof v === 'object' && !Array.isArray(v));
const isValidDmxArray = arr => {
  if (!Array.isArray(arr) || arr.length < 17) return false;
  for (let i = 1; i <= 16; i++) {
    const n = arr[i];
    if (typeof n !== 'number' || !Number.isFinite(n) || n < 0 || n > 255) return false;
  }
  return true;
};

function validateShowPayload(data) {
  if (!isPlainObj(data)) {
    return 'Érvénytelen showfile szerkezet (JSON objektum szükséges).';
  }

  if (data.format !== undefined && data.format !== 'mh660-showfile') {
    return 'Ismeretlen showfile formátum (elvárt: "mh660-showfile").';
  }
  if (data.format !== 'mh660-showfile') {
    if (!Array.isArray(data.dmx) || !Array.isArray(data.cues)) {
      return 'Nem MH-660 showfile (hiányzó "format": "mh660-showfile" azonosító).';
    }
  } else if (!('dmx' in data)) {
    return 'Hiányzik a kötelező "dmx" mező a showfile-ból.';
  }

  if ('dmx' in data && !isValidDmxArray(data.dmx)) {
    return 'Hibás "dmx" tömb (legalább 17 elem, az 1–16 csatornák 0–255 közötti számok legyenek).';
  }

  if ('rig' in data && data.rig !== undefined) {
    if (!isPlainObj(data.rig)) return 'Hibás "rig" szekció (objektum szükséges).';
    const r = data.rig;
    if (r.count !== undefined && (typeof r.count !== 'number' || !Number.isInteger(r.count) || r.count < 1 || r.count > MAX_FIXTURES)) {
      return `Hibás "rig.count" érték (1–${MAX_FIXTURES} közötti egész szám szükséges).`;
    }
    if (r.layout !== undefined && !['line', 'arc', 'grid'].includes(r.layout)) {
      return 'Hibás "rig.layout" érték (engedélyezett: line, arc, grid).';
    }
    if (r.spacing !== undefined && (typeof r.spacing !== 'number' || !Number.isFinite(r.spacing) || r.spacing < 0.5 || r.spacing > 3.5)) {
      return 'Hibás "rig.spacing" érték (0.5–3.5 közötti szám szükséges).';
    }
    if (r.controlMode !== undefined && !['all', 'fan', 'wave', 'individual'].includes(r.controlMode)) {
      return 'Hibás "rig.controlMode" érték (engedélyezett: all, fan, wave, individual).';
    }
  }

  if ('fx' in data && data.fx !== undefined) {
    if (!isPlainObj(data.fx)) return 'Hibás "fx" szekció (objektum szükséges).';
    const f = data.fx;
    if (f.posShape !== undefined && !VALID_FX_POS.includes(f.posShape)) {
      return `Hibás "fx.posShape" alakzat: "${String(f.posShape)}".`;
    }
    if (f.beamShape !== undefined && !VALID_FX_BEAM.includes(f.beamShape)) {
      return `Hibás "fx.beamShape" alakzat: "${String(f.beamShape)}".`;
    }
    if (f.posWings !== undefined && ![1, 2, 4].includes(f.posWings)) {
      return 'Hibás "fx.posWings" érték (engedélyezett: 1, 2, 4).';
    }
    if (f.beamWings !== undefined && ![1, 2, 4].includes(f.beamWings)) {
      return 'Hibás "fx.beamWings" érték (engedélyezett: 1, 2, 4).';
    }
    for (const nk of ['posSize', 'posSpeed', 'posPhase', 'beamSize', 'beamSpeed', 'beamPhase']) {
      if (f[nk] !== undefined && (typeof f[nk] !== 'number' || !Number.isFinite(f[nk]))) {
        return `Hibás "fx.${nk}" érték (véges szám szükséges).`;
      }
    }
    for (const bk of ['enabled', 'posBpmSync']) {
      if (f[bk] !== undefined && typeof f[bk] !== 'boolean') {
        return `Hibás "fx.${bk}" érték (true/false szükséges).`;
      }
    }
  }

  if ('cues' in data && data.cues !== undefined) {
    if (!Array.isArray(data.cues) || data.cues.length !== cues.length) {
      return `Hibás "cues" tömb (pontosan ${cues.length} cue elem szükséges).`;
    }
    for (let i = 0; i < data.cues.length; i++) {
      const sc = data.cues[i];
      if (!isPlainObj(sc)) return `Hibás cue elem (#${i + 1}): objektum szükséges.`;
      if (typeof sc.name !== 'string') return `Hibás cue név (#${i + 1}): szöveg szükséges.`;
      if (sc.dmx !== null && !isValidDmxArray(sc.dmx)) {
        return `Hibás DMX érték a(z) #${i + 1} cue-ban.`;
      }
      if (sc.fadeSec !== undefined && (typeof sc.fadeSec !== 'number' || !Number.isFinite(sc.fadeSec) || sc.fadeSec < 0 || sc.fadeSec > 8)) {
        return `Hibás "fadeSec" érték a(z) #${i + 1} cue-ban (0–8 közötti szám szükséges).`;
      }
      if (sc.fixturesDmx !== undefined && sc.fixturesDmx !== null) {
        if (!Array.isArray(sc.fixturesDmx)) {
          return `Hibás "fixturesDmx" a(z) #${i + 1} cue-ban (tömb szükséges).`;
        }
        for (let j = 0; j < sc.fixturesDmx.length; j++) {
          const fdmx = sc.fixturesDmx[j];
          if (fdmx !== null && !isValidDmxArray(fdmx)) {
            return `Hibás lámpa DMX tömb a(z) #${i + 1} cue #${j + 1} elemében.`;
          }
        }
      }
    }
  }

  if ('goboSlots' in data && data.goboSlots !== undefined) {
    if (!Array.isArray(data.goboSlots) || data.goboSlots.length !== 6) {
      return 'Hibás "goboSlots" tömb (pontosan 6 gobo azonosító szükséges).';
    }
    for (let i = 0; i < data.goboSlots.length; i++) {
      const id = data.goboSlots[i];
      if (typeof id !== 'string' || !GOBO_BY_ID[id]) {
        return `Ismeretlen gobo azonosító a(z) ${i + 1}. slotban: "${String(id)}".`;
      }
    }
  }

  for (const [secKey, defaults] of [['sim', DEFAULT_SIM_CONFIG], ['env', state.env]]) {
    if (secKey in data && data[secKey] !== undefined) {
      if (!isPlainObj(data[secKey])) return `Hibás "${secKey}" szekció (objektum szükséges).`;
      const sec = data[secKey];
      for (const k of Object.keys(defaults)) {
        if (sec[k] === undefined) continue;
        const dt = typeof defaults[k];
        if (dt === 'number' && (typeof sec[k] !== 'number' || !Number.isFinite(sec[k]))) {
          return `Hibás "${secKey}.${k}" érték (véges szám szükséges).`;
        }
        if (dt === 'boolean' && typeof sec[k] !== 'boolean') {
          return `Hibás "${secKey}.${k}" érték (true/false szükséges).`;
        }
        if (dt === 'string' && typeof sec[k] !== 'string') {
          return `Hibás "${secKey}.${k}" érték (szöveg szükséges).`;
        }
      }
    }
  }

  if ('fixture' in data && data.fixture !== undefined && !isPlainObj(data.fixture)) {
    return 'Hibás "fixture" szekció (objektum szükséges).';
  }

  if ('fixturesData' in data && data.fixturesData !== undefined) {
    if (!Array.isArray(data.fixturesData)) return 'Hibás "fixturesData" szekció (tömb szükséges).';
    for (let i = 0; i < data.fixturesData.length; i++) {
      const fd = data.fixturesData[i];
      if (!isPlainObj(fd) || !isValidDmxArray(fd.dmx)) {
        return `Hibás "fixturesData[${i}]" elem (érvényes DMX tömb szükséges).`;
      }
    }
  }

  if ('liveIo' in data && data.liveIo !== undefined) {
    if (!isPlainObj(data.liveIo)) return 'Hibás "liveIo" szekció (objektum szükséges).';
    const lio = data.liveIo;
    if (lio.audio !== undefined) {
      if (!isPlainObj(lio.audio)) return 'Hibás "liveIo.audio" szekció (objektum szükséges).';
      const a = lio.audio;
      if (a.sensitivity !== undefined && (typeof a.sensitivity !== 'number' || !Number.isFinite(a.sensitivity) || a.sensitivity < 0.5 || a.sensitivity > 3.0)) {
        return 'Hibás "liveIo.audio.sensitivity" érték (0.5–3.0 szükséges).';
      }
      if (a.smoothing !== undefined && (typeof a.smoothing !== 'number' || !Number.isFinite(a.smoothing) || a.smoothing < 0.2 || a.smoothing > 0.9)) {
        return 'Hibás "liveIo.audio.smoothing" érték (0.2–0.9 szükséges).';
      }
      if (a.beatDivider !== undefined && ![1, 2, 4].includes(a.beatDivider)) {
        return 'Hibás "liveIo.audio.beatDivider" érték (engedélyezett: 1, 2, 4).';
      }
      if (a.muted !== undefined && typeof a.muted !== 'boolean') {
        return 'Hibás "liveIo.audio.muted" érték (true/false szükséges).';
      }
      if (a.targets !== undefined) {
        if (!isPlainObj(a.targets)) return 'Hibás "liveIo.audio.targets" szekció (objektum szükséges).';
        for (const tk of Object.keys(DEFAULT_LIVE_IO_CONFIG.audio.targets)) {
          if (a.targets[tk] !== undefined && typeof a.targets[tk] !== 'boolean') {
            return `Hibás "liveIo.audio.targets.${tk}" érték (true/false szükséges).`;
          }
        }
      }
      if (a.bandRoutes !== undefined) {
        if (!isPlainObj(a.bandRoutes)) return 'Hibás "liveIo.audio.bandRoutes" szekció (objektum szükséges).';
        const validEffs = new Set(AUDIO_BAND_EFFECTS.map(e => e.id));
        for (const bk of ['bass', 'mid', 'high']) {
          if (a.bandRoutes[bk] === undefined) continue;
          const br = a.bandRoutes[bk];
          if (!isPlainObj(br)) return `Hibás "liveIo.audio.bandRoutes.${bk}" szekció (objektum szükséges).`;
          if (br.effect !== undefined && !validEffs.has(br.effect)) {
            return `Ismeretlen hang-effekt (${bk}): "${String(br.effect)}".`;
          }
          if (br.amount !== undefined && (typeof br.amount !== 'number' || !Number.isFinite(br.amount) || br.amount < 0 || br.amount > 100)) {
            return `Hibás "liveIo.audio.bandRoutes.${bk}.amount" érték (0–100 szükséges).`;
          }
          if (br.invert !== undefined && typeof br.invert !== 'boolean') {
            return `Hibás "liveIo.audio.bandRoutes.${bk}.invert" érték (true/false szükséges).`;
          }
        }
      }
    }
    if (lio.midiMappings !== undefined) {
      if (!Array.isArray(lio.midiMappings)) return 'Hibás "liveIo.midiMappings" szekció (tömb szükséges).';
      for (let i = 0; i < lio.midiMappings.length; i++) {
        const m = lio.midiMappings[i];
        if (!isPlainObj(m) || (m.kind !== 'cc' && m.kind !== 'note') ||
          !Number.isInteger(m.ch) || m.ch < 0 || m.ch > 15 ||
          !Number.isInteger(m.num) || m.num < 0 || m.num > 127 ||
          typeof m.target !== 'string' || !m.target.trim()) {
          return `Hibás "liveIo.midiMappings[${i}]" leképezés.`;
        }
      }
    }
    if (lio.bridge !== undefined) {
      if (!isPlainObj(lio.bridge)) return 'Hibás "liveIo.bridge" szekció (objektum szükséges).';
      const b = lio.bridge;
      if (b.url !== undefined && (typeof b.url !== 'string' || !b.url.trim())) {
        return 'Hibás "liveIo.bridge.url" érték (szöveg szükséges).';
      }
      if (b.protocol !== undefined && b.protocol !== 'artnet' && b.protocol !== 'sacn') {
        return 'Hibás "liveIo.bridge.protocol" érték (artnet vagy sacn szükséges).';
      }
      if (b.direction !== undefined && !['out', 'in', 'both'].includes(b.direction)) {
        return 'Hibás "liveIo.bridge.direction" érték (out, in vagy both szükséges).';
      }
      if (b.universe !== undefined && (!Number.isInteger(b.universe) || b.universe < 0 || b.universe > 15)) {
        return 'Hibás "liveIo.bridge.universe" érték (0–15 közötti egész szám szükséges).';
      }
    }
  }

  return null;
}

export function importShowJSON(rawText) {
  let data;
  try {
    data = JSON.parse(rawText);
  } catch (e) {
    return { ok: false, error: 'Érvénytelen JSON szintaxis (a fájl nem olvasható JSON formátumban).' };
  }
  const err = validateShowPayload(data);
  if (err) {
    return { ok: false, error: err };
  }
  const applied = applySettingsData(data);
  if (!applied) {
    return { ok: false, error: 'Érvénytelen vagy sérült MH-660 showfile (.json).' };
  }
  saveAllSettingsNow();
  return {
    ok: true,
    fixtureCount: state.rig.count,
    cueCount: cues.filter(c => c.dmx).length
  };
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
  if (savedUiLayout.activeTab && ['faders', 'palettes', 'fx', 'cues', 'liveio'].includes(savedUiLayout.activeTab)) {
    const tab = savedUiLayout.activeTab;
    ['faders', 'palettes', 'fx', 'cues', 'liveio'].forEach(t => {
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
