/* ============================================================================
   FUTURELIGHT MH-660 — OFFICIAL COLOR WHEEL, DMX512 PROTOCOL & PRESET CUES
   ============================================================================ */

// Exact 12-slot MH-660 Color Wheel (Service Manual Sheet 9/1 - 9/12)
export const MH_COLORS = [
  { name: 'Fehér (Nyitott)', hex: '#ffffff', dmx: 0 },
  { name: 'Narancs',         hex: '#ff6e00', dmx: 11 },
  { name: 'Sötétzöld',       hex: '#007a2f', dmx: 22 },
  { name: 'Piros',           hex: '#ff1122', dmx: 33 },
  { name: 'Cián',            hex: '#00d8ff', dmx: 44 },
  { name: 'Világoszöld',     hex: '#55ee44', dmx: 55 },
  { name: 'Magenta',         hex: '#ff00bb', dmx: 66 },
  { name: 'Kék',             hex: '#1a55ff', dmx: 77 },
  { name: 'Sárga',           hex: '#ffee00', dmx: 88 },
  { name: 'Zöld',            hex: '#00cc33', dmx: 99 },
  { name: 'Rózsaszín',       hex: '#ff66aa', dmx: 110 },
  { name: 'Sötétkék / UV',   hex: '#2a00cc', dmx: 121 }
];

// Official 16-Channel Protocol (14-Channel in 8-bit mode omits panFine & tiltFine)
export const PROTOCOL_16 = [
  { role: 'pan',      short: 'Pan',       fullHu: 'Vízszintes forgatás (Pan 8-bit)', fullEn: 'Pan Movement (0–530°)', ranges: '0–255: -265° .. +265° (128 = 0° közép)' },
  { role: 'tilt',     short: 'Tilt',      fullHu: 'Függőleges billentés (Tilt 8-bit)', fullEn: 'Tilt Movement (0–280°)', ranges: '0–255: -140° .. +140° (128 = 0° felfelé)' },
  { role: 'panFine',  short: 'Pan Fine',  fullHu: 'Pan Finompozícionálás (16-bit)', fullEn: 'Pan Fine (16-bit)', ranges: '0–255: 0.00° .. +2.07° finom lépés' },
  { role: 'tiltFine', short: 'Tilt Fine', fullHu: 'Tilt Finompozícionálás (16-bit)', fullEn: 'Tilt Fine (16-bit)', ranges: '0–255: 0.00° .. +1.09° finom lépés' },
  { role: 'ptSpeed',  short: 'P/T Seb.',  fullHu: 'Pan/Tilt Mozgási Sebesség & BO', fullEn: 'Pan/Tilt Speed & Blackout', ranges: '0: Max (Tracking) | 1–249: Gyors→Lassú | 250–255: Max + BO mozgáskor' },
  { role: 'control',  short: 'Control',   fullHu: 'Ventilátor, Izzó BE/KI és Reset', fullEn: 'Fan Speed, Lamp On/Off, Reset', ranges: '0–127: Vent. max→min | 128–139: Izzó BE+Reset | 230–239: Izzó KI (HEAt)' },
  { role: 'color',    short: 'Színkerék', fullHu: 'Színkerék (11 dikroikus + Fehér)', fullEn: 'Color Wheel (12 Slots + Rainbow)', ranges: '0–127: 12 szín & fél-színek | 128–189: CW szivárvány | 190–193: Stop | 194–255: CCW' },
  { role: 'spare1',   short: 'Tartalék',  fullHu: 'Nincs funkció (Gyári tartalék)', fullEn: 'No Function (Reserved)', ranges: '0–255: Nincs funkció az MH-660 gyári protokollban' },
  { role: 'prism',    short: 'Prizma',    fullHu: '3-oldalú Prizma & Prizma/Gobo Makrók', fullEn: '3-Facet Prism & Macros', ranges: '0–95: Nyitott (Kint) | 96–159: 3-oldalú Prizma | 160–255: 16 gyári makró' },
  { role: 'prismRot', short: 'Priz.Forg', fullHu: '3-oldalú Prizma Forgatás', fullEn: 'Prism Rotation', ranges: '0: Áll | 1–126: Előre gyors→lassú | 127–128: Stop | 129–255: Hátra lassú→gyors' },
  { role: 'gobo',     short: 'Gobokerék', fullHu: 'Forgó Gobo Tárcsa (6+1 + Scroll)', fullEn: 'Rotating Gobo Wheel', ranges: '0–31: Nyitott | 32–223: Gobo 1–6 | 224–255: Folytonos tárcsa görgetés' },
  { role: 'goboRot',  short: 'Gobo Forg', fullHu: 'Gobo Indexelés & Saját Forgatás', fullEn: 'Gobo Indexing & Rotation', ranges: '0–127: Szög-indexelés (0°–360°) | 128–190: CW forgás | 193–255: CCW forgás' },
  { role: 'spare2',   short: 'Tartalék',  fullHu: 'Nincs funkció (Gyári tartalék)', fullEn: 'No Function (Reserved)', ranges: '0–255: Nincs funkció az MH-660 gyári protokollban' },
  { role: 'focus',    short: 'Fókusz',    fullHu: 'Motoros Optikai Fókusz (M6)', fullEn: 'Motorized Focus', ranges: '0–255: Folytonos fókusz távolitól közeliig (Auto Fókusz támogatással)' },
  { role: 'shutter',  short: 'Shutter',   fullHu: 'Shutter & Stroboszkóp (M4/M5)', fullEn: 'Shutter / Strobe', ranges: '0–31: Zárva | 32–63: Nyitva | 64–95: Strobe 1–10Hz | 128–159: Pulzus | 192–223: Rnd' },
  { role: 'dimmer',   short: 'Dimmer',    fullHu: 'Mechanikus Dimmer (0–100%)', fullEn: 'Mechanical Dimmer', ranges: '0–255: Folytonos fényerő szabályozás 0% – 100%' }
];

