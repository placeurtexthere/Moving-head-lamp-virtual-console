/* ============================================================================
   CENTRAL SIMULATION STATE, MULTI-FIXTURE RIG ARRAY & SHARED HELPERS
   ============================================================================ */
import { PROTOCOL_16, INITIAL_DMX, DEFAULT_SIM_CONFIG, MAX_FIXTURES, DEFAULT_RIG_CONFIG, DEFAULT_FX_CONFIG, DEFAULT_LIVE_IO_CONFIG } from './config.js';

export const state = {
  power: true,
  dmxSignal: true,
  blackout: false,
  grandMaster: 255,
  consolePatch: 1,
  fixtureAddress: 1,
  mode16Bit: true,
  dmx: new Uint8Array(17),
  lensAngle: 18,
  internalTab: 'opt',

  // Optional Multi-Fixture Rig Configuration (1..16 lamps, default 1)
  rig: { ...DEFAULT_RIG_CONFIG },

  // Simulation & Physics Configuration (editable & persisted)
  sim: { ...DEFAULT_SIM_CONFIG },

  // FX Engine (Shape Generator) Configuration
  fx: { ...DEFAULT_FX_CONFIG },

  // Live I/O (Web Audio / BPM, Web MIDI & Art-Net / sACN Bridge)
  liveIo: {
    audio: {
      ...DEFAULT_LIVE_IO_CONFIG.audio,
      targets: { ...DEFAULT_LIVE_IO_CONFIG.audio.targets },
      bandRoutes: {
        bass: { ...DEFAULT_LIVE_IO_CONFIG.audio.bandRoutes.bass },
        mid:  { ...DEFAULT_LIVE_IO_CONFIG.audio.bandRoutes.mid },
        high: { ...DEFAULT_LIVE_IO_CONFIG.audio.bandRoutes.high }
      }
    },
    midiMappings: [],
    bridge: { ...DEFAULT_LIVE_IO_CONFIG.bridge }
  },

  // Environment Settings
  env: {
    preset: 'club',
    width: 12, depth: 12, height: 5.5,
    wallBack: true, wallSide: true, ceiling: true,
    wallMat: 'concrete',
    floorRough: 0.72, gridOn: true, gridOpacity: 0.25,
    propTruss: true, propDj: true, propHuman: true, propTarget: true,
    ambient: 0.14, ambColor: '#b8c8e8', haze: 0.60,
    particlesOn: true, particlesInt: 0.55,
    beamGain: 1.10, projGain: 1.40,
    mountMode: 'floor', fixX: 0, fixY: 0, fixZ: 0.6,
    xray: 0, helpersOn: false,
    cameraFov: 48,
    cameraMode: 'stage',
    cameraSaved: {
      orbit: null,
      spectator: null,
      flyby: null
    }
  },

  // Active Fixture Physics Mirrored for HUD / EZND21 / InternalView / XY Pad
  panDeg: 0,
  tiltDeg: 72.0,
  panVel: 0,
  tiltVel: 0,
  targetPanDeg: 0,
  targetTiltDeg: 72.0,
  isMovingPT: false,
  colorWheelPos: 0.0,
  goboWheelPos: 3.0,
  goboAngle: 0,
  prismActive: false,
  prismPos: 0.0,
  prismAngle: 0,
  focusDmx: 175,
  optimalFocusDmx: 175,
  dimmerVal: 1.0,
  shutterOpenAmount: 1.0,
  strobeTimer: 0,
  lastHitDist: 6.5,

  // Lamp Physics (MSD 250)
  lampOn: true,
  lampIntensity: 1.0,
  lampCooldown: 0,
  lampHours: 142,
  powerHours: 386,
  headTemp: 48.0,

  // Reset / Demo / Faults
  resetting: false,
  resetTimer: 0,
  demoMode: 0,
  testMode: false,
  fault: null,
  macroTime: 0,

  // EZND21 Menu
  pers: { rPAn: false, rTil: false, dISP: 0 },
  menu: { mode: 'RUN', topIdx: 0, subIdx: 0, editVal: 0, blinkTimer: 0 },

  // Show / Chase
  recMode: false,
  clearMode: false,
  chasePlaying: false,
  chaseFade: true,
  chaseIdx: 0,
  chaseTimer: 0,
  chaseBpm: 65,
  activeCue: -1,
  cueFadeSec: 1.5,
  cueFade: { active: false, cueIdx: -1, elapsed: 0, duration: 0, tracks: [] }
};

for (let i = 1; i <= 16; i++) state.dmx[i] = INITIAL_DMX[i];

export const fixtures = [];

export function createFixtureState(idx, templateDmx = INITIAL_DMX) {
  const dmx = new Uint8Array(17);
  for (let i = 1; i <= 16; i++) dmx[i] = templateDmx[i] ?? 0;
  return {
    id: idx,
    fixtureAddress: 1 + idx * 16,
    dmx,
    panDeg: 0,
    tiltDeg: 72.0,
    panVel: 0,
    tiltVel: 0,
    targetPanDeg: 0,
    targetTiltDeg: 72.0,
    isMovingPT: false,
    colorWheelPos: 0.0,
    goboWheelPos: 3.0,
    goboAngle: 0,
    prismActive: false,
    prismPos: 0.0,
    prismAngle: 0,
    focusDmx: dmx[14] ?? 175,
    optimalFocusDmx: 175,
    dimmerVal: 1.0,
    shutterOpenAmount: 1.0,
    strobeTimer: idx * 0.13,
    lastHitDist: 6.5,
    lampOn: true,
    lampIntensity: 1.0,
    lampCooldown: 0,
    headTemp: 48.0,
    resetting: false,
    resetTimer: 0,
    fault: null,
    lastRayKey: '',
    lastShadowKey: '',
    cachedHasHit: false,
    cachedHitDist: 16.0,
    cachedRoomHitDist: 16.0,
    lastOpticalKey: '',
    mesh3d: null
  };
}

