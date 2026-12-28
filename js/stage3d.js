/* ============================================================================
   THREE.JS r164 STAGE, SHARED MH-660 ASSET POOL, UNIFIED 1-SAMPLER GPU ATLAS
   PROJECTOR (1..16 LAMPS) & VOLUMETRIC RAY-MARCHED BEAM CONES
   ============================================================================ */
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { MH_COLORS, MAX_FIXTURES } from './config.js';
import { state, fixtures, ensureFixtureStates, getActiveFixture } from './state.js';
import { getGoboForSlot, drawGoboPatternById } from './gobos.js';
import { opticalAtlas, initGpuOptics, ensureAtlasForCount, getAtlasTile } from './optics.js';
import { scheduleSave, registerBeforeSaveHook } from './persistence.js';

export const DEFAULT_CAMERA_FOV = 48;
export const DEFAULT_CAMERA_MODE = 'stage';
export const FIXTURE_LENS_Z = 0.168;
export const FIXTURE_BEAM_R0 = 0.044;
export const FIXTURE_INTERNAL_OPTICS = {
  focusMinZ: 0.064,
  focusTravelZ: 0.036,
  prismParkedX: 0.065,
  shutterClosedX: 0.017,
  shutterTravelX: 0.038
};

export const SHADOW_TILE_SIZE = 256;
export const SHADOW_FAR = 32.0;

export const shadowAtlas = {
  texture: null,
  grid: 1,
  invGrid: 1.0,
  tileSize: SHADOW_TILE_SIZE,
  rt: null
};

// Packed 16x16 RGBA32F DataTexture replacing 176 vec4 fragment uniform arrays
// Row i (base = i * 64):
//   col 0..3  (0..15):  projInvMat.elements
//   col 4..7  (16..31): shadowMat.elements
//   col 8     (32..35): projPos.x, projPos.y, projPos.z, projIntensity
//   col 9     (36..39): tileCol, tileRow, invGrid, tanA
//   col 10    (40..43): maxDist, 0, 0, 0
const projDataArray = new Float32Array(MAX_FIXTURES * 16 * 4);
const projDataTex = new THREE.DataTexture(projDataArray, 16, MAX_FIXTURES, THREE.RGBAFormat, THREE.FloatType);
projDataTex.minFilter = THREE.NearestFilter;
projDataTex.magFilter = THREE.NearestFilter;
projDataTex.wrapS = THREE.ClampToEdgeWrapping;
projDataTex.wrapT = THREE.ClampToEdgeWrapping;
projDataTex.generateMipmaps = false;
projDataTex.flipY = false;
projDataTex.colorSpace = THREE.NoColorSpace;
projDataTex.needsUpdate = true;

let gpuMaxFragUniformVecs = 1024;
let activeUsingProjDataTex = false;

function getEffectivePixelRatio() {
  return state.sim.retinaDpr !== false ? Math.min(window.devicePixelRatio || 1, 2) : 1;
}

export function updateProjectorData(idx, invMat, pos, intensity, tileCol, tileRow, invGrid, tanA, maxDist = 45.0) {
  if (!activeUsingProjDataTex || idx < 0 || idx >= MAX_FIXTURES) return;
  const base = idx * 64;
  if (invMat && invMat.elements) {
    const e = invMat.elements;
    for (let k = 0; k < 16; k++) projDataArray[base + k] = e[k];
  }
  projDataArray[base + 32] = pos.x;
  projDataArray[base + 33] = pos.y;
  projDataArray[base + 34] = pos.z;
  projDataArray[base + 35] = intensity;
  projDataArray[base + 36] = tileCol;
  projDataArray[base + 37] = tileRow;
  projDataArray[base + 38] = invGrid;
  projDataArray[base + 39] = tanA;
  projDataArray[base + 40] = maxDist;
  projDataArray[base + 41] = 0;
  projDataArray[base + 42] = 0;
  projDataArray[base + 43] = 0;
  projDataTex.needsUpdate = true;
}

export function clearProjectorData(idx) {
  if (!activeUsingProjDataTex || idx < 0 || idx >= MAX_FIXTURES) return;
  projDataArray[idx * 64 + 35] = 0;
  projDataTex.needsUpdate = true;
}

export const projectorUniforms = {
  uOpticalAtlas: { value: null },
  uShadowAtlas:  { value: null },
  uProjData:     { value: projDataTex },
  uProjCount:    { value: 1 },
  uProjInvMat:   { value: Array.from({ length: MAX_FIXTURES }, () => new THREE.Matrix4()) },
  uShadowMat:    { value: Array.from({ length: MAX_FIXTURES }, () => new THREE.Matrix4()) },
  uProjPos:      { value: Array.from({ length: MAX_FIXTURES }, () => new THREE.Vector3()) },
  uProjParams:   { value: Array.from({ length: MAX_FIXTURES }, () => new THREE.Vector4(0, 0, 0, 1)) },
  uProjCone:     { value: Array.from({ length: MAX_FIXTURES }, () => new THREE.Vector2(0.16, 45.0)) },
  uShadowTexel:  { value: 1.0 / SHADOW_TILE_SIZE },
  uShadowsOn:    { value: 1.0 }
};

export const stage = {
  scene: null, camera: null, renderer: null, controls: null,
  cameraMode: 'stage',
  ambientLight: null, keyLight: null,
  roomGroup: null, trussGroup: null, djGroup: null, humanGroup: null, particleSystem: null,
  fixturesGroup: null,
  fixtureMeshes: [],
  sharedHousingMat: null,
  roomSurfaces: [],
  stageSurfaces: [],
  roomVersion: 0,
  // Primary fixture aliases (kept synced with fixtureMeshes[0])
  fixtureRoot: null, yokeGroup: null, headGroup: null, opticsGroup: null, lensMesh: null,
  beamMesh: null, beamMat: null, helperGroup: null
};

let brickTex, targetTex;
let sharedFixtureAssets = null;
const goboMiniTextures = [];

// Volumetric rendering pipeline state (24-bit RGBA8 linear depth occlusion + optional 0.65x turbo buffer)
let volRT = null;
let volDepthRT = null;
let volDepthMat = null;
let lastVolDepthKey = '';
let volCompositeScene = null;
let volCompositeCam = null;
let volCompositeMat = null;
let shadowCam = null;
let shadowDepthMat = null;
let lastCssW = 1280;
let lastCssH = 720;
let freeCamCanvas = null;
let pointerLocked = false;
const tmpClearColor = new THREE.Color();
const tmpDrawBufSize = new THREE.Vector2();
const tmpShadowLook = new THREE.Vector3();

const spectator = {
  pos: new THREE.Vector3(0, 1.68, 3.8),
  yaw: 0,
  pitch: 0.08,
  keys: new Set(),
  dragging: false,
  lastX: 0,
  lastY: 0,
  bound: false
};

const flyby = {
  pos: new THREE.Vector3(3.4, 2.8, 4.6),
  yaw: 0.52,
  pitch: -0.22
};