// Startup DMX: Pan=128 (0°), Tilt=194 (+72° at back wall target), Color=0 (Open White),
// Gobo=112 (Gobo 3: 5-pointed Star), GoboRot=142 (slow CW spin), Focus=175 (sharp), Shutter=48 (Open), Dimmer=255
export const INITIAL_DMX = [0, 128, 194, 0, 0, 0, 0, 0, 0, 0, 0, 112, 142, 0, 175, 48, 255];

export const DEFAULT_CUES = [
  { name: '1. Fehér Csillag',     fadeSec: 1.5, dmx: [0, 128, 194, 0, 0, 0, 0, 0,   0, 0,   0,   112, 142, 0, 175, 48, 255], fixturesDmx: null },
  { name: '2. Dikroikus Rozetta', fadeSec: 1.5, dmx: [0, 128, 194, 0, 0, 0, 0, 0,   0, 0,   0,   48,  150, 0, 175, 48, 255], fixturesDmx: null },
  { name: '3. Cián 3× Prizma',    fadeSec: 1.5, dmx: [0, 128, 194, 0, 0, 0, 0, 44,  0, 120, 48,  144, 155, 0, 175, 48, 255], fixturesDmx: null },
  { name: '4. Fél-szín Spirál',   fadeSec: 1.5, dmx: [0, 108, 192, 0, 0, 0, 0, 38,  0, 0,   0,   80,  215, 0, 175, 48, 255], fixturesDmx: null },
  { name: '5. Piros Pontmátrix',  fadeSec: 1.5, dmx: [0, 148, 196, 0, 0, 0, 0, 33,  0, 120, 175, 176, 0,   0, 175, 48, 255], fixturesDmx: null },
  { name: '6. Sárga Rács Strobe', fadeSec: 1.5, dmx: [0, 128, 205, 0, 0, 0, 0, 88,  0, 0,   0,   208, 138, 0, 175, 80, 255], fixturesDmx: null },
  { name: '7. Saját Jelenet A',   fadeSec: 1.5, dmx: null, fixturesDmx: null },
  { name: '8. Saját Jelenet B',   fadeSec: 1.5, dmx: null, fixturesDmx: null }
];

export const cues = DEFAULT_CUES.map(c => ({
  name: c.name,
  fadeSec: c.fadeSec ?? 1.5,
  dmx: c.dmx ? [...c.dmx] : null,
  fixturesDmx: null
}));

export const FX_POS_SHAPES = [
  'off', 'circle', 'figure8', 'panWave', 'tiltWave', 'ballyhoo',
  'square', 'diamond', 'triangle', 'spiral', 'flyout', 'random'
];

export const FX_BEAM_SHAPES = [
  'off', 'dimWave', 'dimPulse', 'dimChase', 'dimSaw', 'dimRandom', 'colorWave', 'colorRandom'
];

export const DEFAULT_FX_CONFIG = {
  enabled: true,
  posShape: 'off',       // FX_POS_SHAPES
  posSize: 36,           // fok (0..90)
  posSpeed: 0.45,        // Hz (0.05..2.5)
  posPhase: 180,         // fázis-szétosztás a lámpák között fokban (0..360)
  posWings: 1,           // 1 | 2 | 4 szimmetria
  posBpmSync: false,     // BPM szinkron state.chaseBpm-hez

  beamShape: 'off',      // FX_BEAM_SHAPES
  beamSize: 75,          // % mélység (0..100)
  beamSpeed: 0.65,       // Hz (0.05..3.0)
  beamPhase: 180,        // fok (0..360)
  beamWings: 1           // 1 | 2 | 4
};

