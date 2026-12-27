/* ============================================================================
   ENTRY POINT: EVENT BINDINGS, BOOTSTRAP & 60 FPS RENDER LOOP
   ============================================================================ */
import { state, getActiveFixture, getTargetFixtures, getActiveProtocol, getDmxByRole, setLampState, triggerReset, syncBlackoutButtonUI } from './state.js';
import { stage, initThreeJS, rebuildFixtures, rebuildRoomAndProps, applyFixtureMount, setCameraPreset, setCameraFov, resetCameraView, restoreSavedCameraOnLoad, requestFreeCamPointerLock, applySimulationVisuals, renderStage } from './stage3d.js';
import { initSevenSegmentSVG, ezndPress } from './eznd21.js';
import { buildConsoleUI, bindRangeWheelControls, renderFixtureSelectorBar, syncAllFadersFromState, syncXYPadVisual, setDMX, setDMXByRole } from './consoleUI.js';
import { bindGoboEditorEvents } from './goboEditor.js';
import { bindSimConfigEvents } from './simConfigUI.js';
import { applyEnvPreset, syncEnvUIToState, updateEnvFromUI, applyAtmosphereSettings, makeDraggable } from './environment.js';
import { updateSimulation } from './simulation.js';
import { loadSavedSettings, restoreSavedUiLayout, scheduleSave, saveAllSettingsNow } from './persistence.js';

function syncControlsFromState() {
  const bPow = document.getElementById('btn-power');
  if (bPow) {
    bPow.textContent = state.power ? 'TÁP: BE' : 'TÁP: KI';
    bPow.className = state.power
      ? 'px-2.5 py-1 rounded bg-emerald-900/50 hover:bg-emerald-800/60 border border-emerald-500/50 text-emerald-300 text-[11px] font-mono-tech font-semibold'
      : 'px-2.5 py-1 rounded bg-red-900/50 hover:bg-red-800/60 border border-red-500/50 text-red-300 text-[11px] font-mono-tech font-semibold';
  }
  syncBlackoutButtonUI();

  const gm = document.getElementById('gm-slider');
  if (gm) gm.value = state.grandMaster;
  const gmVal = document.getElementById('gm-val');
  if (gmVal) gmVal.textContent = Math.round((state.grandMaster / 255) * 100) + '%';

  const patch = document.getElementById('console-patch');
  if (patch) patch.value = state.consolePatch;

  ['floor', 'truss', 'wall'].forEach(m => {
    const el = document.getElementById(`mnt-${m}`);
    if (el) el.classList.toggle('active', m === state.env.mountMode);
  });
  [12, 18].forEach(d => {
    const el = document.getElementById(`btn-lens-${d}`);
    if (el) el.classList.toggle('active', d === state.lensAngle);
  });
  const hudLens = document.getElementById('hud-lens');
  if (hudLens) hudLens.textContent = state.lensAngle + '°';

  const tbHelp = document.getElementById('tb-helpers');
  if (tbHelp) tbHelp.classList.toggle('cyan-active', state.env.helpersOn);
  stage.fixtureMeshes.forEach(m => {
    if (m.helperGroup) m.helperGroup.visible = state.env.helpersOn;
  });

  ['opt', 'mot', 'flt'].forEach(t => {
    const v = document.getElementById(`int-view-${t}`);
    const tab = document.getElementById(`int-tab-${t}`);
    if (v) v.classList.toggle('hidden', t !== state.internalTab);
    if (tab) {
      tab.className = t === state.internalTab
        ? 'px-1.5 py-0.5 rounded text-[9px] font-semibold bg-[#ff7a18] text-black'
        : 'px-1.5 py-0.5 rounded text-[9px] font-semibold bg-[#252a36] text-gray-300';
    }
  });

  const bpm = document.getElementById('chase-bpm');
  if (bpm) bpm.value = state.chaseBpm;
  const bpmVal = document.getElementById('chase-bpm-val');
  if (bpmVal) bpmVal.textContent = state.chaseBpm;
  const fadeBtn = document.getElementById('btn-chase-fade');
  if (fadeBtn) {
    fadeBtn.textContent = state.chaseFade ? 'Fade' : 'Snap';
    fadeBtn.classList.toggle('cyan-active', state.chaseFade);
  }
}