// Always initialize primary fixture #1
fixtures.push(createFixtureState(0, INITIAL_DMX));

export function getActiveFixture() {
  const idx = state.rig.selectedIdx;
  if (idx >= 0 && idx < fixtures.length) return fixtures[idx];
  return fixtures[0];
}

export function getTargetFixtures() {
  const idx = state.rig.selectedIdx;
  if (idx >= 0 && idx < fixtures.length) return [fixtures[idx]];
  return fixtures;
}

export function ensureFixtureStates(count) {
  const target = Math.max(1, Math.min(MAX_FIXTURES, Math.round(Number(count) || 1)));
  state.rig.count = target;

  if (fixtures.length < target) {
    const ref = getActiveFixture() || fixtures[0];
    const refDmx = ref ? ref.dmx : state.dmx;
    for (let i = fixtures.length; i < target; i++) {
      const fx = createFixtureState(i, refDmx);
      if (ref) {
        fx.panDeg = ref.panDeg;
        fx.tiltDeg = ref.tiltDeg;
        fx.targetPanDeg = ref.targetPanDeg;
        fx.targetTiltDeg = ref.targetTiltDeg;
        fx.colorWheelPos = ref.colorWheelPos;
        fx.goboWheelPos = ref.goboWheelPos;
        fx.goboAngle = ref.goboAngle;
        fx.prismActive = ref.prismActive;
        fx.prismPos = ref.prismPos;
        fx.prismAngle = ref.prismAngle;
        fx.focusDmx = ref.focusDmx;
        fx.optimalFocusDmx = ref.optimalFocusDmx;
        fx.dimmerVal = ref.dimmerVal;
        fx.shutterOpenAmount = ref.shutterOpenAmount;
        fx.lampOn = ref.lampOn;
        fx.lampIntensity = ref.lampIntensity;
      }
      fixtures.push(fx);
    }
  } else if (fixtures.length > target) {
    fixtures.length = target;
  }

  if (target === 1 || state.rig.selectedIdx >= target) {
    state.rig.selectedIdx = -1;
  }
}

export function syncStateFromActiveFixture() {
  const fx = getActiveFixture();
  if (!fx) return;
  state.fixtureAddress = fx.fixtureAddress;
  state.panDeg = fx.panDeg;
  state.tiltDeg = fx.tiltDeg;
  state.panVel = fx.panVel;
  state.tiltVel = fx.tiltVel;
  state.targetPanDeg = fx.targetPanDeg;
  state.targetTiltDeg = fx.targetTiltDeg;
  state.isMovingPT = fx.isMovingPT;
  state.colorWheelPos = fx.colorWheelPos;
  state.goboWheelPos = fx.goboWheelPos;
  state.goboAngle = fx.goboAngle;
  state.prismActive = fx.prismActive;
  state.prismPos = fx.prismPos;
  state.prismAngle = fx.prismAngle;
  state.focusDmx = fx.focusDmx;
  state.optimalFocusDmx = fx.optimalFocusDmx;
  state.dimmerVal = fx.dimmerVal;
  state.shutterOpenAmount = fx.shutterOpenAmount;
  state.lastHitDist = fx.lastHitDist;
  state.lampOn = fx.lampOn;
  state.lampIntensity = fx.lampIntensity;
  state.lampCooldown = fx.lampCooldown;
  state.headTemp = fx.headTemp;
  state.resetting = fx.resetting;
  state.fault = fx.fault;
}

export function getActiveProtocol() {
  return state.mode16Bit
    ? PROTOCOL_16
    : PROTOCOL_16.filter(p => p.role !== 'panFine' && p.role !== 'tiltFine');
}

export function getDmxByRoleFor(dmxArr, role) {
  const proto = getActiveProtocol();
  const idx = proto.findIndex(p => p.role === role);
  return idx >= 0 ? dmxArr[idx + 1] : 0;
}

export function getDmxByRole(role) {
  return getDmxByRoleFor(state.dmx, role);
}

export function setLampState(on) {
  const targets = getTargetFixtures();
  const cdSec = Math.max(0, Number(state.sim.lampCooldownSec) || 0);
  targets.forEach(fx => {
    if (on) {
      if (fx.lampCooldown > 0) return;
      if (!fx.lampOn) { fx.lampOn = true; fx.lampIntensity = 0.08; }
    } else {
      if (fx.lampOn) {
        fx.lampOn = false;
        fx.lampIntensity = 0;
        fx.lampCooldown = cdSec;
      }
    }
  });
  syncStateFromActiveFixture();
}

export function triggerReset() {
  if (!state.power) return;
  getTargetFixtures().forEach(fx => {
    fx.resetting = true;
    fx.resetTimer = 2.2;
  });
  syncStateFromActiveFixture();
}

export function syncBlackoutButtonUI() {
  const btn = document.getElementById('btn-blackout');
  if (!btn) return;
  btn.className = state.blackout
    ? 'px-2.5 py-1 rounded text-[11px] font-mono-tech font-bold bg-red-600 text-white shadow-[0_0_12px_#ef4444]'
    : 'px-2.5 py-1 rounded text-[11px] font-mono-tech font-bold bg-[#262a34] hover:bg-red-900/70 border border-red-500/40 text-red-400';
}
