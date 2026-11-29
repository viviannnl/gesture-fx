import * as Tone from 'tone';
import { CONFIG, FOCUS, type Focus } from './config';
import { startCamera, startTestSource } from './camera';
import { Harmony } from './audio/harmony';
import { Sfx } from './audio/sfx';
import { BreathMic } from './audio/breath';
import { loadSpeechClips, primeSpeech, speak, speechState } from './audio/speech';
import { Controller } from './modes';
import { Overlay } from './render/overlay';
import { Stage } from './render/scene';
import { viewport } from './render/viewport';
import { GestureEngine } from './tracking/gestures';
import { HandTracker, type TrackedHand } from './tracking/hands';
import { MouthTracker } from './tracking/face';
import { Hud } from './ui/hud';

document.body.dataset.focus = FOCUS;

// Module links (start screen and HUD) keep the other URL options (e.g. ?src=) and mark
// the current module. Switching reloads the page: each module sets itself up at load.
const FOCUS_KEYS: Focus[] = ['frame', 'water', 'harmony', 'speech', 'mirror'];
const focusUrl = (focus: Focus) => {
  const params = new URLSearchParams(location.search);
  params.set('focus', focus);
  return `?${params}`;
};
for (const link of document.querySelectorAll<HTMLAnchorElement>('[data-focus-link]')) {
  const focus = link.dataset.focusLink as Focus;
  link.href = focusUrl(focus);
  if (focus === FOCUS) link.setAttribute('aria-current', 'page');
}

const startScreen = document.getElementById('start')!;
const startButton = document.getElementById('btn-start') as HTMLButtonElement;
const statusEl = document.getElementById('start-status')!;

function status(text: string, error = false): void {
  statusEl.textContent = text;
  statusEl.classList.toggle('error', error);
}

startButton.addEventListener('click', async () => {
  startButton.disabled = true;
  try {
    // Audio and speech must be unlocked inside the click.
    primeSpeech();
    await Tone.start();
    if (FOCUS === 'speech') {
      const { words, pronounce } = CONFIG.speech;
      void loadSpeechClips([...words.left, ...words.right].map((w) => pronounce[w] ?? w));
    }
    // Mirror: the microphone hears breath. Without it the mirror still works (hold F to fog).
    let mic: Promise<BreathMic | null> = Promise.resolve(null);
    if (FOCUS === 'mirror') {
      status('Waiting for microphone permission…');
      mic = BreathMic.open().catch((err) => {
        console.warn('microphone unavailable', err);
        return null;
      });
      await mic;
    }
    status('Waiting for camera permission…');
    const testSrc = new URLSearchParams(location.search).get('src');
    const video = testSrc ? await startTestSource(testSrc) : await startCamera();
    status('Loading hand tracking…');
    const tracker = await HandTracker.create();
    // Mirror: the mouth, so breath fogs the glass in front of it. Optional: without it, the
    // fog lands in the middle.
    const mouth =
      FOCUS === 'mirror'
        ? await MouthTracker.create().catch((err) => {
            console.warn('face detection unavailable', err);
            return null;
          })
        : null;
    run(video, tracker, await mic, mouth);
    startScreen.hidden = true;
  } catch (err) {
    console.error(err);
    const name = (err as Error)?.name;
    status(
      name === 'NotAllowedError'
        ? 'Camera access was blocked. Allow it in the address bar and try again.'
        : name === 'NotFoundError'
          ? 'No camera found on this device.'
          : `Could not start: ${(err as Error)?.message ?? err}`,
      true,
    );
    startButton.disabled = false;
  }
});

