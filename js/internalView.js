/* ============================================================================
   LIVE 2D INTERNAL MECHANICS CANVAS ("GÉP BELSEJE")
   ============================================================================ */
import { MH_COLORS } from './config.js';
import { state } from './state.js';
import { getGoboForSlot, getGoboConfigVersion } from './gobos.js';

let lastInternalKey = '';

export function renderInternalCanvas() {
  const win = document.getElementById('internal-window');
  const body = document.getElementById('internal-body');
  const canvas = document.getElementById('internal-canvas');
  if (!canvas || !win || !body || win.classList.contains('hidden') || body.classList.contains('hidden') || state.internalTab !== 'opt') return;

  const effOut = (!state.power || state.blackout) ? 0 : state.dimmerVal * state.lampIntensity * state.shutterOpenAmount;
  const key = [
    state.power ? 1 : 0,
    state.lampOn ? 1 : 0,
    Math.round(state.lampIntensity * 100),
    Math.round(effOut * 100),
    Math.round(state.colorWheelPos * 50),
    Math.round(state.goboWheelPos * 50),
    Math.round(state.goboAngle * 25),
    Math.round(state.shutterOpenAmount * 50),
    Math.round(state.focusDmx * 2),
    state.optimalFocusDmx,
    Math.round(state.prismPos * 100),
    state.prismPos > 0.001 ? Math.round(state.prismAngle * 25) : 0,
    Math.round(state.lastHitDist * 10),
    getGoboConfigVersion()
  ].join('|');
  if (key === lastInternalKey) return;
  lastInternalKey = key;

  const ctx = canvas.getContext('2d');
  const W = canvas.width, H = canvas.height;
  ctx.fillStyle = '#090b0f'; ctx.fillRect(0, 0, W, H);

  const cy = 84;
  const cIdx = ((Math.round(state.colorWheelPos) % 12) + 12) % 12;
  const col = MH_COLORS[cIdx];
  const gIdx = ((Math.round(state.goboWheelPos) % 7) + 7) % 7;

  ctx.font = 'bold 8.5px JetBrains Mono, monospace';

  // Light path
  if (state.power && state.lampIntensity > 0.02) {
    ctx.fillStyle = `rgba(255,250,235,${0.25 * state.lampIntensity})`;
    ctx.beginPath(); ctx.moveTo(22, cy); ctx.lineTo(74, cy-14); ctx.lineTo(74, cy+14); ctx.closePath(); ctx.fill();
    ctx.fillStyle = col.hex; ctx.globalAlpha = 0.35 * state.lampIntensity;
    ctx.fillRect(74, cy-12, 34, 24);
    if (effOut > 0.01) {
      ctx.globalAlpha = 0.42 * effOut;
      ctx.fillRect(108, cy-12, 154, 24);
    }
    ctx.globalAlpha = 1;
  }

  // Bulb
  ctx.fillStyle = state.lampOn ? '#fff7d6' : '#374151';
  ctx.beginPath(); ctx.arc(20, cy, 7, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#9ca3af'; ctx.fillText('MSD', 11, 118);

  // Color Wheel
  const cwX = 72, cwY = 54;
  ctx.strokeStyle = '#4b5563'; ctx.lineWidth = 1.5;
  ctx.beginPath(); ctx.arc(cwX, cwY, 22, 0, Math.PI * 2); ctx.stroke();
  MH_COLORS.forEach((c, i) => {
    const a = (i / 12) * Math.PI * 2 - (state.colorWheelPos / 12) * Math.PI * 2 + Math.PI / 2;
    ctx.fillStyle = c.hex;
    ctx.beginPath(); ctx.arc(cwX + Math.cos(a)*15, cwY + Math.sin(a)*15, 3.6, 0, Math.PI * 2); ctx.fill();
  });
  ctx.fillStyle = '#cbd5e1'; ctx.fillText('Szín', 60, 118);

  // Shutter Blades
  const shX = 110, gap = state.shutterOpenAmount * 13;
  ctx.fillStyle = '#e5e7eb';
  ctx.fillRect(shX - 3, cy - 22, 6, 20 - gap);
  ctx.fillRect(shX - 3, cy + 2 + gap, 6, 20 - gap);
  ctx.fillStyle = '#cbd5e1'; ctx.fillText('Shut', 99, 118);

  // Gobo Wheel
  const gwX = 152, gwY = 54;
  ctx.strokeStyle = '#6b7280'; ctx.lineWidth = 1.5;
  ctx.beginPath(); ctx.arc(gwX, gwY, 22, 0, Math.PI * 2); ctx.stroke();
  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * Math.PI * 2 - (state.goboWheelPos / 7) * Math.PI * 2 + Math.PI / 2;
    const gx = gwX + Math.cos(a)*14, gy = gwY + Math.sin(a)*14;
    ctx.fillStyle = i === gIdx ? '#ff7a18' : '#374151';
    ctx.beginPath(); ctx.arc(gx, gy, 4.5, 0, Math.PI * 2); ctx.fill();
    if (i === gIdx) {
      ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.2;
      ctx.beginPath(); ctx.moveTo(gx, gy); ctx.lineTo(gx + Math.cos(state.goboAngle)*4.5, gy + Math.sin(state.goboAngle)*4.5); ctx.stroke();
    }
  }
  ctx.fillStyle = '#cbd5e1'; ctx.fillText('Gobo', 140, 118);

  // Focus Lens
  const focX = 186 + (state.focusDmx / 255) * 20;
  ctx.strokeStyle = '#00d2ff'; ctx.lineWidth = 2.5;
  ctx.beginPath(); ctx.ellipse(focX, cy, 3.5, 18, 0, 0, Math.PI * 2); ctx.stroke();
  ctx.fillStyle = '#00d2ff'; ctx.fillText(`F:${Math.round(state.focusDmx)}`, 184, 118);

  // 3-Facet Prism (slides continuously into beam path)
  const prY = cy - (1 - state.prismPos) * 30;
  ctx.save(); ctx.translate(232, prY); ctx.rotate(state.prismAngle);
  ctx.strokeStyle = state.prismPos > 0.05 ? '#00d2ff' : '#4b5563'; ctx.lineWidth = 2;
  ctx.beginPath();
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2;
    if (i === 0) ctx.moveTo(Math.cos(a)*11, Math.sin(a)*11); else ctx.lineTo(Math.cos(a)*11, Math.sin(a)*11);
  }
  ctx.closePath(); ctx.stroke(); ctx.restore();
  ctx.fillStyle = state.prismPos > 0.05 ? '#00d2ff' : '#6b7280';
  ctx.fillText(state.prismPos >= 0.95 ? '3×BE' : (state.prismPos <= 0.05 ? 'PrKI' : '3×MOZ'), 220, 118);

  // Objective Lens
  ctx.strokeStyle = '#9ca3af'; ctx.lineWidth = 2.5;
  ctx.beginPath(); ctx.ellipse(258, cy, 4, 22, 0, 0, Math.PI * 2); ctx.stroke();

  // Bottom bar
  ctx.fillStyle = '#141720'; ctx.fillRect(0, 144, W, 32);
  ctx.fillStyle = '#9ca3af';
  ctx.fillText(`DIM:${Math.round(effOut*100)}% | OPT.FÓK:${state.optimalFocusDmx} | TÁV:${state.lastHitDist.toFixed(1)}m`, 8, 164);

  document.getElementById('preview-gobo-lbl').textContent = `G${gIdx}: ${getGoboForSlot(gIdx).name}`;
}
