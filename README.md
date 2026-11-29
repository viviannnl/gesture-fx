# Gesture FX

Bend your webcam with your hands. A browser-only toy: it tracks both hands; framing,
pinches and finger movement drive picture effects, water, chords, words and a foggy mirror. No backend;
nothing leaves your machine.

Built with Vite + TypeScript, MediaPipe `HandLandmarker`, Three.js and Tone.js.

> **Five features, one at a time.** `focus` in `src/config.ts` picks what runs: `'frame'`
> (default: hand-frame effects), `'water'` (touchable water), `'harmony'` (chords),
> `'speech'` (words and hearts) or `'mirror'` (foggy mirror). Add `?focus=water` (or `frame`,
> `harmony`, `speech`, `mirror`) to the URL to switch without editing code. In the app, the
> switcher at the top left (or keys `1`–`5`)
> changes module; the page reloads to the start screen of that module (one click to start, since
> the browser only allows sound after a click).

## Frame (focus mode)

- Hold out the **index and middle finger on each hand** (the other fingers can do anything:
  a V, an open hand, three fingers). Four thin bright lines join the two index tips, the two middle tips, and each
  hand's own two tips; whatever is inside gets the effect, outside stays the plain camera.
  Hold both hands the same way (say both Vs pointing inward, index fingers on top) for a
  four-sided frame; turn one hand over and the lines cross, so the frame becomes two
  triangles meeting at the crossing.
- **Two modes**: one frame, or two. A **fist** (either hand) or `M` switches, straight away;
  the top-left chip shows which. Starts with one (`frame.startDouble`).
- **In two-frame mode**, a second frame joins the **middle and ring** fingertips the same way (it shares the
  middle-finger line with the first, so the two sit side by side). It appears while the ring
  fingers are out straight too, and shows a random effect, never the same as the first frame's;
  a new one each time it appears and each time the effect switches. Spread middle and ring
  apart to make it taller.
- **Thumb touches pinky** (or `E`) switches the effect straight away, no title or crossfade:
  Sketch, Duotone, Neon, 1-bit, Pixel, Glitch, Thermal. Either hand; one switch per touch. The ring
  finger may be just as close, and the pinky may bend to meet the thumb, only a pinky folded
  right into the palm doesn't count. Thresholds: `frame.switch`; the debug panel (`D`) shows
  thumb-to-fingertip distances, with the switch's touch/release marks on the pinky row.
- **Sketch**: pencil lines (the picture divided by a blur of itself), hatching in the darker
  tones and cross-hatching in the darkest, on warm paper (`fxSketch` in `shaders/post.glsl`).
- **Duotone**: a deep gradient map (shadow → mid → pale highlight) with a little grain; the
  palette changes each time it comes round (`frame.duotone`: midnight blue/cream, emerald/gold,
  oxblood/blush).
- **Neon**: the picture goes dark and its outlines glow, cyan to magenta, slowly drifting.
- **1-bit**: two inks, tones made of an ordered 8×8 Bayer dot pattern on 2 px dots.
- **Pixel**: `frame.pixelSize` is the block size in CSS pixels (6 by default; smaller = finer).
- Detection is in `src/tracking/frame.ts` (tested); tune `CONFIG.frame`: how straight the index
  and middle must be (`straight`), the smallest frame (`minArea`), and how long bad tracking may last
  before it disappears (`graceMs`).
- Keys: `E` effect · `M` one or two frames · `U` show or hide the controls · `H` hide or show the hand skeleton ·
  `D` debug · `S` screenshot.

## Water (focus mode)