function createBrickTexture() {
  const c = document.createElement('canvas'); c.width = 256; c.height = 256;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#2d313c'; ctx.fillRect(0, 0, 256, 256);
  for (let r = 0; r < 8; r++) {
    const off = (r % 2) * 32;
    for (let col = -1; col <= 4; col++) {
      const s = 54 + Math.floor(Math.random() * 14);
      ctx.fillStyle = `rgb(${s+14},${s+4},${s})`;
      ctx.fillRect(col * 64 + off + 2, r * 32 + 2, 60, 28);
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = THREE.RepeatWrapping; t.wrapT = THREE.RepeatWrapping; t.repeat.set(5, 2.5);
  return t;
}

function createTargetTexture() {
  const c = document.createElement('canvas'); c.width = 512; c.height = 512;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#dde2ea'; ctx.fillRect(0, 0, 512, 512);
  ctx.strokeStyle = '#64748b'; ctx.lineWidth = 2;
  for (let r = 48; r <= 240; r += 48) { ctx.beginPath(); ctx.arc(256, 256, r, 0, Math.PI * 2); ctx.stroke(); }
  ctx.beginPath(); ctx.moveTo(0, 256); ctx.lineTo(512, 256); ctx.moveTo(256, 0); ctx.lineTo(256, 512); ctx.stroke();
  ctx.fillStyle = '#334155'; ctx.font = 'bold 15px monospace'; ctx.fillText('MH-660 OPTIKAI KALIBRÁCIÓS CÉLTÁBLA', 96, 24);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function createParticleTexture() {
  const c = document.createElement('canvas'); c.width = 64; c.height = 64;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, 'rgba(235,245,255,0.92)');
  g.addColorStop(0.38, 'rgba(175,215,255,0.42)');
  g.addColorStop(0.75, 'rgba(130,175,230,0.12)');
  g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g; ctx.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}

function createGlareTexture() {
  const c = document.createElement('canvas'); c.width = 128; c.height = 128;
  const ctx = c.getContext('2d');
  const cx = 64, cy = 64;

  // Soft exponential radial halo
  const halo = ctx.createRadialGradient(cx, cy, 0, cx, cy, 62);
  halo.addColorStop(0.0, 'rgba(255,255,255,1.0)');
  halo.addColorStop(0.08, 'rgba(255,255,255,0.92)');
  halo.addColorStop(0.22, 'rgba(235,245,255,0.38)');
  halo.addColorStop(0.48, 'rgba(200,225,255,0.11)');
  halo.addColorStop(0.78, 'rgba(160,200,255,0.025)');
  halo.addColorStop(1.0, 'rgba(0,0,0,0)');
  ctx.fillStyle = halo;
  ctx.fillRect(0, 0, 128, 128);

  // Subtle 6-point diffraction spikes
  ctx.save();
  ctx.translate(cx, cy);
  ctx.globalCompositeOperation = 'lighter';
  for (let i = 0; i < 6; i++) {
    ctx.save();
    ctx.rotate((i * Math.PI) / 3);
    const rg = ctx.createLinearGradient(0, 0, 56, 0);
    rg.addColorStop(0.0, 'rgba(255,255,255,0.28)');
    rg.addColorStop(0.35, 'rgba(220,238,255,0.10)');
    rg.addColorStop(1.0, 'rgba(0,0,0,0)');
    ctx.fillStyle = rg;
    ctx.beginPath();
    ctx.moveTo(0, -1.6);
    ctx.lineTo(56, 0);
    ctx.lineTo(0, 1.6);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  // Delicate horizontal anamorphic streak
  const streak = ctx.createLinearGradient(-64, 0, 64, 0);
  streak.addColorStop(0.0, 'rgba(0,0,0,0)');
  streak.addColorStop(0.25, 'rgba(185,220,255,0.08)');
  streak.addColorStop(0.5, 'rgba(255,255,255,0.34)');
  streak.addColorStop(0.75, 'rgba(185,220,255,0.08)');
  streak.addColorStop(1.0, 'rgba(0,0,0,0)');
  ctx.fillStyle = streak;
  ctx.fillRect(-64, -2.5, 128, 5);
  ctx.restore();

  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function resizeVolumetricBuffers(cssW, cssH) {
  lastCssW = Math.max(1, cssW || lastCssW);
  lastCssH = Math.max(1, cssH || lastCssH);
  const dpr = getEffectivePixelRatio();
  let fullW = Math.max(2, Math.floor(lastCssW * dpr));
  let fullH = Math.max(2, Math.floor(lastCssH * dpr));
  if (stage.renderer && typeof stage.renderer.getDrawingBufferSize === 'function') {
    stage.renderer.getDrawingBufferSize(tmpDrawBufSize);
    if (tmpDrawBufSize.x >= 2 && tmpDrawBufSize.y >= 2) {
      fullW = Math.floor(tmpDrawBufSize.x);
      fullH = Math.floor(tmpDrawBufSize.y);
    }
  }
  const volScale = state.sim.volumetricHalfRes ? 0.65 : 1.0;
  const volW = Math.max(2, Math.floor(fullW * volScale));
  const volH = Math.max(2, Math.floor(fullH * volScale));

  if (!volDepthRT || volDepthRT.width !== volW || volDepthRT.height !== volH) {
    if (volDepthRT && typeof volDepthRT.dispose === 'function') {
      volDepthRT.dispose();
    }
    volDepthRT = new THREE.WebGLRenderTarget(volW, volH, {
      minFilter: THREE.NearestFilter,
      magFilter: THREE.NearestFilter,
      wrapS: THREE.ClampToEdgeWrapping,
      wrapT: THREE.ClampToEdgeWrapping,
      depthBuffer: true,
      stencilBuffer: false,
      generateMipmaps: false,
      type: THREE.UnsignedByteType
    });
    volDepthRT.texture.colorSpace = THREE.NoColorSpace;
    volDepthRT.texture.generateMipmaps = false;
    lastVolDepthKey = '';
  }

  if (!volRT) {
    volRT = new THREE.WebGLRenderTarget(volW, volH, {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      wrapS: THREE.ClampToEdgeWrapping,
      wrapT: THREE.ClampToEdgeWrapping,
      depthBuffer: true,
      stencilBuffer: false,
      generateMipmaps: false,
      type: THREE.UnsignedByteType
    });
    volRT.texture.colorSpace = THREE.NoColorSpace;
    volRT.texture.generateMipmaps = false;
  } else if (volRT.width !== volW || volRT.height !== volH) {
    volRT.setSize(volW, volH);
  }
  if (volCompositeMat && volCompositeMat.uniforms.uTexelSize) {
    volCompositeMat.uniforms.uTexelSize.value.set(1.0 / volW, 1.0 / volH);
  }
}

function initVolumetricPipeline(cssW, cssH) {
  if (!volDepthMat) {
    // 24-bit RGBA8 linear viewZ depth encoder (100% compatible with Zen/Firefox, Chrome, Safari, Edge)
    volDepthMat = new THREE.ShaderMaterial({
      uniforms: {
        uCamFar: { value: 90.0 }
      },
      vertexShader: `
        varying float vViewZ;
        void main() {
          vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
          vViewZ = -mvPos.z;
          gl_Position = projectionMatrix * mvPos;
        }
      `,
      fragmentShader: `
        uniform float uCamFar;
        varying float vViewZ;
        void main() {
          float d = clamp(vViewZ / uCamFar, 0.0, 0.99999);
          float r = floor(d * 255.0);
          float rem1 = d * 255.0 - r;
          float g = floor(rem1 * 255.0);
          float rem2 = rem1 * 255.0 - g;
          float b = floor(rem2 * 255.0);
          gl_FragColor = vec4(r / 255.0, g / 255.0, b / 255.0, 1.0);
        }
      `,
      side: THREE.FrontSide,
      depthTest: true,
      depthWrite: true
    });
  }
  if (!volCompositeScene) {
    volCompositeScene = new THREE.Scene();
    volCompositeCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    volCompositeMat = new THREE.ShaderMaterial({
      uniforms: {
        tVolumetric: { value: null },
        uTexelSize:  { value: new THREE.Vector2(1 / 640, 1 / 360) }
      },
      vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = vec4(position.xy, 0.0, 1.0);
        }
      `,
      fragmentShader: `
        uniform sampler2D tVolumetric;
        uniform vec2 uTexelSize;
        varying vec2 vUv;
        void main() {
          vec2 h = uTexelSize * 0.5;
          vec3 col = texture2D(tVolumetric, vUv).rgb * 0.50;
          col += texture2D(tVolumetric, vUv + vec2(-h.x, -h.y)).rgb * 0.125;
          col += texture2D(tVolumetric, vUv + vec2( h.x, -h.y)).rgb * 0.125;
          col += texture2D(tVolumetric, vUv + vec2(-h.x,  h.y)).rgb * 0.125;
          col += texture2D(tVolumetric, vUv + vec2( h.x,  h.y)).rgb * 0.125;
          float lum = max(col.r, max(col.g, col.b));
          if (lum < 0.001) discard;
          gl_FragColor = vec4(col, 1.0);
        }
      `,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthTest: false,
      depthWrite: false
    });
    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), volCompositeMat);
    volCompositeScene.add(quad);
  }
  resizeVolumetricBuffers(cssW, cssH);
}

function createLinearDepthMaterial(farDist) {
  // 24-bit RGBA8 linear viewZ depth encoder (100% compatible across Chromium/Safari/Firefox)
  return new THREE.ShaderMaterial({
    uniforms: {
      uCamFar: { value: farDist }
    },
    vertexShader: `
      varying float vViewZ;
      void main() {
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        vViewZ = -mvPos.z;
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: `
      uniform float uCamFar;
      varying float vViewZ;
      void main() {
        float d = clamp(vViewZ / uCamFar, 0.0, 0.99999);
        float r = floor(d * 255.0);
        float rem1 = d * 255.0 - r;
        float g = floor(rem1 * 255.0);
        float rem2 = rem1 * 255.0 - g;
        float b = floor(rem2 * 255.0);
        gl_FragColor = vec4(r / 255.0, g / 255.0, b / 255.0, 1.0);
      }
    `,
    side: THREE.FrontSide,
    depthTest: true,
    depthWrite: true
  });
}

export function ensureShadowAtlasForCount(count) {
  if (!shadowCam) {
    shadowCam = new THREE.PerspectiveCamera(26, 1.0, 0.12, SHADOW_FAR);
    shadowCam.layers.set(0);
  }
  if (!shadowDepthMat) {
    shadowDepthMat = createLinearDepthMaterial(SHADOW_FAR);
  }
  const newGrid = count <= 1 ? 1 : (count <= 4 ? 2 : 4);
  if (shadowAtlas.rt && shadowAtlas.grid === newGrid) return false;

  if (shadowAtlas.rt && typeof shadowAtlas.rt.dispose === 'function') {
    shadowAtlas.rt.dispose();
  }
  const dim = newGrid * SHADOW_TILE_SIZE;
  const rt = new THREE.WebGLRenderTarget(dim, dim, {
    minFilter: THREE.NearestFilter,
    magFilter: THREE.NearestFilter,
    wrapS: THREE.ClampToEdgeWrapping,
    wrapT: THREE.ClampToEdgeWrapping,
    depthBuffer: true,
    stencilBuffer: false,
    generateMipmaps: false,
    type: THREE.UnsignedByteType
  });
  rt.texture.colorSpace = THREE.NoColorSpace;
  rt.texture.generateMipmaps = false;

  shadowAtlas.rt = rt;
  shadowAtlas.texture = rt.texture;
  shadowAtlas.grid = newGrid;
  shadowAtlas.invGrid = 1.0 / newGrid;
  projectorUniforms.uShadowAtlas.value = rt.texture;

  // Clear entire atlas to max depth (unoccluded) so unused tiles never falsely shadow
  if (stage.renderer) {
    const renderer = stage.renderer;
    const prevRT = typeof renderer.getRenderTarget === 'function' ? renderer.getRenderTarget() : null;
    renderer.getClearColor(tmpClearColor);
    const prevAlpha = renderer.getClearAlpha();
    const prevTM = renderer.toneMapping;
    renderer.toneMapping = THREE.NoToneMapping;
    renderer.setRenderTarget(rt);
    renderer.setClearColor(0xffffff, 1);
    renderer.clear(true, true, false);
    renderer.setRenderTarget(prevRT);
    renderer.toneMapping = prevTM;
    renderer.setClearColor(tmpClearColor, prevAlpha);
  }
  return true;
}

/**
 * Renders ONE fixture's 256x256 24-bit RGBA8 linear depth tile into the shared Shadow Atlas.
 * Dirty-flag cached: returns false (0 GPU passes) when fixture & room have not moved!
 */
export function renderFixtureShadowTile(fx, idx, origin, dir, halfAngleDeg) {
  const renderer = stage.renderer;
  if (!renderer || !shadowAtlas.rt || !shadowCam || !shadowDepthMat || !fx.mesh3d) return false;

  const shadowFov = Math.min(85, halfAngleDeg * 2.0 + 4.0);
  shadowCam.fov = shadowFov;
  shadowCam.aspect = 1.0;
  shadowCam.near = 0.12;
  shadowCam.far = SHADOW_FAR;
  shadowCam.position.copy(origin);
  if (Math.abs(dir.y) > 0.98) shadowCam.up.set(0, 0, 1);
  else shadowCam.up.set(0, 1, 0);
  tmpShadowLook.copy(origin).add(dir);
  shadowCam.lookAt(tmpShadowLook);
  shadowCam.updateMatrixWorld(true);
  shadowCam.updateProjectionMatrix();

  projectorUniforms.uShadowMat.value[idx].multiplyMatrices(
    shadowCam.projectionMatrix,
    shadowCam.matrixWorldInverse
  );
  if (activeUsingProjDataTex) {
    const shElems = projectorUniforms.uShadowMat.value[idx].elements;
    const shBase = idx * 64 + 16;
    for (let k = 0; k < 16; k++) projDataArray[shBase + k] = shElems[k];
    projDataTex.needsUpdate = true;
  }
  if (fx.mesh3d.beamMat && fx.mesh3d.beamMat.uniforms.uShadowMat) {
    fx.mesh3d.beamMat.uniforms.uShadowMat.value.copy(projectorUniforms.uShadowMat.value[idx]);
  }

  const shadowKey = `${stage.roomVersion}|${shadowAtlas.grid}|${Math.round(origin.x * 1000)}|${Math.round(origin.y * 1000)}|${Math.round(origin.z * 1000)}|${Math.round(dir.x * 2000)}|${Math.round(dir.y * 2000)}|${Math.round(dir.z * 2000)}|${Math.round(shadowFov * 20)}`;
  if (shadowKey === fx.lastShadowKey) return false;
  fx.lastShadowKey = shadowKey;

  const g = shadowAtlas.grid;
  const col = idx % g;
  const row = Math.floor(idx / g);
  const vx = col * SHADOW_TILE_SIZE;
  const vy = row * SHADOW_TILE_SIZE;
  const rt = shadowAtlas.rt;

  const prevRT = typeof renderer.getRenderTarget === 'function' ? renderer.getRenderTarget() : null;
  const prevTM = renderer.toneMapping;
  const prevAC = renderer.autoClear;
  renderer.getClearColor(tmpClearColor);
  const prevAlpha = renderer.getClearAlpha();
  const prevVisible = fx.mesh3d.root.visible;

  // Exclude only this fixture's own housing to prevent self-shadowing
  fx.mesh3d.root.visible = false;
  shadowDepthMat.uniforms.uCamFar.value = SHADOW_FAR;
  shadowCam.layers.set(0);

  rt.viewport.set(vx, vy, SHADOW_TILE_SIZE, SHADOW_TILE_SIZE);
  rt.scissor.set(vx, vy, SHADOW_TILE_SIZE, SHADOW_TILE_SIZE);
  rt.scissorTest = true;

  const prevBg = stage.scene.background;
  stage.scene.background = null;
  renderer.toneMapping = THREE.NoToneMapping;
  renderer.autoClear = false;
  renderer.setRenderTarget(rt);
  renderer.setClearColor(0xffffff, 1);
  renderer.clear(true, true, false);
  stage.scene.overrideMaterial = shadowDepthMat;
  renderer.render(stage.scene, shadowCam);
  stage.scene.overrideMaterial = null;
  stage.scene.background = prevBg;
  rt.scissorTest = false;

  fx.mesh3d.root.visible = prevVisible;
  renderer.setRenderTarget(prevRT);
  renderer.toneMapping = prevTM;
  renderer.autoClear = prevAC;
  renderer.setClearColor(tmpClearColor, prevAlpha);
  return true;
}

/**
 * Injects the Unified 1-Sampler GPU Optical Atlas Projector + 1-Sampler Shadow Atlas.
 * - Uses fast hardware uniform arrays on modern GPUs (0 RGBA32F DataTexture fetches!).
 * - Falls back automatically to 16x16 RGBA32F DataTexture on low uniform-limit mobile/older GPUs.
 * - Adaptive shadow filter: 5-tap PCF for 1-4 lamps, fast 1-tap lookup for 5-16 lamps.
 */
export function enhanceMaterialWithProjectors(mat) {
  const slotCap = state.rig.count <= 1 ? 1 : (state.rig.count <= 4 ? 4 : MAX_FIXTURES);
  const useUniformArrays = gpuMaxFragUniformVecs >= (slotCap * 11 + 80);
  const useSoftPcf = slotCap <= 4;
  if (!useUniformArrays) activeUsingProjDataTex = true;

  mat.customProgramCacheKey = () => 'mh660_atlas_proj_v6_' + (useUniformArrays ? 'u' : 't') + slotCap + (useSoftPcf ? '_pcf5' : '_pcf1');
  mat.onBeforeCompile = shader => {
    shader.uniforms.uOpticalAtlas = projectorUniforms.uOpticalAtlas;
    shader.uniforms.uShadowAtlas  = projectorUniforms.uShadowAtlas;
    shader.uniforms.uProjCount    = projectorUniforms.uProjCount;
    shader.uniforms.uShadowTexel  = projectorUniforms.uShadowTexel;
    shader.uniforms.uShadowsOn    = projectorUniforms.uShadowsOn;

    if (useUniformArrays) {
      shader.uniforms.uProjInvMat = { value: projectorUniforms.uProjInvMat.value.slice(0, slotCap) };
      shader.uniforms.uShadowMat  = { value: projectorUniforms.uShadowMat.value.slice(0, slotCap) };
      shader.uniforms.uProjPos    = { value: projectorUniforms.uProjPos.value.slice(0, slotCap) };
      shader.uniforms.uProjParams = { value: projectorUniforms.uProjParams.value.slice(0, slotCap) };
      shader.uniforms.uProjCone   = { value: projectorUniforms.uProjCone.value.slice(0, slotCap) };
    } else {
      shader.uniforms.uProjData   = projectorUniforms.uProjData;
    }

    const uniformsDecl = useUniformArrays
      ? `uniform mat4 uProjInvMat[MAX_MH660_PROJ];
uniform mat4 uShadowMat[MAX_MH660_PROJ];
uniform vec3 uProjPos[MAX_MH660_PROJ];
uniform vec4 uProjParams[MAX_MH660_PROJ];
uniform vec2 uProjCone[MAX_MH660_PROJ];`
      : `uniform sampler2D uProjData;
vec4 mh660FetchProj(int row, int col) {
  return texture2D(uProjData, vec2((float(col) + 0.5) * 0.0625, (float(row) + 0.5) * 0.0625));
}`;

    const shadowBlock = useSoftPcf
      ? `float _step = uShadowTexel * _invG;
          float _bias = mix( 0.055, 0.018, _ndotl );
          _shadow = mh660SampleShadow( _aUv, _sp.w, _bias ) * 0.28;
          _shadow += mh660SampleShadow( clamp( _aUv + vec2( _step, 0.0 ), _tMin, _tMax ), _sp.w, _bias ) * 0.18;
          _shadow += mh660SampleShadow( clamp( _aUv - vec2( _step, 0.0 ), _tMin, _tMax ), _sp.w, _bias ) * 0.18;
          _shadow += mh660SampleShadow( clamp( _aUv + vec2( 0.0, _step ), _tMin, _tMax ), _sp.w, _bias ) * 0.18;
          _shadow += mh660SampleShadow( clamp( _aUv - vec2( 0.0, _step ), _tMin, _tMax ), _sp.w, _bias ) * 0.18;`
      : `float _bias = mix( 0.055, 0.018, _ndotl );
          _shadow = mh660SampleShadow( _aUv, _sp.w, _bias );`;

    const loopBody = useUniformArrays
      ? `    float _pInt = uProjParams[i].x;
    if ( _pInt <= 0.001 ) continue;

    vec3 _toL = uProjPos[i] - vProjWorldPos;
    float _rawNdotL = dot( _pN, _toL );
    if ( _rawNdotL <= 0.0 ) continue;

    vec4 _pLocal = uProjInvMat[i] * vec4( vProjWorldPos, 1.0 );
    float _pz = _pLocal.z;
    if ( _pz <= 0.05 || _pz > uProjCone[i].y ) continue;

    float _rAtZ = ${FIXTURE_BEAM_R0.toFixed(3)} + _pz * uProjCone[i].x;
    vec2 _localUv = ( _pLocal.xy / ( 2.0 * _rAtZ ) ) + 0.5;
    if ( _localUv.x < 0.0 || _localUv.x > 1.0 || _localUv.y < 0.0 || _localUv.y > 1.0 ) continue;

    float _dist2 = dot( _toL, _toL );
    float _dist = sqrt( max( _dist2, 1e-4 ) );
    float _ndotl = _rawNdotL / _dist;
    if ( _ndotl <= 0.001 ) continue;

    float _shadow = 1.0;
    if ( uShadowsOn > 0.5 ) {
      vec4 _sp = uShadowMat[i] * vec4( vProjWorldPos, 1.0 );
      if ( _sp.w > 0.12 ) {
        vec2 _sUv = ( _sp.xy / _sp.w ) * 0.5 + 0.5;
        if ( _sUv.x > 0.004 && _sUv.x < 0.996 && _sUv.y > 0.004 && _sUv.y < 0.996 ) {
          float _invG = uProjParams[i].w;
          vec2 _tileBase = uProjParams[i].yz * _invG;
          vec2 _tMin = _tileBase + vec2( 0.004 * _invG );
          vec2 _tMax = _tileBase + vec2( 0.996 * _invG );
          vec2 _aUv = _tileBase + _sUv * _invG;
          ${shadowBlock}
        }
      }
    }
    if ( _shadow <= 0.001 ) continue;

    _localUv.y = 1.0 - _localUv.y;
    vec2 _atlasUv = ( uProjParams[i].yz + clamp( _localUv, 0.002, 0.998 ) ) * uProjParams[i].w;`
      : `    vec4 _posInt = mh660FetchProj( i, 8 );
    float _pInt = _posInt.w;
    if ( _pInt <= 0.001 ) continue;

    vec3 _toL = _posInt.xyz - vProjWorldPos;
    float _rawNdotL = dot( _pN, _toL );
    if ( _rawNdotL <= 0.0 ) continue;

    vec4 _tileTan = mh660FetchProj( i, 9 );
    vec4 _maxDistV = mh660FetchProj( i, 10 );
    mat4 _invM = mat4(
      mh660FetchProj( i, 0 ),
      mh660FetchProj( i, 1 ),
      mh660FetchProj( i, 2 ),
      mh660FetchProj( i, 3 )
    );

    vec4 _pLocal = _invM * vec4( vProjWorldPos, 1.0 );
    float _pz = _pLocal.z;
    if ( _pz <= 0.05 || _pz > _maxDistV.x ) continue;

    float _rAtZ = ${FIXTURE_BEAM_R0.toFixed(3)} + _pz * _tileTan.w;
    vec2 _localUv = ( _pLocal.xy / ( 2.0 * _rAtZ ) ) + 0.5;
    if ( _localUv.x < 0.0 || _localUv.x > 1.0 || _localUv.y < 0.0 || _localUv.y > 1.0 ) continue;

    float _dist2 = dot( _toL, _toL );
    float _dist = sqrt( max( _dist2, 1e-4 ) );
    float _ndotl = _rawNdotL / _dist;
    if ( _ndotl <= 0.001 ) continue;

    float _shadow = 1.0;
    if ( uShadowsOn > 0.5 ) {
      mat4 _shM = mat4(
        mh660FetchProj( i, 4 ),
        mh660FetchProj( i, 5 ),
        mh660FetchProj( i, 6 ),
        mh660FetchProj( i, 7 )
      );
      vec4 _sp = _shM * vec4( vProjWorldPos, 1.0 );
      if ( _sp.w > 0.12 ) {
        vec2 _sUv = ( _sp.xy / _sp.w ) * 0.5 + 0.5;
        if ( _sUv.x > 0.004 && _sUv.x < 0.996 && _sUv.y > 0.004 && _sUv.y < 0.996 ) {
          float _invG = _tileTan.z;
          vec2 _tileBase = _tileTan.xy * _invG;
          vec2 _tMin = _tileBase + vec2( 0.004 * _invG );
          vec2 _tMax = _tileBase + vec2( 0.996 * _invG );
          vec2 _aUv = _tileBase + _sUv * _invG;
          ${shadowBlock}
        }
      }
    }
    if ( _shadow <= 0.001 ) continue;

    _localUv.y = 1.0 - _localUv.y;
    vec2 _atlasUv = ( _tileTan.xy + clamp( _localUv, 0.002, 0.998 ) ) * _tileTan.z;`;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec3 vProjWorldPos;
varying vec3 vProjWorldNormal;`
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
vec4 _projWp = vec4( transformed, 1.0 );
#ifdef USE_INSTANCING
  _projWp = instanceMatrix * _projWp;
#endif
_projWp = modelMatrix * _projWp;
vProjWorldPos = _projWp.xyz;
vProjWorldNormal = normalize( mat3( modelMatrix ) * objectNormal );`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
#define MAX_MH660_PROJ ${slotCap}
uniform sampler2D uOpticalAtlas;
uniform sampler2D uShadowAtlas;
uniform int uProjCount;
uniform float uShadowTexel;
uniform float uShadowsOn;
${uniformsDecl}
varying vec3 vProjWorldPos;
varying vec3 vProjWorldNormal;

float mh660SampleShadow(vec2 atlasUv, float refZ, float bias) {
  vec3 _enc = texture2D(uShadowAtlas, atlasUv).rgb;
  float _normZ = _enc.r + _enc.g / 255.0 + _enc.b / 65025.0;
  if (_normZ > 0.995) return 1.0;
  float _blockerZ = _normZ * ${SHADOW_FAR.toFixed(1)};
  return (refZ - bias <= _blockerZ) ? 1.0 : 0.0;
}`
      )
      .replace(
        '#include <lights_fragment_end>',
        `#include <lights_fragment_end>
{
  vec3 _pN = normalize( vProjWorldNormal );
  vec3 _projAccum = vec3( 0.0 );
  for ( int i = 0; i < MAX_MH660_PROJ; i++ ) {
    if ( i >= uProjCount ) break;
${loopBody}
    vec3 _pCol = texture2D( uOpticalAtlas, _atlasUv ).rgb;
    vec3 _pLin = _pCol * _pCol;
    float _distAtten = 1.0 / ( 0.65 + 0.025 * _dist2 );
    _projAccum += _pLin * _ndotl * _distAtten * _pInt * _shadow;
  }
  reflectedLight.directDiffuse += _projAccum * RECIPROCAL_PI * diffuseColor.rgb;
}`
      );
  };
  return mat;
}

export function updateInternalGoboWheelTextures() {
  for (let i = 0; i < 7; i++) {
    const tex = goboMiniTextures[i];
    if (!tex) continue;
    const c = tex.image;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#14171f'; ctx.fillRect(0, 0, 128, 128);
    ctx.save();
    ctx.beginPath(); ctx.arc(64, 64, 54, 0, Math.PI * 2); ctx.clip();
    ctx.translate(64, 64);
    drawGoboPatternById(ctx, getGoboForSlot(i).id, 54);
    ctx.restore();
    tex.needsUpdate = true;
  }
}

function createSharedFixtureAssets() {
  const housingMat = new THREE.MeshStandardMaterial({ color: 0x20242e, roughness: 0.45, metalness: 0.55, side: THREE.DoubleSide });
  const trimMat = new THREE.MeshStandardMaterial({ color: 0x343b4a, roughness: 0.35, metalness: 0.7, side: THREE.DoubleSide });
  const darkMetalMat = new THREE.MeshStandardMaterial({ color: 0x151820, roughness: 0.6, metalness: 0.6, side: THREE.DoubleSide });
  const dispGlowMat = new THREE.MeshBasicMaterial({ color: 0xff2222, side: THREE.DoubleSide });
  const reflectorMat = new THREE.MeshStandardMaterial({ color: 0xd1d5db, metalness: 0.9, roughness: 0.15, side: THREE.DoubleSide });
  const bulbMat = new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide });
  const bladeMat = new THREE.MeshStandardMaterial({ color: 0xe5e7eb, metalness: 0.9, roughness: 0.2, side: THREE.DoubleSide });
  const focusLensMat = new THREE.MeshStandardMaterial({ color: 0x00d2ff, transparent: true, opacity: 0.55, side: THREE.DoubleSide });
  const prismMat = new THREE.MeshStandardMaterial({ color: 0x88eeff, transparent: true, opacity: 0.72, side: THREE.DoubleSide });

  const colorWheelMats = MH_COLORS.map(c => new THREE.MeshBasicMaterial({ color: c.hex, side: THREE.DoubleSide }));
  const goboWheelMats = goboMiniTextures.map(tex => new THREE.MeshBasicMaterial({ map: tex, side: THREE.DoubleSide }));

  const coneGeo = new THREE.CylinderGeometry(1.0, 0.15, 1.0, 40, 1, false);
  coneGeo.rotateX(Math.PI / 2);
  coneGeo.translate(0, 0, 0.5);

  const helperLineGeo = new THREE.BufferGeometry().setFromPoints([
    new THREE.Vector3(0, 0, FIXTURE_LENS_Z),
    new THREE.Vector3(0, 0, 15)
  ]);

  stage.sharedHousingMat = housingMat;

  return {
    // 17 pooled BufferGeometries shared across all 1..16 fixture instances (true-scale meters)
    geometries: {
      base:      new THREE.BoxGeometry(0.326, 0.115, 0.340),
      handle:    new THREE.TorusGeometry(0.026, 0.007, 8, 16, Math.PI),
      dispGlow:  new THREE.PlaneGeometry(0.072, 0.022),
      yokeBase:  new THREE.BoxGeometry(0.426, 0.044, 0.128),
      yokeArm:   new THREE.BoxGeometry(0.056, 0.228, 0.112),
      headShell: new THREE.CylinderGeometry(0.104, 0.118, 0.266, 22),
      barrel:    new THREE.CylinderGeometry(0.066, 0.082, 0.044, 24),
      lens:      new THREE.CylinderGeometry(0.052, 0.052, 0.008, 24),
      reflector: new THREE.CylinderGeometry(0.048, 0.018, 0.048, 20, 1, true),
      bulb:      new THREE.SphereGeometry(0.019, 12, 12),
      wheelDisc: new THREE.CylinderGeometry(0.054, 0.054, 0.006, 28),
      colorChip: new THREE.CylinderGeometry(0.0085, 0.0085, 0.009, 14),
      goboDisc:  new THREE.CylinderGeometry(0.011, 0.011, 0.009, 16),
      blade:     new THREE.BoxGeometry(0.048, 0.076, 0.005),
      focusLens: new THREE.CylinderGeometry(0.042, 0.042, 0.011, 24),
      prism:     new THREE.CylinderGeometry(0.036, 0.036, 0.015, 3),
      beamCone:  coneGeo,
      helperLine: helperLineGeo
    },
    materials: {
      housingMat, trimMat, darkMetalMat, dispGlowMat,
      reflectorMat, bulbMat, bladeMat, focusLensMat, prismMat,
      colorWheelMats, goboWheelMats
    },
    textures: {
      glareTex: createGlareTexture()
    }
  };
}

function createVolumetricBeamMaterial(tile) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uOpticalMap:   { value: opticalAtlas.texture },
      uShadowAtlas:  { value: shadowAtlas.texture },
      uShadowMat:    { value: new THREE.Matrix4() },
      uShadowsOn:    { value: state.sim.shadowsOn ? 1.0 : 0.0 },
      uAtlasTile:    { value: new THREE.Vector4(tile.col, tile.row, tile.invGrid, 0.0) },
      uBeamLength:   { value: 16.0 },
      uTanHalfAngle: { value: Math.tan(THREE.MathUtils.degToRad(9)) },
      uR0:           { value: FIXTURE_BEAM_R0 },
      uHaze:         { value: 0.6 },
      uHitDist:      { value: 12.0 },
      uRoomHalfW:    { value: 6.0 },
      uRoomHalfD:    { value: 6.0 },
      uRoomH:        { value: 5.5 },
      uClipRoom:     { value: 1.0 },
      uCamLocal:     { value: new THREE.Vector3() },
      uCamInside:    { value: 0.0 },
      uModelMat:     { value: new THREE.Matrix4() },
      uSteps:        { value: state.sim.volumetricSteps },
      uJitter:       { value: state.sim.volumetricJitter ? 1.0 : 0.0 },
      uTime:         { value: 0.0 },
      uDepthTex:     { value: null },
      uViewportSize: { value: new THREE.Vector2(1280, 720) },
      uCamNear:      { value: 0.05 },
      uCamFar:       { value: 90.0 },
      uHasDepth:     { value: 0.0 }
    },
    vertexShader: `
      varying vec3 vLocalPos;
      varying float vViewZ;
      void main() {
        vLocalPos = position;
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        vViewZ = -mvPos.z;
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: `
      uniform sampler2D uOpticalMap;
      uniform sampler2D uShadowAtlas;
      uniform mat4 uShadowMat;
      uniform float uShadowsOn;
      uniform sampler2D uDepthTex;
      uniform vec2 uViewportSize;
      uniform float uCamNear;
      uniform float uCamFar;
      uniform float uHasDepth;
      uniform vec4 uAtlasTile;
      uniform float uBeamLength;
      uniform float uTanHalfAngle;
      uniform float uR0;
      uniform float uHaze;
      uniform float uHitDist;
      uniform float uRoomHalfW;
      uniform float uRoomHalfD;
      uniform float uRoomH;
      uniform float uClipRoom;
      uniform vec3 uCamLocal;
      uniform float uCamInside;
      uniform mat4 uModelMat;
      uniform int uSteps;
      uniform float uJitter;
      uniform float uTime;
      varying vec3 vLocalPos;
      varying float vViewZ;

      float ign(vec2 pix) {
        return fract(52.9829189 * fract(dot(pix, vec2(0.06711056, 0.00583715))));
      }

      float hazeWisp(vec3 wp) {
        vec3 q = wp * 0.72 + vec3(uTime * 0.22, -uTime * 0.14, uTime * 0.17);
        float w1 = sin(q.x * 1.3 + cos(q.z * 1.1 + q.y * 0.8));
        float w2 = sin(q.y * 1.7 - sin(q.x * 0.9 - q.z * 1.4));
        return 0.78 + 0.22 * (0.5 + 0.5 * (w1 * 0.6 + w2 * 0.4));
      }

      vec2 intersectCone(vec3 ro, vec3 rd) {
        float k = uTanHalfAngle;
        float r0 = uR0;
        float A = rd.x*rd.x + rd.y*rd.y - k*k*rd.z*rd.z;
        float B = 2.0*(ro.x*rd.x + ro.y*rd.y - k*(r0 + k*ro.z)*rd.z);
        float C = ro.x*ro.x + ro.y*ro.y - (r0 + k*ro.z)*(r0 + k*ro.z);
        float disc = B*B - 4.0*A*C;
        float tNear = 0.0;
        float tFar = 1e5;
        if (abs(rd.z) > 1e-6) {
          float tz0 = (0.0 - ro.z) / rd.z;
          float tz1 = (uBeamLength - ro.z) / rd.z;
          if (tz0 > tz1) { float tmp = tz0; tz0 = tz1; tz1 = tmp; }
          tNear = max(tNear, tz0);
          tFar = min(tFar, tz1);
        }
        if (disc > 0.0 && abs(A) > 1e-6) {
          float sq = sqrt(disc);
          float t1 = (-B - sq) / (2.0 * A);
          float t2 = (-B + sq) / (2.0 * A);
          if (t1 > t2) { float tmp = t1; t1 = t2; t2 = tmp; }
          if (A > 0.0) {
            tNear = max(tNear, t1);
            tFar = min(tFar, t2);
          }
        }
        return vec2(max(0.0, tNear), tFar);
      }

      void main() {
        if (uHaze <= 0.001) discard;
        float rEnd = uR0 + uBeamLength * uTanHalfAngle;
        vec3 fragPhys = vec3(vLocalPos.x * rEnd, vLocalPos.y * rEnd, vLocalPos.z * uBeamLength);
        vec3 ro = uCamLocal;
        vec3 toFrag = fragPhys - ro;
        float fragDist = length(toFrag);
        if (fragDist < 1e-4) discard;
        vec3 rd = toFrag / fragDist;

        vec2 hit = intersectCone(ro, rd);
        float tStart = uCamInside > 0.5 ? 0.0 : max(fragDist, hit.x);
        float tEnd = uCamInside > 0.5 ? fragDist : min(hit.y, tStart + uBeamLength);

        // Per-pixel exact ray distance from 24-bit RGBA8 linear depth buffer
        float sceneRayDist = 1e5;
        if (uHasDepth > 0.5) {
          vec2 screenUv = gl_FragCoord.xy / max(uViewportSize, vec2(1.0));
          vec3 enc = texture2D(uDepthTex, clamp(screenUv, 0.001, 0.999)).rgb;
          float normZ = enc.r + enc.g / 255.0 + enc.b / 65025.0;
          if (normZ < 0.995) {
            float viewZ = normZ * uCamFar;
            sceneRayDist = viewZ * (fragDist / max(vViewZ, 1e-4));
          }
        }
        tEnd = min(tEnd, sceneRayDist);
        if (tEnd <= tStart + 0.001) discard;

        float invREnd = 1.0 / rEnd;
        float invBeamLen = 1.0 / uBeamLength;
        vec3 wpOrigin = (uModelMat * vec4(ro.x * invREnd, ro.y * invREnd, ro.z * invBeamLen, 1.0)).xyz;
        vec3 wpDir = (uModelMat * vec4(rd.x * invREnd, rd.y * invREnd, rd.z * invBeamLen, 0.0)).xyz;

        if (uClipRoom > 0.5) {
          vec3 bMin = vec3(-uRoomHalfW, 0.0, -uRoomHalfD);
          vec3 bMax = vec3( uRoomHalfW, uRoomH, uRoomHalfD);
          float aabbNear = tStart;
          float aabbFar = tEnd;
          if (abs(wpDir.x) > 1e-6) {
            float inv = 1.0 / wpDir.x;
            float t0 = (bMin.x - wpOrigin.x) * inv;
            float t1 = (bMax.x - wpOrigin.x) * inv;
            aabbNear = max(aabbNear, min(t0, t1));
            aabbFar  = min(aabbFar,  max(t0, t1));
          } else if (wpOrigin.x < bMin.x || wpOrigin.x > bMax.x) {
            discard;
          }
          if (abs(wpDir.y) > 1e-6) {
            float inv = 1.0 / wpDir.y;
            float t0 = (bMin.y - wpOrigin.y) * inv;
            float t1 = (bMax.y - wpOrigin.y) * inv;
            aabbNear = max(aabbNear, min(t0, t1));
            aabbFar  = min(aabbFar,  max(t0, t1));
          } else if (wpOrigin.y < bMin.y || wpOrigin.y > bMax.y) {
            discard;
          }
          if (abs(wpDir.z) > 1e-6) {
            float inv = 1.0 / wpDir.z;
            float t0 = (bMin.z - wpOrigin.z) * inv;
            float t1 = (bMax.z - wpOrigin.z) * inv;
            aabbNear = max(aabbNear, min(t0, t1));
            aabbFar  = min(aabbFar,  max(t0, t1));
          } else if (wpOrigin.z < bMin.z || wpOrigin.z > bMax.z) {
            discard;
          }
          tStart = aabbNear;
          tEnd = aabbFar;
          if (tEnd <= tStart + 0.001) discard;
        }

        int maxSteps = clamp(uSteps, 12, 40);
        float rayLen = tEnd - tStart;
        int steps = clamp(int(ceil(rayLen * 5.0)), 6, maxSteps);
        float dt = rayLen / float(steps);
        vec3 accum = vec3(0.0);

        float jitter = uJitter > 0.5 ? (0.25 + 0.5 * ign(gl_FragCoord.xy)) : 0.5;
        float tCur = tStart + jitter * dt;
        vec3 p = ro + rd * tCur;
        vec3 pStep = rd * dt;
        vec3 wp = wpOrigin + wpDir * tCur;
        vec3 wpStep = wpDir * dt;
        vec4 sp = uShadowsOn > 0.5 ? (uShadowMat * vec4(wp, 1.0)) : vec4(0.0);
        vec4 spStep = uShadowsOn > 0.5 ? (uShadowMat * vec4(wpStep, 0.0)) : vec4(0.0);

        for (int i = 0; i < 40; i++) {
          if (i >= steps) break;
          float zMask = smoothstep(0.01, 0.12, p.z) * (1.0 - smoothstep(uHitDist - 0.10, uHitDist + 0.05, p.z));
          if (zMask > 0.001) {
            float rAtZ = uR0 + p.z * uTanHalfAngle;
            float r2 = dot(p.xy, p.xy);
            if (r2 <= rAtZ * rAtZ) {
              float shadowVis = 1.0;
              if (uShadowsOn > 0.5 && sp.w > 0.12) {
                vec2 sUv = (sp.xy / sp.w) * 0.5 + 0.5;
                if (sUv.x > 0.004 && sUv.x < 0.996 && sUv.y > 0.004 && sUv.y < 0.996) {
                  vec3 sEnc = texture2D(uShadowAtlas, (uAtlasTile.xy + sUv) * uAtlasTile.z).rgb;
                  float sNorm = sEnc.r + sEnc.g / 255.0 + sEnc.b / 65025.0;
                  if (sNorm < 0.995) {
                    float blockerZ = sNorm * ${SHADOW_FAR.toFixed(1)};
                    shadowVis = 1.0 - smoothstep(blockerZ - 0.03, blockerZ + 0.06, sp.w);
                  }
                }
              }
              if (shadowVis > 0.001) {
                float radial = sqrt(r2) / rAtZ;
                vec2 localUv = (p.xy / (2.0 * rAtZ)) + 0.5;
                localUv.y = 1.0 - localUv.y;
                vec2 atlasUv = (uAtlasTile.xy + clamp(localUv, 0.002, 0.998)) * uAtlasTile.z;
                vec3 sampleCol = texture2D(uOpticalMap, atlasUv).rgb;
                float edgeSoft = 1.0 - smoothstep(0.86, 1.0, radial);
                float atten = 1.0 / (1.0 + 0.055 * p.z * p.z);
                float depthFade = smoothstep(0.0, 0.14, sceneRayDist - tCur);
                accum += sampleCol * atten * edgeSoft * zMask * depthFade * shadowVis * hazeWisp(wp) * dt;
              }
            }
          }
          tCur += dt;
          p += pStep;
          wp += wpStep;
          sp += spStep;
        }

        vec3 scattered = accum * uHaze * 1.15;
        vec3 finalCol = scattered / (1.0 + scattered * 0.45);
        float lum = max(finalCol.r, max(finalCol.g, finalCol.b));
        if (lum < 0.002) discard;
        gl_FragColor = vec4(finalCol, 1.0);
      }
    `,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthTest: false,
    depthWrite: false,
    side: THREE.FrontSide
  });
}

function buildMH660Instance(idx) {
  const G = sharedFixtureAssets.geometries;
  const M = sharedFixtureAssets.materials;

  const root = new THREE.Group();
  const baseMesh = new THREE.Mesh(G.base, M.housingMat);
  baseMesh.position.y = 0.0575;
  root.add(baseMesh);

  for (const side of [-1, 1]) {
    const handle = new THREE.Mesh(G.handle, M.trimMat);
    handle.rotation.z = side < 0 ? Math.PI / 2 : -Math.PI / 2;
    handle.position.set(side * 0.153, 0.058, 0);
    root.add(handle);
  }
  const dispGlow = new THREE.Mesh(G.dispGlow, M.dispGlowMat);
  dispGlow.position.set(0, 0.062, 0.171);
  root.add(dispGlow);

  const yokeGroup = new THREE.Group();
  yokeGroup.position.y = 0.115;
  root.add(yokeGroup);
  const yokeBase = new THREE.Mesh(G.yokeBase, M.housingMat);
  yokeBase.position.y = 0.022;
  yokeGroup.add(yokeBase);
  for (const side of [-1, 1]) {
    const arm = new THREE.Mesh(G.yokeArm, M.housingMat);
    arm.position.set(side * 0.185, 0.156, 0);
    yokeGroup.add(arm);
  }

  const headGroup = new THREE.Group();
  headGroup.position.set(0, 0.214, 0);
  yokeGroup.add(headGroup);

  const opticsGroup = new THREE.Group();
  opticsGroup.rotation.x = -Math.PI / 2;
  headGroup.add(opticsGroup);

  const headShell = new THREE.Mesh(G.headShell, M.housingMat);
  headShell.rotation.x = Math.PI / 2;
  headShell.position.z = -0.011;
  opticsGroup.add(headShell);

  const barrel = new THREE.Mesh(G.barrel, M.trimMat);
  barrel.rotation.x = Math.PI / 2;
  barrel.position.z = 0.142;
  opticsGroup.add(barrel);

  // Per-fixture unique lens color material (disposed on rebuildFixtures)
  const lensMat = new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide });
  const lensMesh = new THREE.Mesh(G.lens, lensMat);
  lensMesh.rotation.x = Math.PI / 2;
  lensMesh.position.z = 0.164;
  opticsGroup.add(lensMesh);

  // Shared Internal Double-Sided 3D Optics (hidden when X-Ray = 0% to save draw calls)
  const internalOpticsGroup = new THREE.Group();
  internalOpticsGroup.visible = state.env.xray > 0.01;
  opticsGroup.add(internalOpticsGroup);

  const reflector = new THREE.Mesh(G.reflector, M.reflectorMat);
  reflector.rotation.x = Math.PI / 2;
  reflector.position.z = -0.118;
  internalOpticsGroup.add(reflector);

  const internalBulb = new THREE.Mesh(G.bulb, M.bulbMat);
  internalBulb.position.z = -0.110;
  internalOpticsGroup.add(internalBulb);

  const internalColorWheel = new THREE.Group();
  internalColorWheel.position.set(0.032, 0, -0.048);
  const cwDisc = new THREE.Mesh(G.wheelDisc, M.darkMetalMat);
  cwDisc.rotation.x = Math.PI / 2;
  internalColorWheel.add(cwDisc);
  MH_COLORS.forEach((c, cIdx) => {
    const a = (cIdx / 12) * Math.PI * 2;
    const f = new THREE.Mesh(G.colorChip, M.colorWheelMats[cIdx]);
    f.rotation.x = Math.PI / 2;
    f.position.set(Math.cos(a) * 0.039, Math.sin(a) * 0.039, 0);
    internalColorWheel.add(f);
  });
  internalOpticsGroup.add(internalColorWheel);

  const internalGoboWheel = new THREE.Group();
  internalGoboWheel.position.set(-0.032, 0, 0.006);
  const gwDisc = new THREE.Mesh(G.wheelDisc, M.trimMat);
  gwDisc.rotation.x = Math.PI / 2;
  internalGoboWheel.add(gwDisc);
  for (let gi = 0; gi < 7; gi++) {
    const a = (gi / 7) * Math.PI * 2;
    const gd = new THREE.Mesh(G.goboDisc, M.goboWheelMats[gi]);
    gd.rotation.x = Math.PI / 2;
    gd.position.set(Math.cos(a) * 0.036, Math.sin(a) * 0.036, 0);
    internalGoboWheel.add(gd);
  }
  internalOpticsGroup.add(internalGoboWheel);

  const internalShutterL = new THREE.Mesh(G.blade, M.bladeMat);
  internalShutterL.position.set(-(FIXTURE_INTERNAL_OPTICS.shutterClosedX + FIXTURE_INTERNAL_OPTICS.shutterTravelX), 0, 0.046);
  const internalShutterR = new THREE.Mesh(G.blade, M.bladeMat);
  internalShutterR.position.set( (FIXTURE_INTERNAL_OPTICS.shutterClosedX + FIXTURE_INTERNAL_OPTICS.shutterTravelX), 0, 0.046);
  internalOpticsGroup.add(internalShutterL, internalShutterR);

  const internalFocusLens = new THREE.Mesh(G.focusLens, M.focusLensMat);
  internalFocusLens.rotation.x = Math.PI / 2;
  internalFocusLens.position.z = FIXTURE_INTERNAL_OPTICS.focusMinZ + FIXTURE_INTERNAL_OPTICS.focusTravelZ * 0.5;
  internalOpticsGroup.add(internalFocusLens);

  const internalPrism = new THREE.Mesh(G.prism, M.prismMat);
  internalPrism.rotation.x = Math.PI / 2;
  internalPrism.position.set(FIXTURE_INTERNAL_OPTICS.prismParkedX, 0, 0.115);
  internalOpticsGroup.add(internalPrism);

  // Per-fixture unique volumetric beam shader material (samples its tile in uOpticalAtlas)
  const tile = getAtlasTile(idx);
  const beamMat = createVolumetricBeamMaterial(tile);
  const beamMesh = new THREE.Mesh(G.beamCone, beamMat);
  beamMesh.position.set(0, 0, FIXTURE_LENS_Z);
  beamMesh.frustumCulled = false;
  beamMesh.layers.set(1);
  opticsGroup.add(beamMesh);

  // Per-fixture camera-angle objective lens glare sprite (Layer 2: skipped in half-res depth pre-pass)
  const glareMat = new THREE.SpriteMaterial({
    map: sharedFixtureAssets.textures.glareTex,
    color: 0xffffff,
    transparent: true,
    opacity: 0.0,
    blending: THREE.AdditiveBlending,
    depthTest: true,
    depthWrite: false
  });
  const glareSprite = new THREE.Sprite(glareMat);
  glareSprite.position.set(0, 0, FIXTURE_LENS_Z + 0.015);
  glareSprite.visible = false;
  glareSprite.layers.set(2);
  opticsGroup.add(glareSprite);

  // Optional axis/ray helper (Layer 2 overlay)
  const helperGroup = new THREE.Group();
  const axes = new THREE.AxesHelper(0.45);
  const lineMat = new THREE.LineBasicMaterial({ color: 0xff2222 });
  const helperLine = new THREE.Line(G.helperLine, lineMat);
  helperGroup.layers.set(2);
  axes.layers.set(2);
  helperLine.layers.set(2);
  helperGroup.add(axes, helperLine);
  helperGroup.visible = state.env.helpersOn;
  opticsGroup.add(helperGroup);

  return {
    root, yokeGroup, headGroup, opticsGroup,
    headShell, lensMesh, lensMat,
    internalOpticsGroup,
    internalColorWheel, internalGoboWheel, internalPrism,
    internalFocusLens, internalShutterL, internalShutterR, internalBulb,
    beamMesh, beamMat, glareSprite, glareMat, helperGroup,
    helperMats: [lineMat, axes.material],
    helperGeos: [axes.geometry]
  };
}

export function rebuildFixtures() {
  if (!stage.fixturesGroup || !sharedFixtureAssets) return;
  lastVolDepthKey = '';

  // Dispose ONLY per-fixture unique materials/geometries (shared assets stay pooled!)
  stage.fixtureMeshes.forEach(m => {
    if (m.lensMat && typeof m.lensMat.dispose === 'function') m.lensMat.dispose();
    if (m.beamMat && typeof m.beamMat.dispose === 'function') m.beamMat.dispose();
    if (m.glareMat && typeof m.glareMat.dispose === 'function') m.glareMat.dispose();
    if (Array.isArray(m.helperMats)) {
      m.helperMats.forEach(hm => { if (hm && typeof hm.dispose === 'function') hm.dispose(); });
    }
    if (Array.isArray(m.helperGeos)) {
      m.helperGeos.forEach(hg => { if (hg && typeof hg.dispose === 'function') hg.dispose(); });
    }
    stage.fixturesGroup.remove(m.root);
  });
  stage.fixtureMeshes = [];

  ensureFixtureStates(state.rig.count);
  const atlasResized = ensureAtlasForCount(state.rig.count);
  const shadowResized = ensureShadowAtlasForCount(state.rig.count);
  projectorUniforms.uOpticalAtlas.value = opticalAtlas.texture;
  projectorUniforms.uShadowAtlas.value = shadowAtlas.texture;
  projectorUniforms.uProjCount.value = state.rig.count;

  for (let i = 0; i < fixtures.length; i++) {
    const fx = fixtures[i];
    if (atlasResized) fx.lastOpticalKey = '';
    if (shadowResized) fx.lastShadowKey = '';
    fx.lastRayKey = '';
    fx.lastShadowKey = '';
    const mesh3d = buildMH660Instance(i);
    fx.mesh3d = mesh3d;
    stage.fixtureMeshes.push(mesh3d);
    stage.fixturesGroup.add(mesh3d.root);
  }

  // Keep primary aliases synced with fixture #0
  const m0 = stage.fixtureMeshes[0] || null;
  stage.fixtureRoot = m0 ? m0.root : null;
  stage.yokeGroup   = m0 ? m0.yokeGroup : null;
  stage.headGroup   = m0 ? m0.headGroup : null;
  stage.opticsGroup = m0 ? m0.opticsGroup : null;
  stage.lensMesh    = m0 ? m0.lensMesh : null;
  stage.beamMesh    = m0 ? m0.beamMesh : null;
  stage.beamMat     = m0 ? m0.beamMat : null;
  stage.helperGroup = m0 ? m0.helperGroup : null;

  applyFixtureMount();
}

export function initThreeJS() {
  const container = document.getElementById('stage-container');
  const canvas = document.getElementById('three-canvas');

  stage.scene = new THREE.Scene();
  stage.scene.background = new THREE.Color('#06070b');
  stage.scene.fog = new THREE.FogExp2('#06070b', 0.022);

  stage.camera = new THREE.PerspectiveCamera(state.env.cameraFov || DEFAULT_CAMERA_FOV, container.clientWidth / container.clientHeight, 0.05, 90);
  stage.camera.position.set(3.8, 3.2, 5.4);
  stage.camera.layers.enable(0);
  stage.camera.layers.enable(1);
  stage.camera.layers.enable(2);

  stage.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  const glCtx = typeof stage.renderer.getContext === 'function' ? stage.renderer.getContext() : null;
  if (glCtx && glCtx.MAX_FRAGMENT_UNIFORM_VECTORS) {
    gpuMaxFragUniformVecs = glCtx.getParameter(glCtx.MAX_FRAGMENT_UNIFORM_VECTORS) || 1024;
  }
  stage.renderer.setPixelRatio(getEffectivePixelRatio());
  stage.renderer.setSize(container.clientWidth, container.clientHeight);
  stage.renderer.toneMapping = THREE.ACESFilmicToneMapping;
  stage.renderer.toneMappingExposure = state.sim.exposure;

  stage.controls = new OrbitControls(stage.camera, canvas);
  stage.controls.enableDamping = true;
  stage.controls.dampingFactor = 0.07;
  stage.controls.target.set(0, 1.9, -2.5);
  stage.controls.maxPolarAngle = Math.PI / 2 - 0.02;
  stage.controls.minDistance = 0.45;
  stage.controls.maxDistance = 28;
  stage.controls.update();
  if (typeof stage.controls.addEventListener === 'function') {
    stage.controls.addEventListener('end', () => {
      if (stage.cameraMode !== 'spectator' && stage.cameraMode !== 'flyby') {
        captureOrbitCamera();
        scheduleSave();
      }
    });
  }
  registerBeforeSaveHook(captureActiveCameraState);

  initSpectatorControls(canvas);

  stage.ambientLight = new THREE.AmbientLight(0xb8c8e8, 0.24);
  stage.scene.add(stage.ambientLight);
  stage.keyLight = new THREE.DirectionalLight(0xffffff, 0.22);
  stage.keyLight.position.set(5, 9, 7);
  stage.scene.add(stage.keyLight);

  brickTex = createBrickTexture();
  targetTex = createTargetTexture();

  for (let i = 0; i < 7; i++) {
    const c = document.createElement('canvas'); c.width = 128; c.height = 128;
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    goboMiniTextures.push(tex);
  }
  updateInternalGoboWheelTextures();

  // Initialize GPU Optical Atlas, Half-Res Volumetric Pipeline & Shared MH-660 Asset Pool ONCE
  initGpuOptics(stage.renderer);
  initVolumetricPipeline(container.clientWidth, container.clientHeight);
  sharedFixtureAssets = createSharedFixtureAssets();

  stage.roomGroup = new THREE.Group(); stage.scene.add(stage.roomGroup);
  stage.trussGroup = new THREE.Group(); stage.scene.add(stage.trussGroup);
  stage.djGroup = new THREE.Group(); stage.scene.add(stage.djGroup);
  stage.humanGroup = new THREE.Group(); stage.scene.add(stage.humanGroup);
  stage.fixturesGroup = new THREE.Group(); stage.scene.add(stage.fixturesGroup);

  buildHazeParticles();
  rebuildFixtures();
  rebuildRoomAndProps();

  new ResizeObserver(() => {
    const w = container.clientWidth, h = container.clientHeight;
    if (w > 0 && h > 0) {
      stage.camera.aspect = w / h;
      stage.camera.updateProjectionMatrix();
      stage.renderer.setSize(w, h);
      resizeVolumetricBuffers(w, h);
    }
  }).observe(container);
}

function disposeGroupChildren(group) {
  while (group.children.length) {
    const obj = group.children[0];
    group.remove(obj);
    if (obj.geometry && typeof obj.geometry.dispose === 'function') {
      obj.geometry.dispose();
    }
    if (obj.material) {
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      mats.forEach(m => {
        if (m && typeof m.dispose === 'function') m.dispose();
      });
    }
  }
}

export function rebuildRoomAndProps() {
  const e = state.env;
  const W = e.width, D = e.depth, H = e.height;
  [stage.roomGroup, stage.trussGroup, stage.djGroup, stage.humanGroup].forEach(disposeGroupChildren);
  stage.stageSurfaces = [];
  stage.roomVersion++;
  lastVolDepthKey = '';

  const floorMat = enhanceMaterialWithProjectors(
    new THREE.MeshStandardMaterial({ color: 0x2e323d, roughness: e.floorRough, metalness: 0.15 })
  );
  const floorMesh = new THREE.Mesh(new THREE.PlaneGeometry(W, D), floorMat);
  floorMesh.rotation.x = -Math.PI / 2; floorMesh.name = 'stageSurface';
  stage.roomGroup.add(floorMesh);

  if (e.gridOn) {
    const grid = new THREE.GridHelper(Math.max(W, D), Math.round(Math.max(W, D)), 0x3b82f6, 0x262d3d);
    grid.position.y = 0.006; grid.material.transparent = true; grid.material.opacity = e.gridOpacity;
    grid.layers.set(2);
    stage.roomGroup.add(grid);
  }

  let wMat;
  if (e.wallMat === 'concrete') wMat = new THREE.MeshStandardMaterial({ color: 0x3a3f4c, roughness: 0.88 });
  else if (e.wallMat === 'screen') wMat = new THREE.MeshStandardMaterial({ color: 0xe2e6ee, roughness: 0.92 });
  else if (e.wallMat === 'acoustic') wMat = new THREE.MeshStandardMaterial({ color: 0x242833, roughness: 0.95 });
  else wMat = new THREE.MeshStandardMaterial({ map: brickTex, roughness: 0.9 });
  enhanceMaterialWithProjectors(wMat);

  if (e.wallBack) {
    const bw = new THREE.Mesh(new THREE.PlaneGeometry(W, H), wMat);
    bw.position.set(0, H / 2, -D / 2); bw.name = 'stageSurface';
    stage.roomGroup.add(bw);
  }
  if (e.wallSide) {
    const lw = new THREE.Mesh(new THREE.PlaneGeometry(D, H), wMat);
    lw.rotation.y = Math.PI / 2; lw.position.set(-W / 2, H / 2, 0); lw.name = 'stageSurface';
    const rw = new THREE.Mesh(new THREE.PlaneGeometry(D, H), wMat);
    rw.rotation.y = -Math.PI / 2; rw.position.set(W / 2, H / 2, 0); rw.name = 'stageSurface';
    stage.roomGroup.add(lw, rw);
  }
  if (e.ceiling) {
    const ceilMat = enhanceMaterialWithProjectors(new THREE.MeshStandardMaterial({ color: 0x2a2e38, roughness: 0.95 }));
    const cm = new THREE.Mesh(new THREE.PlaneGeometry(W, D), ceilMat);
    cm.rotation.x = Math.PI / 2; cm.position.y = H; cm.name = 'stageSurface';
    stage.roomGroup.add(cm);
  }
  if (e.propTarget && e.wallBack) {
    const tSize = Math.min(3.6, H * 0.72);
    const tMatTarget = enhanceMaterialWithProjectors(new THREE.MeshStandardMaterial({ map: targetTex, roughness: 0.9 }));
    const tm = new THREE.Mesh(new THREE.PlaneGeometry(tSize, tSize), tMatTarget);
    tm.position.set(0, Math.min(H / 2 + 0.3, 2.7), -D / 2 + 0.015); tm.name = 'stageSurface';
    stage.roomGroup.add(tm);
  }
  if (e.propTruss) {
    const tMat = enhanceMaterialWithProjectors(new THREE.MeshStandardMaterial({ color: 0x9aa4b8, metalness: 0.85, roughness: 0.25 }));
    const rigSpan = state.rig.count > 1
      ? Math.max(10, Math.min(W - 0.8, (state.rig.count - 1) * state.rig.spacing + 1.8))
      : 10;
    const tW = Math.min(W - 0.8, rigSpan), tH = Math.max(3.2, H - 0.5);
    for (const sx of [-tW / 2, tW / 2]) {
      for (const ox of [-0.11, 0.11]) for (const oz of [-0.11, 0.11]) {
        const post = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, tH, 6), tMat);
        post.position.set(sx + ox, tH / 2, oz); stage.trussGroup.add(post);
      }
    }
    for (const oy of [-0.11, 0.11]) for (const oz of [-0.11, 0.11]) {
      const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, tW + 0.3, 6), tMat);
      beam.rotation.z = Math.PI / 2; beam.position.set(0, tH + oy, oz); stage.trussGroup.add(beam);
    }
  }
  if (e.propDj) {
    const stMat = enhanceMaterialWithProjectors(new THREE.MeshStandardMaterial({ color: 0x262b36, roughness: 0.78 }));
    const spkMat = enhanceMaterialWithProjectors(new THREE.MeshStandardMaterial({ color: 0x1a1e26, roughness: 0.85 }));
    const dj = new THREE.Mesh(new THREE.BoxGeometry(2.4, 1.05, 0.9), stMat);
    dj.position.set(0, 0.525, -D / 2 + 1.3); stage.djGroup.add(dj);
    for (const sx of [-2.4, 2.4]) {
      const sub = new THREE.Mesh(new THREE.BoxGeometry(0.85, 1.1, 0.75), spkMat);
      sub.position.set(sx, 0.55, -D / 2 + 1.2);
      const top = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.95, 0.65), stMat);
      top.position.set(sx, 1.58, -D / 2 + 1.2);
      stage.djGroup.add(sub, top);
    }
  }
  if (e.propHuman) {
    const hMat = enhanceMaterialWithProjectors(new THREE.MeshStandardMaterial({ color: 0x4b5563, roughness: 0.75 }));
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.15, 0.85, 12), hMat); body.position.y = 1.12;
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.13, 12, 12), hMat); head.position.y = 1.67;
    const legL = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.05, 0.75, 8), hMat); legL.position.set(-0.09, 0.375, 0);
    const legR = legL.clone(); legR.position.x = 0.09;
    stage.humanGroup.add(body, head, legL, legR);
    stage.humanGroup.position.set(2.5, 0, -D / 2 + 2.4);
  }
  stage.roomSurfaces = stage.roomGroup.children.filter(o => o.name === 'stageSurface');
  stage.stageSurfaces = [
    ...stage.roomSurfaces,
    ...stage.djGroup.children,
    ...stage.humanGroup.children,
    ...stage.trussGroup.children
  ];
  stage.scene.updateMatrixWorld(true);
  clampSpectatorToRoom();
  applyFixtureMount();
}

