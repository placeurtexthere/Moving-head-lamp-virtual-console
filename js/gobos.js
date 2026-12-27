/* ============================================================================
   32-GOBO CATALOG, PRESETS, STORAGE & PROCEDURAL 2D CANVAS RENDERER
   ============================================================================ */

// 32-Gobo Rich Catalog (18 Metal, 9 Dichroic Glass, 5 Textured Glass)
export const GOBO_CATALOG = [
  // 18 FÉM GOBO (type: 'metal')
  { id: 'metal_star5',        name: '5-ágú csillag',          type: 'metal' },
  { id: 'metal_turbine',      name: '6-lapátos turbina',      type: 'metal' },
  { id: 'metal_dots19',       name: '19 pontos mátrix',       type: 'metal' },
  { id: 'metal_bars_diamond', name: '5 réses rács + gyémánt', type: 'metal' },
  { id: 'metal_biohazard',    name: '3-lapátos sugár',        type: 'metal' },
  { id: 'metal_bullseye',     name: 'Koncentrikus gyűrűk',    type: 'metal' },
  { id: 'metal_tri_grid',     name: 'Háromszög prizmarács',   type: 'metal' },
  { id: 'metal_moon_stars',   name: 'Félhold és csillagok',   type: 'metal' },
  { id: 'metal_beam_line',    name: 'Fényhasáb (Vonal)',      type: 'metal' },
  { id: 'metal_spiderweb',    name: 'Pókháló',                type: 'metal' },
  { id: 'metal_foliage',      name: 'Lombkorona (Foliage)',   type: 'metal' },
  { id: 'metal_window',       name: 'Íves ablakrács',         type: 'metal' },
  { id: 'metal_gear',         name: 'Fogaskerék',             type: 'metal' },
  { id: 'metal_sunburst',     name: 'Napkorong (12 sugár)',   type: 'metal' },
  { id: 'metal_honeycomb',    name: 'Méhsejt (Hatszög)',      type: 'metal' },
  { id: 'metal_crosshair',    name: '4-es kvadráns kapu',     type: 'metal' },
  { id: 'metal_spiral',       name: 'Tribal spirál',          type: 'metal' },
  { id: 'metal_starfield',    name: 'Csillagmező (Pinholes)', type: 'metal' },

  // 9 DIKROIKUS ÜVEG GOBO (type: 'dichroic')
  { id: 'dichro_rosette',     name: 'Dikroikus rozetta',      type: 'dichroic' },
  { id: 'dichro_stained',     name: 'Ólomüveg mozaik',        type: 'dichroic' },
  { id: 'dichro_sunset',      name: 'Naplemente hullám',      type: 'dichroic' },
  { id: 'dichro_crystal',     name: 'Prizma kristály',        type: 'dichroic' },
  { id: 'dichro_lava',        name: 'Tűz & Láva',             type: 'dichroic' },
  { id: 'dichro_ice',         name: 'Jégkristály',            type: 'dichroic' },
  { id: 'dichro_neon_rings',  name: 'Neon gyűrűk',            type: 'dichroic' },
  { id: 'dichro_galaxy',      name: 'Galaxis örvény',         type: 'dichroic' },
  { id: 'dichro_checker',     name: 'Szivárvány mátrix',      type: 'dichroic' },

  // 5 TEXTÚRÁLT ÜVEG GOBO (type: 'textured')
  { id: 'tex_spiral',         name: 'Textúrált üveg spirál',  type: 'textured' },
  { id: 'tex_water',          name: 'Vízfodrozódás (Ripple)', type: 'textured' },
  { id: 'tex_flame',          name: 'Láng textúra (Flame)',   type: 'textured' },
  { id: 'tex_frost',          name: 'Tört jég (Cracked Ice)', type: 'textured' },
  { id: 'tex_cloud',          name: 'Felhő / Köd Breakup',    type: 'textured' }
];

export const GOBO_BY_ID = Object.fromEntries(GOBO_CATALOG.map(g => [g.id, g]));
export const GOBO_OPEN = { id: 'open', name: 'Nyitott', type: 'open' };