function run(video: HTMLVideoElement, tracker: HandTracker, mic: BreathMic | null, mouth: MouthTracker | null): void {
  const stage = new Stage(document.getElementById('stage') as HTMLCanvasElement, video);
  const overlay = new Overlay(document.getElementById('overlay') as HTMLCanvasElement);
  const hud = new Hud();
  const gestures = new GestureEngine();
  const sfx = new Sfx();
  const harmony = new Harmony();
  const controller = new Controller({ gestures, stage, overlay, hud, sfx, harmony });

  // ---- resolution / quality ----------------------------------------------------------
  const coarse = window.matchMedia('(pointer: coarse)').matches;
  const basePixelRatio = coarse
    ? CONFIG.quality.mobilePixelRatio
    : Math.min(window.devicePixelRatio || 1, CONFIG.quality.maxPixelRatio);
  let qualityStep = 0;
  const resize = () => {
    const ratio = basePixelRatio * CONFIG.quality.steps[qualityStep];
    stage.resize(ratio);
    overlay.resize();
  };
  resize();
  window.addEventListener('resize', resize);
  video.addEventListener('resize', resize);

  // ---- input --------------------------------------------------------------------------
  let screenshotQueued = false;
  window.addEventListener('keydown', (e) => {
    if (e.repeat || e.metaKey || e.ctrlKey || e.altKey) return;
    const key = e.key.toLowerCase();
    const n = '12345'.indexOf(key);
    if (n >= 0) {
      if (FOCUS_KEYS[n] !== FOCUS) location.href = focusUrl(FOCUS_KEYS[n]);
      return;
    }
    if (FOCUS === 'water') {
      // Water only: the effect keys are off.
      if (key === 'l') controller.nextLook();
      else if (key === 'n') controller.toggleDropSound();
      else if (key === 'u') hud.toggleChrome();
    }
    if (FOCUS === 'harmony') {
      // Chords only: the effect keys are off, the chord keys are on.
      if (key === 'c') controller.nextChordSet();
      else if (key === 'a') controller.toggleArpeggio();
      else if (key === 'arrowup' || key === 'arrowright') controller.transpose(1);
      else if (key === 'arrowdown' || key === 'arrowleft') controller.transpose(-1);
    }
    if (FOCUS === 'frame') {
      if (key === 'm') controller.toggleDoubleFrame();
      else if (key === 'u') hud.toggleChrome();
    }
    if (FOCUS === 'speech' && key === 'u') hud.toggleChrome();
    if (FOCUS === 'mirror') {
      if (key === 'f') controller.setManualFog(true);
      else if (key === 'g') controller.fogAll();
      else if (key === 'r') controller.clearMirror();
      else if (key === 'u') hud.toggleChrome();
    }
    switch (key) {
      case 'h':
        overlay.showSkeleton = !overlay.showSkeleton;
        break;
      case 'd':
        hud.toggleDebug();
        break;
      case 's':
        screenshotQueued = true;
        break;
      case 'e':
        controller.nextEffect();
        break;
      case 'escape':
        hud.closePanels();
        break;
      case '?':
      case '/':
        hud.toggleHelp();
        break;
    }
  });
  window.addEventListener('keyup', (e) => {
    if (FOCUS === 'mirror' && e.key.toLowerCase() === 'f') controller.setManualFog(false);
  });
  window.addEventListener('blur', () => controller.setManualFog(false));
  const breatheBtn = document.getElementById('btn-breathe')!;
  breatheBtn.addEventListener('pointerdown', (e) => {
    breatheBtn.setPointerCapture(e.pointerId);
    controller.setManualFog(true);
  });
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'])
    breatheBtn.addEventListener(type, () => controller.setManualFog(false));
  document.getElementById('btn-clear')!.addEventListener('click', () => controller.clearMirror());
  document.getElementById('btn-shot')!.addEventListener('click', () => (screenshotQueued = true));
  document.getElementById('btn-help')!.addEventListener('click', () => hud.toggleHelp());
  const toScreen = (e: PointerEvent) => ({ x: e.clientX / viewport.width, y: e.clientY / viewport.height });
  stage.canvas.addEventListener('pointerdown', (e) => {
    controller.poke(toScreen(e));
    if (FOCUS === 'mirror') {
      stage.canvas.setPointerCapture(e.pointerId);
      controller.pointer('down', toScreen(e), e.shiftKey || e.button === 2);
    }
  });
  stage.canvas.addEventListener('pointermove', (e) => controller.pointer('move', toScreen(e)));
  stage.canvas.addEventListener('pointerup', (e) => controller.pointer('up', toScreen(e)));
  stage.canvas.addEventListener('pointercancel', (e) => controller.pointer('up', toScreen(e)));
  if (FOCUS === 'mirror') stage.canvas.addEventListener('contextmenu', (e) => e.preventDefault());

  const saveScreenshot = () => {
    // Must run right after rendering, while the WebGL back buffer is still intact.
    const out = document.createElement('canvas');
    out.width = stage.canvas.width;
    out.height = stage.canvas.height;
    const ctx = out.getContext('2d')!;
    ctx.drawImage(stage.canvas, 0, 0);
    ctx.drawImage(overlay.canvas, 0, 0, out.width, out.height);
    out.toBlob((blob) => {
      if (!blob) return;
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `gesture-fx-${new Date().toISOString().replace(/[:.]/g, '-')}.png`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    }, 'image/png');
    hud.flash();
  };

  // ---- main loop ----------------------------------------------------------------------
  let hands: TrackedHand[] = [];
  let lastMs = performance.now();
  let lastVideoTime = -1;
  let videoFrames = 0;
  let fps = 60;
  let lastHudMs = 0;
  let slowSinceMs = -1;
  const startedMs = lastMs;

  const frame = (nowMs: number) => {
    requestAnimationFrame(frame);
    const dtMs = Math.max(1, nowMs - lastMs);
    lastMs = nowMs;
    const dt = Math.min(0.05, dtMs / 1000);
    fps += (1000 / dtMs - fps) * 0.05;

    // Tracking only runs when the camera has delivered a new frame.
    if (video.currentTime !== lastVideoTime && video.readyState >= 2) {
      lastVideoTime = video.currentTime;
      videoFrames++;
      if (videoFrames % CONFIG.tracking.handsEveryNFrames === 0) hands = tracker.detect(video, nowMs);
      if (mouth && videoFrames % CONFIG.mirror.breath.faceEveryNFrames === 1) mouth.detect(video, nowMs);
    }

    gestures.update(hands, nowMs, viewport.aspect);
    controller.update(dt, nowMs);
    stage.render((nowMs - startedMs) / 1000, { intensity: controller.intensity });
    overlay.draw(gestures.hands, nowMs);
    if (screenshotQueued) {
      screenshotQueued = false;
      saveScreenshot();
    }

    hud.updateDebug(
      gestures,
      `${FOCUS === 'harmony' ? `audio ${harmony.level.toFixed(2)} · ` : ''}${mic ? `breath rms ${mic.last.rms.toFixed(3)} voiced ${mic.last.voicing.toFixed(2)} (breath < ${CONFIG.mirror.mic.maxVoicing}) floor ${mic.gate.floor.toFixed(3)} ${mic.gate.on ? 'ON' : 'off'} · ` : ''}raw ${tracker.rawLabels || '--'} · hands ${tracker.delegate} · water ${stage.water.precision} · ${stage.canvas.width}×${stage.canvas.height} · q${qualityStep}`,
      nowMs,
    );
    if (nowMs - lastHudMs > 250) {
      lastHudMs = nowMs;
      hud.setFps(fps);
    }

    // Drop resolution a step if the frame rate stays low.
    if (fps < CONFIG.quality.minFps && nowMs - startedMs > 4000 && !document.hidden) {
      if (slowSinceMs < 0) slowSinceMs = nowMs;
      else if (nowMs - slowSinceMs > 2500 && qualityStep < CONFIG.quality.steps.length - 1) {
        qualityStep++;
        slowSinceMs = -1;
        resize();
      }
    } else {
      slowSinceMs = -1;
    }
  };

  hud.show();
  if (FOCUS === 'water') hud.toggleChrome(); // start with a clean picture
  if (FOCUS === 'water' || FOCUS === 'mirror') overlay.showSkeleton = false; // H brings it back
  if (FOCUS === 'mirror') {
    controller.setBreathMic(mic);
    controller.mouth = mouth;
    overlay.isWriting = (side) => controller.isWriting(side);
    hud.isWriting = (side) => controller.isWriting(side);
  }
  requestAnimationFrame(frame);

  if (import.meta.env.DEV) {
    // Console access for simulating gestures, e.g.
    //   __gfx.gestures.bus.emit('pinchStart', { side: 'right', finger: 'index', pos: { x: 0.5, y: 0.5 } })
    Object.assign(window, { __gfx: { gestures, controller, stage, overlay, harmony, mouth, config: CONFIG, speak, speechState } });
  }
}
