/* ============================================================================
   EZND21 7-SEGMENT DISPLAY & OFFICIAL MENU STATE MACHINE
   ============================================================================ */
import { state, getActiveFixture, setLampState, triggerReset } from './state.js';
import { buildFadersUI } from './consoleUI.js';
import { scheduleSave } from './persistence.js';

const SEG_MAP = {
  '0': [1,1,1,1,1,1,0], '1': [0,1,1,0,0,0,0], '2': [1,1,0,1,1,0,1], '3': [1,1,1,1,0,0,1],
  '4': [0,1,1,0,0,1,1], '5': [1,0,1,1,0,1,1], '6': [1,0,1,1,1,1,1], '7': [1,1,1,0,0,0,0],
  '8': [1,1,1,1,1,1,1], '9': [1,1,1,1,0,1,1], 'A': [1,1,1,0,1,1,1], 'b': [0,0,1,1,1,1,1],
  'C': [1,0,0,1,1,1,0], 'c': [0,0,0,1,1,0,1], 'd': [0,1,1,1,1,0,1], 'E': [1,0,0,1,1,1,1],
  'F': [1,0,0,0,1,1,1], 'G': [1,0,1,1,1,1,0], 'H': [0,1,1,0,1,1,1], 'I': [0,1,1,0,0,0,0],
  'i': [0,0,1,0,0,0,0], 'L': [0,0,0,1,1,1,0], 'M': [1,1,1,0,1,1,0], 'n': [0,0,1,0,1,0,1],
  'o': [0,0,1,1,1,0,1], 'O': [1,1,1,1,1,1,0], 'P': [1,1,0,0,1,1,1], 'r': [0,0,0,0,1,0,1],
  'S': [1,0,1,1,0,1,1], 't': [0,0,0,1,1,1,1], 'T': [0,0,0,1,1,1,1], 'U': [0,1,1,1,1,1,0],
  '-': [0,0,0,0,0,0,1], ' ': [0,0,0,0,0,0,0]
};
const TOP_MENUS = ['Addr', 'rPAn', 'rTil', '16br', 'LAti', 'Poti', 'LAnP', 'dEMo', 'rESE', 'SPEC'];
const SPEC_MENUS = ['dISP', 'tESt'];

export function initSevenSegmentSVG() {
  const svg = document.getElementById('seven-seg-svg');
  svg.innerHTML = '';
  const paths = [
    'M 6,2 L 30,2 L 26,6 L 10,6 Z', 'M 32,4 L 32,23 L 28,20 L 28,8 Z',
    'M 32,26 L 32,45 L 28,41 L 28,29 Z', 'M 6,47 L 30,47 L 26,43 L 10,43 Z',
    'M 4,26 L 8,29 L 8,41 L 4,45 Z', 'M 4,4 L 8,8 L 8,20 L 4,23 Z',
    'M 6,24.5 L 10,22 L 26,22 L 30,24.5 L 26,27 L 10,27 Z'
  ];
  for (let d = 0; d < 4; d++) {
    const g = document.createElementNS('http://www.w3.org/2000/svg', 'g');
    g.setAttribute('transform', `translate(${8 + d * 51}, 5)`);
    paths.forEach((p, idx) => {
      const el = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      el.setAttribute('d', p); el.setAttribute('id', `seg-${d}-${idx}`); el.setAttribute('class', 'seg-off');
      g.appendChild(el);
    });
    const dot = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
    dot.setAttribute('cx', '38'); dot.setAttribute('cy', '44'); dot.setAttribute('r', '3.2');
    dot.setAttribute('id', `seg-${d}-dp`); dot.setAttribute('class', 'seg-off');
    g.appendChild(dot);
    svg.appendChild(g);
  }
}

let lastSegKey = '';
let lastDispRot = '';
let lastLedDmx = '';
let lastLedLmp = '';
let lastLedErr = '';
let lastHelperText = '';

function renderSevenSeg(text, dots = [false, false, false, false]) {
  const str = (text + '    ').slice(0, 4);
  const dispOff = (state.pers.dISP === 2 && state.menu.mode === 'RUN');
  const segKey = `${state.power ? 1 : 0}|${dispOff ? 1 : 0}|${str}|${dots[0]?1:0}${dots[1]?1:0}${dots[2]?1:0}${dots[3]?1:0}`;
  if (segKey !== lastSegKey) {
    lastSegKey = segKey;
    for (let d = 0; d < 4; d++) {
      const mask = SEG_MAP[str[d]] || SEG_MAP[' '];
      for (let s = 0; s < 7; s++) {
        const el = document.getElementById(`seg-${d}-${s}`);
        if (el) el.setAttribute('class', (state.power && !dispOff && mask[s]) ? 'seg-on' : 'seg-off');
      }
      const dp = document.getElementById(`seg-${d}-dp`);
      if (dp) dp.setAttribute('class', (state.power && !dispOff && dots[d]) ? 'seg-on' : 'seg-off');
    }
  }
  const rot = state.pers.dISP === 1 ? 'rotate(180deg)' : 'rotate(0deg)';
  if (rot !== lastDispRot) {
    lastDispRot = rot;
    document.getElementById('seven-seg-wrapper').style.transform = rot;
  }
}