export function applyFixtureMount() {
  const e = state.env;
  const rig = state.rig;
  const N = stage.fixtureMeshes.length;
  if (N === 0) return;

  const tH = Math.max(3.2, e.height - 0.5);
  const maxSpan = Math.max(2.0, e.width - 1.6);

  for (let i = 0; i < N; i++) {
    const root = stage.fixtureMeshes[i].root;
    let ox = 0, oy = 0, oz = 0;

    if (N > 1) {
      if (rig.layout === 'arc') {
        const effSpan = Math.min(maxSpan, (N - 1) * rig.spacing);
        const t = (i / (N - 1)) * 2 - 1; // -1..+1
        ox = t * (effSpan / 2);
        const arcDepth = Math.min(2.6, effSpan * 0.28);
        oz = (1 - Math.cos(t * Math.PI * 0.5)) * arcDepth;
      } else if (rig.layout === 'grid') {
        const cols = Math.ceil(N / 2);
        const row = i < cols ? 0 : 1;
        const colIdx = row === 0 ? i : i - cols;
        const rowCount = row === 0 ? cols : N - cols;
        const effSp = rowCount > 1 ? Math.min(rig.spacing, maxSpan / (rowCount - 1)) : 0;
        ox = (colIdx - (rowCount - 1) / 2) * effSp;
        if (e.mountMode === 'wall') {
          oy = (row === 0 ? -0.75 : 0.75);
        } else {
          oz = (row === 0 ? -0.85 : 0.85);
        }
      } else {
        // 'line'
        const effSp = Math.min(rig.spacing, maxSpan / (N - 1));
        ox = (i - (N - 1) / 2) * effSp;
      }
    }

    if (e.mountMode === 'floor') {
      root.position.set(e.fixX + ox, e.fixY + oy, e.fixZ + oz);
      root.rotation.set(0, 0, 0);
    } else if (e.mountMode === 'truss') {
      root.position.set(e.fixX + ox, tH - 0.135 + e.fixY * 0.25 + oy, e.fixZ + oz);
      root.rotation.set(0, 0, Math.PI);
    } else {
      root.position.set(e.fixX + ox, Math.min(e.height - 1, 2.2 + e.fixY * 0.4) + oy, -e.depth / 2 + 0.005 + oz);
      root.rotation.set(Math.PI / 2, 0, 0);
    }
    if (fixtures[i]) {
      fixtures[i].lastRayKey = '';
      fixtures[i].lastShadowKey = '';
    }
  }
  stage.roomVersion++;
}

