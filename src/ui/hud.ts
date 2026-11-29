// DOM heads-up display: corner chips, centre toast, debug panel.

import { CONFIG, FINGERS, FOCUS } from '../config';
import type { GestureEngine, HandState } from '../tracking/gestures';

export interface ChordCell {
  name: string;
  roman: string;
  active: boolean;
}

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
/** Debug bars show normalized distances from 0 up to this value. */
const BAR_MAX = 0.9;

export class Hud {
  /** Mirror: whether a hand is writing (the controller's pen state), for the debug panel. */
  isWriting: (side: 'left' | 'right') => boolean = () => false;
  private root = $('hud');
  private toastEl = $('toast');
  private debugEl = $('debug');
  private helpEl = $('help');
  private toastTimer = 0;
  private lastDebug = 0;
  private lastStrip = '';

  show(): void {
    this.root.hidden = false;
  }

  setMode(name: string): void {
    $('hud-mode').textContent = name;
  }
  setEffect(name: string): void {
    $('hud-effect').textContent = name;
  }
  setFps(fps: number): void {
    $('hud-fps').textContent = String(Math.round(fps));
  }

  setHarmony(setName: string, key: string): void {
    $('hud-set').textContent = setName;
    $('hud-key').textContent = key;
  }

  /** Chord map at the bottom: four cells per hand, laid out like the mirrored hands. */
  setChordStrip(left: ChordCell[], right: ChordCell[], leftLevel: number, rightLevel: number): void {
    const group = (side: 'l' | 'r', label: string, cells: ChordCell[], level: number) => {
      // Mirror image, palms to the camera: pinkies on the outside, index fingers in the middle.
      const fingers = ['index', 'middle', 'ring', 'pinky'];
      const order = side === 'l' ? [3, 2, 1, 0] : [0, 1, 2, 3];
      const dots = [0, 1, 2].map((i) => `<i class="${i <= level ? 'on' : ''}"></i>`).join('');
      return `<div class="chord-group ${side}"><div class="chord-head">${label}<span class="dots" title="Richness, from hand height">${dots}</span></div><div class="chord-cells">${order
        .map(
          (i) =>
            `<div class="chord-cell${cells[i].active ? ' active' : ''}"><b>${cells[i].name}</b><span>${cells[i].roman}</span><em>${fingers[i]}</em></div>`,
        )
        .join('')}</div></div>`;
    };
    const html = group('l', 'LEFT HAND', left, leftLevel) + group('r', 'RIGHT HAND', right, rightLevel);
    if (html === this.lastStrip) return;
    this.lastStrip = html;
    $('chords').innerHTML = html;
  }

  /** Mirror: the breath indicator (off = no microphone). */
  private breathState = '';
  setBreath(state: 'off' | 'idle' | 'on'): void {
    if (state === this.breathState) return;
    this.breathState = state;
    const el = $('hud-breath');
    el.textContent = state === 'off' ? 'Mic off' : state === 'on' ? 'Breathing' : 'Listening';
    el.parentElement!.classList.toggle('on', state === 'on');
    el.parentElement!.classList.toggle('off', state === 'off');
  }

  /** Big centred label that fades out by itself. */
  toast(title: string, sub = '', ms = 900): void {
    $('toast-title').textContent = title;
    $('toast-sub').textContent = sub;
    this.toastEl.classList.add('show');
    window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => this.toastEl.classList.remove('show'), ms);
  }

  flash(): void {
    const el = $('flash');
    el.classList.remove('go');
    void el.offsetWidth; // restart the animation
    el.classList.add('go');
  }

  /** Hide or show the corner chips and buttons (a clean picture for demos). */
  toggleChrome(): void {
    this.root.classList.toggle('clean');
  }

  toggleHelp(): void {
    this.helpEl.hidden = !this.helpEl.hidden;
    $('btn-help').setAttribute('aria-pressed', String(!this.helpEl.hidden));
  }

  /** Escape: close help and debug. */
  closePanels(): void {
    if (!this.helpEl.hidden) this.toggleHelp();
    this.debugEl.hidden = true;
  }

  toggleDebug(): void {
    this.debugEl.hidden = !this.debugEl.hidden;
  }

  /** Live gesture numbers against their thresholds (throttled to ~12 Hz). */
  updateDebug(gestures: GestureEngine, info: string, nowMs: number): void {
    if (this.debugEl.hidden || nowMs - this.lastDebug < 80) return;
    this.lastDebug = nowMs;
    const dist = gestures.handsDistance;
    const H = CONFIG.gestures.handsDistance;
    this.debugEl.innerHTML =
      handBlock(gestures.hands.left, 'l', this.isWriting('left')) +
      handBlock(gestures.hands.right, 'r', this.isWriting('right')) +
      `<h3>TWO HANDS</h3>
       <div class="row"><span>dist</span>${bar(dist ?? 0, H.max * 1.2, false, [H.min, H.max])}<span class="num">${dist === null ? '--' : dist.toFixed(2)}</span></div>
       <div class="row"><span>intens.</span>${bar(gestures.intensity, 1, false, [])}<span class="num">${gestures.intensity.toFixed(2)}</span></div>
       <div class="dim">${info}</div>
       <div class="dim">bars: thumb→fingertip ÷ hand size · <span class="l">|</span> enter · <span class="r">|</span> exit</div>`;
  }
}

function handBlock(hand: HandState, cls: 'l' | 'r', writing: boolean): string {
  const title = `<h3 class="${cls}">${hand.side.toUpperCase()} HAND`;
  if (!hand.present) return `${title} <span class="dim">— not visible</span></h3>`;
  const P = CONFIG.gestures.pinch;
  // The mirror writes with thumb + index only, on its own thresholds: show those, not the
  // general pinch detector's (which would say "pinch" while the pen is still up).
  const mirror = FOCUS === 'mirror';
  const W = CONFIG.mirror.write;
  const flags = [
    mirror ? (writing ? 'WRITING' : '') : hand.pinch ? `pinch:${hand.pinch}` : '',
    hand.fist ? (mirror ? 'FIST · wiping' : 'FIST') : '',
    hand.open ? 'OPEN' : '',
    hand.pointing ? 'POINT' : '',
  ]
    .filter(Boolean)
    .join(' ');
  const rows = FINGERS.map(
    (f) =>
      `<div class="row"><span>${f}</span>${bar(
        hand.pinchDist[f],
        BAR_MAX,
        mirror ? f === 'index' && writing : hand.pinch === f,
        mirror ? (f === 'index' ? [W.enter, W.exit] : []) : FOCUS === 'frame' && f === 'pinky' ? CONFIG.frame.switch.touch : [P.enter[f], P.exit[f]],
      )}<span class="num">${hand.pinchDist[f].toFixed(2)}</span></div>`,
  ).join('');
  const curl = FINGERS.map((f) => hand.curl[f].toFixed(2)).join(' ');
  const C = CONFIG.gestures.curl;
  return `${title} <span class="dim">${flags}</span></h3>${rows}
    <div class="dim">curl ${curl} <span>(fist &lt; ${C.curledBelow}, open &gt; ${C.extendedAbove})</span></div>`;
}

function bar(value: number, max: number, on: boolean, marks: number[]): string {
  const pct = (v: number) => `${Math.min(100, Math.max(0, (v / max) * 100)).toFixed(1)}%`;
  const ticks = marks.map((m, i) => `<u class="${i === 1 ? 'exit' : ''}" style="left:${pct(m)}"></u>`).join('');
  return `<div class="bar${on ? ' on' : ''}"><i style="width:${pct(value)}"></i>${ticks}</div>`;
}
