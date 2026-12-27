/* ============================================================================
   DMX CONSOLE UI, VISUAL GOBO THUMBNAILS, FIXED TOOLTIPS, CUES & TELEMETRY
   ============================================================================ */
import { MH_COLORS, cues } from './config.js';
import { state, fixtures, getActiveFixture, getTargetFixtures, syncStateFromActiveFixture, getActiveProtocol, getDmxByRole } from './state.js';
import { getGoboForSlot, getSlotDmxCenter, drawGoboPatternById } from './gobos.js';
import { scheduleSave } from './persistence.js';

export function decodeRoleLabel(role, val) {
  if (role === 'pan') return `${(((val - 128) / 127.5) * 265).toFixed(0)}°`;
  if (role === 'tilt') return `${(((val - 128) / 127.5) * 140).toFixed(0)}°`;
  if (role === 'panFine' || role === 'tiltFine') return `+${((val / 255) * 2).toFixed(2)}°`;
  if (role === 'ptSpeed') return val === 0 ? 'MAX' : (val >= 250 ? 'BO.MOZ' : `S:${250-val}`);
  if (role === 'control') return val < 128 ? `FAN ${100-Math.round(val/1.27)}%` : ((val <= 139) ? 'IZZÓ BE' : ((val >= 230 && val <= 239) ? 'IZZÓ KI' : '---'));
  if (role === 'color') return val <= 127 ? MH_COLORS[Math.min(11, Math.round((val / 127) * 11))].name.slice(0, 7) : (val <= 189 ? 'SZIV CW' : (val >= 194 ? 'SZIV CCW' : 'STOP'));
  if (role === 'prism') return val < 96 ? 'NYITOTT' : (val < 160 ? 'PRIZMA' : `MAKRÓ ${1+Math.floor((val-160)/6)}`);
  if (role === 'prismRot') return val === 0 ? 'ÁLL' : (val <= 126 ? 'CW FORG' : (val >= 129 ? 'CCW FORG' : 'STOP'));
  if (role === 'gobo') return val < 224 ? getGoboForSlot(Math.min(6, Math.floor(val / 32))).name.slice(0, 8) : 'SCROLL';
  if (role === 'goboRot') return val <= 127 ? `${Math.round((val/127)*360)}°` : (val <= 190 ? 'CW FORG' : (val >= 193 ? 'CCW FORG' : 'STOP'));
  if (role === 'focus') return `${Math.round((val / 255) * 100)}%`;
  if (role === 'shutter') return val < 32 ? 'ZÁRT' : (val < 64 ? 'NYITVA' : (val < 96 ? 'STROBE' : (val < 128 ? 'NYITVA' : (val < 160 ? 'PULZUS' : (val < 192 ? 'NYITVA' : (val < 224 ? 'RND' : 'NYITVA'))))));
  if (role === 'dimmer') return `${Math.round((val / 255) * 100)}%`;
  return '---';
}

function showDmxTooltip(e, chNum, spec) {
  const tt = document.getElementById('dmx-tooltip');
  const val = state.dmx[chNum];
  const dmxAddr = state.consolePatch + chNum - 1;
  let rangesHtml = spec.ranges;
  if (spec.role === 'gobo') {
    const lines = ['0–31: Nyitott'];
    for (let s = 1; s <= 6; s++) lines.push(`${s*32}–${s*32+31}: #${s} ${getGoboForSlot(s).name}`);
    lines.push('224–255: Folytonos görgetés');
    rangesHtml = lines.join(' | ');
  }
  tt.innerHTML = `
    <div class="flex items-center justify-between gap-3 border-b border-[#2a2f3c] pb-1 mb-1">
      <span class="font-mono-tech font-bold text-[#ff7a18]">CH ${String(chNum).padStart(2,'0')} (DMX ${String(dmxAddr).padStart(3,'0')})</span>
      <span class="font-mono-tech text-[#00d2ff] font-bold">${val} (${Math.round((val/255)*100)}%)</span>
    </div>
    <div class="font-semibold text-white">${spec.fullHu}</div>
    <div class="text-[10px] text-gray-400 mb-1.5">${spec.fullEn}</div>
    <div class="text-[10px] font-mono-tech text-emerald-400 mb-1">Aktív: ${decodeRoleLabel(spec.role, val)}</div>
    <div class="text-[10px] text-gray-300 bg-[#171a24] border border-[#2a2f3c] rounded p-1.5 leading-snug">${rangesHtml}</div>
  `;
  tt.style.display = 'block';
  moveDmxTooltip(e);
}