function buildHazeParticles() {
  const count = 900, pos = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    pos[i*3] = (Math.random()-0.5)*16; pos[i*3+1] = Math.random()*7.5; pos[i*3+2] = (Math.random()-0.5)*16;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  stage.particleSystem = new THREE.Points(geo, new THREE.PointsMaterial({
    size: 0.24, map: createParticleTexture(), transparent: true, opacity: 0.42,
    blending: THREE.AdditiveBlending, depthWrite: false, color: 0xb8dcff
  }));
  stage.particleSystem.layers.set(2);
  stage.scene.add(stage.particleSystem);
}

export function applySimulationVisuals() {
  if (stage.renderer) {
    stage.renderer.toneMappingExposure = state.sim.exposure;
    const targetPr = getEffectivePixelRatio();
    if (typeof stage.renderer.getPixelRatio === 'function' && stage.renderer.getPixelRatio() !== targetPr) {
      stage.renderer.setPixelRatio(targetPr);
      stage.renderer.setSize(lastCssW, lastCssH, false);
    }
  }
  const steps = Math.round(state.sim.volumetricSteps);
  const jitter = state.sim.volumetricJitter ? 1.0 : 0.0;
  const shadowsOn = state.sim.shadowsOn ? 1.0 : 0.0;
  projectorUniforms.uShadowsOn.value = shadowsOn;
  stage.fixtureMeshes.forEach(m => {
    if (m.beamMat && m.beamMat.uniforms.uSteps) m.beamMat.uniforms.uSteps.value = steps;
    if (m.beamMat && m.beamMat.uniforms.uJitter) m.beamMat.uniforms.uJitter.value = jitter;
    if (m.beamMat && m.beamMat.uniforms.uShadowsOn) m.beamMat.uniforms.uShadowsOn.value = shadowsOn;
  });
  resizeVolumetricBuffers(lastCssW, lastCssH);
}

