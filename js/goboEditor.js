/* ============================================================================
   GOBO TÁRCSA SZERKESZTŐ (GOBO KONFIGURÁTOR) MODÁLIS PANEL LOGIKA
   ============================================================================ */
import { state, getActiveProtocol, getDmxByRole, syncBlackoutButtonUI } from './state.js';
import {
  GOBO_CATALOG, GOBO_BY_ID, GOBO_PRESETS,
  installedGobos, setInstalledGobos, persistInstalledGobos,
  getGoboForSlot, getSlotDmxCenter, drawGoboPatternById
} from './gobos.js';
import { updateInternalGoboWheelTextures } from './stage3d.js';
import { buildGoboPaletteGrid, setDMX, setDMXByRole } from './consoleUI.js';

let selectedEditorSlot = 1; // 1..6
let goboFilterCat = 'all';
let goboSearchQuery = '';

function saveAndSyncInstalledGobos() {
  persistInstalledGobos();
  updateInternalGoboWheelTextures();
  buildGoboPaletteGrid();
  const proto = getActiveProtocol();
  const gCh = proto.findIndex(p => p.role === 'gobo') + 1;
  if (gCh > 0) setDMX(gCh, state.dmx[gCh]);
  renderGoboEditorModal();
}

function typeBadgeHTML(type) {
  if (type === 'metal') return '<span class="px-1 py-0.2 rounded text-[8px] font-bold bg-slate-700 text-slate-200">FÉM</span>';
  if (type === 'dichroic') return '<span class="px-1 py-0.2 rounded text-[8px] font-bold bg-fuchsia-900/80 text-fuchsia-200 border border-fuchsia-500/40">DIKROIKUS</span>';
  return '<span class="px-1 py-0.2 rounded text-[8px] font-bold bg-cyan-900/80 text-cyan-200 border border-cyan-500/40">TEXTÚRA</span>';
}

export function drawGoboEditorWheelCanvas() {
  const c = document.getElementById('gobo-wheel-editor-canvas');
  if (!c) return;
  const ctx = c.getContext('2d');
  const W = c.width, H = c.height, CX = W / 2, CY = H / 2;
  ctx.clearRect(0, 0, W, H);

  // Metal wheel disc
  ctx.fillStyle = '#1b202b';
  ctx.strokeStyle = '#3f4759'; ctx.lineWidth = 3;
  ctx.beginPath(); ctx.arc(CX, CY, 86, 0, Math.PI * 2); ctx.fill(); ctx.stroke();

  // Center hub
  ctx.fillStyle = '#0e1017'; ctx.beginPath(); ctx.arc(CX, CY, 16, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = '#4b5563'; ctx.lineWidth = 1.5; ctx.stroke();

  const activeDmxSlot = Math.floor(state.goboWheelPos) % 7;
  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * Math.PI * 2 - Math.PI / 2;
    const gx = CX + Math.cos(a) * 57, gy = CY + Math.sin(a) * 57;
    const g = getGoboForSlot(i);

    ctx.save();
    ctx.beginPath(); ctx.arc(gx, gy, 21, 0, Math.PI * 2);
    ctx.fillStyle = '#000'; ctx.fill();
    ctx.clip();
    ctx.translate(gx, gy);
    drawGoboPatternById(ctx, g.id, 19);
    ctx.restore();

    // Highlight ring
    ctx.beginPath(); ctx.arc(gx, gy, 21, 0, Math.PI * 2);
    if (i === selectedEditorSlot) { ctx.strokeStyle = '#ff7a18'; ctx.lineWidth = 3; }
    else if (i === activeDmxSlot) { ctx.strokeStyle = '#00d2ff'; ctx.lineWidth = 2.5; }
    else { ctx.strokeStyle = '#334155'; ctx.lineWidth = 1.2; }
    ctx.stroke();

    // Slot number tag
    ctx.fillStyle = i === selectedEditorSlot ? '#ff7a18' : '#e2e8f0';
    ctx.font = 'bold 9px JetBrains Mono, monospace';
    ctx.textAlign = 'center';
    ctx.fillText(i === 0 ? '0' : `#${i}`, gx, gy + 29);
  }
}

