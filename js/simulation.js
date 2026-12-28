/* ============================================================================
   MAIN 60 FPS MULTI-FIXTURE SIMULATION STEP
   (Per-Fixture Pan/Tilt Inertia, DMX Decoding, Cached Raycast, GPU Atlas & Beams)
   ============================================================================ */
import * as THREE from 'three';
import { MH_COLORS, cues } from './config.js';
import {
  state, fixtures, getActiveFixture, syncStateFromActiveFixture,
  getDmxByRoleFor, setLampState
} from './state.js';
import { renderFixtureOpticalTile, getAtlasTile, opticalAtlas } from './optics.js';
import {
  stage, projectorUniforms, updateFreeCamera, shadowAtlas, renderFixtureShadowTile,
  updateProjectorData, clearProjectorData,
  FIXTURE_LENS_Z, FIXTURE_BEAM_R0, FIXTURE_INTERNAL_OPTICS
} from './stage3d.js';
import { updateEZNDDisplay } from './eznd21.js';
import { renderInternalCanvas } from './internalView.js';
import { applyCue, stepCueFade, updateTelemetryUI } from './consoleUI.js';
import { computeFixtureFx } from './fxEngine.js';
import { stepAudioEngine } from './audioEngine.js';
import { stepDmxBridge } from './dmxBridge.js';

const raycaster = new THREE.Raycaster();
const tmpOrigin = new THREE.Vector3();
const tmpDir = new THREE.Vector3();
const tmpQuat = new THREE.Quaternion();
const tmpInvMat = new THREE.Matrix4();
const tmpLensOffset = new THREE.Matrix4().makeTranslation(0, 0, FIXTURE_LENS_Z);
const tmpRigidMat = new THREE.Matrix4();
const tmpCamLocal = new THREE.Vector3();
const tmpLensColA = new THREE.Color();
const tmpLensColB = new THREE.Color();
const tmpToCam = new THREE.Vector3();
const tmpGlareCol = new THREE.Color();
const WHITE_COLOR = new THREE.Color(0xffffff);
let hazeAnimTime = 0;
let fxPosClockRad = 0;
let fxBeamClockRad = 0;
const fxOut = { dPanDeg: 0, dTiltDeg: 0, dimMult: 1, dColorSlots: 0, hasPos: false, hasBeam: false };

let lastHudDist = '';
let lastHudDiam = '';
let lastHudFocus = '';
let lastCooldownText = '';
let lastCooldownHidden = true;

function optimalFocusForDistance(dist) {
  return Math.max(0, Math.min(1, 1.0 - (dist - 1.5) / 14.0));
}

/**
 * Advances a motorized axis with real physical inertia, S-curve ease-in acceleration,
 * speed cap, and C1-continuous braking curve (ease-out) with zero harsh snap.
 */
export function stepMotorAxis(pos, vel, target, maxVel, maxAccel, dt, opts = {}) {
  const subSteps = Math.max(1, Math.ceil(dt / 0.008));
  const h = dt / subSteps;
  const decelRatio = opts.decelRatio ?? state.sim.decelRatio ?? 0.85;
  const easeInSoftness = opts.easeInSoftness ?? state.sim.easeInSoftness ?? 0.35;
  const softLanding = opts.softLanding ?? state.sim.softLanding ?? 0.12;

  const decel = Math.max(20, maxAccel * decelRatio);
  const softZone = Math.max(0.8, ((maxVel * maxVel) / (2 * decel)) * softLanding);
  const vSoft = Math.sqrt(decel * softZone);

  for (let i = 0; i < subSteps; i++) {
    const err = target - pos;
    const dist = Math.abs(err);

    if (dist < 0.01 && Math.abs(vel) < 0.15) {
      pos = target;
      vel = 0;
      break;
    }

    const dir = Math.sign(err);

    const desiredSpeed = dist > softZone
      ? Math.sqrt(vSoft * vSoft + 2 * decel * (dist - softZone))
      : (vSoft / softZone) * dist;
    const desiredVel = dir * Math.min(maxVel, desiredSpeed);

    const velDiff = desiredVel - vel;
    let effectiveAccel = maxAccel;
    if (vel * dir >= 0 && Math.abs(desiredVel) > Math.abs(vel)) {
      const spinUpRatio = Math.min(1, Math.abs(vel) / Math.max(1, maxVel * 0.35));
      effectiveAccel = maxAccel * (easeInSoftness + (1 - easeInSoftness) * spinUpRatio);
    }

    const maxDeltaV = effectiveAccel * h;
    if (Math.abs(velDiff) <= maxDeltaV) {
      vel = desiredVel;
    } else {
      vel += Math.sign(velDiff) * maxDeltaV;
    }

    pos += vel * h;
  }

  return { pos, vel };
}