/**
 * Renders the 3D stage with exact 24-bit RGBA8 linear depth occlusion for volumetric beams:
 * - Full-res default (3 passes: main 0+2 -> depthTex 0 -> beams 1 direct to main)
 * - Optional 0.65x turbo mode (4 passes: main 0+2 -> depthTex 0 -> volRT 1 -> 5-tap tent composite)
 * - Early exit (1 pass) during blackout or haze = 0
 */
export function renderStage() {
  const renderer = stage.renderer;
  const scene = stage.scene;
  const cam = stage.camera;
  if (!renderer || !scene || !cam) return;

  // Pass 1: Main full-res MSAA canvas (Layer 0 opaque/stage + Layer 2 overlays/glare/particles)
  cam.layers.set(0);
  cam.layers.enable(2);
  renderer.setRenderTarget(null);
  renderer.autoClear = true;
  renderer.render(scene, cam);

  // Early exit when haze is off or no beam cones are visible (0 extra GPU passes!)
  let hasVisibleBeam = false;
  if (state.env.haze > 0.001) {
    for (let i = 0; i < stage.fixtureMeshes.length; i++) {
      if (stage.fixtureMeshes[i].beamMesh && stage.fixtureMeshes[i].beamMesh.visible) {
        hasVisibleBeam = true;
        break;
      }
    }
  }
  if (!hasVisibleBeam || !volDepthRT || !volDepthMat) {
    cam.layers.enable(0);
    cam.layers.enable(1);
    cam.layers.enable(2);
    return;
  }

  const useTurbo = Boolean(state.sim.volumetricHalfRes && volRT);
  const targetScale = useTurbo ? 0.65 : 1.0;
  const dpr = getEffectivePixelRatio();
  let fullW = Math.max(2, Math.floor(lastCssW * dpr));
  let fullH = Math.max(2, Math.floor(lastCssH * dpr));
  if (typeof renderer.getDrawingBufferSize === 'function') {
    renderer.getDrawingBufferSize(tmpDrawBufSize);
    if (tmpDrawBufSize.x >= 2 && tmpDrawBufSize.y >= 2) {
      fullW = Math.floor(tmpDrawBufSize.x);
      fullH = Math.floor(tmpDrawBufSize.y);
    }
  }
  const expW = Math.max(2, Math.floor(fullW * targetScale));
  const expH = Math.max(2, Math.floor(fullH * targetScale));
  if (volDepthRT.width !== expW || volDepthRT.height !== expH) {
    resizeVolumetricBuffers(lastCssW, lastCssH);
  }

  renderer.getClearColor(tmpClearColor);
  const prevAlpha = renderer.getClearAlpha();
  const prevTM = renderer.toneMapping;
  const prevBg = scene.background;

  // Prevent Three.js WebGLBackground.render() from forcing a color/depth clear on secondary passes
  scene.background = null;
  renderer.autoClear = false;

  // Pass 2: 24-bit RGBA8 linear depth pre-pass into volDepthRT (Layer 0 solid occluders only, dirty-flag cached)
  const ce = cam.matrixWorldInverse.elements;
  let volDepthKey = `${stage.roomVersion}|${volDepthRT.width}x${volDepthRT.height}|${Math.round(cam.fov * 10)}|${Math.round(cam.far * 10)}|${Math.round(ce[0] * 1000)},${Math.round(ce[1] * 1000)},${Math.round(ce[2] * 1000)},${Math.round(ce[4] * 1000)},${Math.round(ce[5] * 1000)},${Math.round(ce[6] * 1000)},${Math.round(ce[8] * 1000)},${Math.round(ce[9] * 1000)},${Math.round(ce[10] * 1000)},${Math.round(ce[12] * 1000)},${Math.round(ce[13] * 1000)},${Math.round(ce[14] * 1000)}`;
  for (let i = 0; i < fixtures.length; i++) {
    const fx = fixtures[i];
    volDepthKey += `|${Math.round(fx.panDeg * 10)},${Math.round(fx.tiltDeg * 10)}`;
  }
  if (volDepthKey !== lastVolDepthKey) {
    lastVolDepthKey = volDepthKey;
    renderer.toneMapping = THREE.NoToneMapping;
    volDepthMat.uniforms.uCamFar.value = cam.far;
    renderer.setRenderTarget(volDepthRT);
    renderer.setClearColor(0xffffff, 1);
    renderer.clear(true, true, false);
    scene.overrideMaterial = volDepthMat;
    cam.layers.set(0);
    renderer.render(scene, cam);
    scene.overrideMaterial = null;
    renderer.toneMapping = prevTM;
  }

  // Bind exact linear depth texture & viewport dimensions onto every visible beam shader
  const vpW = useTurbo ? volDepthRT.width : fullW;
  const vpH = useTurbo ? volDepthRT.height : fullH;
  for (let i = 0; i < stage.fixtureMeshes.length; i++) {
    const m = stage.fixtureMeshes[i];
    if (!m.beamMesh || !m.beamMesh.visible || !m.beamMat) continue;
    const u = m.beamMat.uniforms;
    u.uDepthTex.value = volDepthRT.texture;
    u.uViewportSize.value.set(vpW, vpH);
    u.uCamNear.value = cam.near;
    u.uCamFar.value = cam.far;
    u.uHasDepth.value = 1.0;
  }

  // Pass 3: Render Layer 1 volumetric cones with exact per-pixel depth occlusion
  cam.layers.set(1);
  if (!useTurbo) {
    // Full-res direct additive blend onto main canvas (zero upsample blur)
    renderer.setRenderTarget(null);
    renderer.render(scene, cam);
  } else {
    // 0.65x turbo volumetric buffer + 5-tap tent composite
    renderer.setRenderTarget(volRT);
    renderer.setClearColor(0x000000, 0);
    renderer.clear(true, false, false);
    renderer.render(scene, cam);

    renderer.setRenderTarget(null);
    volCompositeMat.uniforms.tVolumetric.value = volRT.texture;
    volCompositeMat.uniforms.uTexelSize.value.set(1.0 / volRT.width, 1.0 / volRT.height);
    renderer.render(volCompositeScene, volCompositeCam);
  }

  // Restore renderer state, scene background & camera layers
  scene.background = prevBg;
  renderer.autoClear = true;
  renderer.setClearColor(tmpClearColor, prevAlpha);
  cam.layers.enable(0);
  cam.layers.enable(1);
  cam.layers.enable(2);
}