export function renderGoboEditorModal() {
  drawGoboEditorWheelCanvas();
  document.getElementById('gobo-target-slot-lbl').textContent = `Gobo #${selectedEditorSlot}`;

  // 1. Render 6 Editable Slots
  const listEl = document.getElementById('gobo-slots-list');
  listEl.innerHTML = '';
  for (let slot = 1; slot <= 6; slot++) {
    const idx = slot - 1;
    const g = getGoboForSlot(slot);
    const isSel = selectedEditorSlot === slot;
    const row = document.createElement('div');
    row.draggable = true;
    row.className = `flex items-center gap-2 p-1.5 rounded-lg border cursor-pointer transition-colors ${isSel ? 'bg-[#ff7a18]/15 border-[#ff7a18]' : 'bg-[#11141c] hover:bg-[#1a1f2b] border-[#272d3b]'}`;
    row.onclick = () => { selectedEditorSlot = slot; renderGoboEditorModal(); };

    // Drag & Drop (reorder slots or accept from catalog)
    row.addEventListener('dragstart', e => { e.dataTransfer.setData('text/plain', `slot:${idx}`); });
    row.addEventListener('dragover', e => { e.preventDefault(); row.classList.add('border-[#00d2ff]'); });
    row.addEventListener('dragleave', () => { row.classList.remove('border-[#00d2ff]'); });
    row.addEventListener('drop', e => {
      e.preventDefault(); row.classList.remove('border-[#00d2ff]');
      const payload = e.dataTransfer.getData('text/plain');
      if (payload.startsWith('slot:')) {
        const fromIdx = Number(payload.slice(5));
        if (fromIdx !== idx && fromIdx >= 0 && fromIdx < 6) {
          const tmp = installedGobos[fromIdx];
          installedGobos[fromIdx] = installedGobos[idx];
          installedGobos[idx] = tmp;
          selectedEditorSlot = slot;
          saveAndSyncInstalledGobos();
        }
      } else if (payload.startsWith('cat:')) {
        const gId = payload.slice(4);
        if (GOBO_BY_ID[gId]) {
          installedGobos[idx] = gId;
          selectedEditorSlot = slot;
          saveAndSyncInstalledGobos();
        }
      }
    });

    const cv = document.createElement('canvas');
    cv.width = 48; cv.height = 48;
    cv.className = 'w-10 h-10 rounded-full border border-[#3a4254] bg-black shrink-0';
    const cctx = cv.getContext('2d');
    cctx.fillStyle = '#000'; cctx.fillRect(0, 0, 48, 48);
    cctx.save();
    cctx.beginPath(); cctx.arc(24, 24, 21, 0, Math.PI * 2); cctx.clip();
    cctx.translate(24, 24); drawGoboPatternById(cctx, g.id, 21);
    cctx.restore();

    const info = document.createElement('div');
    info.className = 'flex-1 min-w-0';
    info.innerHTML = `
      <div class="flex items-center gap-1.5">
        <span class="font-mono-tech text-[10px] font-bold text-[#ff7a18]">#${slot}</span>
        <span class="text-xs font-semibold text-gray-100 truncate">${g.name}</span>
      </div>
      <div class="flex items-center gap-1.5 mt-0.5">
        <span class="font-mono-tech text-[9px] text-gray-400">DMX ${slot*32}–${slot*32+31}</span>
        ${typeBadgeHTML(g.type)}
      </div>
    `;

    const actions = document.createElement('div');
    actions.className = 'flex items-center gap-1 shrink-0';
    actions.innerHTML = `
      <button title="Feljebb" class="px-1.5 py-1 rounded bg-[#1f2430] hover:bg-[#2d3446] text-[10px] text-gray-300" ${idx===0?'disabled style="opacity:0.3"':''}>↑</button>
      <button title="Lejjebb" class="px-1.5 py-1 rounded bg-[#1f2430] hover:bg-[#2d3446] text-[10px] text-gray-300" ${idx===5?'disabled style="opacity:0.3"':''}>↓</button>
      <button title="Azonnali vetítés" class="px-2 py-1 rounded bg-cyan-950/80 hover:bg-cyan-800/80 border border-cyan-500/40 text-cyan-200 text-[10px] font-semibold">👁</button>
    `;
    const [btnUp, btnDn, btnProj] = actions.querySelectorAll('button');
    btnUp.onclick = e => {
      e.stopPropagation();
      if (idx > 0) {
        [installedGobos[idx-1], installedGobos[idx]] = [installedGobos[idx], installedGobos[idx-1]];
        selectedEditorSlot = slot - 1;
        saveAndSyncInstalledGobos();
      }
    };
    btnDn.onclick = e => {
      e.stopPropagation();
      if (idx < 5) {
        [installedGobos[idx+1], installedGobos[idx]] = [installedGobos[idx], installedGobos[idx+1]];
        selectedEditorSlot = slot + 1;
        saveAndSyncInstalledGobos();
      }
    };
    btnProj.onclick = e => {
      e.stopPropagation();
      state.blackout = false;
      syncBlackoutButtonUI();
      setDMXByRole('gobo', getSlotDmxCenter(slot));
      state.goboWheelPos = slot;
      if (getDmxByRole('shutter') < 32) setDMXByRole('shutter', 48);
      if (getDmxByRole('dimmer') < 40) setDMXByRole('dimmer', 255);
      drawGoboEditorWheelCanvas();
    };

    row.append(cv, info, actions);
    listEl.appendChild(row);
  }

  // 2. Render 32-Gobo Catalog Grid
  const gridEl = document.getElementById('gobo-catalog-grid');
  gridEl.innerHTML = '';
  const q = goboSearchQuery.trim().toLowerCase();
  GOBO_CATALOG.forEach(g => {
    if (goboFilterCat !== 'all' && g.type !== goboFilterCat) return;
    if (q && !g.name.toLowerCase().includes(q)) return;

    const installedIdx = installedGobos.indexOf(g.id);
    const card = document.createElement('div');
    card.draggable = true;
    card.className = `relative flex flex-col items-center p-2 rounded-lg border cursor-pointer transition-all ${installedIdx >= 0 ? 'bg-[#1c2130] border-[#00d2ff]/60' : 'bg-[#10131a] hover:bg-[#1a1f2c] border-[#272d3b] hover:border-[#ff7a18]/70'}`;
    card.onclick = () => {
      installedGobos[selectedEditorSlot - 1] = g.id;
      saveAndSyncInstalledGobos();
    };
    card.addEventListener('dragstart', e => { e.dataTransfer.setData('text/plain', `cat:${g.id}`); });

    if (installedIdx >= 0) {
      const tag = document.createElement('span');
      tag.className = 'absolute top-1.5 right-1.5 px-1.5 py-0.5 rounded bg-[#00d2ff] text-black font-mono-tech font-bold text-[9px]';
      tag.textContent = `#${installedIdx + 1}`;
      card.appendChild(tag);
    }

    const cv = document.createElement('canvas');
    cv.width = 64; cv.height = 64;
    cv.className = 'w-14 h-14 rounded-full border border-[#3a4254] bg-black mb-1.5';
    const cctx = cv.getContext('2d');
    cctx.fillStyle = '#000'; cctx.fillRect(0, 0, 64, 64);
    cctx.save();
    cctx.beginPath(); cctx.arc(32, 32, 29, 0, Math.PI * 2); cctx.clip();
    cctx.translate(32, 32); drawGoboPatternById(cctx, g.id, 29);
    cctx.restore();

    const nameEl = document.createElement('div');
    nameEl.className = 'text-[10px] font-semibold text-gray-200 text-center leading-tight mb-1 line-clamp-2';
    nameEl.textContent = g.name;

    const badgeWrap = document.createElement('div');
    badgeWrap.innerHTML = typeBadgeHTML(g.type);

    card.append(cv, nameEl, badgeWrap);
    gridEl.appendChild(card);
  });
}