function moveDmxTooltip(e) {
  const tt = document.getElementById('dmx-tooltip');
  if (tt.style.display !== 'block') return;
  const pad = 14;
  let x = e.clientX + pad, y = e.clientY - tt.offsetHeight - pad;
  if (x + tt.offsetWidth > window.innerWidth - 8) x = window.innerWidth - tt.offsetWidth - 8;
  if (y < 8) y = e.clientY + pad;
  tt.style.left = x + 'px'; tt.style.top = y + 'px';
}

function hideDmxTooltip() {
  document.getElementById('dmx-tooltip').style.display = 'none';
}

const CONTINUOUS_ROLES = new Set(['pan', 'tilt', 'panFine', 'tiltFine', 'focus', 'dimmer']);

export function cancelCueFade() {
  state.cueFade.active = false;
  state.cueFade.cueIdx = -1;
  state.cueFade.elapsed = 0;
  state.cueFade.duration = 0;
  state.cueFade.tracks = [];
  const bar = document.getElementById('cue-fade-bar');
  if (bar) bar.style.width = '0%';
}

export function setDMX(ch, val, opts = {}) {
  val = Math.max(0, Math.min(255, Math.round(val)));
  if (!opts.fromFade && state.cueFade.active && state.cueFade.tracks.length > 0) {
    const protoCheck = getActiveProtocol();
    let anyUnmasked = false;
    for (let i = 0; i < state.cueFade.tracks.length; i++) {
      const tr = state.cueFade.tracks[i];
      tr.maskedChannels.add(ch);
      for (let p = 0; p < protoCheck.length; p++) {
        if (CONTINUOUS_ROLES.has(protoCheck[p].role) && !tr.maskedChannels.has(p + 1)) {
          anyUnmasked = true;
          break;
        }
      }
    }
    if (!anyUnmasked) cancelCueFade();
  }
  state.dmx[ch] = val;
  getTargetFixtures().forEach(fx => {
    fx.dmx[ch] = val;
  });
  const proto = getActiveProtocol(), spec = proto[ch - 1];
  const s = document.getElementById(`fader-${ch}`); if (s) s.value = val;
  const v = document.getElementById(`fval-${ch}`); if (v) v.textContent = val;
  const l = document.getElementById(`flbl-${ch}`); if (l && spec) l.textContent = decodeRoleLabel(spec.role, val);
  if (ch === 1 || ch === 2) syncXYPadVisual();
  if (!opts.silentSave) scheduleSave();
}

export function syncAllFadersFromState() {
  const proto = getActiveProtocol();
  proto.forEach((spec, idx) => {
    const ch = idx + 1;
    const val = state.dmx[ch];
    const s = document.getElementById(`fader-${ch}`); if (s) s.value = val;
    const v = document.getElementById(`fval-${ch}`); if (v) v.textContent = val;
    const l = document.getElementById(`flbl-${ch}`); if (l) l.textContent = decodeRoleLabel(spec.role, val);
  });
}