function clampSpectatorToRoom() {
  const e = state.env;
  spectator.pos.y = Math.max(0.8, Math.min(1.68, e.height - 0.4));
  const halfW = e.wallSide ? Math.max(0.5, e.width / 2 - 0.45) : e.width;
  const halfD = e.wallBack ? Math.max(0.5, e.depth / 2 - 0.45) : e.depth;
  spectator.pos.x = Math.max(-halfW, Math.min(halfW, spectator.pos.x));
  spectator.pos.z = Math.max(-halfD, Math.min(halfD, spectator.pos.z));
}

function clampFlybyToBounds() {
  const e = state.env;
  const maxX = e.width + 12;
  const maxZ = e.depth + 12;
  const maxY = Math.max(16, e.height + 6);
  flyby.pos.x = Math.max(-maxX, Math.min(maxX, flyby.pos.x));
  flyby.pos.y = Math.max(0.25, Math.min(maxY, flyby.pos.y));
  flyby.pos.z = Math.max(-maxZ, Math.min(maxZ, flyby.pos.z));
}

function applySpectatorTransform() {
  if (!stage.camera) return;
  stage.camera.position.copy(spectator.pos);
  stage.camera.rotation.order = 'YXZ';
  stage.camera.rotation.set(spectator.pitch, spectator.yaw, 0);
}

