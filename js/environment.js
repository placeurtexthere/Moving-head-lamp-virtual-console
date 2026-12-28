/* ============================================================================
   ENVIRONMENT SETTINGS, ATMOSPHERE, X-RAY & DRAGGABLE FLOATING WINDOWS
   ============================================================================ */
import * as THREE from 'three';
import { state } from './state.js';
import { stage, rebuildRoomAndProps, setCameraFov } from './stage3d.js';
import { scheduleSave } from './persistence.js';

export function applyEnvPreset(name) {
  const e = state.env; e.preset = name;
  if (name === 'club') Object.assign(e, { width:12, depth:12, height:5.5, wallBack:true, wallSide:true, ceiling:true, wallMat:'concrete', floorRough:0.72, gridOn:true, gridOpacity:0.25, propTruss:true, propDj:true, propHuman:true, propTarget:true, ambient:0.14, haze:0.60, particlesOn:true });
  else if (name === 'concert') Object.assign(e, { width:18, depth:16, height:9.0, wallBack:true, wallSide:true, ceiling:true, wallMat:'acoustic', floorRough:0.65, gridOn:true, gridOpacity:0.20, propTruss:true, propDj:true, propHuman:true, propTarget:false, ambient:0.12, haze:0.78, particlesOn:true });
  else if (name === 'lab') Object.assign(e, { width:10, depth:10, height:4.5, wallBack:true, wallSide:true, ceiling:true, wallMat:'screen', floorRough:0.85, gridOn:true, gridOpacity:0.55, propTruss:false, propDj:false, propHuman:false, propTarget:true, ambient:0.22, haze:0.25, particlesOn:false });
  else if (name === 'studio') Object.assign(e, { width:14, depth:14, height:7.0, wallBack:true, wallSide:false, ceiling:false, wallMat:'acoustic', floorRough:0.80, gridOn:false, gridOpacity:0.20, propTruss:false, propDj:false, propHuman:false, propTarget:true, ambient:0.10, haze:0.50, particlesOn:false });
  else if (name === 'open') Object.assign(e, { width:24, depth:24, height:10.0, wallBack:false, wallSide:false, ceiling:false, wallMat:'concrete', floorRough:0.85, gridOn:true, gridOpacity:0.30, propTruss:true, propDj:false, propHuman:true, propTarget:false, ambient:0.15, haze:0.70, particlesOn:true });
  syncEnvUIToState();
  rebuildRoomAndProps();
  applyAtmosphereSettings();
  scheduleSave();
}

export function syncEnvUIToState() {
  const e = state.env;
  ['club','concert','lab','studio','open'].forEach(p => document.getElementById(`pre-${p}`).classList.toggle('active', e.preset === p));
  document.getElementById('env-w').value = e.width; document.getElementById('env-w-val').textContent = e.width.toFixed(1)+'m';
  document.getElementById('env-d').value = e.depth; document.getElementById('env-d-val').textContent = e.depth.toFixed(1)+'m';
  document.getElementById('env-h').value = e.height; document.getElementById('env-h-val').textContent = e.height.toFixed(1)+'m';
  document.getElementById('env-wall-back').checked = e.wallBack; document.getElementById('env-wall-side').checked = e.wallSide; document.getElementById('env-ceiling').checked = e.ceiling;
  document.getElementById('env-wall-mat').value = e.wallMat;
  document.getElementById('env-floor-rough').value = e.floorRough; document.getElementById('env-floor-rough-val').textContent = Math.round(e.floorRough*100)+'%';
  document.getElementById('env-grid').checked = e.gridOn; document.getElementById('env-grid-op').value = e.gridOpacity;
  document.getElementById('prop-truss').checked = e.propTruss; document.getElementById('prop-dj').checked = e.propDj; document.getElementById('prop-human').checked = e.propHuman; document.getElementById('prop-target').checked = e.propTarget;
  document.getElementById('env-ambient').value = Math.round(e.ambient*100); document.getElementById('env-ambient-val').textContent = Math.round(e.ambient*100)+'%';
  document.getElementById('env-amb-col').value = e.ambColor;
  document.getElementById('env-haze').value = Math.round(e.haze*100); document.getElementById('env-haze-val').textContent = Math.round(e.haze*100)+'%';
  document.getElementById('env-particles').checked = e.particlesOn; document.getElementById('env-part-int').value = Math.round(e.particlesInt*100);
  document.getElementById('env-beam-gain').value = Math.round(e.beamGain*100); document.getElementById('env-beam-gain-val').textContent = Math.round(e.beamGain*100)+'%';
  document.getElementById('env-proj-gain').value = Math.round(e.projGain*100); document.getElementById('env-proj-gain-val').textContent = Math.round(e.projGain*100)+'%';
  document.getElementById('fix-x').value = e.fixX; document.getElementById('fix-x-val').textContent = e.fixX.toFixed(1)+'m';
  document.getElementById('fix-y').value = e.fixY; document.getElementById('fix-y-val').textContent = e.fixY.toFixed(1)+'m';
  document.getElementById('fix-z').value = e.fixZ; document.getElementById('fix-z-val').textContent = e.fixZ.toFixed(1)+'m';
  document.getElementById('env-xray').value = e.xray; document.getElementById('env-xray-val').textContent = e.xray+'%';

  const camFov = document.getElementById('cam-fov');
  if (camFov) camFov.value = String(e.cameraFov);
  const camFovVal = document.getElementById('cam-fov-val');
  if (camFovVal) camFovVal.textContent = `${e.cameraFov}°`;
  const envFov = document.getElementById('env-fov');
  if (envFov) envFov.value = String(e.cameraFov);
  const envFovVal = document.getElementById('env-fov-val');
  if (envFovVal) envFovVal.textContent = `${e.cameraFov}°`;

  // Sync optional multi-fixture rig controls
  const rigCount = document.getElementById('rig-count');
  if (rigCount) rigCount.value = state.rig.count;
  const rigCountVal = document.getElementById('rig-count-val');
  if (rigCountVal) rigCountVal.textContent = `${state.rig.count} db`;
  const rigSp = document.getElementById('rig-spacing');
  if (rigSp) rigSp.value = state.rig.spacing;
  const rigSpVal = document.getElementById('rig-spacing-val');
  if (rigSpVal) rigSpVal.textContent = state.rig.spacing.toFixed(1) + 'm';
  const hdrRig = document.getElementById('hdr-rig');
  if (hdrRig) hdrRig.textContent = `${state.rig.count}× MH-660`;

  document.querySelectorAll('[data-rigcount]').forEach(b => b.classList.toggle('active', Number(b.dataset.rigcount) === state.rig.count));
  document.querySelectorAll('[data-riglayout]').forEach(b => b.classList.toggle('active', b.dataset.riglayout === state.rig.layout));
  document.querySelectorAll('[data-rigmode]').forEach(b => b.classList.toggle('active', b.dataset.rigmode === state.rig.controlMode));
}