export function ezndPress(btn) {
  if (!state.power) return;
  const m = state.menu;
  if (btn === 'MODE') {
    if (m.mode === 'RUN') m.mode = 'TOP';
    else if (m.mode === 'TOP') m.mode = 'RUN';
    else if (m.mode === 'SUB') m.mode = 'TOP';
    else if (m.mode === 'EDIT') m.mode = (TOP_MENUS[m.topIdx] === 'SPEC') ? 'SUB' : 'TOP';
  } else if (btn === 'UP' || btn === 'DOWN') {
    const dir = btn === 'UP' ? 1 : -1;
    if (m.mode === 'TOP') m.topIdx = (m.topIdx + dir + TOP_MENUS.length) % TOP_MENUS.length;
    else if (m.mode === 'SUB') m.subIdx = (m.subIdx + dir + SPEC_MENUS.length) % SPEC_MENUS.length;
    else if (m.mode === 'EDIT') {
      const top = TOP_MENUS[m.topIdx];
      if (top === 'Addr') m.editVal = Math.max(1, Math.min(state.mode16Bit ? 496 : 498, m.editVal + dir));
      else if (top === 'dEMo') m.editVal = (m.editVal + dir + 4) % 4;
      else if (top === 'SPEC' && SPEC_MENUS[m.subIdx] === 'dISP') m.editVal = (m.editVal + dir + 3) % 3;
      else m.editVal = m.editVal ? 0 : 1;
    }
  } else if (btn === 'ENTER') {
    if (m.mode === 'RUN') m.mode = 'TOP';
    else if (m.mode === 'TOP') {
      const top = TOP_MENUS[m.topIdx];
      if (top === 'Addr') { m.mode = 'EDIT'; m.editVal = state.fixtureAddress; }
      else if (top === 'rPAn') { m.mode = 'EDIT'; m.editVal = state.pers.rPAn ? 1 : 0; }
      else if (top === 'rTil') { m.mode = 'EDIT'; m.editVal = state.pers.rTil ? 1 : 0; }
      else if (top === '16br') { m.mode = 'EDIT'; m.editVal = state.mode16Bit ? 1 : 0; }
      else if (top === 'LAti' || top === 'Poti') { m.mode = 'EDIT'; }
      else if (top === 'LAnP') { m.mode = 'EDIT'; m.editVal = state.lampOn ? 1 : 0; }
      else if (top === 'dEMo') { m.mode = 'EDIT'; m.editVal = state.demoMode; }
      else if (top === 'rESE') { triggerReset(); m.mode = 'RUN'; }
      else if (top === 'SPEC') { m.mode = 'SUB'; m.subIdx = 0; }
    } else if (m.mode === 'SUB') {
      const sub = SPEC_MENUS[m.subIdx];
      m.mode = 'EDIT';
      m.editVal = sub === 'dISP' ? state.pers.dISP : (state.testMode ? 1 : 0);
    } else if (m.mode === 'EDIT') {
      const top = TOP_MENUS[m.topIdx];
      if (top === 'Addr') {
        const afx = getActiveFixture();
        if (afx) afx.fixtureAddress = m.editVal;
        state.fixtureAddress = m.editVal;
        m.mode = 'RUN';
        scheduleSave();
      }
      else if (top === 'rPAn') { state.pers.rPAn = !!m.editVal; m.mode = 'RUN'; scheduleSave(); }
      else if (top === 'rTil') { state.pers.rTil = !!m.editVal; m.mode = 'RUN'; scheduleSave(); }
      else if (top === '16br') { state.mode16Bit = !!m.editVal; buildFadersUI(); m.mode = 'RUN'; scheduleSave(); }
      else if (top === 'LAnP') { setLampState(!!m.editVal); m.mode = 'RUN'; scheduleSave(); }
      else if (top === 'dEMo') { state.demoMode = m.editVal; m.mode = 'RUN'; scheduleSave(); }
      else if (top === 'SPEC') {
        if (SPEC_MENUS[m.subIdx] === 'dISP') state.pers.dISP = m.editVal;
        else state.testMode = !!m.editVal;
        m.mode = 'SUB';
        scheduleSave();
      } else m.mode = 'TOP';
    }
  }
  updateEZNDDisplay(0);
}

function setHelperText(txt) {
  if (txt === lastHelperText) return;
  lastHelperText = txt;
  const helper = document.getElementById('eznd-helper');
  if (helper) helper.textContent = txt;
}