function applyFlybyTransform() {
  if (!stage.camera) return;
  stage.camera.position.copy(flyby.pos);
  stage.camera.rotation.order = 'YXZ';
  stage.camera.rotation.set(flyby.pitch, flyby.yaw, 0);
}

function ensureCameraSavedObj() {
  if (!state.env.cameraSaved || typeof state.env.cameraSaved !== 'object') {
    state.env.cameraSaved = { orbit: null, spectator: null, flyby: null };
  }
  return state.env.cameraSaved;
}

function captureOrbitCamera() {
  if (!stage.camera || !stage.controls) return;
  const cs = ensureCameraSavedObj();
  cs.orbit = {
    pos: [stage.camera.position.x, stage.camera.position.y, stage.camera.position.z],
    target: [stage.controls.target.x, stage.controls.target.y, stage.controls.target.z]
  };
}

function captureSpectatorCamera() {
  const cs = ensureCameraSavedObj();
  cs.spectator = {
    pos: [spectator.pos.x, spectator.pos.y, spectator.pos.z],
    yaw: spectator.yaw,
    pitch: spectator.pitch
  };
}

function captureFlybyCamera() {
  const cs = ensureCameraSavedObj();
  cs.flyby = {
    pos: [flyby.pos.x, flyby.pos.y, flyby.pos.z],
    yaw: flyby.yaw,
    pitch: flyby.pitch
  };
}

export function captureActiveCameraState() {
  if (!stage.camera) return;
  if (stage.cameraMode === 'spectator') captureSpectatorCamera();
  else if (stage.cameraMode === 'flyby') captureFlybyCamera();
  else captureOrbitCamera();
}

export function setCameraFov(deg) {
  const clamped = Math.max(25, Math.min(110, Math.round(Number(deg) || 48)));
  state.env.cameraFov = clamped;
  if (stage.camera) {
    stage.camera.fov = clamped;
    stage.camera.updateProjectionMatrix();
  }
  const camFov = document.getElementById('cam-fov');
  if (camFov) camFov.value = String(clamped);
  const camFovVal = document.getElementById('cam-fov-val');
  if (camFovVal) camFovVal.textContent = `${clamped}°`;
  const envFov = document.getElementById('env-fov');
  if (envFov) envFov.value = String(clamped);
  const envFovVal = document.getElementById('env-fov-val');
  if (envFovVal) envFovVal.textContent = `${clamped}°`;
  return clamped;
}

export function updateFreeCamera(dt) {
  if (!stage.camera) return;
  const keys = spectator.keys;
  if (stage.cameraMode === 'spectator') {
    let moveF = 0, moveR = 0;
    if (keys.has('KeyW') || keys.has('ArrowUp')) moveF += 1;
    if (keys.has('KeyS') || keys.has('ArrowDown')) moveF -= 1;
    if (keys.has('KeyD') || keys.has('ArrowRight')) moveR += 1;
    if (keys.has('KeyA') || keys.has('ArrowLeft')) moveR -= 1;

    if (moveF !== 0 || moveR !== 0) {
      const len = Math.hypot(moveF, moveR);
      moveF /= len; moveR /= len;
      const speed = (keys.has('ShiftLeft') || keys.has('ShiftRight')) ? 5.4 : 3.2;
      const sinY = Math.sin(spectator.yaw);
      const cosY = Math.cos(spectator.yaw);
      spectator.pos.x += (-sinY * moveF + cosY * moveR) * speed * dt;
      spectator.pos.z += (-cosY * moveF - sinY * moveR) * speed * dt;
      clampSpectatorToRoom();
    }
    applySpectatorTransform();
    return;
  }

  if (stage.cameraMode === 'flyby') {
    let moveF = 0, moveR = 0, moveU = 0;
    if (keys.has('KeyW') || keys.has('ArrowUp')) moveF += 1;
    if (keys.has('KeyS') || keys.has('ArrowDown')) moveF -= 1;
    if (keys.has('KeyD') || keys.has('ArrowRight')) moveR += 1;
    if (keys.has('KeyA') || keys.has('ArrowLeft')) moveR -= 1;
    if (keys.has('KeyE') || keys.has('Space')) moveU += 1;
    if (keys.has('KeyQ') || keys.has('ShiftLeft') || keys.has('ShiftRight')) moveU -= 1;

    if (moveF !== 0 || moveR !== 0 || moveU !== 0) {
      const len = Math.hypot(moveF, moveR, moveU);
      moveF /= len; moveR /= len; moveU /= len;
      const speed = keys.has('KeyC') ? 7.5 : 4.0;
      const sinY = Math.sin(flyby.yaw);
      const cosY = Math.cos(flyby.yaw);
      const cosP = Math.cos(flyby.pitch);
      const sinP = Math.sin(flyby.pitch);

      const fx = -sinY * cosP;
      const fy = sinP;
      const fz = -cosY * cosP;
      const rx = cosY;
      const rz = -sinY;

      flyby.pos.x += (fx * moveF + rx * moveR) * speed * dt;
      flyby.pos.y += (fy * moveF + moveU) * speed * dt;
      flyby.pos.z += (fz * moveF + rz * moveR) * speed * dt;
      clampFlybyToBounds();
    }
    applyFlybyTransform();
  }
}

