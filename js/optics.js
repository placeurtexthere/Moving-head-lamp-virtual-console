/* ============================================================================
   GPU OPTICAL PIPELINE (WebGLRenderTarget Atlas + Separable Gaussian Blur)
   - Supports 1..16 fixtures at full 512x512 per tile in ONE shared sampler2D
   - Static gobos upload to GPU ONCE ever (goboTexCache)
   - Per-fixture dirty-flag skipping (0 GPU passes when optics are unchanged)
   - Lightweight 128x128 2D preview ONLY when #internal-window is open on 'opt'
   ============================================================================ */
import * as THREE from 'three';
import { MH_COLORS } from './config.js';
import { state } from './state.js';
import { getGoboForSlot, getCachedGoboCanvas, getGoboConfigVersion } from './gobos.js';

export const TILE_SIZE = 512;

export const opticalAtlas = {
  texture: null,
  grid: 1,
  invGrid: 1.0,
  tileSize: TILE_SIZE,
  rt: null
};

const goboTexCache = new Map();
let optScene = null;
let optCam = null;
let optQuad = null;
let passAMat = null;
let blurMat = null;
let opticalScratchRT = null;
let opticalBlurTempRT = null;
let lastPreviewKey = '';

const tmpColA = new THREE.Vector3();
const tmpColB = new THREE.Vector3();
const tmpGoboOffA = new THREE.Vector2();
const tmpGoboOffB = new THREE.Vector2();

// Precomputed curved gobo wheel arc geometry (7 slots around physical wheel disk)
const APERTURE_R = 224.0 / 256.0;
const GOBO_SLOT_ANGLE = (Math.PI * 2) / 7;
const GOBO_WHEEL_R = (2.15 * APERTURE_R) / (2 * Math.sin(GOBO_SLOT_ANGLE / 2));
const FACET_STEP_RAD = (Math.PI * 2) / 3;

function computeGoboArcOffsets(gFrac, outA, outB) {
  const thetaA = -gFrac * GOBO_SLOT_ANGLE;
  const thetaB = (1.0 - gFrac) * GOBO_SLOT_ANGLE;
  outA.set(GOBO_WHEEL_R * Math.sin(thetaA), GOBO_WHEEL_R * (1.0 - Math.cos(thetaA)));
  outB.set(GOBO_WHEEL_R * Math.sin(thetaB), GOBO_WHEEL_R * (1.0 - Math.cos(thetaB)));
}

// Offscreen 2D canvas strictly for the optional "Fénykimenet" preview inside #internal-window
const previewSize = 128;
const pGoboCanvas = document.createElement('canvas');
pGoboCanvas.width = previewSize; pGoboCanvas.height = previewSize;
const pGoboCtx = pGoboCanvas.getContext('2d');
const pWorkCanvas = document.createElement('canvas');
pWorkCanvas.width = previewSize; pWorkCanvas.height = previewSize;
const pWorkCtx = pWorkCanvas.getContext('2d');

function createOpticalRT(width, height) {
  const rt = new THREE.WebGLRenderTarget(width, height, {
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    wrapS: THREE.ClampToEdgeWrapping,
    wrapT: THREE.ClampToEdgeWrapping,
    depthBuffer: false,
    stencilBuffer: false,
    generateMipmaps: false
  });
  rt.texture.colorSpace = THREE.NoColorSpace;
  rt.texture.generateMipmaps = false;
  return rt;
}

function getGoboTexture(goboId) {
  if (goboTexCache.has(goboId)) return goboTexCache.get(goboId);
  const canvas = getCachedGoboCanvas(goboId);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.NoColorSpace;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.generateMipmaps = false;
  goboTexCache.set(goboId, tex);
  return tex;
}