export function updateEZNDDisplay(dt) {
  state.menu.blinkTimer += dt;
  const win = document.getElementById('eznd21-window');
  const body = document.getElementById('eznd21-body');
  if ((win && win.classList.contains('hidden')) || (body && body.classList.contains('hidden'))) return;

  const blink = Math.floor(state.menu.blinkTimer * 3) % 2 === 0;
  const dmxMatched = state.power && state.dmxSignal && (state.fixtureAddress === state.consolePatch);

  const dmxCls = 'led-dot ' + (dmxMatched && blink ? 'led-cyan-on' : (dmxMatched ? 'led-cyan-on opacity-40' : ''));
  const lmpCls = 'led-dot ' + (state.power && state.lampOn ? 'led-orange-on' : '');
  const errCls = 'led-dot ' + (state.power && state.fault ? 'led-red-on' : '');
  if (dmxCls !== lastLedDmx) { lastLedDmx = dmxCls; document.getElementById('led-dmx').className = dmxCls; }
  if (lmpCls !== lastLedLmp) { lastLedLmp = lmpCls; document.getElementById('led-lmp').className = lmpCls; }
  if (errCls !== lastLedErr) { lastLedErr = errCls; document.getElementById('led-err').className = errCls; }

  if (!state.power) { renderSevenSeg('    '); setHelperText('Kikapcsolva (230V KI)'); return; }
  if (state.resetting) { renderSevenSeg(blink ? 'rESE' : '    '); setHelperText('Hardveres Reset / Homing...'); return; }
  if (state.fault && state.menu.mode === 'RUN') {
    renderSevenSeg(blink ? state.fault : '    ');
    const fn = { HEAt: 'Túlmelegedés / 5p hűtés!', LAEr: 'Izzó gyújtás hiba!', SnEr: '15kΩ szenzor hiba!', CoEr: 'Színkerék Hall hiba!', GoEr: 'Gobokerék Hall hiba!', PrEr: 'Prizma Hall hiba!', PAnE: 'Pan enkóder hiba!', TilE: 'Tilt enkóder hiba!' };
    setHelperText('HIBA: ' + (fn[state.fault] || state.fault));
    return;
  }

  const m = state.menu;
  if (m.mode === 'RUN') {
    if (state.testMode) { renderSevenSeg('tESt', [false,false,false,blink]); setHelperText('Gyári önteszt aktív'); }
    else if (state.demoMode > 0) { renderSevenSeg(`dEn${state.demoMode}`); setHelperText(`Beépített Demo #${state.demoMode}`); }
    else {
      renderSevenSeg('A' + String(state.fixtureAddress).padStart(3,'0'), [false,false,false,dmxMatched && blink]);
      setHelperText(dmxMatched ? `DMX Cím: ${String(state.fixtureAddress).padStart(3,'0')} (${state.mode16Bit?'16CH':'14CH'})` : `Eltérés! Lámpa:${state.fixtureAddress} ≠ Konzol:${state.consolePatch}`);
    }
  } else if (m.mode === 'TOP') {
    const top = TOP_MENUS[m.topIdx];
    renderSevenSeg(top);
    const d = { Addr:'DMX kezdőcím', rPAn:'Pan fordítás', rTil:'Tilt fordítás', '16br':'16-bit (16CH) / 8-bit (14CH)', LAti:'Izzó üzemóra', Poti:'Gép üzemóra', LAnP:'Izzó BE/KI', dEMo:'Beépített Demo (1–3)', rESE:'Motor Reset', SPEC:'Speciális menü' };
    setHelperText(`Menü: ${d[top]}`);
  } else if (m.mode === 'SUB') {
    renderSevenSeg(SPEC_MENUS[m.subIdx]); setHelperText(`SPEC > ${SPEC_MENUS[m.subIdx]}`);
  } else if (m.mode === 'EDIT') {
    const top = TOP_MENUS[m.topIdx];
    if (top === 'Addr') { renderSevenSeg('A' + String(m.editVal).padStart(3,'0')); setHelperText(`Új DMX cím: ${m.editVal} (ENTER)`); }
    else if (top === 'LAti') { renderSevenSeg(String(state.lampHours).padStart(4,'0')); setHelperText(`Izzó üzemóra: ${state.lampHours} h`); }
    else if (top === 'Poti') { renderSevenSeg(String(state.powerHours).padStart(4,'0')); setHelperText(`Gép üzemóra: ${state.powerHours} h`); }
    else if (top === 'dEMo') { renderSevenSeg(m.editVal === 0 ? ' oFF' : `dEn${m.editVal}`); setHelperText(`Demo: ${m.editVal === 0 ? 'KI' : 'dEn' + m.editVal}`); }
    else if (top === 'SPEC' && SPEC_MENUS[m.subIdx] === 'dISP') {
      renderSevenSeg(['norM', '180 ', ' oFF'][m.editVal]); setHelperText(`Kijelző: ${['Normál','180° fordított','Automata KI'][m.editVal]}`);
    } else {
      renderSevenSeg(m.editVal ? ' On ' : ' oFF'); setHelperText(`Érték: ${m.editVal ? 'BE' : 'KI'} (ENTER)`);
    }
  }
}