export const GOBO_PRESETS = {
  factory: ['dichro_rosette', 'tex_spiral', 'metal_star5', 'metal_turbine', 'metal_dots19', 'metal_bars_diamond'],
  club:    ['metal_beam_line', 'metal_turbine', 'metal_biohazard', 'metal_bullseye', 'metal_star5', 'metal_crosshair'],
  theater: ['tex_water', 'tex_flame', 'tex_frost', 'tex_cloud', 'metal_foliage', 'metal_window'],
  dichro:  ['dichro_rosette', 'dichro_stained', 'dichro_sunset', 'dichro_crystal', 'dichro_lava', 'dichro_galaxy']
};

const STORAGE_KEY = 'mh660_custom_gobos_v1';

function loadInstalledGobos() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const arr = JSON.parse(raw);
      if (Array.isArray(arr) && arr.length === 6 && arr.every(id => GOBO_BY_ID[id])) return arr;
    }
  } catch (e) {}
  return [...GOBO_PRESETS.factory];
}

export const installedGobos = loadInstalledGobos();
const goboCanvasCache = new Map();
let goboConfigVersion = 1;

export function getGoboConfigVersion() {
  return goboConfigVersion;
}

export function bumpGoboConfigVersion() {
  goboConfigVersion++;
}

export function persistInstalledGobos() {
  goboConfigVersion++;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(installedGobos));
  } catch (e) {}
}

export function setInstalledGobos(newList) {
  for (let i = 0; i < 6; i++) {
    if (GOBO_BY_ID[newList[i]]) installedGobos[i] = newList[i];
  }
  goboConfigVersion++;
}

export function getGoboForSlot(slotIdx) {
  if (slotIdx <= 0) return GOBO_OPEN;
  return GOBO_BY_ID[installedGobos[Math.min(5, slotIdx - 1)]] || GOBO_OPEN;
}

export function getSlotDmxCenter(slotIdx) {
  return slotIdx * 32 + 16; // 0:16, 1:48, 2:80, 3:112, 4:144, 5:176, 6:208
}