export function isChromiumBrowser() {
  if (typeof navigator === 'undefined') return true;
  if (navigator.userAgentData && Array.isArray(navigator.userAgentData.brands)) {
    return navigator.userAgentData.brands.some(b => /Chrom|Edge|Opera|Brave/i.test(b.brand));
  }
  const ua = navigator.userAgent || '';
  return (/Chrome|Chromium|Edg\/|OPR\//i.test(ua)) && !/Firefox|FxiOS/i.test(ua);
}

function initBrowserCompatBanner() {
  const banner = document.getElementById('browser-compat-banner');
  const closeBtn = document.getElementById('btn-close-browser-banner');
  if (!banner) return;
  let dismissed = false;
  try { dismissed = sessionStorage.getItem('mh660_browser_warn_dismissed') === '1'; } catch (e) {}
  if (!isChromiumBrowser() && !dismissed) {
    banner.classList.remove('hidden');
  }
  if (closeBtn) {
    closeBtn.onclick = () => {
      banner.classList.add('hidden');
      try { sessionStorage.setItem('mh660_browser_warn_dismissed', '1'); } catch (e) {}
    };
  }
}

function bindEvents() {
  initBrowserCompatBanner();
  bindGoboEditorEvents();
  bindSimConfigEvents();
  bindRangeWheelControls();

  document.getElementById('btn-env-drawer').onclick = () => { document.getElementById('env-drawer').classList.toggle('closed'); scheduleSave(); };
  document.getElementById('btn-close-env').onclick = () => { document.getElementById('env-drawer').classList.add('closed'); scheduleSave(); };
  document.getElementById('btn-toggle-internal').onclick = () => { document.getElementById('internal-window').classList.toggle('hidden'); scheduleSave(); };
  document.getElementById('btn-toggle-eznd').onclick = () => { document.getElementById('eznd21-window').classList.toggle('hidden'); scheduleSave(); };
  document.getElementById('btn-min-internal').onclick = () => { document.getElementById('internal-body').classList.toggle('hidden'); scheduleSave(); };
  document.getElementById('btn-min-eznd').onclick = () => { document.getElementById('eznd21-body').classList.toggle('hidden'); scheduleSave(); };

  document.getElementById('btn-power').onclick = () => {
    state.power = !state.power;
    syncControlsFromState();
    if (state.power) triggerReset();
    scheduleSave();
  };

  document.querySelectorAll('[data-cam]').forEach(b => b.onclick = () => {
    setCameraPreset(b.dataset.cam);
    if (b.dataset.cam === 'spectator' || b.dataset.cam === 'flyby') {
      requestFreeCamPointerLock();
    }
    scheduleSave();
  });
  const onFovInput = e => {
    setCameraFov(Number(e.target.value));
    scheduleSave();
  };
  ['cam-fov', 'env-fov'].forEach(id => {
    const el = document.getElementById(id);
    if (!el) return;
    el.addEventListener('input', onFovInput);
    el.addEventListener('change', onFovInput);
  });
  const onResetView = () => {
    resetCameraView();
    scheduleSave();
  };
  ['btn-cam-reset', 'btn-env-view-reset'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.onclick = onResetView;
  });
  document.getElementById('tb-helpers').onclick = () => {
    state.env.helpersOn = !state.env.helpersOn;
    stage.fixtureMeshes.forEach(m => {
      if (m.helperGroup) m.helperGroup.visible = state.env.helpersOn;
    });
    document.getElementById('tb-helpers').classList.toggle('cyan-active', state.env.helpersOn);
    scheduleSave();
  };

  document.querySelectorAll('[data-preset]').forEach(b => b.onclick = () => applyEnvPreset(b.dataset.preset));
  document.querySelectorAll('#env-drawer input, #env-drawer select').forEach(el => {
    if (el.id === 'rig-count' || el.id === 'rig-spacing' || el.id === 'env-fov') return;
    el.addEventListener('input', updateEnvFromUI);
    el.addEventListener('change', updateEnvFromUI);
  });

  // Optional Multi-Fixture Rig Controls (1..16 lamps)
  const applyRigCount = newCount => {
    const clamped = Math.max(1, Math.min(16, Math.round(Number(newCount) || 1)));
    if (clamped === state.rig.count) {
      syncEnvUIToState();
      return;
    }
    state.rig.count = clamped;
    rebuildFixtures();
    rebuildRoomAndProps();
    applySimulationVisuals();
    syncEnvUIToState();
    renderFixtureSelectorBar();
    scheduleSave();
  };

  const rigCountEl = document.getElementById('rig-count');
  if (rigCountEl) {
    rigCountEl.addEventListener('input', e => applyRigCount(e.target.value));
    rigCountEl.addEventListener('change', e => applyRigCount(e.target.value));
  }
  document.querySelectorAll('[data-rigcount]').forEach(b => {
    b.onclick = () => applyRigCount(b.dataset.rigcount);
  });
  document.querySelectorAll('[data-riglayout]').forEach(b => {
    b.onclick = () => {
      state.rig.layout = b.dataset.riglayout;
      applyFixtureMount();
      syncEnvUIToState();
      scheduleSave();
    };
  });
  const rigSpEl = document.getElementById('rig-spacing');
  if (rigSpEl) {
    const onRigSp = e => {
      state.rig.spacing = Math.max(0.5, Math.min(3.5, Number(e.target.value) || 1.6));
      rebuildRoomAndProps();
      syncEnvUIToState();
      scheduleSave();
    };
    rigSpEl.addEventListener('input', onRigSp);
    rigSpEl.addEventListener('change', onRigSp);
  }
  document.querySelectorAll('[data-rigmode]').forEach(b => {
    b.onclick = () => {
      state.rig.controlMode = b.dataset.rigmode;
      syncEnvUIToState();
      renderFixtureSelectorBar();
      scheduleSave();
    };
  });
  document.querySelectorAll('[data-mnt]').forEach(b => b.onclick = () => {
    state.env.mountMode = b.dataset.mnt;
    ['floor','truss','wall'].forEach(m => document.getElementById(`mnt-${m}`).classList.toggle('active', m === b.dataset.mnt));
    applyFixtureMount();
    scheduleSave();
  });
  document.getElementById('btn-center-fix').onclick = () => {
    state.env.fixX = 0; state.env.fixY = 0; state.env.fixZ = 0.6;
    syncEnvUIToState(); applyFixtureMount(); scheduleSave();
  };
  document.querySelectorAll('[data-lens]').forEach(b => b.onclick = () => {
    state.lensAngle = Number(b.dataset.lens);
    [12, 18].forEach(d => document.getElementById(`btn-lens-${d}`).classList.toggle('active', d === state.lensAngle));
    document.getElementById('hud-lens').textContent = state.lensAngle + '°';
    scheduleSave();
  });

  // Internal window tabs & faults
  document.querySelectorAll('[data-inttab]').forEach(b => b.onclick = () => {
    state.internalTab = b.dataset.inttab;
    ['opt','mot','flt'].forEach(t => {
      document.getElementById(`int-view-${t}`).classList.toggle('hidden', t !== state.internalTab);
      document.getElementById(`int-tab-${t}`).className = t === state.internalTab
        ? 'px-1.5 py-0.5 rounded text-[9px] font-semibold bg-[#ff7a18] text-black'
        : 'px-1.5 py-0.5 rounded text-[9px] font-semibold bg-[#252a36] text-gray-300';
    });
    scheduleSave();
  });
  document.querySelectorAll('[data-fault]').forEach(b => b.onclick = () => {
    const fCode = b.dataset.fault;
    getTargetFixtures().forEach(fx => {
      fx.fault = fCode;
      if (fCode === 'HEAt') { fx.headTemp = 95; fx.lampCooldown = Math.max(0, Number(state.sim.lampCooldownSec) || 0); }
    });
    state.fault = fCode;
    if (fCode === 'HEAt') { state.headTemp = 95; state.lampCooldown = Math.max(0, Number(state.sim.lampCooldownSec) || 0); }
    state.menu.mode = 'RUN';
  });
  document.getElementById('btn-clear-faults').onclick = () => {
    getTargetFixtures().forEach(fx => {
      fx.fault = null; fx.headTemp = 48; fx.lampCooldown = 0;
    });
    state.fault = null; state.headTemp = 48; state.lampCooldown = 0;
    document.getElementById('lamp-status-box').classList.add('hidden');
    triggerReset();
  };
  document.getElementById('btn-quick-cool').onclick = () => {
    getTargetFixtures().forEach(fx => {
      fx.lampCooldown = 0; if (fx.fault === 'HEAt') fx.fault = null;
    });
    state.lampCooldown = 0; if (state.fault === 'HEAt') state.fault = null;
    document.getElementById('lamp-status-box').classList.add('hidden');
  };

  // EZND21 buttons
  document.querySelectorAll('[data-eznd]').forEach(b => b.onclick = () => ezndPress(b.dataset.eznd));

  // Console tabs & shortcuts
  document.querySelectorAll('[data-tab]').forEach(b => b.onclick = () => {
    const tab = b.dataset.tab;
    ['faders','palettes','cues'].forEach(t => {
      document.getElementById(`panel-${t}`).classList.toggle('hidden', t !== tab);
      document.getElementById(`tab-${t}`).classList.toggle('active', t === tab);
    });
    if (tab === 'palettes') syncXYPadVisual(true);
    scheduleSave();
  });
  document.getElementById('gm-slider').addEventListener('input', e => {
    state.grandMaster = Number(e.target.value);
    document.getElementById('gm-val').textContent = Math.round((state.grandMaster / 255) * 100) + '%';
    scheduleSave();
  });
  document.getElementById('console-patch').addEventListener('change', e => {
    state.consolePatch = Math.max(1, Math.min(496, Number(e.target.value) || 1)); e.target.value = state.consolePatch;
    scheduleSave();
  });
  document.getElementById('btn-sync-dmx').onclick = () => { state.consolePatch = state.fixtureAddress; document.getElementById('console-patch').value = state.consolePatch; scheduleSave(); };
  document.getElementById('btn-autofocus').onclick = () => {
    const proto = getActiveProtocol();
    const fIdx = proto.findIndex(p => p.role === 'focus');
    if (fIdx < 0) return;
    getTargetFixtures().forEach(fx => {
      fx.dmx[fIdx + 1] = fx.optimalFocusDmx;
    });
    const afx = getActiveFixture();
    if (afx) state.dmx[fIdx + 1] = afx.dmx[fIdx + 1];
    syncAllFadersFromState();
    scheduleSave();
  };
  document.getElementById('btn-lamp-toggle').onclick = () => { setLampState(!state.lampOn); scheduleSave(); };
  document.getElementById('btn-reset').onclick = triggerReset;
  document.getElementById('btn-locate').onclick = () => {
    state.blackout = false; state.chasePlaying = false; state.demoMode = 0;
    syncBlackoutButtonUI();
    const loc = [0, 128, 194, 0, 0, 0, 0, 0, 0, 0, 0, 16, 0, 0, state.optimalFocusDmx, 48, 255];
    for (let i = 1; i <= 16; i++) setDMX(i, loc[i]);
    scheduleSave();
  };
  document.getElementById('btn-blackout').onclick = () => {
    state.blackout = !state.blackout;
    syncBlackoutButtonUI();
    scheduleSave();
  };

  // Palettes shortcuts
  document.querySelectorAll('[data-pos]').forEach(b => b.onclick = () => {
    const [p, t] = b.dataset.pos.split(',').map(Number);
    setDMXByRole('pan', p); setDMXByRole('tilt', t);
  });
  document.getElementById('btn-half-color').onclick = () => setDMXByRole('color', 38);
  document.getElementById('btn-rainbow').onclick = () => setDMXByRole('color', 155);
  document.getElementById('btn-q-prism').onclick = () => {
    const on = getDmxByRole('prism') < 96;
    setDMXByRole('prism', on ? 120 : 0); setDMXByRole('prismRot', on ? 48 : 0);
    document.getElementById('btn-q-prism').textContent = on ? '3-oldalú Prizma: BE' : '3-oldalú Prizma: KI';
  };
  document.getElementById('btn-q-grot').onclick = () => {
    const on = getDmxByRole('goboRot') <= 127;
    setDMXByRole('goboRot', on ? 150 : 0);
    document.getElementById('btn-q-grot').textContent = on ? 'Gobo Forgás: BE' : 'Gobo Forgás: KI';
  };
  document.getElementById('btn-q-strobe').onclick = () => {
    const on = getDmxByRole('shutter') < 64;
    setDMXByRole('shutter', on ? 80 : 48);
    document.getElementById('btn-q-strobe').textContent = on ? 'Strobe: BE' : 'Strobe: KI';
  };
  document.getElementById('btn-q-gscroll').onclick = () => {
    const on = getDmxByRole('gobo') < 224;
    setDMXByRole('gobo', on ? 236 : 112);
    document.getElementById('btn-q-gscroll').textContent = on ? 'Gobo Scroll: BE' : 'Gobo Scroll: KI';
  };

  // Show / Chase
  document.getElementById('btn-chase-play').onclick = () => {
    state.chasePlaying = !state.chasePlaying; state.chaseTimer = 999;
    document.getElementById('btn-chase-play').textContent = state.chasePlaying ? '■ CHASE STOP' : '▶ CHASE INDÍTÁS';
  };
  document.getElementById('btn-rec-cue').onclick = () => {
    state.recMode = !state.recMode; state.clearMode = false;
    document.getElementById('btn-rec-cue').classList.toggle('bg-red-600', state.recMode);
    document.getElementById('btn-rec-cue').classList.toggle('text-white', state.recMode);
  };
  document.getElementById('btn-clr-cue').onclick = () => {
    state.clearMode = !state.clearMode; state.recMode = false;
    document.getElementById('btn-clr-cue').classList.toggle('bg-amber-600', state.clearMode);
    document.getElementById('btn-clr-cue').classList.toggle('text-black', state.clearMode);
  };
  document.querySelectorAll('[data-demo]').forEach(b => b.onclick = () => { state.demoMode = Number(b.dataset.demo); scheduleSave(); });
  document.getElementById('chase-bpm').addEventListener('input', e => {
    state.chaseBpm = Number(e.target.value);
    document.getElementById('chase-bpm-val').textContent = state.chaseBpm;
    scheduleSave();
  });
  document.getElementById('btn-chase-fade').onclick = () => {
    state.chaseFade = !state.chaseFade;
    document.getElementById('btn-chase-fade').textContent = state.chaseFade ? 'Fade' : 'Snap';
    document.getElementById('btn-chase-fade').classList.toggle('cyan-active', state.chaseFade);
    scheduleSave();
  };
}