export function renderFixtureSelectorBar() {
  const bar = document.getElementById('fixture-selector-bar');
  if (!bar) return;
  const count = state.rig.count;
  if (count <= 1) {
    bar.classList.add('hidden');
    bar.innerHTML = '';
    return;
  }
  bar.classList.remove('hidden');
  bar.innerHTML = '';

  const lbl = document.createElement('span');
  lbl.className = 'text-[9px] font-mono-tech uppercase text-gray-400 mr-1 shrink-0';
  lbl.textContent = 'Vezérlés:';
  bar.appendChild(lbl);

  const selectFixture = idx => {
    state.rig.selectedIdx = idx;
    const afx = getActiveFixture();
    if (afx) {
      for (let c = 1; c <= 16; c++) state.dmx[c] = afx.dmx[c];
    }
    syncStateFromActiveFixture();
    syncAllFadersFromState();
    syncXYPadVisual(true);
    renderFixtureSelectorBar();
    scheduleSave();
  };

  const allBtn = document.createElement('button');
  allBtn.className = `pill-btn shrink-0 ${state.rig.selectedIdx === -1 ? 'active' : ''}`;
  allBtn.textContent = `Mind (${count})`;
  allBtn.onclick = () => selectFixture(-1);
  bar.appendChild(allBtn);

  for (let i = 0; i < count; i++) {
    const btn = document.createElement('button');
    btn.className = `pill-btn shrink-0 font-mono-tech ${state.rig.selectedIdx === i ? 'cyan-active' : ''}`;
    btn.textContent = `#${i + 1}`;
    btn.title = `Lámpa #${i + 1} (DMX A${String(fixtures[i]?.fixtureAddress || (1 + i * 16)).padStart(3, '0')})`;
    btn.onclick = () => selectFixture(i);
    bar.appendChild(btn);
  }

  const sep = document.createElement('span');
  sep.className = 'w-[1px] h-4 bg-[#2e3444] mx-1 shrink-0';
  bar.appendChild(sep);

  const modes = [
    ['all', 'Együtt'],
    ['fan', 'Legyező'],
    ['wave', 'Hullám'],
    ['individual', 'Egyedi']
  ];
  modes.forEach(([key, label]) => {
    const mb = document.createElement('button');
    mb.className = `pill-btn shrink-0 ${state.rig.controlMode === key ? 'cyan-active' : ''}`;
    mb.textContent = label;
    mb.onclick = () => {
      state.rig.controlMode = key;
      document.querySelectorAll('#env-drawer [data-rigmode]').forEach(x => {
        x.classList.toggle('active', x.dataset.rigmode === key);
      });
      renderFixtureSelectorBar();
      scheduleSave();
    };
    bar.appendChild(mb);
  });
}

export function setDMXByRole(role, val) {
  const proto = getActiveProtocol();
  const idx = proto.findIndex(p => p.role === role);
  if (idx >= 0) setDMX(idx + 1, val);
}

export function buildFadersUI() {
  const proto = getActiveProtocol();
  document.getElementById('tab-ch-count').textContent = proto.length;
  const fWrap = document.getElementById('faders-container');
  fWrap.innerHTML = '';
  proto.forEach((spec, idx) => {
    const ch = idx + 1, val = state.dmx[ch];
    const div = document.createElement('div');
    div.dataset.faderStrip = '1';
    div._dmxTooltipInfo = { ch, spec };
    div.className = 'flex flex-col items-center justify-between bg-[#191c24] hover:bg-[#212532] border border-[#2a2f3a] rounded-md p-1.5 min-w-[56px] flex-1 transition-colors';
    div.addEventListener('mouseenter', e => showDmxTooltip(e, ch, spec));
    div.addEventListener('mousemove', e => moveDmxTooltip(e));
    div.addEventListener('mouseleave', hideDmxTooltip);
    div.innerHTML = `
      <div class="text-[10px] font-mono-tech text-[#ff7a18] font-bold">CH${String(ch).padStart(2,'0')}</div>
      <div id="fval-${ch}" class="text-[11px] font-mono-tech text-white font-semibold">${val}</div>
      <div class="fader-track-wrap">
        <input id="fader-${ch}" type="range" min="0" max="255" value="${val}" class="dmx-fader" />
      </div>
      <div id="flbl-${ch}" class="text-[9px] font-mono-tech text-[#00d2ff] truncate max-w-[50px]">${decodeRoleLabel(spec.role, val)}</div>
      <div class="text-[9px] text-gray-400 truncate max-w-[50px]">${spec.short}</div>
    `;
    div.querySelector(`#fader-${ch}`).addEventListener('input', e => setDMX(ch, Number(e.target.value)));
    fWrap.appendChild(div);
  });
}

let lastXYKey = '';

