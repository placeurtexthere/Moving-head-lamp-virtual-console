/* ============================================================================
   WEB MIDI CONTROLLER & MIDI LEARN MODULE
   Supports CC (0xB0..0xBF), Note On (0x90..0x9F), Note Off (0x80..0x8F)
   with edge-triggered button mappings and persistent user mappings.
   ============================================================================ */
import { state, syncBlackoutButtonUI } from './state.js';
import { setDMX, goNextCue } from './consoleUI.js';
import { stopAllFx, syncFxUIFromState } from './fxEngine.js';
import { scheduleSave } from './persistence.js';

export const MIDI_TARGETS = [
  { id: 'dmx:1', label: 'CH01 — Pan' },
  { id: 'dmx:2', label: 'CH02 — Tilt' },
  { id: 'dmx:3', label: 'CH03 — Pan Fine' },
  { id: 'dmx:4', label: 'CH04 — Tilt Fine' },
  { id: 'dmx:5', label: 'CH05 — P/T Seb.' },
  { id: 'dmx:6', label: 'CH06 — Control' },
  { id: 'dmx:7', label: 'CH07 — Színkerék' },
  { id: 'dmx:8', label: 'CH08 — Tartalék' },
  { id: 'dmx:9', label: 'CH09 — Prizma' },
  { id: 'dmx:10', label: 'CH10 — Prizma Forg.' },
  { id: 'dmx:11', label: 'CH11 — Gobokerék' },
  { id: 'dmx:12', label: 'CH12 — Gobo Forg.' },
  { id: 'dmx:13', label: 'CH13 — Tartalék' },
  { id: 'dmx:14', label: 'CH14 — Fókusz' },
  { id: 'dmx:15', label: 'CH15 — Shutter' },
  { id: 'dmx:16', label: 'CH16 — Dimmer' },
  { id: 'grandMaster', label: 'Grand Master' },
  { id: 'blackout', label: 'Blackout (Gomb)' },
  { id: 'cueGo', label: 'Cue GO (Gomb)' },
  { id: 'fxStop', label: 'FX STOP (Gomb)' },
  { id: 'fxPosSize', label: 'FX Pozíció Méret' },
  { id: 'fxPosSpeed', label: 'FX Pozíció Sebesség' },
  { id: 'fxBeamSize', label: 'FX Fény Mélység' },
  { id: 'chasePlay', label: 'Chase Play/Stop (Gomb)' }
];

const BUTTON_TARGETS = new Set(['blackout', 'cueGo', 'fxStop', 'chasePlay']);
const targetLabelById = Object.fromEntries(MIDI_TARGETS.map(t => [t.id, t.label]));

let midiAccess = null;
let midiLearnActive = false;
let midiLearnTarget = 'dmx:16';
const prevButtonValues = new Map();

export function setMidiLearnState(active, targetId) {
  midiLearnActive = !!active;
  if (targetId) midiLearnTarget = targetId;
  const btn = document.getElementById('btn-midi-learn');
  if (btn) {
    btn.classList.toggle('active', midiLearnActive);
    btn.textContent = midiLearnActive ? '⏳ Várakozás…' : '🎯 MIDI Learn';
  }
}

export function isMidiLearnActive() {
  return midiLearnActive;
}

function applyContinuousTarget(target, val7) {
  const norm = Math.max(0, Math.min(1, val7 / 127));
  if (target.startsWith('dmx:')) {
    const ch = Number(target.slice(4));
    if (ch >= 1 && ch <= 16) setDMX(ch, Math.round(norm * 255), { silentSave: true });
  } else if (target === 'grandMaster') {
    const v = Math.round(norm * 255);
    state.grandMaster = v;
    const gm = document.getElementById('gm-slider');
    const gv = document.getElementById('gm-val');
    if (gm) gm.value = v;
    if (gv) gv.textContent = `${Math.round((v / 255) * 100)}%`;
  } else if (target === 'fxPosSize') {
    state.fx.posSize = Math.round(norm * 90);
    syncFxUIFromState();
  } else if (target === 'fxPosSpeed') {
    state.fx.posSpeed = Number((0.05 + norm * 2.45).toFixed(2));
    syncFxUIFromState();
  } else if (target === 'fxBeamSize') {
    state.fx.beamSize = Math.round(norm * 100);
    syncFxUIFromState();
  }
}

function applyButtonTarget(target) {
  if (target === 'blackout') {
    state.blackout = !state.blackout;
    syncBlackoutButtonUI();
    scheduleSave();
  } else if (target === 'cueGo') {
    goNextCue();
  } else if (target === 'fxStop') {
    stopAllFx();
  } else if (target === 'chasePlay') {
    state.chasePlaying = !state.chasePlaying;
    state.chaseTimer = 999;
    const b = document.getElementById('btn-chase-play');
    if (b) b.textContent = state.chasePlaying ? '■ CHASE STOP' : '▶ CHASE INDÍTÁS';
  }
}