export function updateEnvFromUI() {
  const e = state.env;
  e.width = Number(document.getElementById('env-w').value); e.depth = Number(document.getElementById('env-d').value); e.height = Number(document.getElementById('env-h').value);
  e.wallBack = document.getElementById('env-wall-back').checked; e.wallSide = document.getElementById('env-wall-side').checked; e.ceiling = document.getElementById('env-ceiling').checked;
  e.wallMat = document.getElementById('env-wall-mat').value; e.floorRough = Number(document.getElementById('env-floor-rough').value);
  e.gridOn = document.getElementById('env-grid').checked; e.gridOpacity = Number(document.getElementById('env-grid-op').value);
  e.propTruss = document.getElementById('prop-truss').checked; e.propDj = document.getElementById('prop-dj').checked; e.propHuman = document.getElementById('prop-human').checked; e.propTarget = document.getElementById('prop-target').checked;
  e.ambient = Number(document.getElementById('env-ambient').value)/100; e.ambColor = document.getElementById('env-amb-col').value;
  e.haze = Number(document.getElementById('env-haze').value)/100;
  e.particlesOn = document.getElementById('env-particles').checked; e.particlesInt = Number(document.getElementById('env-part-int').value)/100;
  e.beamGain = Number(document.getElementById('env-beam-gain').value)/100; e.projGain = Number(document.getElementById('env-proj-gain').value)/100;
  e.fixX = Number(document.getElementById('fix-x').value); e.fixY = Number(document.getElementById('fix-y').value); e.fixZ = Number(document.getElementById('fix-z').value);
  e.xray = Number(document.getElementById('env-xray').value);
  const envFov = document.getElementById('env-fov');
  if (envFov) setCameraFov(Number(envFov.value));
  syncEnvUIToState();
  rebuildRoomAndProps();
  applyAtmosphereSettings();
  scheduleSave();
}

export function applyAtmosphereSettings() {
  const e = state.env;
  stage.ambientLight.intensity = e.ambient * 1.6;
  stage.ambientLight.color.set(e.ambColor);
  stage.keyLight.intensity = e.ambient * 1.2;

  // Dynamic room atmospheric haze (FogExp2 density + subtle misty tint scaled by haze)
  if (stage.scene && stage.scene.fog) {
    stage.scene.fog.density = 0.004 + e.haze * 0.048;
    const baseBg = new THREE.Color('#06070b');
    const hazeTint = new THREE.Color(e.ambColor).multiplyScalar(0.18);
    stage.scene.fog.color.copy(baseBg).lerp(hazeTint, e.haze * 0.85);
    if (stage.scene.background && typeof stage.scene.background.copy === 'function') {
      stage.scene.background.copy(stage.scene.fog.color);
    }
  }

  // Haze particles scale clearly with both particle intensity and haze density
  stage.particleSystem.visible = e.particlesOn && e.haze > 0.01;
  stage.particleSystem.material.opacity = Math.min(0.85, e.particlesInt * (0.35 + e.haze * 0.65));
  stage.particleSystem.material.size = 0.18 + e.haze * 0.14;

  const xr = e.xray / 100;
  const showInternal = xr > 0.01;
  if (stage.sharedHousingMat) {
    stage.sharedHousingMat.transparent = showInternal;
    stage.sharedHousingMat.opacity = 1 - xr;
    stage.sharedHousingMat.depthWrite = !showInternal;
  }
  stage.fixtureMeshes.forEach(m => {
    if (m.internalOpticsGroup) m.internalOpticsGroup.visible = showInternal;
  });
}

export function makeDraggable(winId, hdrId) {
  const win = document.getElementById(winId), hdr = document.getElementById(hdrId);
  let drag = false, ox = 0, oy = 0;
  hdr.addEventListener('mousedown', e => {
    if (e.target.tagName === 'BUTTON') return;
    drag = true; ox = e.clientX - win.offsetLeft; oy = e.clientY - win.offsetTop;
  });
  window.addEventListener('mousemove', e => {
    if (!drag) return;
    win.style.right = 'auto';
    win.style.left = Math.max(6, Math.min(window.innerWidth - win.offsetWidth - 6, e.clientX - ox)) + 'px';
    win.style.top = Math.max(6, Math.min(window.innerHeight - 100, e.clientY - oy)) + 'px';
  });
  window.addEventListener('mouseup', () => {
    if (drag) { drag = false; scheduleSave(); }
  });
}
