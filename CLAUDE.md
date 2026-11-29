# Gesture FX

Role: direct

Pure front-end webcam toy: Vite + vanilla TypeScript, MediaPipe hands, Three.js (full-screen
shader passes), Tone.js. No backend.

- `npm run dev` / `npm run build` / `npm test` (vitest: gesture, frame and finger logic, chord theory)
- All tunables live in `src/config.ts`.
- Coordinates: everything after `tracking/hands.ts` is in mirrored screen space, 0..1, y down.
  Shaders use y up; the flip happens where uniforms are set (`render/scene.ts`).
- Dev helpers: `?src=<image-or-video-url>` replaces the camera; `window.__gfx` exposes the
  gesture bus so gestures can be simulated from the console.
- `CONFIG.focus` (or `?focus=` in the URL) picks one feature while each is reworked:
  `'frame'` (current default: hand-frame effects), `'water'`, `'harmony'` (chords,
  `src/audio/chords.ts`), `'speech'`, `'mirror'`. The old `'all'` focus (pinch ripples, right-hand lead
  scale, mic harmoniser, thumb+pinky mode cycling) was removed on request (2026-11-28). Backgrounds, segmentation, particles, freeze and the
  ASCII / liquid glass / liquid metal effects were removed on request (2026-11-26).
  Elements marked `data-show="<focus>"` in `index.html` only appear in that focus.
- Water: GPU wave simulation in `render/water.ts`; the final grade pass (`shaders/final.glsl`)
  runs only while the water effect shows.
  Only straightened fingers make wakes (`tracking/fingers.ts`, tested in `tests/gestures.test.ts`).
- Frame: `tracking/frame.ts` — index + middle tips on each hand (other fingers ignored); lines join index↔index,
  middle↔middle and each hand's own tips (one hand flipped = bow tie, two triangles; the
  shader's `frameDistance` uses the even-odd rule). Thumb touching pinky switches effect,
  instantly, no toast. Fist (or `M`) toggles one/two-frame mode. In two-frame mode a second
  `FrameDetector(['middle','ring'])` frame shows a random
  effect unlike the first (`uFrame2*` uniforms, `drawFrame` in post.glsl). Effects: Sketch, Duotone, Neon, 1-bit, Pixel, Glitch, Thermal. The anime/cartoon/face-filter
  effects (and onnxruntime-web, FaceLandmarker) were removed on request (2026-11-28).
  Simulate a frame by replacing `__gfx.controller.frame.update` and setting `active`/`corners`. Headless screenshots can't judge motion, only stills.
- Speech: pinchStart → `CONFIG.speech.words[side][finger]` is spoken (`audio/speech.ts`), rises
  from the tip and joins a bottom caption (`overlay.addWord`); pinky (either hand) →
  `overlay.addHearts` + `sfx.sparkle`. Left pinky = soap-bubble hearts with warm bokeh
  (`render/bubbles.ts`), right = pastel cloud hearts in a haze (`render/clouds.ts`); per hand in
  `CONFIG.speech.heartStyle`. Both paint offscreen sprites once; only motion is live. To check a
  still: set `viewport` size, `burst()` at t=0 and `draw(ctx, ms, w, h)` on your own canvas. Uses the normal pinch detector (closest finger wins),
  so pinky vs ring can be confused; unverified on a live camera. `__gfx.overlay`, `__gfx.speak` and
  `__gfx.speechState()` are exposed in dev. Words play from pre-recorded clips
  (`public/speech/<spoken word>.wav`, macOS Samantha via `sh scripts/make-speech.sh`; re-run it and
  edit its word list after changing `speech.words`/`pronounce`) through Web Audio, because
  speechSynthesis was silent in the user's own Chrome while working in Playwright's. TTS
  (`speech.ts`, with Chrome workarounds) is only the fallback for words without a clip.
- Mirror (foggy mirror, added 2026-11-29): `render/fog.ts` keeps a 2D mask (alpha = fog
  density, ~640 px long side, uploaded only when changed); breath adds uneven puffs on the mouth
  (`tracking/face.ts`: MediaPipe FaceDetector/BlazeFace mouth keypoint, every 3rd frame, mirror
  focus only; patch scaled by face size, falls back to `mirror.breath.centre` with no face), a pinch (thumb+index ONLY, own stricter thresholds `mirror.write.enter/exit` =
  0.21/0.21 (she wants start and stop at the same value), midpoint of landmarks 4 and 8, smoothed) erases a thin line, a fist
  (`hand.palm`, radius from hand size) erases soft stamps. `fxMirror` in post.glsl draws the fog
  (scene blurred into the bloom targets by `Stage.renderBlur`, milky veil, grain, beads; big beads
  only on sharp edges). Breath = `audio/breath.ts` (RMS over an adaptive floor + no pitch: pre-emphasised
  autocorrelation "voicing" < 0.45 — spectral flatness didn't move for her breath on the MacBook mic;
  hysteresis; first 3 s after the mic opens = warm-up, floor only (she saw false breath at start); a >5 s "breath" becomes room noise; mic opened with noise suppression off; unit-tested with synthetic
  noise/voice). Not tuned on a real mic yet; debug panel (D) shows rms / voiced / floor.
  Fallbacks: hold F or the Breathe button, G fogs all, R clears, mouse drag writes, Shift-drag
  wipes. Mic levels on her MacBook: quiet room ~0.001 rms, hard blowing ~0.1 (2026-11-29); she
  wants a gentle breath to be enough. Simulate hands by replacing `__gfx.gestures.update` and setting `hands.right` fields.
- UI (2026-11-28 redesign): tokens at the top of `src/style.css` (warm neutral smoked glass, one
  champagne accent `--accent`, low-chroma hand tints `--left`/`--right`, serif for display text);
  canvas colours in `render/overlay.ts` mirror them. Module switcher = `[data-focus-link]` links
  (main.ts keeps other URL params) and keys 1–5; switching reloads the page.