export const updateSpectatorCamera = updateFreeCamera;

export function requestFreeCamPointerLock() {
  if ((stage.cameraMode !== 'spectator' && stage.cameraMode !== 'flyby') || !freeCamCanvas) return;
  if (document.pointerLockElement === freeCamCanvas) return;
  if (typeof freeCamCanvas.requestPointerLock !== 'function') return;
  try {
    const res = freeCamCanvas.requestPointerLock();
    if (res && typeof res.catch === 'function') res.catch(() => {});
  } catch (e) {}
}

export function exitFreeCamPointerLock() {
  if (document.pointerLockElement && typeof document.exitPointerLock === 'function') {
    try { document.exitPointerLock(); } catch (e) {}
  }
}

function updateFreeCamHud() {
  const specHud = document.getElementById('spectator-hud');
  if (!specHud) return;
  const mode = stage.cameraMode;
  const showHud = mode === 'spectator' || mode === 'flyby';
  specHud.classList.toggle('hidden', !showHud);
  if (!showHud) return;

  if (mode === 'spectator') {
    specHud.textContent = pointerLocked
      ? '🔒 Néző POV (1.68 m) — Egér: körülnézés • WASD / Nyilak: séta • Shift: futás • Görgő: FOV • ESC: egér elengedése'
      : '👤 Néző POV (1.68 m) — Kattints a 3D térre az egér megragadásához • WASD / Nyilak: séta • Shift: futás • Görgő: FOV';
  } else {
    specHud.textContent = pointerLocked
      ? '🔒 Fly-By (3D) — Egér: irány • WASD / Nyilak: repülés • E / Space: fel • Q / Shift: le • C: gyorsítás • Görgő: FOV • ESC: egér elengedése'
      : '✈️ Fly-By (3D) — Kattints a 3D térre az egér megragadásához • WASD / Nyilak: repülés • E / Space: fel • Q / Shift: le • C: gyorsítás • Görgő: FOV';
  }
}

function isTypingOrModalOpen(target) {
  if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) return true;
  const gModal = document.getElementById('gobo-editor-modal');
  if (gModal && !gModal.classList.contains('hidden')) return true;
  const sModal = document.getElementById('sim-config-modal');
  if (sModal && !sModal.classList.contains('hidden')) return true;
  return false;
}

const FREE_CAM_KEYS = [
  'KeyW', 'KeyA', 'KeyS', 'KeyD',
  'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
  'KeyE', 'KeyQ', 'KeyC', 'Space',
  'ShiftLeft', 'ShiftRight'
];

function initSpectatorControls(canvas) {
  if (spectator.bound) return;
  spectator.bound = true;
  freeCamCanvas = canvas;

  document.addEventListener('pointerlockchange', () => {
    const nowLocked = document.pointerLockElement === canvas;
    if (pointerLocked && !nowLocked) {
      spectator.keys.clear();
      spectator.dragging = false;
      captureActiveCameraState();
      scheduleSave();
    }
    pointerLocked = nowLocked;
    updateFreeCamHud();
  });

  canvas.addEventListener('mousedown', e => {
    if ((stage.cameraMode !== 'spectator' && stage.cameraMode !== 'flyby') || e.button !== 0) return;
    if (!pointerLocked) {
      requestFreeCamPointerLock();
      spectator.dragging = true;
      spectator.lastX = e.clientX;
      spectator.lastY = e.clientY;
    }
  });

  window.addEventListener('mousemove', e => {
    if (stage.cameraMode !== 'spectator' && stage.cameraMode !== 'flyby') return;
    let dx = 0, dy = 0, sens = 0.0045;
    if (pointerLocked) {
      dx = Math.max(-120, Math.min(120, e.movementX || 0));
      dy = Math.max(-120, Math.min(120, e.movementY || 0));
      sens = 0.0026;
    } else if (spectator.dragging) {
      dx = e.clientX - spectator.lastX;
      dy = e.clientY - spectator.lastY;
      spectator.lastX = e.clientX;
      spectator.lastY = e.clientY;
    } else {
      return;
    }
    if (dx === 0 && dy === 0) return;
    if (stage.cameraMode === 'flyby') {
      flyby.yaw -= dx * sens;
      flyby.pitch = Math.max(-1.48, Math.min(1.48, flyby.pitch - dy * sens));
      applyFlybyTransform();
    } else {
      spectator.yaw -= dx * sens;
      spectator.pitch = Math.max(-1.31, Math.min(1.48, spectator.pitch - dy * sens));
      applySpectatorTransform();
    }
  });

  window.addEventListener('mouseup', () => {
    if (spectator.dragging) {
      spectator.dragging = false;
      captureActiveCameraState();
      scheduleSave();
    }
  });

  canvas.addEventListener('wheel', e => {
    if (stage.cameraMode !== 'spectator' && stage.cameraMode !== 'flyby') return;
    e.preventDefault();
    const step = Math.sign(e.deltaY) * 2;
    if (step !== 0) {
      setCameraFov(state.env.cameraFov + step);
      scheduleSave();
    }
  }, { passive: false });

  window.addEventListener('keydown', e => {
    if (stage.cameraMode !== 'spectator' && stage.cameraMode !== 'flyby') return;
    if (isTypingOrModalOpen(e.target)) return;
    if (FREE_CAM_KEYS.includes(e.code)) {
      if (stage.cameraMode === 'spectator' && ['KeyE', 'KeyQ', 'KeyC', 'Space'].includes(e.code)) return;
      spectator.keys.add(e.code);
      if (e.code.startsWith('Arrow') || e.code === 'Space') e.preventDefault();
    }
  });

  window.addEventListener('keyup', e => {
    const hadKey = spectator.keys.delete(e.code);
    if (hadKey && (stage.cameraMode === 'spectator' || stage.cameraMode === 'flyby')) {
      captureActiveCameraState();
      scheduleSave();
    }
  });

  window.addEventListener('blur', () => {
    spectator.keys.clear();
    spectator.dragging = false;
  });
}

export function setCameraPreset(mode, opts = {}) {
  const validModes = ['stage', 'closeup', 'target', 'pov', 'spectator', 'flyby', 'top'];
  const prevMode = stage.cameraMode;
  const nextMode = validModes.includes(mode) ? mode : 'stage';

  // Persist current camera state before switching modes (unless performing explicit reset or initial load restore)
  if (!opts.reset && !opts.restoreSaved && stage.camera) {
    captureActiveCameraState();
  }

  stage.cameraMode = nextMode;
  state.env.cameraMode = nextMode;

  document.querySelectorAll('[data-cam]').forEach(b => {
    b.classList.toggle('cyan-active', b.dataset.cam === nextMode);
  });
  if (nextMode !== 'spectator' && nextMode !== 'flyby') {
    exitFreeCamPointerLock();
  }
  updateFreeCamHud();

  const cs = ensureCameraSavedObj();

  if (nextMode === 'spectator') {
    spectator.keys.clear();
    spectator.dragging = false;
    stage.controls.enabled = false;
    if (!opts.reset && cs.spectator) {
      spectator.pos.set(cs.spectator.pos[0], cs.spectator.pos[1], cs.spectator.pos[2]);
      spectator.yaw = cs.spectator.yaw;
      spectator.pitch = cs.spectator.pitch;
      clampSpectatorToRoom();
    } else {
      const eyeY = Math.max(0.8, Math.min(1.68, state.env.height - 0.4));
      const standZ = Math.min(state.env.depth / 2 - 1.0, Math.max(2.6, state.env.fixZ + 3.2));
      spectator.pos.set(0, eyeY, standZ);
      clampSpectatorToRoom();
      const lookX = state.env.fixX;
      const lookY = Math.min(state.env.height * 0.48, 2.2);
      const lookZ = -state.env.depth * 0.25;
      const dx = lookX - spectator.pos.x;
      const dy = lookY - spectator.pos.y;
      const dz = lookZ - spectator.pos.z;
      spectator.yaw = Math.atan2(-dx, -dz);
      spectator.pitch = Math.max(-1.31, Math.min(1.48, Math.atan2(dy, Math.hypot(dx, dz))));
      captureSpectatorCamera();
    }
    applySpectatorTransform();
    return;
  }

  if (nextMode === 'flyby') {
    spectator.keys.clear();
    spectator.dragging = false;
    stage.controls.enabled = false;
    if (!opts.reset && cs.flyby) {
      flyby.pos.set(cs.flyby.pos[0], cs.flyby.pos[1], cs.flyby.pos[2]);
      flyby.yaw = cs.flyby.yaw;
      flyby.pitch = cs.flyby.pitch;
      clampFlybyToBounds();
    } else {
      // Smoothly initialize from current camera position & forward direction
      flyby.pos.copy(stage.camera.position);
      const lookTarget = stage.controls.target;
      const dx = lookTarget.x - flyby.pos.x;
      const dy = lookTarget.y - flyby.pos.y;
      const dz = lookTarget.z - flyby.pos.z;
      flyby.yaw = Math.atan2(-dx, -dz);
      flyby.pitch = Math.max(-1.48, Math.min(1.48, Math.atan2(dy, Math.hypot(dx, dz))));
      clampFlybyToBounds();
      captureFlybyCamera();
    }
    applyFlybyTransform();
    return;
  }

  spectator.keys.clear();
  spectator.dragging = false;
  stage.controls.enabled = true;
  stage.camera.rotation.order = 'XYZ';

  if (opts.restoreSaved && cs.orbit) {
    stage.camera.position.set(cs.orbit.pos[0], cs.orbit.pos[1], cs.orbit.pos[2]);
    stage.controls.target.set(cs.orbit.target[0], cs.orbit.target[1], cs.orbit.target[2]);
    stage.controls.update();
    return;
  }
  if (nextMode === 'stage' && !opts.reset && (prevMode === 'spectator' || prevMode === 'flyby') && cs.orbit) {
    stage.camera.position.set(cs.orbit.pos[0], cs.orbit.pos[1], cs.orbit.pos[2]);
    stage.controls.target.set(cs.orbit.target[0], cs.orbit.target[1], cs.orbit.target[2]);
    stage.controls.update();
    return;
  }

  const active = getActiveFixture();
  const activeMesh = (active && active.mesh3d) ? active.mesh3d : stage.fixtureMeshes[0];

  if (nextMode === 'stage') {
    const dist = state.rig.count >= 6 ? 7.6 : 5.4;
    stage.camera.position.set(state.rig.count >= 6 ? 5.0 : 3.8, state.rig.count >= 6 ? 4.0 : 3.2, dist);
    stage.controls.target.set(0, 1.9, -2.5);
  } else if (nextMode === 'closeup' && activeMesh) {
    const p = new THREE.Vector3();
    activeMesh.headGroup.getWorldPosition(p);
    const yOff = state.env.mountMode === 'truss' ? -0.15 : 0.25;
    stage.camera.position.set(p.x + 0.65, Math.max(0.2, p.y + yOff), p.z + 0.75);
    stage.controls.target.set(p.x, p.y, p.z);
  } else if (nextMode === 'target') {
    stage.camera.position.set(0, 2.6, 0.8);
    stage.controls.target.set(0, 2.6, -state.env.depth / 2);
  } else if (nextMode === 'pov' && activeMesh) {
    const p = new THREE.Vector3();
    activeMesh.lensMesh.getWorldPosition(p);
    const d = new THREE.Vector3(0, 0, 1).applyQuaternion(activeMesh.opticsGroup.getWorldQuaternion(new THREE.Quaternion())).normalize();
    stage.camera.position.copy(p).addScaledVector(d, -0.38).add(new THREE.Vector3(0, 0.18, 0));
    stage.controls.target.copy(p).addScaledVector(d, 6);
  } else if (nextMode === 'top') {
    stage.camera.position.set(0, 12.5, 0.2);
    stage.controls.target.set(0, 0, -1.5);
  }
  stage.controls.update();
  captureOrbitCamera();
}

export function restoreSavedCameraOnLoad() {
  setCameraPreset(state.env.cameraMode || DEFAULT_CAMERA_MODE, { restoreSaved: true });
}

export function resetCameraView() {
  state.env.cameraSaved = { orbit: null, spectator: null, flyby: null };
  setCameraFov(DEFAULT_CAMERA_FOV);
  state.env.helpersOn = false;
  stage.fixtureMeshes.forEach(m => {
    if (m.helperGroup) m.helperGroup.visible = false;
  });
  const tbHelp = document.getElementById('tb-helpers');
  if (tbHelp) tbHelp.classList.remove('cyan-active');
  setCameraPreset(DEFAULT_CAMERA_MODE, { reset: true });
}