function hexToSrgbVec3(hex, floorFrac, outVec) {
  const h = (hex || '#ffffff').replace('#', '');
  const num = parseInt(h.length === 3 ? h.replace(/(.)/g, '$1$1') : h, 16) || 0xffffff;
  let r = ((num >> 16) & 255) / 255;
  let g = ((num >> 8) & 255) / 255;
  let b = (num & 255) / 255;
  if (floorFrac > 0) {
    r = floorFrac + r * (1 - floorFrac);
    g = floorFrac + g * (1 - floorFrac);
    b = floorFrac + b * (1 - floorFrac);
  }
  outVec.set(r, g, b);
  return outVec;
}

function liftColorHex(hex, floorFrac) {
  hexToSrgbVec3(hex, floorFrac, tmpColA);
  return `rgb(${Math.round(tmpColA.x * 255)},${Math.round(tmpColA.y * 255)},${Math.round(tmpColA.z * 255)})`;
}

function buildPassAMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: {
      uGoboTexA:    { value: null },
      uGoboTexB:    { value: null },
      uGoboFrac:    { value: 0.0 },
      uGoboCS:      { value: new THREE.Vector2(1, 0) },
      uGoboOffA:    { value: new THREE.Vector2(0, 0) },
      uGoboOffB:    { value: new THREE.Vector2(0, 0) },
      uColorA:      { value: new THREE.Vector3(1, 1, 1) },
      uColorB:      { value: new THREE.Vector3(1, 1, 1) },
      uColorFrac:   { value: 0.0 },
      uPrismPos:    { value: 0.0 },
      uConeScale:   { value: 1.0 },
      uPrismCS0:    { value: new THREE.Vector2(1, 0) },
      uPrismCS1:    { value: new THREE.Vector2(-0.5, 0.8660254) },
      uPrismCS2:    { value: new THREE.Vector2(-0.5, -0.8660254) },
      uPrismOffset: { value: 106.0 / 256.0 },
      uShutterOpen: { value: 1.0 },
      uBrightness:  { value: 1.0 },
      uApplyFinal:  { value: 1.0 }
    },
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = vec4(position.xy, 0.0, 1.0);
      }
    `,
    fragmentShader: `
      uniform sampler2D uGoboTexA;
      uniform sampler2D uGoboTexB;
      uniform float uGoboFrac;
      uniform vec2 uGoboCS;
      uniform vec2 uGoboOffA;
      uniform vec2 uGoboOffB;
      uniform vec3 uColorA;
      uniform vec3 uColorB;
      uniform float uColorFrac;
      uniform float uPrismPos;
      uniform float uConeScale;
      uniform vec2 uPrismCS0;
      uniform vec2 uPrismCS1;
      uniform vec2 uPrismCS2;
      uniform float uPrismOffset;
      uniform float uShutterOpen;
      uniform float uBrightness;
      uniform float uApplyFinal;
      varying vec2 vUv;

      vec2 rotCW(vec2 v, float ca, float sa) {
        return vec2(v.x * ca - v.y * sa, v.x * sa + v.y * ca);
      }

      vec3 evalGoboColor(vec2 uv) {
        const float R = 224.0 / 256.0;
        vec2 c = (uv - 0.5) * 2.0;
        if (dot(c, c) > R * R) return vec3(0.0);

        float ca = uGoboCS.x;
        float sa = uGoboCS.y;
        vec3 goboCol = vec3(0.0);

        if (uGoboFrac < 0.001) {
          vec2 rc = rotCW(c, ca, sa);
          vec2 suv = rc * 0.5 + 0.5;
          if (suv.x >= 0.0 && suv.x <= 1.0 && suv.y >= 0.0 && suv.y <= 1.0) {
            goboCol = texture2D(uGoboTexA, suv).rgb;
          }
        } else if (uGoboFrac > 0.999) {
          vec2 rc = rotCW(c, ca, sa);
          vec2 suv = rc * 0.5 + 0.5;
          if (suv.x >= 0.0 && suv.x <= 1.0 && suv.y >= 0.0 && suv.y <= 1.0) {
            goboCol = texture2D(uGoboTexB, suv).rgb;
          }
        } else {
          vec2 cA = rotCW(c - uGoboOffA, ca, sa);
          vec2 suvA = cA * 0.5 + 0.5;
          if (suvA.x >= 0.0 && suvA.x <= 1.0 && suvA.y >= 0.0 && suvA.y <= 1.0) {
            goboCol += texture2D(uGoboTexA, suvA).rgb;
          }
          vec2 cB = rotCW(c - uGoboOffB, ca, sa);
          vec2 suvB = cB * 0.5 + 0.5;
          if (suvB.x >= 0.0 && suvB.x <= 1.0 && suvB.y >= 0.0 && suvB.y <= 1.0) {
            goboCol += texture2D(uGoboTexB, suvB).rgb;
          }
          goboCol = min(goboCol, vec3(1.0));
        }

        // Color Wheel (seamless dividing chord with thin dark spoke bar)
        vec3 wheelCol;
        if (uColorFrac > 0.002 && uColorFrac < 0.998) {
          float divX = 1.0 - uColorFrac;
          if (abs(uv.x - divX) < (2.5 / 512.0)) {
            wheelCol = vec3(8.0 / 255.0);
          } else {
            wheelCol = (uv.x < divX) ? uColorA : uColorB;
          }
        } else {
          wheelCol = (uColorFrac >= 0.998) ? uColorB : uColorA;
        }
        return goboCol * wheelCol;
      }

      vec3 sampleFacet(vec2 cs) {
        const float scaleFac = 512.0 / 244.0;
        vec2 fc = vec2(cs.x, -cs.y) * (uPrismOffset * 0.5);
        vec2 d = vUv - (0.5 + fc);
        vec2 fUv = rotCW(d, cs.x, cs.y) * scaleFac + 0.5;
        if (fUv.x >= 0.0 && fUv.x <= 1.0 && fUv.y >= 0.0 && fUv.y <= 1.0) {
          return evalGoboColor(fUv);
        }
        return vec3(0.0);
      }

      vec3 sampleFacetMasked(vec2 cs, vec2 cPrism, float rp, float rim) {
        const float scaleFac = 512.0 / 244.0;
        vec2 fc = vec2(cs.x, -cs.y) * (uPrismOffset * 0.5);
        vec2 d = vUv - (0.5 + fc);
        vec2 fUv = rotCW(d, cs.x, cs.y) * scaleFac + 0.5;
        if (fUv.x >= 0.0 && fUv.x <= 1.0 && fUv.y >= 0.0 && fUv.y <= 1.0) {
          float dF = length((fUv - 0.5) * 2.0 - cPrism);
          float prismMask = 1.0 - smoothstep(rp - rim, rp, dF);
          if (prismMask > 0.001) {
            return evalGoboColor(fUv) * prismMask;
          }
        }
        return vec3(0.0);
      }

      void main() {
        vec3 col = vec3(0.0);
        if (uPrismPos <= 0.001) {
          col = evalGoboColor(vUv);
        } else if (uPrismPos >= 0.999) {
          col = sampleFacet(uPrismCS0) + sampleFacet(uPrismCS1) + sampleFacet(uPrismCS2);
          col = min(col, vec3(1.0));
        } else {
          const float R = 224.0 / 256.0;
          const float R_P = R + 0.08;
          const float RIM = 0.065;
          vec2 cPrism = vec2((1.0 - uPrismPos) * 1.92, 0.0);

          vec2 uvStraight = (vUv - 0.5) * uConeScale + 0.5;
          if (uvStraight.x >= 0.0 && uvStraight.x <= 1.0 && uvStraight.y >= 0.0 && uvStraight.y <= 1.0) {
            float dS = length((uvStraight - 0.5) * 2.0 - cPrism);
            float straightMask = smoothstep(R_P, R_P + RIM, dS);
            if (straightMask > 0.001) {
              col += evalGoboColor(uvStraight) * straightMask;
            }
          }

          col += sampleFacetMasked(uPrismCS0, cPrism, R_P, RIM);
          col += sampleFacetMasked(uPrismCS1, cPrism, R_P, RIM);
          col += sampleFacetMasked(uPrismCS2, cPrism, R_P, RIM);
          col = min(col, vec3(1.0));
        }

        if (uApplyFinal > 0.5) {
          const float R_OUT = 244.0 / 256.0;
          vec2 oc = (vUv - 0.5) * 2.0;
          if (dot(oc, oc) > R_OUT * R_OUT) col = vec3(0.0);
          if (uShutterOpen < 0.99 && abs(vUv.y - 0.5) > 0.5 * uShutterOpen) col = vec3(0.0);
          col *= clamp(uBrightness, 0.0, 1.0);
        }

        gl_FragColor = vec4(col, 1.0);
      }
    `,
    depthTest: false,
    depthWrite: false
  });
}

function buildBlurMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: {
      uInputTex:    { value: null },
      uDir:         { value: new THREE.Vector2(0, 0) },
      uApplyFinal:  { value: 0.0 },
      uShutterOpen: { value: 1.0 },
      uBrightness:  { value: 1.0 }
    },
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = vec4(position.xy, 0.0, 1.0);
      }
    `,
    fragmentShader: `
      uniform sampler2D uInputTex;
      uniform vec2 uDir;
      uniform float uApplyFinal;
      uniform float uShutterOpen;
      uniform float uBrightness;
      varying vec2 vUv;

      void main() {
        vec3 col = texture2D(uInputTex, vUv).rgb * 0.227027;
        col += texture2D(uInputTex, clamp(vUv + uDir * 0.45, 0.001, 0.999)).rgb * 0.1945946;
        col += texture2D(uInputTex, clamp(vUv - uDir * 0.45, 0.001, 0.999)).rgb * 0.1945946;
        col += texture2D(uInputTex, clamp(vUv + uDir * 0.90, 0.001, 0.999)).rgb * 0.1216216;
        col += texture2D(uInputTex, clamp(vUv - uDir * 0.90, 0.001, 0.999)).rgb * 0.1216216;
        col += texture2D(uInputTex, clamp(vUv + uDir * 1.35, 0.001, 0.999)).rgb * 0.054054;
        col += texture2D(uInputTex, clamp(vUv - uDir * 1.35, 0.001, 0.999)).rgb * 0.054054;
        col += texture2D(uInputTex, clamp(vUv + uDir * 1.80, 0.001, 0.999)).rgb * 0.016216;
        col += texture2D(uInputTex, clamp(vUv - uDir * 1.80, 0.001, 0.999)).rgb * 0.016216;

        if (uApplyFinal > 0.5) {
          const float R_OUT = 244.0 / 256.0;
          vec2 oc = (vUv - 0.5) * 2.0;
          if (dot(oc, oc) > R_OUT * R_OUT) col = vec3(0.0);
          if (uShutterOpen < 0.99 && abs(vUv.y - 0.5) > 0.5 * uShutterOpen) col = vec3(0.0);
          col *= clamp(uBrightness, 0.0, 1.0);
        }
        gl_FragColor = vec4(col, 1.0);
      }
    `,
    depthTest: false,
    depthWrite: false
  });
}