export function syncXYPadVisual(force = false) {
  const panel = document.getElementById('panel-palettes');
  if (!force && panel && panel.classList.contains('hidden')) return;

  const p = getDmxByRole('pan'), t = getDmxByRole('tilt');
  const dispPanDeg = state.pers.rPAn ? -state.panDeg : state.panDeg;
  const dispTiltDeg = state.pers.rTil ? -state.tiltDeg : state.tiltDeg;
  const xyKey = `${p}|${t}|${Math.round(dispPanDeg * 20)}|${Math.round(dispTiltDeg * 20)}`;
  if (!force && xyKey === lastXYKey) return;
  lastXYKey = xyKey;

  const tpx = (p / 255) * 100, tpy = (t / 255) * 100;

  // Target crosshair & cyan target ring jump immediately to user command
  const targetDot = document.getElementById('xy-target-dot');
  if (targetDot) {
    targetDot.style.left = tpx + '%';
    targetDot.style.top = tpy + '%';
  }
  const crossV = document.getElementById('xy-cross-v');
  const crossH = document.getElementById('xy-cross-h');
  if (crossV) crossV.style.left = tpx + '%';
  if (crossH) crossH.style.top = tpy + '%';

  // Live orange dot reflects physical fixture position with inertia & ease-in/ease-out
  const dot = document.getElementById('xy-dot');
  if (!dot) return;
  const apx = Math.max(0, Math.min(100, (((dispPanDeg / 265) * 127.5 + 128) / 255) * 100));
  const apy = Math.max(0, Math.min(100, (((dispTiltDeg / 140) * 127.5 + 128) / 255) * 100));
  dot.style.left = apx + '%';
  dot.style.top = apy + '%';

  document.getElementById('xy-readout').textContent = `P:${state.panDeg.toFixed(0)}° T:${state.tiltDeg.toFixed(0)}°`;
}

export function buildGoboPaletteGrid() {
  const gGrid = document.getElementById('gobo-palette-grid');
  gGrid.innerHTML = '';
  for (let slot = 0; slot <= 6; slot++) {
    const g = getGoboForSlot(slot);
    const btn = document.createElement('button');
    btn.className = 'flex flex-col items-center justify-center p-1 rounded bg-[#12141a] hover:bg-[#232834] border border-[#2d3340] text-[9px] gap-0.5';
    btn.onclick = () => setDMXByRole('gobo', getSlotDmxCenter(slot));
    const thumb = document.createElement('canvas');
    thumb.width = 40; thumb.height = 40;
    thumb.className = 'w-7 h-7 rounded-full border border-[#3a4254] bg-black';
    const tCtx = thumb.getContext('2d');
    tCtx.fillStyle = '#000'; tCtx.fillRect(0, 0, 40, 40);
    tCtx.save();
    tCtx.beginPath(); tCtx.arc(20, 20, 18, 0, Math.PI * 2); tCtx.clip();
    tCtx.translate(20, 20); drawGoboPatternById(tCtx, g.id, 18);
    tCtx.restore();
    const lbl = document.createElement('span');
    lbl.className = 'text-gray-300 truncate w-full text-center';
    lbl.textContent = slot === 0 ? 'Nyitott' : `${slot}. ${g.name}`;
    btn.append(thumb, lbl);
    gGrid.appendChild(btn);
  }
}

export function syncCueFadeUI() {
  const slider = document.getElementById('cue-fade-sec');
  const lbl = document.getElementById('cue-fade-sec-val');
  const val = Math.max(0, Math.min(8, Number(state.cueFadeSec) || 0));
  if (slider) slider.value = val.toFixed(1);
  if (lbl) lbl.textContent = `${val.toFixed(1)}s`;
}