export const DEFAULT_SIM_CONFIG = {
  // Pan / Tilt motor physics & inertia
  panMaxVel: 220,          // deg/s at max speed
  panMaxAccel: 320,        // deg/s^2 acceleration
  tiltMaxVel: 185,         // deg/s at max speed
  tiltMaxAccel: 380,       // deg/s^2 acceleration
  decelRatio: 0.85,        // braking softness ratio (ease-out)
  easeInSoftness: 0.35,    // initial torque fraction at rest (lower = softer ease-in)
  softLanding: 0.12,       // C1 soft-landing braking zone fraction

  // Lamp, optics & volumetric rendering
  lampWarmupSpeed: 0.25,   // intensity/sec (0.25 => ~4s warmup)
  lampCooldownSec: 300,    // HEAt protection cooldown seconds (0 = instant restrike)
  maxBlurPx: 14,           // max focus blur radius (px)
  prismSpread: 1.32,       // beam angle multiplier when 3-facet prism is active
  prismRadius: 106,        // prism 3-facet separation offset (px in 512x512 optical map)
  spotIntensity: 36,       // base SpotLight projection intensity
  volumetricSteps: 24,     // ray-marching steps (12..40; smooth unbroken rays)
  volumetricJitter: true,  // Interleaved Gradient Noise gentle ray-march dithering
  volumetricHalfRes: false,// Optional 0.65x turbo volumetric buffer for 8-16 lamp rigs
  shadowsOn: true,         // Dirty-flag cached 256x256/tile Shadow Atlas (projection + god rays)
  retinaDpr: true,         // Optional Retina 2x DPR (disable for 1x FPS boost on 8-16 lamp rigs)
  lensGlare: 1.0,          // Camera-angle objective lens glare intensity (0..2)
  exposure: 1.05,          // renderer ACES tone mapping exposure

  // Wheel & particle speeds
  colorSpeedScale: 1.0,    // CH7 rainbow speed multiplier
  goboRotSpeedScale: 1.0,  // CH11 scroll & CH12 rotation speed multiplier
  prismRotSpeedScale: 1.0, // CH10 prism rotation speed multiplier
  particleDrift: 0.025     // haze particle swirl speed
};

export const MAX_FIXTURES = 16;

export const DEFAULT_RIG_CONFIG = {
  count: 1,
  layout: 'line',       // 'line' | 'arc' | 'grid'
  spacing: 1.6,         // meters between fixtures
  controlMode: 'all',   // 'all' | 'fan' | 'wave' | 'individual'
  selectedIdx: -1       // -1 = all fixtures, 0..count-1 = specific fixture
};

export const AUDIO_BAND_EFFECTS = [
  { id: 'none',          label: 'KI (Nincs)' },
  { id: 'dimmer',        label: 'Dimmer (Fényerő)' },
  { id: 'flash',         label: 'Flash / Fénylöket' },
  { id: 'panSwing',      label: 'Pan lengés' },
  { id: 'tiltBounce',    label: 'Tilt bólintás' },
  { id: 'colorShift',    label: 'Színkerék eltolás' },
  { id: 'goboSpin',      label: 'Gobo forgás' },
  { id: 'prismTrigger',  label: '3× Prizma (küszöbre)' },
  { id: 'strobeTrigger', label: 'Stroboszkóp (küszöbre)' },
  { id: 'fxSpeed',       label: 'FX sebesség' },
  { id: 'fxSize',        label: 'FX méret' },
  { id: 'focusPulse',    label: 'Fókusz pulzus' }
];

export const DEFAULT_LIVE_IO_CONFIG = {
  audio: {
    sensitivity: 1.35,   // 0.5..3.0
    smoothing: 0.65,     // 0.2..0.9
    beatDivider: 1,      // 1 | 2 | 4
    muted: false,        // teszt beat / fájl helyi hangszóró némítás
    targets: {
      dimmer: true,
      flash: true,
      color: false,
      cue: false,
      fxSpeed: false,
      bpmSync: true
    },
    bandRoutes: {
      bass: { effect: 'dimmer', amount: 75, invert: false },
      mid:  { effect: 'none',   amount: 70, invert: false },
      high: { effect: 'none',   amount: 70, invert: false }
    }
  },
  midiMappings: [],      // [{ kind: 'cc'|'note', ch: 0..15, num: 0..127, target: string }]
  bridge: {
    url: 'ws://127.0.0.1:8088',
    protocol: 'artnet',  // 'artnet' | 'sacn'
    direction: 'out',    // 'out' | 'in' | 'both'
    universe: 0          // 0..15
  }
};

export const SIM_PHYSICS_PRESETS = {
  factory: {
    panMaxVel: 220, panMaxAccel: 320, tiltMaxVel: 185, tiltMaxAccel: 380,
    decelRatio: 0.85, easeInSoftness: 0.35, softLanding: 0.12
  },
  heavy: {
    panMaxVel: 145, panMaxAccel: 140, tiltMaxVel: 120, tiltMaxAccel: 170,
    decelRatio: 0.65, easeInSoftness: 0.20, softLanding: 0.22
  },
  club: {
    panMaxVel: 360, panMaxAccel: 680, tiltMaxVel: 310, tiltMaxAccel: 780,
    decelRatio: 1.05, easeInSoftness: 0.55, softLanding: 0.07
  },
  instant: {
    panMaxVel: 500, panMaxAccel: 1200, tiltMaxVel: 450, tiltMaxAccel: 1200,
    decelRatio: 1.35, easeInSoftness: 1.00, softLanding: 0.02
  }
};