/**
 * Finite-time smooth linear stepper (zero Zeno drift).
 * Uses a minimum floor speed inside the ease-out zone so values snap exactly
 * to target and drop dirty-flag GPU re-renders immediately to 0 passes/frame.
 */
export function stepValueSmooth(current, target, maxSpeed, easeZone, dt) {
  const err = target - current;
  const dist = Math.abs(err);
  if (dist <= 1e-4) return target;
  const speedFactor = easeZone > 0 && dist < easeZone
    ? Math.max(0.22, dist / easeZone)
    : 1.0;
  const step = maxSpeed * speedFactor * dt;
  if (step >= dist) return target;
  return current + Math.sign(err) * step;
}

/**
 * Finite-time shortest-path circular wheel stepper (color/gobo wheel, rotation index).
 */
export function stepWheelShortest(current, target, period, maxSpeed, easeZone, dt) {
  const cur = ((current % period) + period) % period;
  const tgt = ((target % period) + period) % period;
  let err = ((tgt - cur) % period + period) % period;
  if (err > period * 0.5) err -= period;
  const dist = Math.abs(err);
  if (dist <= 1e-4) return tgt;
  const speedFactor = easeZone > 0 && dist < easeZone
    ? Math.max(0.22, dist / easeZone)
    : 1.0;
  const step = maxSpeed * speedFactor * dt;
  if (step >= dist) return tgt;
  return (((cur + Math.sign(err) * step) % period) + period) % period;
}