export function initGpuOptics(renderer) {
  if (!optScene) {
    optScene = new THREE.Scene();
    optCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    passAMat = buildPassAMaterial();
    blurMat = buildBlurMaterial();
    optQuad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), passAMat);
    optScene.add(optQuad);

    opticalScratchRT = createOpticalRT(TILE_SIZE, TILE_SIZE);
    opticalBlurTempRT = createOpticalRT(TILE_SIZE, TILE_SIZE);
  }
  ensureAtlasForCount(state.rig.count);
  return renderer;
}

export function ensureAtlasForCount(count) {
  const newGrid = count <= 1 ? 1 : (count <= 4 ? 2 : 4);
  if (opticalAtlas.rt && opticalAtlas.grid === newGrid) return false;

  if (opticalAtlas.rt && typeof opticalAtlas.rt.dispose === 'function') {
    opticalAtlas.rt.dispose();
  }
  const atlasDim = newGrid * TILE_SIZE;
  const rt = createOpticalRT(atlasDim, atlasDim);
  opticalAtlas.rt = rt;
  opticalAtlas.texture = rt.texture;
  opticalAtlas.grid = newGrid;
  opticalAtlas.invGrid = 1.0 / newGrid;
  return true;
}

export function getAtlasTile(idx) {
  const g = opticalAtlas.grid || 1;
  return {
    col: idx % g,
    row: Math.floor(idx / g),
    invGrid: opticalAtlas.invGrid || 1.0
  };
}