- Straighten a finger and move it through the picture to stir the water; a faster swipe leaves
  a bigger wake. Curled fingers are lifted out (a webcam can't see depth), so moving your body
  or a relaxed hand makes no waves (`src/tracking/fingers.ts`). Pinch (any finger) or click to
  drop a pebble.
- The water is a real wave simulation on the GPU (`src/render/water.ts`,
  `shaders/water.sim.glsl`): ripples interfere, bounce off the screen edges and die out
  in about a second (small ripples faster than big waves).
  Calm water leaves the picture untouched, just slightly dimmed; where it moves it bends the
  picture, reflects a soft sky on the slopes, glints on the crests, and focuses
  light into bright lines where it bulges (`fxWater` in `shaders/post.glsl`).
- On top sits a film look (`shaders/final.glsl`): soft glow, warm halation, colour grade,
  floating specks of light, vignette and grain.
- Keys: `L` look (Morning pond, Moonlight, Clear) · `U` show or hide the controls (hidden at
  start for a clean picture) · `N` drop sound · `H` hand skeleton · `S` screenshot.
- Tune in `CONFIG.water`: wave speed (`stepsPerSecond`), how long ripples ring (`damping`,
  `dampingSmall`), which fingers count as straight (`fingers`), `calmBrightness`,
  pebble and wake size and strength, and each look's grade.

## Chords (focus mode)

- Pinch thumb + any finger on **either hand** to play a chord: eight chords at a time, shown in
  the chord map at the bottom of the screen. Hold to sustain; it fades out on release.
- Pinch with the other hand to move to the next chord without a gap. Notes the two chords
  share keep ringing.
- **Hand height picks the richness**: low = plain triad, middle = 7th, high = lush 9th/11th.
  The chord map shows what each finger will play at the current height.
- Keys: `C` next chord set (Pop, Dreamy, Moody, Jazz) · `↑` `↓` change key · `A` arpeggio on/off.
- Chord sets are lists of roman numerals in `harmony.sets` (`'I'`, `'vi'`, `'bVII'`, `'Vsus'`,
  `'ii°'`, `'VI7'`, `'IIadd'`); `src/audio/chords.ts` turns them into voiced notes.
- The sound is three layers (warm pad, soft electric-piano strum, bass) through chorus, a
  ping-pong echo and a long reverb, all in `src/audio/harmony.ts`.

## Speech (focus mode)

- **Left hand**: thumb pinches index, middle, ring to say **"i"** (spoken as "eye", so it is not read as "capital I"), **"love"**, **"you"**.
- **Right hand**: thumb pinches index, middle to say **"so"**, **"much"** (the ring is silent).
- Each word plays from a clip recorded with the macOS voice (`public/speech/`, regenerate with
  `sh scripts/make-speech.sh` after changing words; words without a clip use the browser's voice), rises from your fingertip, and joins a line at the
  bottom of the screen ("i love you so much"); the line clears 2.6 s after the last word.
- **Thumb + pinky, left hand**: a soap-bubble heart (iridescent rim, gold glitter) pops at the
  pinch in a wash of warm bokeh, small bubbles and sparks fly out.
- **Thumb + pinky, right hand**: a fluffy pastel cloud heart billows up in a pink-and-sky haze,
  with small cloud hearts drifting off.
- Change the words in `speech.words` (per hand, index / middle / ring; `''` = silent), the
  caption timing in `captionMs`, the number of small hearts in `hearts`, `bokeh` and `clouds`,
  and which hand makes which in `heartStyle`.
- Keys: `U` show or hide the controls · `H` skeleton · `D` debug · `S` screenshot.

## Mirror (focus mode)

A bathroom mirror that steams up. Open with `?focus=mirror`; it asks for the camera and the
microphone (the mic only listens for breath, and the mirror works without it).

- **Blow toward the screen**: the glass fogs up in front of your mouth (found with MediaPipe face
  detection; the middle of the screen if no face is seen), spreading the longer you blow, and
  bigger when you're closer; blow again for thicker fog. The fog stays until you clear it.
- **Pinch thumb + index**: write or draw through the fog with the pinch point.
- **Make a fist and move it**: wipe the fog away, softly, with a little residue.
- The *Breath* chip lights up while breath is heard. No mic, or it doesn't hear you? Hold the
  **Breathe** button or `F`. `G` fogs the whole mirror, `R` (or **Clear**) wipes it clean.
- Mouse: drag to write, Shift-drag or right-drag to wipe.
- Only thumb + index writes (other fingers do nothing), with stricter thresholds than the other
  modules: `mirror.write.enter` / `exit`.
- Breath detection is a heuristic: loud (relative to the room's noise floor) and without a pitch
  (unlike speech or music), held for a moment. Tune it in `mirror.mic`; press `D` to see the
  live `rms`, `voiced` and `floor`. Line width, wipe size and fog speed are in `mirror`.

## Run it

```bash
npm install
npm run dev        # open the printed localhost URL in Chrome, click "Click to start"
npm test           # gesture-logic unit tests
npm run build      # type-check + production build into dist/
```

The camera needs `https` or `localhost`. Sound starts on the first click.

## Customising

Everything tunable is in [`src/config.ts`](src/config.ts).

- **Effects in the frame**: `effects` (ids are the branches of `applyFx` in `shaders/post.glsl`).
- **Words**: `speech.words` (per hand, order index, middle, ring), plus `lang`, `rate`, `pitch`.
- **Gesture thresholds**: `gestures.pinch.enter / exit`, `gestures.curl`, `frame`.
  Press `D` to watch the live numbers against the thresholds while you tune. All distances are
  divided by the hand size, so they hold at any distance from the camera.
- **Left and right reversed?** Set `tracking.swapHandedness: true`.
- **Performance**: `quality` (resolution steps down automatically when FPS stays low).

## How it works

```
camera ─► HandLandmarker ─► One Euro filter ─► gestures.ts / frame.ts / fingers.ts ─► modes.ts
                                                                                   │
pass 1: mirrored camera ─► texture                                                 ▼
pass 2: water or foggy mirror ─► effect inside the hand frame ─► screen    (water: + bloom + grade)
overlay (2D canvas): skeleton, words, caption, hearts
```

- `src/tracking/` hand tracking, smoothing, gesture state machine, frame and finger detection
  (pure logic, unit-tested)
- `src/render/` Three.js stage, water simulation, fog mask, GLSL in `shaders/`, 2D overlay
- `src/audio/` sound effects, chords and harmony, speech, breath detection
- `src/modes.ts` maps gestures to actions per focus and mode

Dev helpers: `?src=<image or video url>` replaces the camera with a file, and in dev mode
`window.__gfx` exposes the gesture bus and the controller, e.g.
`__gfx.gestures.bus.emit('pinchStart', { side: 'left', finger: 'index', pos: { x: 0.5, y: 0.5 } })`.

## Deploy to GitHub Pages

1. Create a GitHub repository and push this project to its `main` branch.
2. In the repository: **Settings → Pages → Build and deployment → Source: GitHub Actions**.
3. Every push to `main` runs `.github/workflows/deploy.yml` (test, build, publish). The site
   appears at `https://<user>.github.io/<repo>/`.

The build uses a relative base path (`base: './'` in `vite.config.ts`), so it works under any
repository name without configuration. The MediaPipe runtime and hand model load from the
official CDNs (`cdn.jsdelivr.net`, `storage.googleapis.com`); to self-host them, copy the files
into `public/` and change the URLs under `mediapipe` in `src/config.ts`.

On phones the app runs at reduced resolution; expect a lower frame rate than on a laptop.