export function handleMidiMessage(dataBytes) {
  if (!dataBytes || dataBytes.length < 2) return null;
  const status = dataBytes[0];
  const type = status & 0xF0;
  const ch = status & 0x0F;
  const num = dataBytes[1] & 0x7F;
  const rawVal = (dataBytes.length >= 3 ? dataBytes[2] : 0) & 0x7F;

  let kind = null;
  let val = rawVal;
  if (type === 0xB0) {
    kind = 'cc';
  } else if (type === 0x90) {
    kind = 'note';
    val = rawVal;
  } else if (type === 0x80) {
    kind = 'note';
    val = 0;
  } else {
    return null;
  }

  const lastEl = document.getElementById('midi-last-msg');
  if (lastEl) lastEl.textContent = `CH${ch + 1} ${kind === 'cc' ? 'CC' : 'NOTE'}#${num} = ${val}`;

  const key = `${kind}:${ch}:${num}`;

  if (midiLearnActive && (kind === 'cc' || val > 0)) {
    const sel = document.getElementById('midi-target-select');
    const target = (sel && sel.value) ? sel.value : midiLearnTarget;
    const list = state.liveIo.midiMappings;
    const existingIdx = list.findIndex(m => m.kind === kind && m.ch === ch && m.num === num && m.target === target);
    const sameSrcIdx = existingIdx >= 0 ? existingIdx : list.findIndex(m => m.kind === kind && m.ch === ch && m.num === num);
    const entry = { kind, ch, num, target };
    if (sameSrcIdx >= 0) list[sameSrcIdx] = entry;
    else list.push(entry);
    setMidiLearnState(false);
    prevButtonValues.set(key, val);
    renderMidiMappings();
    scheduleSave();
    return { learned: entry };
  }

  const prevVal = prevButtonValues.get(key) ?? 0;
  prevButtonValues.set(key, val);

  const list = state.liveIo.midiMappings;
  let matched = 0;
  for (let i = 0; i < list.length; i++) {
    const m = list[i];
    if (m.kind !== kind || m.ch !== ch || m.num !== num) continue;
    matched++;
    if (BUTTON_TARGETS.has(m.target)) {
      const risingEdge = kind === 'note' ? (prevVal === 0 && val > 0) : (prevVal < 64 && val >= 64);
      if (risingEdge) applyButtonTarget(m.target);
    } else {
      applyContinuousTarget(m.target, val);
    }
  }
  return { kind, ch, num, val, matched };
}

function attachMidiInputs() {
  if (!midiAccess) return 0;
  let count = 0;
  midiAccess.inputs.forEach(input => {
    input.onmidimessage = ev => handleMidiMessage(ev.data);
    count++;
  });
  const st = document.getElementById('midi-status');
  if (st) {
    st.dataset.connected = count > 0 ? '1' : '0';
    st.textContent = count > 0 ? `${count} MIDI eszköz aktív` : 'Nincs csatlakoztatott MIDI eszköz';
    st.className = count > 0
      ? 'text-[10px] font-mono-tech text-emerald-400 truncate'
      : 'text-[10px] font-mono-tech text-amber-300 truncate';
  }
  const dot = document.getElementById('liveio-tab-dot');
  if (dot && count > 0) dot.classList.remove('hidden');
  return count;
}

export async function connectMidi() {
  const st = document.getElementById('midi-status');
  if (!navigator.requestMIDIAccess) {
    if (st) {
      st.textContent = 'Web MIDI nem támogatott (Chrome ajánlott)';
      st.className = 'text-[10px] font-mono-tech text-red-400 truncate';
    }
    return false;
  }
  try {
    midiAccess = await navigator.requestMIDIAccess({ sysex: false });
    midiAccess.onstatechange = () => attachMidiInputs();
    attachMidiInputs();
    return true;
  } catch (e) {
    if (st) {
      st.textContent = 'MIDI hozzáférés megtagadva';
      st.className = 'text-[10px] font-mono-tech text-red-400 truncate';
    }
    return false;
  }
}

export function renderMidiMappings() {
  const listEl = document.getElementById('midi-mappings-list');
  if (!listEl) return;
  const list = state.liveIo.midiMappings;
  listEl.innerHTML = '';
  if (!list.length) {
    listEl.innerHTML = '<div class="text-[10px] text-gray-500 text-center py-2">Nincs mentett MIDI leképezés.</div>';
    return;
  }
  list.forEach((m, idx) => {
    const row = document.createElement('div');
    row.className = 'flex items-center justify-between gap-1 bg-[#12151d] border border-[#2a2f3c] rounded px-1.5 py-0.5 text-[10px] font-mono-tech';
    const src = `CH${m.ch + 1} ${m.kind === 'cc' ? 'CC' : 'N'}#${m.num}`;
    const dst = targetLabelById[m.target] || m.target;
    row.innerHTML = `<span class="text-[#00d2ff] shrink-0">${src}</span><span class="text-gray-300 truncate flex-1 text-right pr-1">→ ${dst}</span>`;
    const del = document.createElement('button');
    del.className = 'text-red-400 hover:text-red-200 px-1 shrink-0';
    del.textContent = '✕';
    del.onclick = () => {
      state.liveIo.midiMappings.splice(idx, 1);
      renderMidiMappings();
      scheduleSave();
    };
    row.appendChild(del);
    listEl.appendChild(row);
  });
}

export function syncMidiUIFromState() {
  renderMidiMappings();
}

export function bindMidiUI() {
  const sel = document.getElementById('midi-target-select');
  if (sel && sel.options && sel.options.length === 0) {
    MIDI_TARGETS.forEach(t => {
      const opt = document.createElement('option');
      opt.value = t.id;
      opt.textContent = t.label;
      sel.appendChild(opt);
    });
    sel.value = midiLearnTarget;
  }
  if (sel) {
    sel.addEventListener('change', () => { midiLearnTarget = sel.value; });
  }

  const cBtn = document.getElementById('btn-midi-connect');
  if (cBtn) cBtn.onclick = () => connectMidi();

  const lBtn = document.getElementById('btn-midi-learn');
  if (lBtn) lBtn.onclick = () => setMidiLearnState(!midiLearnActive, sel?.value);

  const clrBtn = document.getElementById('btn-midi-clear');
  if (clrBtn) {
    clrBtn.onclick = () => {
      state.liveIo.midiMappings = [];
      setMidiLearnState(false);
      renderMidiMappings();
      scheduleSave();
    };
  }

  syncMidiUIFromState();
}