export function updateSimulation(dt) {
  const sim = state.sim;
  const count = fixtures.length;
  hazeAnimTime += dt * Math.max(0.2, sim.particleDrift / 0.025);
  if (state.env.particlesOn && stage.particleSystem) stage.particleSystem.rotation.y += dt * sim.particleDrift;
  if (stage.cameraMode === 'spectator' || stage.cameraMode === 'flyby') {
    updateFreeCamera(dt);
  } else {
    stage.controls.update();
  }

  projectorUniforms.uOpticalAtlas.value = opticalAtlas.texture;
  projectorUniforms.uShadowAtlas.value = shadowAtlas.texture;
  projectorUniforms.uShadowsOn.value = sim.shadowsOn ? 1.0 : 0.0;
  projectorUniforms.uProjCount.value = count;

  const activeFx = getActiveFixture();

  if (!state.power) {
    for (let i = 0; i < count; i++) {
      const fx = fixtures[i];
      const m = fx.mesh3d;
      projectorUniforms.uProjParams.value[i].x = 0;
      clearProjectorData(i);
      if (m) {
        m.beamMesh.visible = false;
        if (m.glareSprite) m.glareSprite.visible = false;
        m.lensMesh.material.color.setHex(0x111111);
      }
      renderFixtureOpticalTile(stage.renderer, fx, 0, 0, 0, fx === activeFx);
    }
    syncStateFromActiveFixture();
    updateEZNDDisplay(dt);
    renderInternalCanvas();
    return;
  }

  // Chase Engine (advances cues across target fixtures)
  if (state.chasePlaying) {
    state.chaseTimer += dt;
    const beatSec = 60 / state.chaseBpm;
    if (state.chaseTimer >= beatSec) {
      state.chaseTimer = 0;
      const valid = cues.map((c, i) => c.dmx ? i : -1).filter(i => i >= 0);
      if (valid.length) {
        state.chaseIdx = (state.chaseIdx + 1) % valid.length;
        applyCue(valid[state.chaseIdx], { maxFadeSec: Math.max(0.05, beatSec * 0.92) });
      }
    }
  }

  // Live I/O: Web Audio / BPM & Art-Net / sACN WebSocket Bridge
  const audioMod = stepAudioEngine(dt);
  stepDmxBridge(dt);

  // Smooth time-based Cue Fade interpolator
  stepCueFade(dt);

  // FX Engine phase clocks (pure CPU, zero GPU overhead)
  if (state.fx && state.fx.enabled) {
    const fxSpdMul = audioMod.active ? audioMod.fxSpeedMult : 1.0;
    const posHz = (state.fx.posBpmSync ? (state.chaseBpm / 240) : state.fx.posSpeed) * fxSpdMul;
    const beamHz = (state.fx.posBpmSync ? (state.chaseBpm / 120) : state.fx.beamSpeed) * fxSpdMul;
    if (state.fx.posShape !== 'off') {
      fxPosClockRad = (fxPosClockRad + dt * posHz * Math.PI * 2) % (Math.PI * 2000);
    }
    if (state.fx.beamShape !== 'off') {
      fxBeamClockRad = (fxBeamClockRad + dt * beamHz * Math.PI * 2) % (Math.PI * 2000);
    }
  }

  if (state.testMode || state.demoMode > 0) {
    state.macroTime += dt;
  }

  const clipRoom = (state.env.wallBack || state.env.wallSide || state.env.ceiling) ? 1.0 : 0.0;
  const halfW = state.env.width / 2;
  const halfD = state.env.depth / 2;
  const roomH = state.env.height;
  const hazeVal = state.env.haze * state.env.beamGain;
  const rigMode = state.rig.controlMode;

  let activeHasHit = false;
  let activeHitDist = 16.0;
  let activeHalfAngleRad = THREE.MathUtils.degToRad(state.lensAngle / 2);
  let maxCooldown = 0;

  for (let i = 0; i < count; i++) {
    const fx = fixtures[i];
    const m = fx.mesh3d;
    if (!m) continue;

    // Lamp warmup & thermal per fixture
    if (fx.lampOn && fx.fault !== 'LAEr' && fx.fault !== 'HEAt') {
      if (fx.lampIntensity < 1.0) fx.lampIntensity = Math.min(1.0, fx.lampIntensity + dt * sim.lampWarmupSpeed);
      fx.headTemp += (54 - fx.headTemp) * dt * 0.15;
    } else {
      fx.lampIntensity = Math.max(0, fx.lampIntensity - dt * 1.5);
      if (fx.fault !== 'HEAt') fx.headTemp += (26 - fx.headTemp) * dt * 0.2;
    }
    if (fx.lampCooldown > 0) {
      fx.lampCooldown = Math.max(0, fx.lampCooldown - dt);
      if (fx.lampCooldown > maxCooldown) maxCooldown = fx.lampCooldown;
    }

    let boDuringMove = false;
    if (fx.resetting) {
      fx.resetTimer -= dt;
      const panStep = stepMotorAxis(fx.panDeg, fx.panVel, 0, sim.panMaxVel * 0.75, sim.panMaxAccel * 0.75, dt);
      const tiltStep = stepMotorAxis(fx.tiltDeg, fx.tiltVel, 0, sim.tiltMaxVel * 0.75, sim.tiltMaxAccel * 0.75, dt);
      fx.panDeg = panStep.pos; fx.panVel = panStep.vel;
      fx.tiltDeg = tiltStep.pos; fx.tiltVel = tiltStep.vel;
      fx.colorWheelPos = (fx.colorWheelPos + dt * 6 * sim.colorSpeedScale) % 12;
      fx.goboWheelPos = stepWheelShortest(fx.goboWheelPos, 0, 7, 6.0, 0.4, dt);
      fx.prismPos = stepValueSmooth(fx.prismPos, 0.0, 3.0, 0.25, dt);
      fx.prismActive = fx.prismPos >= 0.5;
      if (fx.resetTimer <= 0) fx.resetting = false;
    } else {
      const dmxActive = state.dmxSignal && (count > 1 || fx.fixtureAddress === state.consolePatch);
      if (state.testMode || state.demoMode > 0) {
        const spd = state.demoMode === 2 ? 1.5 : (state.demoMode === 3 ? 0.6 : 1.0);
        const phase = i * 0.45;
        fx.targetPanDeg = Math.sin(state.macroTime * 0.7 * spd + phase) * 85;
        fx.targetTiltDeg = 68 + Math.cos(state.macroTime * 1.0 * spd + phase * 0.7) * 28;
        fx.colorWheelPos = (state.macroTime * 0.55 * spd + i * 0.35) % 12;
        const targetGobo = Math.floor(state.macroTime * 0.35) % 7;
        fx.goboWheelPos = stepWheelShortest(fx.goboWheelPos, targetGobo, 7, 7.5 * Math.max(0.25, sim.goboRotSpeedScale), 0.45, dt);
        fx.goboAngle += dt * 1.4;
        const targetPrism = (Math.floor(state.macroTime * 0.25) % 2) === 1 ? 1.0 : 0.0;
        fx.prismPos = stepValueSmooth(fx.prismPos, targetPrism, 3.0, 0.25, dt);
        fx.prismActive = fx.prismPos >= 0.5;
        fx.prismAngle += dt * 1.2;
        fx.dimmerVal = stepValueSmooth(fx.dimmerVal, 1.0, 10.0, 0.15, dt);
        fx.shutterOpenAmount = stepValueSmooth(fx.shutterOpenAmount, 1.0, 12.0, 0.2, dt);
      } else if (dmxActive) {
        const dmx = fx.dmx;
        const chCtrl = getDmxByRoleFor(dmx, 'control');
        if (chCtrl >= 128 && chCtrl <= 139 && !fx.lampOn && fx.lampCooldown <= 0) setLampState(true);
        if (chCtrl >= 230 && chCtrl <= 239 && fx.lampOn) setLampState(false);

        let pDeg = ((getDmxByRoleFor(dmx, 'pan') - 128) / 127.5) * 265 + (getDmxByRoleFor(dmx, 'panFine') / 255) * 2.07;
        let tDeg = ((getDmxByRoleFor(dmx, 'tilt') - 128) / 127.5) * 140 + (getDmxByRoleFor(dmx, 'tiltFine') / 255) * 1.09;

        // Multi-fixture rig choreography modifiers (only active when count > 1)
        if (count > 1) {
          if (rigMode === 'fan') {
            const norm = (i / (count - 1)) * 2 - 1; // -1..+1
            const mirrorSign = i < count / 2 ? -1 : 1;
            pDeg = mirrorSign * pDeg + norm * 16;
          } else if (rigMode === 'wave') {
            pDeg += Math.cos(hazeAnimTime * 1.1 + i * 0.65) * 14;
            tDeg += Math.sin(hazeAnimTime * 1.6 + i * 0.75) * 12;
          }
        }

        // FX Engine (Shape Generator: Circle, Figure-8, Pan/Tilt Wave, Ballyhoo, Dim/Color)
        computeFixtureFx(state.fx, i, count, fxPosClockRad, fxBeamClockRad, fxOut);
        pDeg += fxOut.dPanDeg * audioMod.fxSizeMult + audioMod.dPanDeg;
        tDeg += fxOut.dTiltDeg * audioMod.fxSizeMult + audioMod.dTiltDeg;

        if (state.pers.rPAn) pDeg = -pDeg;
        if (state.pers.rTil) tDeg = -tDeg;
        if (fx.fault !== 'PAnE') fx.targetPanDeg = Math.max(-265, Math.min(265, pDeg));
        if (fx.fault !== 'TilE') fx.targetTiltDeg = Math.max(-140, Math.min(140, tDeg));

        if (fx.fault !== 'CoEr') {
          const chCol = getDmxByRoleFor(dmx, 'color');
          if (chCol <= 127) {
            const targetColor = ((chCol / 11.0) + fxOut.dColorSlots + audioMod.dColorSlots + 120) % 12;
            fx.colorWheelPos = stepWheelShortest(
              fx.colorWheelPos, targetColor, 12,
              14.0 * Math.max(0.25, sim.colorSpeedScale), 0.65, dt
            );
          } else if (chCol <= 189) {
            fx.colorWheelPos = (fx.colorWheelPos + dt * (6.0 - ((chCol - 128) / 61) * 5.4) * sim.colorSpeedScale) % 12;
          } else if (chCol >= 194) {
            fx.colorWheelPos = (fx.colorWheelPos - dt * (0.6 + ((chCol - 194) / 61) * 5.4) * sim.colorSpeedScale + 12) % 12;
          }
        }

        const chPr = getDmxByRoleFor(dmx, 'prism');
        if (fx.fault !== 'PrEr') {
          const targetPrism = (chPr >= 96 || (audioMod.active && audioMod.prismTrigger)) ? 1.0 : 0.0;
          fx.prismPos = stepValueSmooth(fx.prismPos, targetPrism, 3.0, 0.25, dt);
          fx.prismActive = fx.prismPos >= 0.5;
        }

        const chPrRot = getDmxByRoleFor(dmx, 'prismRot');
        if (chPrRot >= 1 && chPrRot <= 126) fx.prismAngle += dt * (4.8 - ((chPrRot - 1) / 125) * 4.3) * sim.prismRotSpeedScale;
        else if (chPrRot >= 129) fx.prismAngle -= dt * (0.5 + ((chPrRot - 129) / 126) * 4.3) * sim.prismRotSpeedScale;

        if (fx.fault !== 'GoEr') {
          if (chPr >= 160) {
            const targetGobo = 1 + (Math.floor((chPr - 160) / 6) % 6);
            fx.goboWheelPos = stepWheelShortest(
              fx.goboWheelPos, targetGobo, 7,
              7.5 * Math.max(0.25, sim.goboRotSpeedScale), 0.45, dt
            );
          } else {
            const chGob = getDmxByRoleFor(dmx, 'gobo');
            if (chGob < 224) {
              const targetGobo = Math.min(6, Math.floor(chGob / 32));
              fx.goboWheelPos = stepWheelShortest(
                fx.goboWheelPos, targetGobo, 7,
                7.5 * Math.max(0.25, sim.goboRotSpeedScale), 0.45, dt
              );
            } else {
              fx.goboWheelPos = (fx.goboWheelPos + dt * (0.4 + ((chGob - 224) / 31) * 2.2) * sim.goboRotSpeedScale) % 7;
            }
          }
        }

        const chGRot = getDmxByRoleFor(dmx, 'goboRot');
        if (audioMod.active && audioMod.goboSpinAdd > 0.01) {
          fx.goboAngle += dt * audioMod.goboSpinAdd;
        } else if (chGRot <= 127) {
          const targetAngle = (chGRot / 127) * Math.PI * 2;
          fx.goboAngle = stepWheelShortest(
            fx.goboAngle, targetAngle, Math.PI * 2,
            10.0 * Math.max(0.25, sim.goboRotSpeedScale), 0.35, dt
          );
        } else if (chGRot <= 190) fx.goboAngle += dt * (5.2 - ((chGRot - 128) / 62) * 4.7) * sim.goboRotSpeedScale;
        else if (chGRot >= 193) fx.goboAngle -= dt * (0.5 + ((chGRot - 193) / 62) * 4.7) * sim.goboRotSpeedScale;

        const targetFocus = Math.max(0, Math.min(255, getDmxByRoleFor(dmx, 'focus') + (audioMod.active ? audioMod.focusOffset : 0)));
        fx.focusDmx = stepValueSmooth(fx.focusDmx, targetFocus, 460, 28, dt);

        const chSh = getDmxByRoleFor(dmx, 'shutter');
        fx.strobeTimer += dt;
        let isPulse = false;
        let isStrobe = false;
        let targetShutter = fx.shutterOpenAmount;
        if (audioMod.active && audioMod.strobeTrigger) {
          targetShutter = (Math.floor(fx.strobeTimer * 28) % 2) === 0 ? 1.0 : 0.0;
          isStrobe = true;
        } else if (chSh < 32) targetShutter = 0.0;
        else if (chSh < 64 || (chSh >= 96 && chSh < 128) || (chSh >= 160 && chSh < 192) || chSh >= 224) targetShutter = 1.0;
        else if (chSh < 96) {
          targetShutter = (Math.floor(fx.strobeTimer * (1 + ((chSh - 64) / 31) * 9) * 2) % 2) === 0 ? 1.0 : 0.0;
          isStrobe = true;
        } else if (chSh < 160) {
          fx.shutterOpenAmount = 0.5 + 0.5 * Math.sin(fx.strobeTimer * (3 + ((chSh - 128) / 31) * 6));
          isPulse = true;
        } else {
          isStrobe = true;
          if (Math.random() < 0.25) targetShutter = fx.shutterOpenAmount > 0.5 ? 0.0 : 1.0;
        }
        if (!isPulse) {
          fx.shutterOpenAmount = stepValueSmooth(fx.shutterOpenAmount, targetShutter, isStrobe ? 30.0 : 12.0, 0.2, dt);
        }

        let targetDimmer = (getDmxByRoleFor(dmx, 'dimmer') / 255) * (state.grandMaster / 255) * fxOut.dimMult;
        if (audioMod.active) {
          targetDimmer = Math.min(1.0, targetDimmer * audioMod.dimMult + audioMod.flashAdd * (state.grandMaster / 255));
        }
        fx.dimmerVal = stepValueSmooth(fx.dimmerVal, targetDimmer, 10.0, 0.15, dt);
      }

      const chSpd = getDmxByRoleFor(fx.dmx, 'ptSpeed');
      const speedScale = (chSpd === 0 || chSpd >= 250) ? 1.0 : Math.max(0.12, 1.0 - (chSpd / 249) * 0.88);
      const accelScale = Math.pow(speedScale, 1.15);

      const panStep = stepMotorAxis(fx.panDeg, fx.panVel, fx.targetPanDeg, sim.panMaxVel * speedScale, sim.panMaxAccel * accelScale, dt);
      const tiltStep = stepMotorAxis(fx.tiltDeg, fx.tiltVel, fx.targetTiltDeg, sim.tiltMaxVel * speedScale, sim.tiltMaxAccel * accelScale, dt);

      if (panStep.pos <= -265 || panStep.pos >= 265) { fx.panDeg = Math.max(-265, Math.min(265, panStep.pos)); fx.panVel = 0; }
      else { fx.panDeg = panStep.pos; fx.panVel = panStep.vel; }
      if (tiltStep.pos <= -140 || tiltStep.pos >= 140) { fx.tiltDeg = Math.max(-140, Math.min(140, tiltStep.pos)); fx.tiltVel = 0; }
      else { fx.tiltDeg = tiltStep.pos; fx.tiltVel = tiltStep.vel; }

      fx.isMovingPT = (
        Math.abs(fx.panVel) > 1.5 ||
        Math.abs(fx.tiltVel) > 1.5 ||
        Math.abs(fx.targetPanDeg - fx.panDeg) > 0.25 ||
        Math.abs(fx.targetTiltDeg - fx.tiltDeg) > 0.25
      );
      if (chSpd >= 250 && fx.isMovingPT) boDuringMove = true;
    }

    // Apply 3D Transforms
    m.yokeGroup.rotation.y = THREE.MathUtils.degToRad(fx.panDeg);
    m.headGroup.rotation.x = THREE.MathUtils.degToRad(-fx.tiltDeg);
    m.root.updateMatrixWorld(true);

    // Internal 3D X-Ray Optics (skip transform updates when hidden at X-Ray = 0%)
    const showInternal = Boolean(m.internalOpticsGroup && m.internalOpticsGroup.visible);
    if (showInternal) {
      m.internalColorWheel.rotation.z = (fx.colorWheelPos / 12) * Math.PI * 2;
      m.internalGoboWheel.rotation.z = (fx.goboWheelPos / 7) * Math.PI * 2;
      m.internalFocusLens.position.z = FIXTURE_INTERNAL_OPTICS.focusMinZ + (fx.focusDmx / 255) * FIXTURE_INTERNAL_OPTICS.focusTravelZ;
      m.internalPrism.position.x = (1 - fx.prismPos) * FIXTURE_INTERNAL_OPTICS.prismParkedX;
      m.internalPrism.rotation.z = fx.prismAngle;
    }

    const brightness = (state.blackout || boDuringMove || fx.fault === 'LAEr' || fx.fault === 'HEAt')
      ? 0 : fx.dimmerVal * fx.lampIntensity;
    const effOut = brightness * fx.shutterOpenAmount;
    if (showInternal) {
      m.internalShutterL.position.x = -FIXTURE_INTERNAL_OPTICS.shutterClosedX - fx.shutterOpenAmount * FIXTURE_INTERNAL_OPTICS.shutterTravelX;
      m.internalShutterR.position.x =  FIXTURE_INTERNAL_OPTICS.shutterClosedX + fx.shutterOpenAmount * FIXTURE_INTERNAL_OPTICS.shutterTravelX;
    }

    // World-space lens position & forward optical axis (+Z of opticsGroup)
    m.lensMesh.getWorldPosition(tmpOrigin);
    m.opticsGroup.getWorldQuaternion(tmpQuat);
    tmpDir.set(0, 0, 1).applyQuaternion(tmpQuat).normalize();

    // Cached per-fixture raycast: props+room for HUD/focus, room-only for volumetric cone bound
    const rayKey = `${stage.roomVersion}|${Math.round(tmpOrigin.x * 1000)}|${Math.round(tmpOrigin.y * 1000)}|${Math.round(tmpOrigin.z * 1000)}|${Math.round(tmpDir.x * 2000)}|${Math.round(tmpDir.y * 2000)}|${Math.round(tmpDir.z * 2000)}`;
    if (rayKey !== fx.lastRayKey) {
      fx.lastRayKey = rayKey;
      stage.scene.updateMatrixWorld(true);
      raycaster.set(tmpOrigin, tmpDir);
      const hits = raycaster.intersectObjects(stage.stageSurfaces);
      fx.cachedHasHit = hits.length > 0;
      fx.cachedHitDist = fx.cachedHasHit ? hits[0].distance : 16.0;
      const roomHits = raycaster.intersectObjects(stage.roomSurfaces || stage.stageSurfaces);
      fx.cachedRoomHitDist = roomHits.length > 0 ? roomHits[0].distance : fx.cachedHitDist;
    }
    const hitDist = fx.cachedHitDist;
    const volHitDist = sim.shadowsOn ? Math.max(hitDist, fx.cachedRoomHitDist) : hitDist;
    fx.lastHitDist = hitDist;

    // Compute optimal focus & defocus blur
    const optNorm = optimalFocusForDistance(hitDist);
    fx.optimalFocusDmx = Math.round(optNorm * 255);
    const focusNorm = fx.focusDmx / 255;
    const blurPx = Math.min(sim.maxBlurPx, Math.abs(focusNorm - optNorm) * (sim.maxBlurPx * 1.15));

    // Render ONLY this fixture's 512x512 GPU optical atlas tile (skipped if unchanged!)
    renderFixtureOpticalTile(stage.renderer, fx, blurPx, fx.shutterOpenAmount, brightness, fx === activeFx);

    // Update Unified 1-Sampler GPU Atlas Projector uniforms for fixture i
    const coneScale = fx.prismPos > 0.001 ? sim.prismSpread : 1.0;
    const halfAngleDeg = (state.lensAngle / 2) * coneScale;
    const halfAngleRad = THREE.MathUtils.degToRad(halfAngleDeg);
    const hudHalfAngleRad = THREE.MathUtils.degToRad((state.lensAngle / 2) * (1.0 + fx.prismPos * (sim.prismSpread - 1.0)));
    const tanA = Math.tan(halfAngleRad);
    const tile = getAtlasTile(i);
    const projIntensity = effOut > 0.005 ? sim.spotIntensity * state.env.projGain : 0;

    // Rigid unscaled lens world->local matrix (exact meters matching rAtZ = FIXTURE_BEAM_R0 + pL.z * tanA)
    tmpRigidMat.multiplyMatrices(m.opticsGroup.matrixWorld, tmpLensOffset);
    projectorUniforms.uProjInvMat.value[i].copy(tmpRigidMat).invert();
    projectorUniforms.uProjPos.value[i].copy(tmpOrigin);
    projectorUniforms.uProjParams.value[i].set(projIntensity, tile.col, tile.row, tile.invGrid);
    projectorUniforms.uProjCone.value[i].set(tanA, 45.0);
    updateProjectorData(i, projectorUniforms.uProjInvMat.value[i], tmpOrigin, projIntensity, tile.col, tile.row, tile.invGrid, tanA, 45.0);

    // Update Volumetric Ray-Marched Gobo Beam Cone for fixture i
    const visibleBeam = effOut > 0.005;
    if (visibleBeam && sim.shadowsOn) {
      renderFixtureShadowTile(fx, i, tmpOrigin, tmpDir, halfAngleDeg);
    }
    m.beamMesh.visible = visibleBeam;
    if (visibleBeam) {
      const beamLen = Math.min(24.0, volHitDist + 0.5);
      const rEnd = FIXTURE_BEAM_R0 + beamLen * tanA;
      m.beamMesh.scale.set(rEnd, rEnd, beamLen);
      m.beamMesh.updateMatrixWorld();

      tmpInvMat.copy(m.beamMesh.matrixWorld).invert();
      tmpCamLocal.copy(stage.camera.position).applyMatrix4(tmpInvMat);
      tmpCamLocal.x *= rEnd;
      tmpCamLocal.y *= rEnd;
      tmpCamLocal.z *= beamLen;

      const rAtCam = FIXTURE_BEAM_R0 + tmpCamLocal.z * tanA;
      const camInside = (tmpCamLocal.z >= 0 && tmpCamLocal.z <= beamLen && Math.hypot(tmpCamLocal.x, tmpCamLocal.y) < rAtCam);
      m.beamMat.side = camInside ? THREE.BackSide : THREE.FrontSide;

      const u = m.beamMat.uniforms;
      u.uOpticalMap.value = opticalAtlas.texture;
      u.uShadowAtlas.value = shadowAtlas.texture;
      u.uShadowsOn.value = sim.shadowsOn ? 1.0 : 0.0;
      u.uAtlasTile.value.set(tile.col, tile.row, tile.invGrid, 0.0);
      u.uBeamLength.value = beamLen;
      u.uTanHalfAngle.value = tanA;
      u.uHaze.value = hazeVal;
      u.uHitDist.value = volHitDist;
      u.uRoomHalfW.value = halfW;
      u.uRoomHalfD.value = halfD;
      u.uRoomH.value = roomH;
      u.uClipRoom.value = clipRoom;
      u.uCamLocal.value.copy(tmpCamLocal);
      u.uCamInside.value = camInside ? 1.0 : 0.0;
      u.uModelMat.value.copy(m.beamMesh.matrixWorld);
      u.uTime.value = hazeAnimTime;
    }

    // Lens glow color (smooth blend across color wheel transitions)
    if (visibleBeam) {
      const cPos = ((fx.colorWheelPos % 12) + 12) % 12;
      const cIdxA = Math.floor(cPos) % 12;
      const cIdxB = (cIdxA + 1) % 12;
      const cFrac = cPos - Math.floor(cPos);
      tmpLensColA.set(MH_COLORS[cIdxA].hex);
      if (cFrac > 0.005) {
        tmpLensColB.set(MH_COLORS[cIdxB].hex);
        tmpLensColA.lerp(tmpLensColB, cFrac);
      }
      m.lensMesh.material.color.copy(tmpLensColA);
    } else {
      m.lensMesh.material.color.setHex(0x141720);
    }

    // Camera-angle objective lens glare sprite
    if (m.glareSprite) {
      const glareGain = sim.lensGlare ?? 1.0;
      if (!visibleBeam || glareGain <= 0.01) {
        m.glareSprite.visible = false;
      } else {
        tmpToCam.subVectors(stage.camera.position, tmpOrigin);
        const camDist = tmpToCam.length();
        if (camDist < 0.08) {
          m.glareSprite.visible = false;
        } else {
          tmpToCam.multiplyScalar(1.0 / camDist);
          const cosAng = tmpDir.dot(tmpToCam);
          if (cosAng <= 0.65) {
            m.glareSprite.visible = false;
          } else {
            const cosEdge = Math.max(0.72, Math.cos(halfAngleRad * 1.45));
            const coreT = Math.max(0, Math.min(1, (cosAng - cosEdge) / Math.max(0.01, 1.0 - cosEdge)));
            const haloT = Math.max(0, Math.min(1, (cosAng - 0.65) / 0.35));
            const angFalloff = Math.pow(coreT, 2.2) * 0.95 + Math.pow(haloT, 3.0) * 0.35;
            const distAtten = 1.0 / (0.85 + 0.025 * camDist * camDist);
            const opacity = Math.min(1.0, angFalloff * distAtten * effOut * glareGain);
            if (opacity <= 0.005) {
              m.glareSprite.visible = false;
            } else {
              m.glareSprite.visible = true;
              m.glareMat.opacity = opacity;
              tmpGlareCol.copy(tmpLensColA).lerp(WHITE_COLOR, 0.45);
              m.glareMat.color.copy(tmpGlareCol);
              const sScale = Math.max(0.24, Math.min(1.5, (0.38 + angFalloff * 0.62) * (0.45 + camDist * 0.06) * Math.min(1.35, 0.65 + glareGain * 0.35)));
              m.glareSprite.scale.set(sScale, sScale, 1);
            }
          }
        }
      }
    }

    if (fx === activeFx) {
      activeHasHit = fx.cachedHasHit;
      activeHitDist = hitDist;
      activeHalfAngleRad = hudHalfAngleRad;
    }
  }

  // Cooldown status banner
  const showCd = maxCooldown > 0;
  if (showCd !== lastCooldownHidden) {
    lastCooldownHidden = showCd;
    document.getElementById('lamp-status-box').classList.toggle('hidden', !showCd);
  }
  if (showCd) {
    const cdTxt = `HEAt — MSD 250 visszahűlés: ${Math.ceil(maxCooldown)}s`;
    if (cdTxt !== lastCooldownText) {
      lastCooldownText = cdTxt;
      document.getElementById('lamp-status-text').textContent = cdTxt;
    }
  }

  // Mirror active fixture into state for HUD, EZND21, InternalView & XY Pad
  syncStateFromActiveFixture();

  const hitDiam = activeHasHit ? 2 * activeHitDist * Math.tan(activeHalfAngleRad) : null;
  const distTxt = activeHasHit ? activeHitDist.toFixed(1) + ' m' : '-- m';
  const diamTxt = hitDiam ? hitDiam.toFixed(2) + ' m' : '-- m';
  const focusTxt = `CH14=${state.optimalFocusDmx}`;
  if (distTxt !== lastHudDist) { lastHudDist = distTxt; document.getElementById('hud-dist').textContent = distTxt; }
  if (diamTxt !== lastHudDiam) { lastHudDiam = diamTxt; document.getElementById('hud-diam').textContent = diamTxt; }
  if (focusTxt !== lastHudFocus) { lastHudFocus = focusTxt; document.getElementById('hud-opt-focus').textContent = focusTxt; }

  updateTelemetryUI();
  updateEZNDDisplay(dt);
  renderInternalCanvas();
}