function drawRoundedRectPath(ctx, x, y, w, h, rad) {
  if (typeof ctx.roundRect === 'function') {
    ctx.roundRect(x, y, w, h, rad);
    return;
  }
  const rr = Math.min(rad, w / 2, h / 2);
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

// Draw any single gobo centered at (0,0) with radius r onto opaque black
export function drawGoboPatternById(ctx, goboId, r) {
  ctx.save();
  if (goboId === 'open') {
    ctx.fillStyle = '#ffffff';
    ctx.beginPath(); ctx.arc(0, 0, r, 0, Math.PI * 2); ctx.fill();
  }
  // === 18 METAL GOBOS ===
  else if (goboId === 'metal_star5') {
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2 - Math.PI / 2;
      const rad = i % 2 === 0 ? r * 0.64 : r * 0.26;
      if (i === 0) ctx.moveTo(Math.cos(a) * rad, Math.sin(a) * rad);
      else ctx.lineTo(Math.cos(a) * rad, Math.sin(a) * rad);
    }
    ctx.closePath(); ctx.fill();
    ctx.strokeStyle = '#ffffff'; ctx.lineWidth = r * 0.065; ctx.setLineDash([r * 0.16, r * 0.11]);
    ctx.beginPath(); ctx.arc(0, 0, r * 0.88, 0, Math.PI * 2); ctx.stroke(); ctx.setLineDash([]);
    for (let i = 0; i < 5; i++) {
      const a = ((i + 0.5) / 5) * Math.PI * 2 - Math.PI / 2;
      ctx.beginPath(); ctx.arc(Math.cos(a) * r * 0.62, Math.sin(a) * r * 0.62, r * 0.085, 0, Math.PI * 2); ctx.fill();
    }
  } else if (goboId === 'metal_turbine') {
    ctx.fillStyle = '#ffffff';
    for (let i = 0; i < 6; i++) {
      ctx.save(); ctx.rotate((i / 6) * Math.PI * 2);
      ctx.beginPath();
      ctx.moveTo(r * 0.22, -r * 0.06);
      ctx.quadraticCurveTo(r * 0.56, -r * 0.30, r * 0.92, -r * 0.05);
      ctx.arc(0, 0, r * 0.92, -0.05, 0.30);
      ctx.quadraticCurveTo(r * 0.54, r * 0.02, r * 0.22, r * 0.10);
      ctx.closePath(); ctx.fill(); ctx.restore();
    }
    ctx.fillStyle = '#000000'; ctx.beginPath(); ctx.arc(0, 0, r * 0.22, 0, Math.PI * 2); ctx.fill();
  } else if (goboId === 'metal_dots19') {
    ctx.fillStyle = '#ffffff';
    const dotR = r * 0.088;
    ctx.beginPath(); ctx.arc(0, 0, dotR * 1.15, 0, Math.PI * 2); ctx.fill();
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      ctx.beginPath(); ctx.arc(Math.cos(a) * r * 0.40, Math.sin(a) * r * 0.40, dotR, 0, Math.PI * 2); ctx.fill();
    }
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      ctx.beginPath(); ctx.arc(Math.cos(a) * r * 0.78, Math.sin(a) * r * 0.78, dotR * 0.92, 0, Math.PI * 2); ctx.fill();
    }
  } else if (goboId === 'metal_bars_diamond') {
    ctx.fillStyle = '#ffffff';
    const barW = r * 0.125;
    for (let i = -2; i <= 2; i++) ctx.fillRect(i * r * 0.32 - barW / 2, -r * 0.92, barW, r * 1.84);
    ctx.fillStyle = '#000000';
    ctx.beginPath(); ctx.moveTo(0, -r * 0.48); ctx.lineTo(r * 0.48, 0); ctx.lineTo(0, r * 0.48); ctx.lineTo(-r * 0.48, 0); ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.beginPath(); ctx.moveTo(0, -r * 0.32); ctx.lineTo(r * 0.32, 0); ctx.lineTo(0, r * 0.32); ctx.lineTo(-r * 0.32, 0); ctx.closePath(); ctx.fill();
  } else if (goboId === 'metal_biohazard') {
    ctx.fillStyle = '#ffffff';
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2 - Math.PI / 2;
      ctx.beginPath(); ctx.arc(Math.cos(a) * r * 0.42, Math.sin(a) * r * 0.42, r * 0.38, 0, Math.PI * 2); ctx.fill();
    }
    ctx.fillStyle = '#000000';
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2 - Math.PI / 2;
      ctx.beginPath(); ctx.arc(Math.cos(a) * r * 0.56, Math.sin(a) * r * 0.56, r * 0.25, 0, Math.PI * 2); ctx.fill();
    }
    ctx.beginPath(); ctx.arc(0, 0, r * 0.18, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#ffffff'; ctx.lineWidth = r * 0.06;
    ctx.beginPath(); ctx.arc(0, 0, r * 0.25, 0, Math.PI * 2); ctx.stroke();
  } else if (goboId === 'metal_bullseye') {
    ctx.strokeStyle = '#ffffff'; ctx.lineWidth = r * 0.09;
    [0.24, 0.47, 0.70, 0.91].forEach(f => { ctx.beginPath(); ctx.arc(0, 0, r * f, 0, Math.PI * 2); ctx.stroke(); });
    ctx.strokeStyle = '#000000'; ctx.lineWidth = r * 0.07;
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
      ctx.beginPath(); ctx.moveTo(Math.cos(a) * r * 0.15, Math.sin(a) * r * 0.15); ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r); ctx.stroke();
    }
  } else if (goboId === 'metal_tri_grid') {
    ctx.fillStyle = '#ffffff';
    const s = r * 0.36;
    for (let row = -3; row <= 3; row++) {
      for (let col = -3; col <= 3; col++) {
        const cx = col * s + (row % 2 ? s * 0.5 : 0);
        const cy = row * s * 0.86;
        if (Math.hypot(cx, cy) > r * 0.78) continue;
        ctx.beginPath();
        ctx.moveTo(cx, cy - s * 0.42); ctx.lineTo(cx + s * 0.38, cy + s * 0.30); ctx.lineTo(cx - s * 0.38, cy + s * 0.30);
        ctx.closePath(); ctx.fill();
      }
    }
  } else if (goboId === 'metal_moon_stars') {
    ctx.fillStyle = '#ffffff';
    ctx.beginPath(); ctx.arc(-r * 0.16, 0, r * 0.56, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#000000';
    ctx.beginPath(); ctx.arc(r * 0.08, -r * 0.10, r * 0.48, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#ffffff';
    const stars = [[0.42,-0.45,0.12],[0.62,-0.10,0.09],[0.38,0.22,0.10],[0.55,0.48,0.08],[0.15,0.58,0.07],[0.12,-0.62,0.08],[0.70,0.22,0.06]];
    stars.forEach(([sx, sy, sr]) => {
      ctx.beginPath();
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2;
        const rad = i % 2 === 0 ? r * sr : r * sr * 0.38;
        if (i === 0) ctx.moveTo(sx * r + Math.cos(a) * rad, sy * r + Math.sin(a) * rad);
        else ctx.lineTo(sx * r + Math.cos(a) * rad, sy * r + Math.sin(a) * rad);
      }
      ctx.closePath(); ctx.fill();
    });
  } else if (goboId === 'metal_beam_line') {
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    drawRoundedRectPath(ctx, -r * 0.94, -r * 0.085, r * 1.88, r * 0.17, r * 0.08);
    ctx.fill();
  } else if (goboId === 'metal_spiderweb') {
    ctx.strokeStyle = '#ffffff'; ctx.lineWidth = r * 0.04;
    const spokes = 10;
    for (let i = 0; i < spokes; i++) {
      const a = (i / spokes) * Math.PI * 2;
      ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(Math.cos(a) * r * 0.95, Math.sin(a) * r * 0.95); ctx.stroke();
    }
    [0.24, 0.46, 0.68, 0.88].forEach(rad => {
      for (let i = 0; i < spokes; i++) {
        const a0 = (i / spokes) * Math.PI * 2, a1 = ((i + 1) / spokes) * Math.PI * 2, am = (a0 + a1) / 2;
        ctx.beginPath();
        ctx.moveTo(Math.cos(a0) * r * rad, Math.sin(a0) * r * rad);
        ctx.quadraticCurveTo(Math.cos(am) * r * rad * 0.86, Math.sin(am) * r * rad * 0.86, Math.cos(a1) * r * rad, Math.sin(a1) * r * rad);
        ctx.stroke();
      }
    });
  } else if (goboId === 'metal_foliage') {
    ctx.fillStyle = '#ffffff';
    const leaves = [
      [-0.45,-0.35,0.22,0.11,0.4],[0.10,-0.55,0.24,0.12,-0.5],[0.52,-0.25,0.20,0.10,0.8],
      [-0.60,0.15,0.23,0.11,-0.3],[-0.10,-0.05,0.25,0.12,0.2],[0.38,0.18,0.24,0.11,-0.7],
      [-0.35,0.52,0.22,0.11,0.6],[0.18,0.58,0.21,0.10,-0.2],[0.62,0.42,0.16,0.08,0.9],
      [-0.18,-0.62,0.16,0.08,1.1],[-0.62,-0.12,0.15,0.08,-0.9],[0.15,0.28,0.16,0.08,0.5]
    ];
    leaves.forEach(([lx, ly, rx, ry, rot]) => {
      ctx.save(); ctx.translate(lx * r, ly * r); ctx.rotate(rot);
      ctx.beginPath(); ctx.ellipse(0, 0, rx * r, ry * r, 0, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
    });
  } else if (goboId === 'metal_window') {
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(0, -r * 0.15, r * 0.65, Math.PI, 0);
    ctx.lineTo(r * 0.65, r * 0.72); ctx.lineTo(-r * 0.65, r * 0.72); ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#000000';
    ctx.fillRect(-r * 0.045, -r * 0.85, r * 0.09, r * 1.65);
    ctx.fillRect(-r * 0.70, -r * 0.18, r * 1.40, r * 0.09);
    ctx.fillRect(-r * 0.70, r * 0.28, r * 1.40, r * 0.09);
  } else if (goboId === 'metal_gear') {
    ctx.fillStyle = '#ffffff';
    const teeth = 12;
    ctx.beginPath();
    for (let i = 0; i < teeth * 4; i++) {
      const a = (i / (teeth * 4)) * Math.PI * 2;
      const rad = (i % 4 === 1 || i % 4 === 2) ? r * 0.92 : r * 0.72;
      if (i === 0) ctx.moveTo(Math.cos(a) * rad, Math.sin(a) * rad);
      else ctx.lineTo(Math.cos(a) * rad, Math.sin(a) * rad);
    }
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#000000';
    ctx.beginPath(); ctx.arc(0, 0, r * 0.52, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#ffffff';
    for (let i = 0; i < 6; i++) {
      ctx.save(); ctx.rotate((i / 6) * Math.PI * 2);
      ctx.fillRect(-r * 0.06, 0, r * 0.12, r * 0.56); ctx.restore();
    }
    ctx.beginPath(); ctx.arc(0, 0, r * 0.20, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#000000'; ctx.beginPath(); ctx.arc(0, 0, r * 0.09, 0, Math.PI * 2); ctx.fill();
  } else if (goboId === 'metal_sunburst') {
    ctx.fillStyle = '#ffffff';
    ctx.beginPath(); ctx.arc(0, 0, r * 0.30, 0, Math.PI * 2); ctx.fill();
    for (let i = 0; i < 12; i++) {
      ctx.save(); ctx.rotate((i / 12) * Math.PI * 2);
      ctx.beginPath(); ctx.moveTo(r * 0.36, -r * 0.08); ctx.lineTo(r * 0.94, 0); ctx.lineTo(r * 0.36, r * 0.08); ctx.closePath(); ctx.fill();
      ctx.restore();
    }
  } else if (goboId === 'metal_honeycomb') {
    ctx.fillStyle = '#ffffff';
    const hr = r * 0.20, dx = hr * 1.85, dy = hr * 1.60;
    for (let row = -3; row <= 3; row++) {
      for (let col = -3; col <= 3; col++) {
        const cx = col * dx + (row % 2 ? dx / 2 : 0), cy = row * dy;
        if (Math.hypot(cx, cy) > r * 0.78) continue;
        ctx.beginPath();
        for (let i = 0; i < 6; i++) {
          const a = (i / 6) * Math.PI * 2 + Math.PI / 6;
          if (i === 0) ctx.moveTo(cx + Math.cos(a) * hr * 0.84, cy + Math.sin(a) * hr * 0.84);
          else ctx.lineTo(cx + Math.cos(a) * hr * 0.84, cy + Math.sin(a) * hr * 0.84);
        }
        ctx.closePath(); ctx.fill();
      }
    }
  } else if (goboId === 'metal_crosshair') {
    ctx.fillStyle = '#ffffff';
    for (let i = 0; i < 4; i++) {
      const a0 = (i / 4) * Math.PI * 2 + 0.16, a1 = ((i + 1) / 4) * Math.PI * 2 - 0.16;
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.88, a0, a1);
      ctx.arc(0, 0, r * 0.34, a1, a0, true);
      ctx.closePath(); ctx.fill();
    }
    ctx.strokeStyle = '#ffffff'; ctx.lineWidth = r * 0.05;
    ctx.beginPath(); ctx.arc(0, 0, r * 0.18, 0, Math.PI * 2); ctx.stroke();
  } else if (goboId === 'metal_spiral') {
    ctx.strokeStyle = '#ffffff'; ctx.lineWidth = r * 0.12; ctx.lineCap = 'round';
    for (let i = 0; i < 3; i++) {
      const baseA = (i / 3) * Math.PI * 2;
      ctx.beginPath();
      for (let t = 0.14; t <= 0.90; t += 0.03) {
        const a = baseA + t * 3.4;
        if (t === 0.14) ctx.moveTo(Math.cos(a) * t * r, Math.sin(a) * t * r);
        else ctx.lineTo(Math.cos(a) * t * r, Math.sin(a) * t * r);
      }
      ctx.stroke();
    }
  } else if (goboId === 'metal_starfield') {
    ctx.fillStyle = '#ffffff';
    for (let i = 1; i <= 46; i++) {
      const a = i * 2.399963; // golden angle
      const rad = Math.sqrt(i / 46) * r * 0.90;
      const sr = r * (0.025 + ((i * 7) % 5) * 0.011);
      ctx.beginPath(); ctx.arc(Math.cos(a) * rad, Math.sin(a) * rad, sr, 0, Math.PI * 2); ctx.fill();
    }
  }

  // === 9 DICHROIC MULTICOLOR GLASS GOBOS ===
  else if (goboId === 'dichro_rosette') {
    const petals = ['#ff2a55', '#00e5ff', '#ffdd00', '#7c4dff', '#00ff88', '#ff6d00', '#ff44cc', '#44aaff'];
    for (let i = 0; i < 8; i++) {
      ctx.fillStyle = petals[i];
      ctx.beginPath(); ctx.moveTo(0, 0);
      ctx.arc(0, 0, r * 0.96, (i / 8) * Math.PI * 2, ((i + 1) / 8) * Math.PI * 2);
      ctx.closePath(); ctx.fill();
    }
    ctx.strokeStyle = '#000000'; ctx.lineWidth = r * (14 / 224);
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r); ctx.stroke();
    }
    ctx.beginPath(); ctx.arc(0, 0, r * 0.96, 0, Math.PI * 2); ctx.stroke();
    ctx.fillStyle = '#000000'; ctx.beginPath(); ctx.arc(0, 0, r * 0.34, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#ffd700'; ctx.beginPath(); ctx.arc(0, 0, r * 0.22, 0, Math.PI * 2); ctx.fill();
  } else if (goboId === 'dichro_stained') {
    const cols = ['#e11d48', '#2563eb', '#f59e0b', '#10b981', '#9333ea', '#06b6d4', '#f97316', '#ec4899'];
    for (let i = 0; i < 8; i++) {
      const a0 = (i / 8) * Math.PI * 2, a1 = ((i + 1) / 8) * Math.PI * 2;
      ctx.fillStyle = cols[i];
      ctx.beginPath(); ctx.moveTo(0, 0); ctx.arc(0, 0, r * 0.94, a0, a1); ctx.closePath(); ctx.fill();
      ctx.fillStyle = cols[(i + 3) % 8];
      ctx.beginPath(); ctx.moveTo(0, 0); ctx.arc(0, 0, r * 0.56, a0, a1); ctx.closePath(); ctx.fill();
    }
    ctx.strokeStyle = '#000000'; ctx.lineWidth = r * 0.055;
    ctx.beginPath(); ctx.arc(0, 0, r * 0.56, 0, Math.PI * 2); ctx.stroke();
    ctx.beginPath(); ctx.arc(0, 0, r * 0.94, 0, Math.PI * 2); ctx.stroke();
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r); ctx.stroke();
    }
    ctx.fillStyle = '#ffffff';
    ctx.beginPath(); ctx.moveTo(0, -r * 0.26); ctx.lineTo(r * 0.26, 0); ctx.lineTo(0, r * 0.26); ctx.lineTo(-r * 0.26, 0); ctx.closePath(); ctx.fill();
    ctx.stroke();
  } else if (goboId === 'dichro_sunset') {
    const bands = ['#6d28d9', '#db2777', '#ef4444', '#f97316', '#facc15', '#fef08a'];
    bands.forEach((col, i) => {
      const y0 = -r + (i / bands.length) * (2 * r);
      ctx.fillStyle = col;
      ctx.beginPath();
      ctx.moveTo(-r, y0);
      for (let x = -r; x <= r; x += r * 0.1) {
        ctx.lineTo(x, y0 + Math.sin(x / r * 3.5 + i) * r * 0.09);
      }
      ctx.lineTo(r, r); ctx.lineTo(-r, r); ctx.closePath(); ctx.fill();
    });
  } else if (goboId === 'dichro_crystal') {
    const shards = [
      ['#00e5ff', [[0,0],[0.9,-0.2],[0.5,-0.8]]], ['#3b82f6', [[0,0],[0.5,-0.8],[-0.3,-0.9]]],
      ['#a855f7', [[0,0],[-0.3,-0.9],[-0.9,-0.3]]], ['#14b8a6', [[0,0],[-0.9,-0.3],[-0.7,0.6]]],
      ['#f59e0b', [[0,0],[-0.7,0.6],[0.1,0.95]]], ['#ec4899', [[0,0],[0.1,0.95],[0.85,0.5]]],
      ['#38bdf8', [[0,0],[0.85,0.5],[0.9,-0.2]]]
    ];
    shards.forEach(([col, pts]) => {
      ctx.fillStyle = col; ctx.strokeStyle = '#000000'; ctx.lineWidth = r * 0.04;
      ctx.beginPath();
      pts.forEach(([x, y], idx) => idx === 0 ? ctx.moveTo(x * r, y * r) : ctx.lineTo(x * r, y * r));
      ctx.closePath(); ctx.fill(); ctx.stroke();
    });
  } else if (goboId === 'dichro_lava') {
    const g = ctx.createRadialGradient(0, 0, r * 0.05, 0, 0, r);
    g.addColorStop(0, '#fef08a'); g.addColorStop(0.35, '#f97316'); g.addColorStop(0.75, '#dc2626'); g.addColorStop(1, '#450a0a');
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(0, 0, r, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#0a0505';
    const rocks = [[-0.4,-0.3,0.22],[0.35,-0.4,0.20],[0.45,0.25,0.24],[-0.35,0.42,0.22],[0.02,0.05,0.16]];
    rocks.forEach(([rx, ry, rr]) => {
      ctx.beginPath();
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2 + rx;
        const rad = rr * r * (0.75 + (i % 2) * 0.35);
        if (i === 0) ctx.moveTo(rx * r + Math.cos(a) * rad, ry * r + Math.sin(a) * rad);
        else ctx.lineTo(rx * r + Math.cos(a) * rad, ry * r + Math.sin(a) * rad);
      }
      ctx.closePath(); ctx.fill();
    });
  } else if (goboId === 'dichro_ice') {
    for (let i = 0; i < 6; i++) {
      ctx.save(); ctx.rotate((i / 6) * Math.PI * 2);
      ctx.strokeStyle = i % 2 === 0 ? '#e0f2fe' : '#38bdf8';
      ctx.lineWidth = r * 0.075; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(r * 0.90, 0); ctx.stroke();
      ctx.lineWidth = r * 0.05; ctx.strokeStyle = '#00e5ff';
      [0.42, 0.68].forEach(d => {
        ctx.beginPath(); ctx.moveTo(r * d, 0); ctx.lineTo(r * (d + 0.16), -r * 0.16);
        ctx.moveTo(r * d, 0); ctx.lineTo(r * (d + 0.16), r * 0.16); ctx.stroke();
      });
      ctx.restore();
    }
    ctx.fillStyle = '#ffffff'; ctx.beginPath(); ctx.arc(0, 0, r * 0.14, 0, Math.PI * 2); ctx.fill();
  } else if (goboId === 'dichro_neon_rings') {
    const rings = [['#ff00cc', 0.86], ['#00e5ff', 0.66], ['#84cc16', 0.46], ['#facc15', 0.26]];
    rings.forEach(([col, rad]) => {
      ctx.strokeStyle = col; ctx.lineWidth = r * 0.11;
      ctx.beginPath(); ctx.arc(0, 0, r * rad, 0, Math.PI * 2); ctx.stroke();
    });
  } else if (goboId === 'dichro_galaxy') {
    const armCols = ['#38bdf8', '#c084fc', '#f472b6', '#2dd4bf'];
    for (let i = 0; i < 4; i++) {
      const baseA = (i / 4) * Math.PI * 2;
      ctx.strokeStyle = armCols[i]; ctx.lineWidth = r * 0.13; ctx.lineCap = 'round';
      ctx.beginPath();
      for (let t = 0.12; t <= 0.92; t += 0.03) {
        const a = baseA + t * 2.8;
        if (t === 0.12) ctx.moveTo(Math.cos(a) * t * r, Math.sin(a) * t * r);
        else ctx.lineTo(Math.cos(a) * t * r, Math.sin(a) * t * r);
      }
      ctx.stroke();
    }
    ctx.fillStyle = '#ffffff'; ctx.beginPath(); ctx.arc(0, 0, r * 0.15, 0, Math.PI * 2); ctx.fill();
  } else if (goboId === 'dichro_checker') {
    const pal = ['#ef4444','#f97316','#facc15','#22c55e','#06b6d4','#3b82f6','#a855f7','#ec4899'];
    const n = 6, step = (2 * r) / n;
    for (let row = 0; row < n; row++) {
      for (let col = 0; col < n; col++) {
        ctx.fillStyle = pal[(row * 3 + col) % pal.length];
        ctx.fillRect(-r + col * step + r * 0.025, -r + row * step + r * 0.025, step - r * 0.05, step - r * 0.05);
      }
    }
  }

  // === 5 TEXTURED / BREAKUP GLASS GOBOS ===
  else if (goboId === 'tex_spiral') {
    for (let i = 0; i < 10; i++) {
      const baseA = (i / 10) * Math.PI * 2;
      ctx.strokeStyle = i % 2 === 0 ? '#ffffff' : '#bceeff';
      ctx.lineWidth = r * 0.115; ctx.lineCap = 'round';
      ctx.beginPath();
      for (let t = 0.22; t <= 0.94; t += 0.04) {
        const a = baseA + (t - 0.22) * 2.1;
        if (t === 0.22) ctx.moveTo(Math.cos(a) * t * r, Math.sin(a) * t * r);
        else ctx.lineTo(Math.cos(a) * t * r, Math.sin(a) * t * r);
      }
      ctx.stroke();
    }
    ctx.fillStyle = '#000000'; ctx.beginPath(); ctx.arc(0, 0, r * 0.19, 0, Math.PI * 2); ctx.fill();
  } else if (goboId === 'tex_water') {
    const centers = [[-0.25, -0.20], [0.30, 0.22], [-0.10, 0.35]];
    ctx.globalCompositeOperation = 'lighter';
    centers.forEach(([cx, cy]) => {
      for (let k = 1; k <= 5; k++) {
        ctx.strokeStyle = `rgba(220,245,255,${0.48 - k * 0.06})`;
        ctx.lineWidth = r * 0.065;
        ctx.beginPath(); ctx.arc(cx * r, cy * r, k * r * 0.19, 0, Math.PI * 2); ctx.stroke();
      }
    });
    ctx.globalCompositeOperation = 'source-over';
  } else if (goboId === 'tex_flame') {
    for (let i = -3; i <= 3; i++) {
      const bx = i * r * 0.24;
      const g = ctx.createLinearGradient(bx, r * 0.85, bx, -r * 0.85);
      g.addColorStop(0, 'rgba(255,255,255,0.95)'); g.addColorStop(0.55, 'rgba(220,220,220,0.65)'); g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.moveTo(bx - r * 0.14, r * 0.9);
      ctx.quadraticCurveTo(bx - r * 0.18 + Math.sin(i) * r * 0.12, 0, bx + Math.cos(i) * r * 0.08, -r * (0.65 + (Math.abs(i) % 2) * 0.22));
      ctx.quadraticCurveTo(bx + r * 0.18, 0, bx + r * 0.14, r * 0.9);
      ctx.closePath(); ctx.fill();
    }
  } else if (goboId === 'tex_frost') {
    ctx.fillStyle = '#d8e6f2';
    ctx.beginPath(); ctx.arc(0, 0, r * 0.96, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#000000'; ctx.lineWidth = r * 0.045;
    const pts = [[0,0],[-0.4,-0.5],[0.45,-0.4],[0.6,0.2],[0.1,0.6],[-0.55,0.35],[-0.75,-0.1]];
    for (let i = 0; i < pts.length; i++) {
      for (let j = i + 1; j < pts.length; j++) {
        if (Math.hypot(pts[i][0]-pts[j][0], pts[i][1]-pts[j][1]) < 0.85) {
          ctx.beginPath(); ctx.moveTo(pts[i][0]*r, pts[i][1]*r); ctx.lineTo(pts[j][0]*r, pts[j][1]*r); ctx.stroke();
        }
      }
    }
    ctx.strokeStyle = '#ffffff'; ctx.lineWidth = r * 0.02;
    pts.forEach(([x, y]) => { ctx.beginPath(); ctx.moveTo(x*r, y*r); ctx.lineTo(x*r*1.5, y*r*1.5); ctx.stroke(); });
  } else if (goboId === 'tex_cloud') {
    const puffs = [[-0.35,-0.25,0.42],[0.28,-0.32,0.38],[0.40,0.18,0.44],[-0.25,0.32,0.40],[0.0,0.0,0.36],[-0.55,0.08,0.30]];
    puffs.forEach(([px, py, pr]) => {
      const g = ctx.createRadialGradient(px*r, py*r, pr*r*0.1, px*r, py*r, pr*r);
      g.addColorStop(0, 'rgba(255,255,255,0.85)'); g.addColorStop(0.55, 'rgba(200,210,225,0.40)'); g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(px*r, py*r, pr*r, 0, Math.PI * 2); ctx.fill();
    });
  }
  ctx.restore();
}

export function getCachedGoboCanvas(goboId) {
  if (goboCanvasCache.has(goboId)) return goboCanvasCache.get(goboId);
  const c = document.createElement('canvas');
  c.width = 512; c.height = 512;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#000000'; ctx.fillRect(0, 0, 512, 512);
  ctx.save();
  ctx.beginPath(); ctx.arc(256, 256, 224, 0, Math.PI * 2); ctx.clip();
  ctx.translate(256, 256);
  drawGoboPatternById(ctx, goboId, 224);
  ctx.restore();
  goboCanvasCache.set(goboId, c);
  return c;
}