function isOutputPreviewVisible() {
  const win = document.getElementById('internal-window');
  const body = document.getElementById('internal-body');
  if (!win || !body) return false;
  return !win.classList.contains('hidden') && !body.classList.contains('hidden') && state.internalTab === 'opt';
}

function syncPreviewCanvas2D(fx, key, blurPx, shutterOpenAmt, brightness) {
  if (!isOutputPreviewVisible() || key === lastPreviewKey) return;
  const prevCanvas = document.getElementById('output-preview-canvas');
  if (!prevCanvas) return;
  lastPreviewKey = key;

  const S = previewSize, C = S / 2, R = 224 * (S / 512);
  pGoboCtx.fillStyle = '#000';
  pGoboCtx.fillRect(0, 0, S, S);
  pGoboCtx.save();
  pGoboCtx.beginPath(); pGoboCtx.arc(C, C, R, 0, Math.PI * 2); pGoboCtx.clip();

  const gPos = ((fx.goboWheelPos % 7) + 7) % 7;
  const gIdxA = Math.floor(gPos) % 7;
  const gIdxB = (gIdxA + 1) % 7;
  const gFrac = gPos - Math.floor(gPos);
  const gObjA = getGoboForSlot(gIdxA);
  const gObjB = getGoboForSlot(gIdxB);
  const gCanvA = getCachedGoboCanvas(gObjA.id);
  const gCanvB = getCachedGoboCanvas(gObjB.id);

  if (gFrac < 0.001) {
    pGoboCtx.save(); pGoboCtx.translate(C, C); pGoboCtx.rotate(fx.goboAngle);
    pGoboCtx.drawImage(gCanvA, -C, -C, S, S); pGoboCtx.restore();
  } else if (gFrac > 0.999) {
    pGoboCtx.save(); pGoboCtx.translate(C, C); pGoboCtx.rotate(fx.goboAngle);
    pGoboCtx.drawImage(gCanvB, -C, -C, S, S); pGoboCtx.restore();
  } else {
    computeGoboArcOffsets(gFrac, tmpGoboOffA, tmpGoboOffB);
    pGoboCtx.save(); pGoboCtx.translate(C + tmpGoboOffA.x * C, C + tmpGoboOffA.y * C); pGoboCtx.rotate(fx.goboAngle);
    pGoboCtx.drawImage(gCanvA, -C, -C, S, S); pGoboCtx.restore();
    pGoboCtx.save(); pGoboCtx.translate(C + tmpGoboOffB.x * C, C + tmpGoboOffB.y * C); pGoboCtx.rotate(fx.goboAngle);
    pGoboCtx.drawImage(gCanvB, -C, -C, S, S); pGoboCtx.restore();
  }
  pGoboCtx.restore();

  const cPos = ((fx.colorWheelPos % 12) + 12) % 12;
  const cIdxA = Math.floor(cPos) % 12;
  const cIdxB = (cIdxA + 1) % 12;
  const cFrac = cPos - Math.floor(cPos);
  const colA = MH_COLORS[cIdxA], colB = MH_COLORS[cIdxB];
  const dichroW = (gObjA.type === 'dichroic' ? (1 - gFrac) : 0) + (gObjB.type === 'dichroic' ? gFrac : 0);
  const fillA = (dichroW > 0.001 && cIdxA !== 0) ? liftColorHex(colA.hex, 0.28 * dichroW) : colA.hex;
  const fillB = (dichroW > 0.001 && cIdxB !== 0) ? liftColorHex(colB.hex, 0.28 * dichroW) : colB.hex;

  pWorkCtx.globalCompositeOperation = 'source-over';
  pWorkCtx.fillStyle = '#000'; pWorkCtx.fillRect(0, 0, S, S);
  pWorkCtx.drawImage(pGoboCanvas, 0, 0);
  pWorkCtx.globalCompositeOperation = 'multiply';
  if (cFrac > 0.002 && cFrac < 0.998) {
    const divX = S * (1 - cFrac);
    pWorkCtx.fillStyle = fillA; pWorkCtx.fillRect(0, 0, divX, S);
    pWorkCtx.fillStyle = fillB; pWorkCtx.fillRect(divX, 0, S - divX, S);
    pWorkCtx.globalCompositeOperation = 'source-over';
    pWorkCtx.fillStyle = '#080808';
    pWorkCtx.fillRect(divX - 0.75, 0, 1.5, S);
  } else {
    pWorkCtx.fillStyle = cFrac >= 0.998 ? fillB : fillA;
    pWorkCtx.fillRect(0, 0, S, S);
  }
  pWorkCtx.globalCompositeOperation = 'source-over';

  const pCtx = prevCanvas.getContext('2d');
  const PW = prevCanvas.width, PH = prevCanvas.height;
  pCtx.fillStyle = '#000'; pCtx.fillRect(0, 0, PW, PH);
  pCtx.save();
  pCtx.filter = blurPx > 0.5 ? `blur(${(blurPx * (PW / 512)).toFixed(1)}px)` : 'none';
  const prismPos = fx.prismPos;
  if (prismPos <= 0.001) {
    pCtx.drawImage(pWorkCanvas, 0, 0, PW, PH);
  } else if (prismPos >= 0.999) {
    pCtx.globalCompositeOperation = 'lighter';
    const off = state.sim.prismRadius * (PW / 512);
    const fsz = 244 * (PW / 512);
    for (let i = 0; i < 3; i++) {
      const a = fx.prismAngle + i * FACET_STEP_RAD;
      pCtx.save();
      pCtx.translate(PW / 2 + Math.cos(a) * off, PH / 2 + Math.sin(a) * off);
      pCtx.rotate(a);
      pCtx.drawImage(pWorkCanvas, -fsz / 2, -fsz / 2, fsz, fsz);
      pCtx.restore();
    }
    pCtx.globalCompositeOperation = 'source-over';
  } else {
    const coneScale = state.sim.prismSpread;
    const sW = PW / coneScale;
    const sH = PH / coneScale;
    const pDiskCx = (1 - prismPos) * 0.96;
    const pDiskR = (APERTURE_R + 0.08) * 0.5;

    // Straight-through stationary beam eclipsed by sliding circular prism bezel
    pCtx.save();
    pCtx.beginPath();
    pCtx.rect(0, 0, PW, PH);
    pCtx.arc(PW / 2 + pDiskCx * sW, PH / 2, pDiskR * sW, 0, Math.PI * 2);
    pCtx.clip('evenodd');
    pCtx.drawImage(pWorkCanvas, (PW - sW) / 2, (PH - sH) / 2, sW, sH);
    pCtx.restore();

    // 3 refracted facets clipped to the sliding prism disk
    pCtx.globalCompositeOperation = 'lighter';
    const off = state.sim.prismRadius * (PW / 512);
    const fsz = 244 * (PW / 512);
    for (let i = 0; i < 3; i++) {
      const a = fx.prismAngle + i * FACET_STEP_RAD;
      pCtx.save();
      pCtx.translate(PW / 2 + Math.cos(a) * off, PH / 2 + Math.sin(a) * off);
      pCtx.rotate(a);
      pCtx.beginPath();
      pCtx.arc(pDiskCx * fsz, 0, pDiskR * fsz, 0, Math.PI * 2);
      pCtx.clip();
      pCtx.drawImage(pWorkCanvas, -fsz / 2, -fsz / 2, fsz, fsz);
      pCtx.restore();
    }
    pCtx.globalCompositeOperation = 'source-over';
  }
  pCtx.filter = 'none';
  pCtx.restore();

  if (shutterOpenAmt < 0.99) {
    const bh = (PH / 2) * (1 - shutterOpenAmt);
    pCtx.fillStyle = '#000';
    pCtx.fillRect(0, 0, PW, bh);
    pCtx.fillRect(0, PH - bh, PW, bh);
  }
  if (brightness < 0.999) {
    pCtx.fillStyle = `rgba(0,0,0,${(1 - Math.max(0, brightness)).toFixed(3)})`;
    pCtx.fillRect(0, 0, PW, PH);
  }
}

