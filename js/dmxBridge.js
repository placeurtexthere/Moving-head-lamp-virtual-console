/* ============================================================================
   WEBSOCKET <-> ART-NET / sACN DMX BRIDGE CLIENT
   Binary wire format (515 bytes): [0x44, proto(0=artnet,1=sacn), univ(0..15), ...512 DMX]
   Also accepts incoming JSON { type: 'dmx', universe, data }.
   Zero-allocation dirty-flag TX limited to 30 Hz (+ 1.0 s keepalive).
   ============================================================================ */
import { state, fixtures, getActiveFixture } from './state.js';
import { syncAllFadersFromState, syncXYPadVisual } from './consoleUI.js';
import { scheduleSave } from './persistence.js';

export function packFixturesToUniverse(fixturesList, mode16Bit, out512) {
  const buf = out512 || new Uint8Array(512);
  buf.fill(0);
  const chCount = mode16Bit ? 16 : 14;
  for (let i = 0; i < fixturesList.length; i++) {
    const fx = fixturesList[i];
    if (!fx || !fx.dmx) continue;
    const base = Math.max(0, (Number(fx.fixtureAddress) || (1 + i * 16)) - 1);
    for (let ch = 1; ch <= chCount; ch++) {
      const idx = base + ch - 1;
      if (idx >= 512) break;
      buf[idx] = fx.dmx[ch] & 0xFF;
    }
  }
  return buf;
}

export function applyUniverseToFixtures(buf512, fixturesList, mode16Bit) {
  if (!buf512 || buf512.length < 1) return false;
  const chCount = mode16Bit ? 16 : 14;
  let changed = false;
  for (let i = 0; i < fixturesList.length; i++) {
    const fx = fixturesList[i];
    if (!fx || !fx.dmx) continue;
    const base = Math.max(0, (Number(fx.fixtureAddress) || (1 + i * 16)) - 1);
    for (let ch = 1; ch <= chCount; ch++) {
      const idx = base + ch - 1;
      if (idx >= buf512.length || idx >= 512) break;
      const val = buf512[idx] & 0xFF;
      if (fx.dmx[ch] !== val) {
        fx.dmx[ch] = val;
        changed = true;
      }
    }
  }
  if (changed) {
    const afx = getActiveFixture();
    if (afx) {
      for (let i = 1; i <= 16; i++) state.dmx[i] = afx.dmx[i];
    }
    syncAllFadersFromState();
    syncXYPadVisual();
  }
  return changed;
}

let ws = null;
let connected = false;
let txTimer = 0;
let keepaliveTimer = 0;
let rateTimer = 0;
let txCount = 0;
let rxCount = 0;

const txPacket = new Uint8Array(515);
const txUniverse = new Uint8Array(512);
const lastSentUniverse = new Uint8Array(512);
let hasSentOnce = false;

function setBridgeStatus(text, isConn = false, isErr = false) {
  const el = document.getElementById('bridge-status');
  if (el) {
    el.dataset.connected = isConn ? '1' : '0';
    el.textContent = text;
    el.className = isErr
      ? 'text-[10px] font-mono-tech text-red-400 truncate'
      : (isConn ? 'text-[10px] font-mono-tech text-emerald-400 truncate' : 'text-[10px] font-mono-tech text-gray-400 truncate');
  }
  const btn = document.getElementById('btn-bridge-toggle');
  if (btn) {
    btn.textContent = isConn ? '■ Kapcsolat bontása' : '🔌 Csatlakozás';
    btn.className = isConn
      ? 'px-2.5 py-1 rounded text-[11px] font-bold bg-red-950/70 hover:bg-red-900/80 border border-red-500/50 text-red-300 shrink-0'
      : 'px-2.5 py-1 rounded text-[11px] font-bold bg-emerald-900/60 hover:bg-emerald-800/70 border border-emerald-500/50 text-emerald-300 shrink-0';
  }
  const dot = document.getElementById('liveio-tab-dot');
  if (dot && isConn) dot.classList.remove('hidden');
}

export function disconnectBridge() {
  if (ws) {
    try { ws.close(); } catch (e) {}
    ws = null;
  }
  connected = false;
  hasSentOnce = false;
  setBridgeStatus('Leválasztva');
  const rate = document.getElementById('bridge-rate');
  if (rate) rate.textContent = 'TX 0 / RX 0 Hz';
}

export function connectBridge() {
  disconnectBridge();
  const cfg = state.liveIo.bridge;
  const url = String(cfg.url || 'ws://127.0.0.1:8088').trim();
  if (!url.startsWith('ws://') && !url.startsWith('wss://')) {
    setBridgeStatus('Hibás URL (ws:// vagy wss:// szükséges)', false, true);
    return false;
  }
  setBridgeStatus('Csatlakozás…');
  try {
    ws = new WebSocket(url);
    ws.binaryType = 'arraybuffer';
    ws.onopen = () => {
      connected = true;
      hasSentOnce = false;
      txTimer = 1;
      setBridgeStatus(`Kapcsolódva (${cfg.protocol.toUpperCase()} U${cfg.universe})`, true);
    };
    ws.onmessage = ev => {
      const dir = state.liveIo.bridge.direction;
      if (dir !== 'in' && dir !== 'both') return;
      if (ev.data instanceof ArrayBuffer) {
        const view = new Uint8Array(ev.data);
        if (view.length >= 515 && view[0] === 0x44) {
          if (view[2] === state.liveIo.bridge.universe) {
            applyUniverseToFixtures(view.subarray(3, 515), fixtures, state.mode16Bit);
            rxCount++;
          }
        }
      } else if (typeof ev.data === 'string') {
        try {
          const msg = JSON.parse(ev.data);
          if (msg && msg.type === 'dmx' && Array.isArray(msg.data) && Number(msg.universe ?? 0) === state.liveIo.bridge.universe) {
            applyUniverseToFixtures(msg.data, fixtures, state.mode16Bit);
            rxCount++;
          }
        } catch (e) {}
      }
    };
    ws.onerror = () => {
      setBridgeStatus('Híd nem elérhető (indítsd: node tools/dmx-bridge.mjs)', false, true);
    };
    ws.onclose = () => {
      const wasConnected = connected;
      connected = false;
      ws = null;
      if (wasConnected) setBridgeStatus('Kapcsolat bontva');
    };
    return true;
  } catch (e) {
    setBridgeStatus('WebSocket indítási hiba', false, true);
    return false;
  }
}