let lastTime = 0, fpsFrames = 0, fpsTimer = 0, rafId = 0;
function animate(now) {
  if (document.hidden) {
    rafId = 0;
    return;
  }
  rafId = requestAnimationFrame(animate);
  const dt = Math.min(0.05, (now - lastTime) / 1000 || 0.016);
  lastTime = now;
  fpsFrames++; fpsTimer += dt;
  if (fpsTimer >= 0.5) {
    document.getElementById('hud-fps').textContent = Math.round(fpsFrames / fpsTimer);
    fpsFrames = 0; fpsTimer = 0;
  }
  updateSimulation(dt);
  renderStage();
}

document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
  } else if (!rafId && stage.renderer) {
    lastTime = performance.now();
    fpsFrames = 0;
    fpsTimer = 0;
    rafId = requestAnimationFrame(animate);
  }
});

window.addEventListener('beforeunload', () => saveAllSettingsNow());

window.addEventListener('load', () => {
  loadSavedSettings();
  initSevenSegmentSVG();
  initThreeJS();
  buildConsoleUI();
  renderFixtureSelectorBar();
  bindEvents();
  makeDraggable('eznd21-window', 'eznd21-header');
  makeDraggable('internal-window', 'internal-header');
  syncEnvUIToState();
  syncControlsFromState();
  setCameraFov(state.env.cameraFov);
  restoreSavedCameraOnLoad();
  applyAtmosphereSettings();
  applySimulationVisuals();
  restoreSavedUiLayout();
  lastTime = performance.now();
  animate(lastTime);
});