export function bindGoboEditorEvents() {
  const openGoboEditor = () => {
    document.getElementById('gobo-editor-modal').classList.remove('hidden');
    renderGoboEditorModal();
  };
  const closeGoboEditor = () => document.getElementById('gobo-editor-modal').classList.add('hidden');

  document.getElementById('btn-gobo-editor').onclick = openGoboEditor;
  document.getElementById('btn-gobo-editor-pal').onclick = openGoboEditor;
  document.getElementById('btn-close-gobo-editor').onclick = closeGoboEditor;
  document.getElementById('gobo-editor-modal').addEventListener('click', e => {
    if (e.target.id === 'gobo-editor-modal') closeGoboEditor();
  });
  window.addEventListener('keydown', e => {
    if (e.key === 'Escape') closeGoboEditor();
  });

  // Click on 2D Gobo Wheel Canvas to select slot 1..6
  document.getElementById('gobo-wheel-editor-canvas').addEventListener('click', e => {
    const rect = e.target.getBoundingClientRect();
    const mx = (e.clientX - rect.left) * (e.target.width / rect.width);
    const my = (e.clientY - rect.top) * (e.target.height / rect.height);
    for (let i = 1; i <= 6; i++) {
      const a = (i / 7) * Math.PI * 2 - Math.PI / 2;
      const gx = e.target.width / 2 + Math.cos(a) * 57, gy = e.target.height / 2 + Math.sin(a) * 57;
      if (Math.hypot(mx - gx, my - gy) <= 23) { selectedEditorSlot = i; renderGoboEditorModal(); break; }
    }
  });

  // Catalog Filters & Search
  document.querySelectorAll('#gobo-cat-filters [data-gcat]').forEach(b => b.onclick = () => {
    goboFilterCat = b.dataset.gcat;
    document.querySelectorAll('#gobo-cat-filters [data-gcat]').forEach(x => x.classList.toggle('active', x.dataset.gcat === goboFilterCat));
    renderGoboEditorModal();
  });
  document.getElementById('gobo-search-input').addEventListener('input', e => {
    goboSearchQuery = e.target.value;
    renderGoboEditorModal();
  });

  // Quick Gobo Wheel Presets
  document.querySelectorAll('[data-gpreset]').forEach(b => b.onclick = () => {
    const p = b.dataset.gpreset;
    if (p === 'random') {
      const pool = GOBO_CATALOG.map(g => g.id).sort(() => Math.random() - 0.5);
      setInstalledGobos(pool.slice(0, 6));
    } else if (GOBO_PRESETS[p]) {
      setInstalledGobos(GOBO_PRESETS[p]);
    }
    saveAndSyncInstalledGobos();
  });
}
