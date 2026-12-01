// Every tunable lives here: thresholds, effect list, phrases, chords, water, frame.

export type Finger = 'index' | 'middle' | 'ring' | 'pinky';
export const FINGERS: Finger[] = ['index', 'middle', 'ring', 'pinky'];

export type Focus = 'frame' | 'water' | 'harmony' | 'speech' | 'mirror';
type RGB = [number, number, number];

/** A colour grade plus the lighting the water reflects. */
export interface Look {
  name: string;
  /** Lift raises the blacks, gamma bends the mids, gain scales the highlights (per channel). */
  lift: RGB;
  gamma: RGB;
  gain: RGB;
  saturation: number;
  /** Gentle S-curve, 0..1. */
  contrast: number;
  /** Soft glow around bright areas. */
  bloom: number;
  bloomThreshold: number;
  /** Warm red fringe on the glow, like film. */
  halation: number;
  vignette: number;
  grain: number;
  /** Floating specks of light. */
  specks: number;
  sky: { zenith: RGB; horizon: RGB; sun: RGB };
  waterTint: RGB;
}

export interface EffectDef {
  /** Branch of applyFx in shaders/post.glsl. */
  id: number;
  name: string;
}

export interface ChordSet {
  name: string;
  left: string[];
  right: string[];
  key?: number;
  level?: 0 | 1 | 2;
}