export function renderCuesGrid() {
  const grid = document.getElementById('cues-grid');
  if (!grid) return;
  grid.innerHTML = '';
  cues.forEach((cue, idx) => {
    const isAct = state.activeCue === idx;
    const isFading = isAct && state.cueFade.active;
    const fadeVal = Math.max(0, Math.min(8, Number(cue.fadeSec ?? state.cueFadeSec) || 0));
    const btn = document.createElement('button');
    btn.className = `p-2 rounded-lg border text-left flex flex-col justify-between ${isAct ? 'bg-[#ff7a18]/20 border-[#ff7a18] text-white' : (cue.dmx ? 'bg-[#1a1e27] hover:bg-[#232836] border-[#2e3444] text-gray-200' : 'bg-[#13151b] border-dashed border-[#343b4a] text-gray-500')}`;
    btn.onclick = () => {
      if (state.recMode) {
        cues[idx].dmx = Array.from(state.dmx);
        cues[idx].fadeSec = Math.max(0, Math.min(8, Number(state.cueFadeSec) || 0));
        cues[idx].fixturesDmx = fixtures.length > 1 ? fixtures.map(fx => Array.from(fx.dmx)) : null;
        state.activeCue = idx;
        state.recMode = false;
        const rb = document.getElementById('btn-rec-cue');
        if (rb) rb.classList.remove('bg-red-600','text-white');
        renderCuesGrid();
        scheduleSave();
      } else if (state.clearMode) {
        cues[idx].dmx = null;
        cues[idx].fixturesDmx = null;
        state.clearMode = false;
        const cb = document.getElementById('btn-clr-cue');
        if (cb) cb.classList.remove('bg-amber-600','text-black');
        renderCuesGrid();
        scheduleSave();
      } else if (cue.dmx) applyCue(idx);
    };
    const statusTxt = cue.dmx ? (isFading ? 'Átúszás…' : (isAct ? 'AKTÍV' : 'Betöltés')) : 'Üres (REC)';
    const badgeCls = cue.dmx ? (isFading ? 'text-amber-300' : 'text-[#00d2ff]') : 'text-gray-500';
    btn.innerHTML = `<div class="flex items-center justify-between gap-1"><div class="text-xs font-semibold truncate">${cue.name}</div><span class="text-[9px] font-mono-tech px-1 py-0.5 rounded bg-[#0e1017] border border-[#2a3040] text-gray-300 shrink-0">${fadeVal.toFixed(1)}s</span></div><div class="text-[10px] font-mono-tech ${badgeCls}">${statusTxt}</div>`;
    grid.appendChild(btn);
  });
  syncCueFadeUI();
}

export function applyCue(idx, opts = {}) {
  const c = cues[idx];
  if (!c || !c.dmx) return;
  const proto = getActiveProtocol();
  const hasPerFixture = Array.isArray(c.fixturesDmx) && c.fixturesDmx.length > 0 && state.rig.selectedIdx === -1;
  const targets = hasPerFixture ? fixtures : getTargetFixtures();

  const rawFade = opts.fadeSec !== undefined
    ? Number(opts.fadeSec)
    : (state.chaseFade ? Number(c.fadeSec ?? state.cueFadeSec) : 0);
  let fadeSec = Number.isFinite(rawFade) ? Math.max(0, Math.min(8, rawFade)) : 0;
  if (opts.maxFadeSec !== undefined && Number.isFinite(opts.maxFadeSec)) {
    fadeSec = Math.min(fadeSec, Math.max(0, opts.maxFadeSec));
  }

  state.activeCue = idx;
  state.cueFadeSec = Math.max(0, Math.min(8, Number(c.fadeSec ?? state.cueFadeSec) || 0));

  if (fadeSec <= 0.01) {
    cancelCueFade();
    targets.forEach((fx, tIdx) => {
      const src = (hasPerFixture && Array.isArray(c.fixturesDmx[tIdx]) && c.fixturesDmx[tIdx].length >= 17)
        ? c.fixturesDmx[tIdx]
        : c.dmx;
      for (let i = 1; i <= 16; i++) {
        fx.dmx[i] = Math.max(0, Math.min(255, Math.round(Number(src[i]) || 0)));
      }
    });
    const afx = getActiveFixture();
    if (afx) {
      for (let i = 1; i <= 16; i++) state.dmx[i] = afx.dmx[i];
    }
    syncAllFadersFromState();
    syncXYPadVisual();
    renderCuesGrid();
    scheduleSave();
    return;
  }

  // Smooth fade: apply discrete channels immediately (they animate via optical steppers),
  // and interpolate continuous channels in stepCueFade(dt).
  const tracks = [];
  targets.forEach((fx, tIdx) => {
    const src = (hasPerFixture && Array.isArray(c.fixturesDmx[tIdx]) && c.fixturesDmx[tIdx].length >= 17)
      ? c.fixturesDmx[tIdx]
      : c.dmx;
    const fromArr = new Uint8Array(17);
    const toArr = new Uint8Array(17);
    for (let i = 1; i <= 16; i++) {
      fromArr[i] = fx.dmx[i];
      toArr[i] = Math.max(0, Math.min(255, Math.round(Number(src[i]) || 0)));
    }
    proto.forEach((spec, pIdx) => {
      if (!CONTINUOUS_ROLES.has(spec.role)) {
        fx.dmx[pIdx + 1] = toArr[pIdx + 1];
      }
    });
    tracks.push({ fx, from: fromArr, to: toArr, maskedChannels: new Set() });
  });

  state.cueFade = {
    active: true,
    cueIdx: idx,
    elapsed: 0,
    duration: fadeSec,
    tracks
  };

  const afx = getActiveFixture();
  if (afx) {
    for (let i = 1; i <= 16; i++) state.dmx[i] = afx.dmx[i];
  }
  const bar = document.getElementById('cue-fade-bar');
  if (bar) bar.style.width = '1%';
  syncAllFadersFromState();
  syncXYPadVisual();
  renderCuesGrid();
}