export function stepDmxBridge(dt) {
  if (!connected || !ws || ws.readyState !== 1) return;
  const cfg = state.liveIo.bridge;
  txTimer += dt;
  keepaliveTimer += dt;
  rateTimer += dt;

  if ((cfg.direction === 'out' || cfg.direction === 'both') && txTimer >= (1 / 30)) {
    txTimer = 0;
    packFixturesToUniverse(fixtures, state.mode16Bit, txUniverse);
    let dirty = !hasSentOnce || keepaliveTimer >= 1.0;
    if (!dirty) {
      for (let i = 0; i < 512; i++) {
        if (txUniverse[i] !== lastSentUniverse[i]) { dirty = true; break; }
      }
    }
    if (dirty) {
      keepaliveTimer = 0;
      hasSentOnce = true;
      lastSentUniverse.set(txUniverse);
      txPacket[0] = 0x44;
      txPacket[1] = cfg.protocol === 'sacn' ? 1 : 0;
      txPacket[2] = Math.max(0, Math.min(15, Math.round(Number(cfg.universe) || 0)));
      txPacket.set(txUniverse, 3);
      try {
        ws.send(txPacket);
        txCount++;
      } catch (e) {}
    }
  }

  if (rateTimer >= 1.0) {
    const rate = document.getElementById('bridge-rate');
    if (rate) rate.textContent = `TX ${Math.round(txCount / rateTimer)} / RX ${Math.round(rxCount / rateTimer)} Hz`;
    txCount = 0;
    rxCount = 0;
    rateTimer = 0;
  }
}

export function syncBridgeUIFromState() {
  const cfg = state.liveIo.bridge;
  const urlEl = document.getElementById('bridge-url');
  if (urlEl && urlEl.value !== cfg.url) urlEl.value = cfg.url;

  document.querySelectorAll('[data-bridge-proto]').forEach(b => {
    b.classList.toggle('active', b.dataset.bridgeProto === cfg.protocol);
  });
  document.querySelectorAll('[data-bridge-dir]').forEach(b => {
    b.classList.toggle('cyan-active', b.dataset.bridgeDir === cfg.direction);
  });
  const uniEl = document.getElementById('bridge-universe');
  const uniVal = document.getElementById('bridge-universe-val');
  if (uniEl) uniEl.value = cfg.universe;
  if (uniVal) uniVal.textContent = `U${cfg.universe}`;
}

export function bindBridgeUI() {
  const btn = document.getElementById('btn-bridge-toggle');
  if (btn) btn.onclick = () => (connected ? disconnectBridge() : connectBridge());

  const urlEl = document.getElementById('bridge-url');
  if (urlEl) {
    const onUrl = () => {
      state.liveIo.bridge.url = urlEl.value.trim() || 'ws://127.0.0.1:8088';
      scheduleSave();
    };
    urlEl.addEventListener('change', onUrl);
  }

  document.querySelectorAll('[data-bridge-proto]').forEach(b => {
    b.onclick = () => {
      state.liveIo.bridge.protocol = b.dataset.bridgeProto === 'sacn' ? 'sacn' : 'artnet';
      hasSentOnce = false;
      syncBridgeUIFromState();
      if (connected) setBridgeStatus(`Kapcsolódva (${state.liveIo.bridge.protocol.toUpperCase()} U${state.liveIo.bridge.universe})`, true);
      scheduleSave();
    };
  });

  document.querySelectorAll('[data-bridge-dir]').forEach(b => {
    b.onclick = () => {
      const d = b.dataset.bridgeDir;
      state.liveIo.bridge.direction = ['out', 'in', 'both'].includes(d) ? d : 'out';
      hasSentOnce = false;
      syncBridgeUIFromState();
      scheduleSave();
    };
  });

  const uniEl = document.getElementById('bridge-universe');
  if (uniEl) {
    const onUni = () => {
      state.liveIo.bridge.universe = Math.max(0, Math.min(15, Math.round(Number(uniEl.value) || 0)));
      hasSentOnce = false;
      syncBridgeUIFromState();
      if (connected) setBridgeStatus(`Kapcsolódva (${state.liveIo.bridge.protocol.toUpperCase()} U${state.liveIo.bridge.universe})`, true);
      scheduleSave();
    };
    uniEl.addEventListener('input', onUni);
    uniEl.addEventListener('change', onUni);
  }

  syncBridgeUIFromState();
}