export const CONFIG = {
  mediapipe: {
    // Keep the version in step with @mediapipe/tasks-vision in package.json.
    wasmUrl: 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.2.3/wasm',
    handModel:
      'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task',
    /** Mirror focus only: finds the mouth, so breath fogs the glass in front of it. */
    faceModel:
      'https://storage.googleapis.com/mediapipe-models/face_detector/blaze_face_short_range/float16/1/blaze_face_short_range.tflite',
  },

  camera: { width: 1280, height: 720 },

  tracking: {
    handsEveryNFrames: 1,
    /** Set to true if your left and right hands come out reversed (press D: the debug
     *  panel shows the model's raw labels next to the cyan = left / magenta = right bars). */
    swapHandedness: false,
    /** How long a hand may vanish before its gestures are cancelled. */
    lostGraceMs: 180,
  },

  // One Euro Filter, applied to every landmark coordinate (units: screen fraction).
  smoothing: { minCutoff: 1.4, beta: 14, dCutoff: 1.0 },

  gestures: {
    // All distances are divided by the hand size (wrist -> middle knuckle).
    pinch: {
      enter: { index: 0.27, middle: 0.27, ring: 0.3, pinky: 0.32 } as Record<Finger, number>,
      exit: { index: 0.42, middle: 0.42, ring: 0.45, pinky: 0.48 } as Record<Finger, number>,
      /** The closest finger must beat the runner-up by this much. */
      margin: 0.03,
      cooldownMs: 300,
      /** Released faster than this = a "tap" (switches effect). */
      tapMaxMs: 350,
      /** Held longer than this = a "hold". */
      holdMs: 700,
    },
    // curl ratio = dist(fingertip, wrist) / dist(knuckle, wrist)
    curl: {
      curledBelow: 1.2,
      uncurlAbove: 1.4,
      extendedAbove: 1.55,
      /** With the other three fingers curled, a pinching finger tucked below this is a fist. */
      pinchFingerMin: 1.0,
    },
    fist: { holdMs: 140, cooldownMs: 600 },
    /** Fist -> open hand within this window counts as "open palm". */
    openWindowMs: 700,
    // Two-hand distance (in hand sizes) mapped to intensity 0..1.
    handsDistance: { min: 1.6, max: 7.0, smoothingMs: 140, defaultIntensity: 0.5, holdMs: 1200 },
  },

  /** Effects shown inside the hand frame, in switching order (thumb + pinky touch: next). */
  effects: [
    { id: 8, name: 'Sketch · 素描' },
    { id: 9, name: 'Duotone · 双色调' },
    { id: 10, name: 'Neon · 霓虹' },
    { id: 11, name: '1-bit · 抖点' },
    { id: 6, name: 'Pixel · 像素' },
    { id: 5, name: 'Glitch · 故障' },
    { id: 7, name: 'Thermal · 热成像' },
  ] as EffectDef[],

  /**
   * The hand frame: on each hand the index and middle fingertips (both straight; the other
   * fingers don't matter). Lines join the two index tips, the two middle tips, and each hand's
   * own two tips; hands the same way up give a four-sided frame, one hand upside down crosses
   * the lines into two triangles. [enter, stay] pairs: once up, looser thresholds keep it steady.
   */
  frame: {
    /** Index and middle: tip-to-wrist over knuckle-to-wrist, ~1 curled, ~1.8 straight. */
    straight: [1.45, 1.3] as [number, number],
    /** Smallest frame area, in screen heights squared (0.01 is about 10% x 10% of the height). */
    minArea: 0.01,
    /** Bad tracking for this long keeps the frame where it was. */
    graceMs: 250,
    /** Fade in and out. */
    fadeMs: 160,
    /** Fixed effect strength inside the frame (0..1), for glitch and thermal. */
    intensity: 0.55,
    /** Pixel effect: size of one pixel block, in CSS pixels (smaller = more, finer pixels). */
    pixelSize: 6,
    /** Start with two frames (index-middle and middle-ring) instead of one; a fist switches. */
    startDouble: false,
    /**
     * Duotone palettes (shadow, mid, highlight; 0..1 RGB). The next one is used each time the
     * duotone effect comes round.
     */
    duotone: [
      // midnight blue to cream
      [[0.027, 0.043, 0.122], [0.165, 0.247, 0.478], [0.949, 0.902, 0.812]],
      // emerald to gold
      [[0.016, 0.078, 0.059], [0.122, 0.361, 0.29], [0.914, 0.851, 0.651]],
      // oxblood to blush
      [[0.071, 0.016, 0.039], [0.42, 0.102, 0.18], [0.957, 0.788, 0.769]],
    ] as [number, number, number][][],
    /**
     * Thumb touching pinky (either hand) switches the effect. Thumb tip to pinky tip in hand
     * sizes: touching below `touch[0]`, apart again above `touch[1]` (it must part before the
     * next switch). The ring finger can be just as close (no "closest finger wins" rule).
     * `pinkyMin`: pinky tip-to-wrist over knuckle-to-wrist must stay above this, which only
     * rules out a pinky folded right into the palm (a fist, or a thumb resting on it).
     */
    switch: { touch: [0.4, 0.55] as [number, number], pinkyMin: 0.8, cooldownMs: 350 },
  },

  /**
   * Speech: thumb pinching a finger says that finger's word, and it floats up from the
   * fingertip and joins the caption at the bottom. Words per hand, in finger order index,
   * middle, ring ('' = silent). The pinky bursts hearts instead, in that hand's `heartStyle`.
   */
  speech: {
    words: {
      left: ['i', 'love', 'you'],
      right: ['so', 'much', ''],
    } as { left: string[]; right: string[] },
    /** Spoken instead of the shown word (a lone "I" or "i" is read as the letter, "capital I"). */
    pronounce: { i: 'eye' } as Record<string, string>,
    /** The caption clears this long after the last word. */
    captionMs: 2600,
    /** At most this many words in the caption (the oldest drop off). */
    captionMax: 8,
    /** Small bubble hearts and gold sparks thrown out by each pinky pinch. */
    hearts: { bubbles: 7, sparks: 26 },
    /** Warm out-of-focus lights behind each bubble heart. */
    bokeh: 22,
    /** Small cloud hearts drifting off each big one. */
    clouds: 4,
    /** Which hearts each hand's pinky makes: soap bubbles or pastel clouds. */
    heartStyle: { left: 'bubble', right: 'cloud' } as Record<'left' | 'right', 'bubble' | 'cloud'>,
    lang: 'en-US',
    rate: 1.0,
    pitch: 1.1,
  },

  harmony: {
    /** Tonic as a pitch class: 0 = C, 2 = D, 7 = G ... (arrow keys transpose live). */
    key: 0,
    // Chord sets. Each hand gets four chords, in finger order index, middle, ring, pinky.
    // Symbols are roman numerals relative to the key: upper case major, lower case minor,
    // "b" flattens the root, and the suffixes sus / ° / 7 / add change the type.
    // See src/audio/chords.ts.
    // Optional per set: `key` (pitch class) switches to that key when the set is chosen,
    // and `level` (0 triad, 1 seventh, 2 ninth) locks the richness so hand height is ignored.
    sets: [
      // "Ditto" (NewJeans), as it sounds on the record: A major / F# minor, all sevenths.
      // Left hand is the main loop, index -> pinky: Dmaj7  C#m7  F#m7  Bm7.
      // Right hand: E7, Amaj7 for the turnarounds, plus the loop's first and third chords again.
      { name: 'Ditto · NewJeans', key: 9, level: 1, left: ['IV', 'iii', 'vi', 'ii'], right: ['V', 'I', 'IV', 'vi'] },
      { name: 'Pop · 流行', left: ['I', 'IV', 'V', 'vi'], right: ['ii', 'iii', 'bVII', 'Vsus'] },
      { name: 'Dreamy · 梦幻', left: ['Iadd', 'IIadd', 'IV', 'vi'], right: ['iii', 'Vsus', 'bVI', 'bVII'] },
      { name: 'Moody · 忧郁', left: ['i', 'bVI', 'bIII', 'bVII7'], right: ['iv', 'v', 'V7', 'ii°'] },
      { name: 'Jazz · 爵士', left: ['ii', 'V', 'I', 'VI7'], right: ['IV', 'iii', 'bII7', 'iv'] },
    ] as ChordSet[],
    /** Hand height picks the richness: above the first line = lush (9th), between = 7th,
     *  below the second = plain triad. Screen fractions, 0 = top. */
    heightZones: [0.4, 0.65],
    padReleaseSec: 3.0,
    /** Seconds between the notes of the strum when a chord starts. */
    strumSec: 0.045,
    /** Gentle high notes that keep playing while a chord is held (A toggles). */
    arpeggio: true,
    arpeggioSec: 0.36,
    reverbDecaySec: 7,
    reverbSend: 0.55,
  },

  /** One feature at a time: 'frame' = hand-frame effects, 'water' = touchable water,
   *  'harmony' = chords, 'speech' = words and hearts, 'mirror' = foggy mirror. `?focus=water` in the URL overrides it. */
  focus: 'frame' as Focus,

  water: {
    /** Simulation grid width in cells (height follows the screen's shape). */
    simWidth: 384,
    /** Simulation steps per second; higher = faster waves. */
    stepsPerSecond: 110,
    /**
     * Energy kept per step, for big waves and for small ripples. Small ripples die faster
     * (surface tension), so after a touch the picture is clean again in about a second.
     * Closer to 1 = waves travel further and ring longer.
     */
    damping: 0.988,
    dampingSmall: 0.975,
    /** Height above which a wave counts as big (between the two dampings). */
    bigWave: 0.06,
    /** Pinch = a pebble dropped at the pinch point. Radius in screen heights. */
    pinch: { radius: 0.05, strength: 0.75 },
    /** Fingertips dragging through the water leave wakes. */
    /**
     * Only straightened fingers touch the water (a webcam can't see depth). [enter, stay]
     * thresholds; fingers: tip-to-wrist / knuckle-to-wrist (~1 curled, ~1.8 straight);
     * thumb: tip vs middle joint distance to the pinky base.
     */
    fingers: { finger: [1.6, 1.45] as [number, number], thumb: [1.15, 1.07] as [number, number] },
    wake: {
      /** Strength per fingertip: thumb, index, middle, ring, pinky. */
      weights: [0.5, 1, 0.7, 0.45, 0.35],
      radius: 0.022,
      /** Strength per screen height travelled. */
      strength: 4.0,
      /** Slower than this (screen heights / second) leaves no wake: hides tracking jitter. */
      minSpeed: 0.3,
      maxStrength: 0.18,
      /** A tip jumping further than this in one frame was re-found by the tracker: no wake. */
      maxJump: 0.12,
    },
    click: { radius: 0.03, strength: 0.7 },
    /** Occasional tiny random drops, per second (0 = only your hands move the water). */
    ambientDrops: 0,
    ambientStrength: 0.12,
    /** Soft drop sound on each pinch (off: the demo has its own music). N toggles. */
    dropSound: false,
    /** Brightness of calm water (1 = untouched picture); ripples lift it back to full. */
    calmBrightness: 0.88,
    looks: [
      {
        name: 'Morning pond · 晨塘',
        lift: [0.012, 0.03, 0.04],
        gamma: [1.0, 1.0, 1.02],
        gain: [1.05, 1.0, 0.93],
        saturation: 0.88,
        contrast: 0.12,
        bloom: 0.45,
        bloomThreshold: 0.58,
        halation: 0.25,
        vignette: 0.42,
        grain: 0.035,
        specks: 0.8,
        sky: { zenith: [0.45, 0.68, 0.9], horizon: [1.0, 0.9, 0.76], sun: [1.0, 0.93, 0.8] },
        waterTint: [0.94, 1.0, 1.01],
      },
      {
        name: 'Moonlight · 月光',
        lift: [0.01, 0.03, 0.065],
        gamma: [1.06, 1.02, 0.96],
        gain: [0.84, 0.94, 1.1],
        saturation: 0.62,
        contrast: 0.18,
        bloom: 0.6,
        bloomThreshold: 0.5,
        halation: 0.08,
        vignette: 0.6,
        grain: 0.04,
        specks: 0.55,
        sky: { zenith: [0.06, 0.09, 0.22], horizon: [0.32, 0.42, 0.66], sun: [0.85, 0.92, 1.0] },
        waterTint: [0.88, 0.96, 1.06],
      },
      {
        name: 'Clear · 清透',
        lift: [0.0, 0.0, 0.0],
        gamma: [1.0, 1.0, 1.0],
        gain: [1.0, 1.0, 1.0],
        saturation: 1.04,
        contrast: 0.05,
        bloom: 0.2,
        bloomThreshold: 0.72,
        halation: 0.0,
        vignette: 0.18,
        grain: 0.015,
        specks: 0.3,
        sky: { zenith: [0.55, 0.75, 0.95], horizon: [0.95, 0.97, 1.0], sun: [1.0, 1.0, 1.0] },
        waterTint: [1.0, 1.0, 1.0],
      },
    ] as Look[],
  },

  /**
   * Foggy mirror: breath (microphone) fogs the glass, a pinch writes through the fog, a fist
   * wipes it. Sizes are in screen heights unless noted.
   */
  mirror: {
    /** Fog mask resolution: pixels along the long side of the screen. */
    maskSize: 640,
    breath: {
      /** Fog added per second of full-strength breath at the middle of the breath patch. */
      rate: 3.5,
      /** Where breath lands when no face is found (screen fraction). With a face, it lands on
       *  the mouth (src/tracking/face.ts), slightly below it, as breath drifts down. */
      centre: { x: 0.5, y: 0.52 },
      belowMouth: 0.04,
      /** Run face detection every this many camera frames. */
      faceEveryNFrames: 3,
      /** The breath patch grows from radius[0] to radius[1] over spreadS of steady breath,
       *  scaled by how close the face is: faceSize / faceSizeRef, clamped to faceScale.
       *  (faceSize = eyes-to-mouth x 3 in screen heights; ~0.75 sitting at a laptop.) */
      radius: [0.5, 1.4] as [number, number],
      spreadS: 2.5,
      faceSizeRef: 0.75,
      faceScale: [0.9, 1.35] as [number, number],
      /** Manual fog (hold F, or the Breathe button) at this strength. */
      manual: 0.8,
    },
    /** Microphone breath detection (src/audio/breath.ts). Breath is noise: loud compared with
     *  the room, and without a pitch (speech, singing and music have one). */
    mic: {
      /** Ignore anything quieter than this RMS, whatever the room. (A quiet room is ~0.001,
       *  a gentle breath into a MacBook mic 0.02-0.03, blowing hard ~0.1.) */
      minRms: 0.006,
      /** Must be this many times louder than the room's noise floor. */
      floorRatio: 3,
      /** Voicing (0 = noise, 1 = clear pitch) below which it counts as breath. */
      maxVoicing: 0.45,
      /** Breath must last this long to start fogging, and be gone this long to stop. */
      onMs: 140,
      offMs: 260,
      /** How fast the noise floor follows the room (seconds), only while not blowing. */
      floorTauS: 3,
      /** For this long after the mic opens, only learn the room's noise: no breath, no fog. */
      warmupS: 3,
      /** A "breath" longer than this is steady room noise (a fan): the floor rises to meet it. */
      maxBreathS: 5,
    },
    /** Pinch writing: stroke width, and how much the pen point is smoothed (0 = none, 0.9 = heavy). */
    write: {
      width: 0.032,
      smoothing: 0.5,
      /** Only thumb + index writes, with its own, stricter thresholds than other modules
       *  (thumb-to-index distance ÷ hand size): pen down below `enter`, up above `exit`. */
      enter: 0.21,
      exit: 0.21,
    },
    /** Fist wiping: radius in hand sizes (at least `minRadius`), and how much fog each pass removes. */
    wipe: { radius: 0.95, minRadius: 0.07, strength: 0.8 },
  },

  audio: { masterDb: -8 },

  quality: {
    maxPixelRatio: 1.5,
    mobilePixelRatio: 1.0,
    /** Below this FPS for a couple of seconds, resolution steps down automatically. */
    minFps: 26,
    steps: [1, 0.75, 0.55],
  },
};

/** The active focus: `?focus=` in the URL wins over `CONFIG.focus`. */
export const FOCUS: Focus = (() => {
  const fromUrl = typeof location !== 'undefined' ? new URLSearchParams(location.search).get('focus') : null;
  const all: Focus[] = ['frame', 'water', 'harmony', 'speech', 'mirror'];
  return all.includes(fromUrl as Focus) ? (fromUrl as Focus) : CONFIG.focus;
})();