export function stepCueFade(dt) {
  const cf = state.cueFade;
  if (!cf || !cf.active) return;

  cf.elapsed += dt;
  const duration = Math.max(0.01, cf.duration);
  const progress = Math.min(1, cf.elapsed / duration);
  const ease = progress * progress * (3 - 2 * progress);
  const proto = getActiveProtocol();

  for (let t = 0; t < cf.tracks.length; t++) {
    const tr = cf.tracks[t];
    for (let p = 0; p < proto.length; p++) {
      const spec = proto[p];
      if (!CONTINUOUS_ROLES.has(spec.role)) continue;
      const ch = p + 1;
      if (tr.maskedChannels.has(ch)) continue;
      tr.fx.dmx[ch] = Math.round(tr.from[ch] + (tr.to[ch] - tr.from[ch]) * ease);
    }
  }

  const afx = getActiveFixture();
  if (afx) {
    for (let i = 1; i <= 16; i++) state.dmx[i] = afx.dmx[i];
  }
  syncAllFadersFromState();
  syncXYPadVisual();

  const bar = document.getElementById('cue-fade-bar');
  if (bar) bar.style.width = `${Math.round(progress * 100)}%`;

  if (progress >= 1) {
    cf.active = false;
    cf.tracks = [];
    if (bar) bar.style.width = '0%';
    renderCuesGrid();
    scheduleSave();
  }
}

export function goNextCue() {
  const valid = cues.map((c, i) => (c && c.dmx) ? i : -1).filter(i => i >= 0);
  if (!valid.length) return -1;
  const curPos = valid.indexOf(state.activeCue);
  const nextIdx = valid[(curPos + 1) % valid.length];
  applyCue(nextIdx);
  return nextIdx;
}

export function buildConsoleUI() {
  buildFadersUI();

  // 12-Color Swatch Grid
  const cGrid = document.getElementById('color-palette-grid');
  MH_COLORS.forEach(col => {
    const btn = document.createElement('button');
    btn.className = 'flex flex-col items-center justify-center p-1 rounded bg-[#12141a] hover:bg-[#232834] border border-[#2d3340] text-[9px] gap-0.5';
    btn.onclick = () => setDMXByRole('color', col.dmx);
    btn.innerHTML = `<span class="w-3.5 h-3.5 rounded-full border border-white/30" style="background:${col.hex}"></span><span class="text-gray-300 truncate w-full text-center">${col.name}</span>`;
    cGrid.appendChild(btn);
  });

  buildGoboPaletteGrid();
  renderCuesGrid();

  // 2D XY Pad
  const pad = document.getElementById('xy-pad');
  let padDrag = false;
  const updatePad = (cx, cy) => {
    const rect = pad.getBoundingClientRect();
    const nx = Math.max(0, Math.min(1, (cx - rect.left) / rect.width));
    const ny = Math.max(0, Math.min(1, (cy - rect.top) / rect.height));
    setDMXByRole('pan', Math.round(nx * 255));
    setDMXByRole('tilt', Math.round(ny * 255));
    syncXYPadVisual();
  };
  pad.addEventListener('mousedown', e => { padDrag = true; updatePad(e.clientX, e.clientY); });
  window.addEventListener('mousemove', e => { if (padDrag) updatePad(e.clientX, e.clientY); });
  window.addEventListener('mouseup', () => { padDrag = false; });
  syncXYPadVisual();
}