export function renderFixtureOpticalTile(renderer, fx, blurPx, shutterOpenAmt, brightness, isInspected = false) {
  if (!renderer || !opticalAtlas.rt || !passAMat) return false;

  const pPos = fx.prismPos;
  const pVisible = pPos > 0.001;
  const pTrans = pVisible && pPos < 0.999;

  const key = [
    opticalAtlas.grid,
    getGoboConfigVersion(),
    Math.round((((fx.goboWheelPos % 7) + 7) % 7) * 1000),
    Math.round(fx.goboAngle * 500),
    Math.round((((fx.colorWheelPos % 12) + 12) % 12) * 1000),
    Math.round(pPos * 500),
    pVisible ? Math.round(fx.prismAngle * 500) : 0,
    pVisible ? Math.round(state.sim.prismRadius) : 0,
    pTrans ? Math.round(state.sim.prismSpread * 100) : 0,
    Math.round(blurPx * 10),
    Math.round(shutterOpenAmt * 500),
    Math.round(brightness * 500)
  ].join('|');

  if (key === fx.lastOpticalKey) {
    if (isInspected) syncPreviewCanvas2D(fx, key, blurPx, shutterOpenAmt, brightness);
    return false;
  }
  fx.lastOpticalKey = key;

  const gPos = ((fx.goboWheelPos % 7) + 7) % 7;
  const gIdxA = Math.floor(gPos) % 7;
  const gIdxB = (gIdxA + 1) % 7;
  const gFrac = gPos - Math.floor(gPos);
  const gObjA = getGoboForSlot(gIdxA);
  const gObjB = getGoboForSlot(gIdxB);

  const cPos = ((fx.colorWheelPos % 12) + 12) % 12;
  const cIdxA = Math.floor(cPos) % 12;
  const cIdxB = (cIdxA + 1) % 12;
  const cFrac = cPos - Math.floor(cPos);
  const colA = MH_COLORS[cIdxA];
  const colB = MH_COLORS[cIdxB];
  const dichroW = (gObjA.type === 'dichroic' ? (1 - gFrac) : 0) + (gObjB.type === 'dichroic' ? gFrac : 0);

  hexToSrgbVec3(colA.hex, cIdxA !== 0 ? 0.28 * dichroW : 0.0, tmpColA);
  hexToSrgbVec3(colB.hex, cIdxB !== 0 ? 0.28 * dichroW : 0.0, tmpColB);

  computeGoboArcOffsets(gFrac, tmpGoboOffA, tmpGoboOffB);

  passAMat.uniforms.uGoboTexA.value = getGoboTexture(gObjA.id);
  passAMat.uniforms.uGoboTexB.value = getGoboTexture(gObjB.id);
  passAMat.uniforms.uGoboFrac.value = gFrac;
  passAMat.uniforms.uGoboCS.value.set(Math.cos(fx.goboAngle), Math.sin(fx.goboAngle));
  passAMat.uniforms.uGoboOffA.value.copy(tmpGoboOffA);
  passAMat.uniforms.uGoboOffB.value.copy(tmpGoboOffB);
  passAMat.uniforms.uColorA.value.copy(tmpColA);
  passAMat.uniforms.uColorB.value.copy(tmpColB);
  passAMat.uniforms.uColorFrac.value = cFrac;
  passAMat.uniforms.uPrismPos.value = pPos;
  passAMat.uniforms.uConeScale.value = pVisible ? state.sim.prismSpread : 1.0;
  if (pVisible) {
    const a0 = fx.prismAngle;
    const a1 = a0 + FACET_STEP_RAD;
    const a2 = a1 + FACET_STEP_RAD;
    passAMat.uniforms.uPrismCS0.value.set(Math.cos(a0), Math.sin(a0));
    passAMat.uniforms.uPrismCS1.value.set(Math.cos(a1), Math.sin(a1));
    passAMat.uniforms.uPrismCS2.value.set(Math.cos(a2), Math.sin(a2));
  }
  passAMat.uniforms.uPrismOffset.value = state.sim.prismRadius / 256.0;
  passAMat.uniforms.uShutterOpen.value = shutterOpenAmt;
  passAMat.uniforms.uBrightness.value = brightness;

  const tile = getAtlasTile(fx.id);
  const atlasRT = opticalAtlas.rt;
  const vx = tile.col * TILE_SIZE;
  const vy = tile.row * TILE_SIZE;

  const prevRT = typeof renderer.getRenderTarget === 'function' ? renderer.getRenderTarget() : null;
  const prevTM = renderer.toneMapping;
  const prevAC = renderer.autoClear;
  renderer.toneMapping = THREE.NoToneMapping;
  renderer.autoClear = false;

  if (blurPx > 0.35) {
    // 3-pass separable GPU Gaussian blur -> tile
    passAMat.uniforms.uApplyFinal.value = 0.0;
    optQuad.material = passAMat;
    renderer.setRenderTarget(opticalScratchRT);
    renderer.render(optScene, optCam);

    optQuad.material = blurMat;
    blurMat.uniforms.uInputTex.value = opticalScratchRT.texture;
    blurMat.uniforms.uDir.value.set(blurPx / TILE_SIZE, 0.0);
    blurMat.uniforms.uApplyFinal.value = 0.0;
    renderer.setRenderTarget(opticalBlurTempRT);
    renderer.render(optScene, optCam);

    blurMat.uniforms.uInputTex.value = opticalBlurTempRT.texture;
    blurMat.uniforms.uDir.value.set(0.0, blurPx / TILE_SIZE);
    blurMat.uniforms.uApplyFinal.value = 1.0;
    blurMat.uniforms.uShutterOpen.value = shutterOpenAmt;
    blurMat.uniforms.uBrightness.value = brightness;

    atlasRT.viewport.set(vx, vy, TILE_SIZE, TILE_SIZE);
    atlasRT.scissor.set(vx, vy, TILE_SIZE, TILE_SIZE);
    atlasRT.scissorTest = true;
    renderer.setRenderTarget(atlasRT);
    renderer.render(optScene, optCam);
    atlasRT.scissorTest = false;
  } else {
    // Sharp 1-pass directly into fixture's atlas tile
    passAMat.uniforms.uApplyFinal.value = 1.0;
    optQuad.material = passAMat;
    atlasRT.viewport.set(vx, vy, TILE_SIZE, TILE_SIZE);
    atlasRT.scissor.set(vx, vy, TILE_SIZE, TILE_SIZE);
    atlasRT.scissorTest = true;
    renderer.setRenderTarget(atlasRT);
    renderer.render(optScene, optCam);
    atlasRT.scissorTest = false;
  }

  renderer.setRenderTarget(prevRT);
  renderer.toneMapping = prevTM;
  renderer.autoClear = prevAC;

  if (isInspected) syncPreviewCanvas2D(fx, key, blurPx, shutterOpenAmt, brightness);
  return true;
}