const telCache = {};
function setTextIfChanged(id, val) {
  if (telCache[id] === val) return;
  telCache[id] = val;
  const el = document.getElementById(id);
  if (el) el.textContent = val;
}
function setClassIfChanged(id, cls) {
  const key = id + ':cls';
  if (telCache[key] === cls) return;
  telCache[key] = cls;
  const el = document.getElementById(id);
  if (el) el.className = cls;
}

export function updateTelemetryUI() {
  setTextIfChanged('hdr-pan', `${state.panDeg >= 0 ? '+' : ''}${state.panDeg.toFixed(1)}°`);
  setTextIfChanged('hdr-tilt', `${state.tiltDeg >= 0 ? '+' : ''}${state.tiltDeg.toFixed(1)}°`);
  setTextIfChanged('hdr-temp', Math.round(state.headTemp) + '°C');
  setTextIfChanged('hdr-mode', state.mode16Bit ? '16-BIT (16CH)' : '8-BIT (14CH)');

  let lampTxt, lampCls;
  if (!state.lampOn) { lampTxt = state.lampCooldown > 0 ? `HEAt (${Math.ceil(state.lampCooldown)}s)` : 'KI'; lampCls = 'text-red-400'; }
  else if (state.lampIntensity < 0.98) { lampTxt = `MELEGSZIK ${Math.round(state.lampIntensity*100)}%`; lampCls = 'text-amber-400'; }
  else { lampTxt = 'ÉG (100%)'; lampCls = 'text-emerald-400'; }
  setTextIfChanged('hdr-lamp', lampTxt);
  setClassIfChanged('hdr-lamp', lampCls);

  // Only update diagnostics tab DOM when the floating internal window's Motor/Sensor tab is actually visible
  const intWin = document.getElementById('internal-window');
  const intBody = document.getElementById('internal-body');
  if (intWin && intBody && !intWin.classList.contains('hidden') && !intBody.classList.contains('hidden') && state.internalTab === 'mot') {
    setTextIfChanged('diag-re1', state.lampOn ? 'ZÁRVA (230V)' : 'NYITVA (0V)');
    setTextIfChanged('diag-m12', `${state.panDeg.toFixed(0)}° / ${state.tiltDeg.toFixed(0)}°`);
    setTextIfChanged('diag-ntc', `${state.headTemp.toFixed(1)}°C`);
    setTextIfChanged('diag-ballast', state.fault === 'LAEr' ? 'GYÚJTÁS HIBA' : (state.lampOn ? 'MSD 250 OK' : 'KÉSZENLÉT'));

    setClassIfChanged('hall-pan', 'led-dot ' + (Math.abs(state.panDeg) < 4 ? 'led-green-on' : ''));
    setClassIfChanged('hall-tilt', 'led-dot ' + (Math.abs(state.tiltDeg) < 4 ? 'led-green-on' : ''));
    const cWrap = ((state.colorWheelPos % 12) + 12) % 12;
    const gWrap = ((state.goboWheelPos % 7) + 7) % 7;
    setClassIfChanged('hall-color', 'led-dot ' + ((cWrap < 0.35 || cWrap > 11.65) ? 'led-green-on' : ''));
    setClassIfChanged('hall-gobo', 'led-dot ' + ((gWrap < 0.35 || gWrap > 6.65) ? 'led-green-on' : ''));
    setClassIfChanged('hall-prism', 'led-dot ' + (state.prismPos < 0.05 ? 'led-green-on' : ''));
  }

  // Keep 2D XY pad orange dot smoothly synced with live physical Pan/Tilt inertia (when visible)
  syncXYPadVisual();
}

/**
 * Enables smooth mouse-wheel and trackpad scrolling on every linear potentiometer
 * (vertical DMX faders, Grand Master, and all horizontal studio sliders).
 * Uses a per-slider pixel accumulator so Mac trackpads feel silky and accurate,
 * while notched mouse wheels still step cleanly. Hold Shift for fine precision.
 */
export function bindRangeWheelControls() {
  const accumMap = new WeakMap();

  document.addEventListener('wheel', e => {
    const target = e.target;
    if (!target || typeof target.closest !== 'function') return;

    let input = target.closest('input[type="range"]');
    let strip = null;
    if (!input) {
      strip = target.closest('.fader-track-wrap, [data-fader-strip]');
      if (strip) input = strip.querySelector('input[type="range"]');
    } else {
      strip = target.closest('[data-fader-strip]');
    }
    if (!input || input.disabled) return;

    // Prevent parent panel scrolling & browser pinch-zoom when adjusting a slider
    e.preventDefault();

    const min = parseFloat(input.min);
    const max = parseFloat(input.max);
    const step = parseFloat(input.step) || 1;
    const curVal = parseFloat(input.value);
    if (!Number.isFinite(min) || !Number.isFinite(max) || !Number.isFinite(curVal) || max <= min) return;

    // Normalize wheel delta (pixels vs lines vs pages)
    const modeScale = e.deltaMode === 1 ? 16 : (e.deltaMode === 2 ? 100 : 1);
    const dx = (e.deltaX || 0) * modeScale;
    const dy = (e.deltaY || 0) * modeScale;

    // Vertical faders respond to vertical scroll (up = increase);
    // horizontal sliders respond to BOTH vertical scroll (up = increase) and horizontal trackpad swipe (right = increase).
    const isVerticalFader = input.classList.contains('dmx-fader');
    const rawDelta = (!isVerticalFader && Math.abs(dx) > Math.abs(dy)) ? dx : -dy;
    if (rawDelta === 0) return;

    const totalSteps = Math.max(1, Math.round((max - min) / step));
    const basePxPerStep = Math.max(10, Math.min(60, 1400 / totalSteps));
    const pxPerStep = e.shiftKey ? basePxPerStep * 3.5 : basePxPerStep;

    let accum = (accumMap.get(input) || 0) + rawDelta;
    // Reset accumulator if user reverses scroll direction
    if ((accum > 0 && rawDelta < 0) || (accum < 0 && rawDelta > 0)) accum = rawDelta;

    let stepsToMove = Math.trunc(accum / pxPerStep);
    // Guarantee at least 1 step for a deliberate notched mouse wheel tick on coarse sliders
    if (stepsToMove === 0 && Math.abs(rawDelta) >= 45) {
      stepsToMove = Math.sign(rawDelta);
      accum = 0;
    } else {
      accum -= stepsToMove * pxPerStep;
    }
    accumMap.set(input, accum);

    if (stepsToMove === 0) return;

    const stepStr = String(step);
    const decimals = stepStr.includes('.') ? stepStr.split('.')[1].length : 0;
    const snapped = Math.round(((curVal - min) + stepsToMove * step) / step) * step + min;
    const clamped = Math.max(min, Math.min(max, Number(snapped.toFixed(decimals))));
    if (clamped === curVal) return;

    input.value = String(clamped);
    input.dispatchEvent(new Event('input', { bubbles: true }));

    // Live-refresh DMX hover tooltip if visible on this channel strip
    if (strip && strip._dmxTooltipInfo) {
      const tt = document.getElementById('dmx-tooltip');
      if (tt && tt.style.display === 'block') {
        showDmxTooltip(e, strip._dmxTooltipInfo.ch, strip._dmxTooltipInfo.spec);
      }
    }
  }, { passive: false });
}
