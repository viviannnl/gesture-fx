// Pass 2: the water (water focus) or the foggy mirror (mirror focus), then the effect inside
// the hand frame.
// vUv is screen space with y up.

varying vec2 vUv;

uniform sampler2D uScene;
uniform vec2 uResolution;
uniform float uPixelScale; // device pixels per CSS pixel, keeps cell sizes stable
uniform float uAspect;
uniform float uTime;
uniform float uIntensity; // 0..1 effect strength
uniform float uPixelSize; // pixel effect: block size in CSS pixels
uniform vec3 uDuo[3]; // duotone: shadow, mid, highlight

uniform float uWaterOn; // 1 = the simulated water covers the whole picture

// The hand frames (index-middle, and middle-ring): four corners each (uv, y up) joined in
// order, how visible each is, and the effect inside.
uniform vec2 uFrame[4];
uniform float uFrameAlpha;
uniform int uFrameFx;
uniform vec2 uFrame2[4];
uniform float uFrame2Alpha;
uniform int uFrame2Fx;

vec3 scene(vec2 uv) {
  return texture2D(uScene, clamp(uv, 0.001, 0.999)).rgb;
}

// ---------------------------------------------------------------------------------
// 2. Foggy mirror: condensation over the reflection. The fog mask (render/fog.ts, alpha =
// density) says where the glass is fogged; fogged glass shows a blurred, milky, faintly
// grainy reflection with tiny beads of water, and the edges of anything written or wiped
// collect bigger beads. Clear glass shows the reflection sharp.

uniform float uMirrorOn;
uniform sampler2D uFog;
uniform vec2 uFogTexel;
uniform sampler2D uBlur; // the scene, shrunk and blurred

float fogAt(vec2 uv) {
  return texture2D(uFog, uv).a;
}

// Fog density and "edge-ness" (where fog meets cleared glass) at a point.
vec2 fogAndEdge(vec2 uv) {
  float d = fogAt(uv);
  vec2 e = uFogTexel * 1.5;
  vec2 grad = vec2(fogAt(uv + vec2(e.x, 0.0)) - fogAt(uv - vec2(e.x, 0.0)), fogAt(uv + vec2(0.0, e.y)) - fogAt(uv - vec2(0.0, e.y)));
  return vec2(d, smoothstep(0.1, 0.35, length(grad)) * smoothstep(0.02, 0.2, d));
}

// One layer of water beads on a grid of `cells` per screen height. Whether a cell has a bead
// depends on the fog at the bead's centre: chance = fogChance * fog + edgeChance * edge.
// Returns xy = lens offset (uv), z = bead coverage, w = highlight minus rim shadow.
vec4 beads(vec2 uv, float cells, float fogChance, float edgeChance, float sizeMin, float sizeMax) {
  vec2 p = vec2(uv.x * uAspect, uv.y) * cells;
  vec2 id = floor(p);
  vec2 f = fract(p) - 0.5;
  vec2 c = (hash22(id + 3.1) - 0.5) * 0.45;
  vec2 centre = (id + 0.5 + c) / cells;
  vec2 fe = fogAndEdge(vec2(centre.x / uAspect, centre.y));
  float chance = fogChance * smoothstep(0.15, 0.7, fe.x) + edgeChance * fe.y;
  if (hash21(id + 11.0) > chance) return vec4(0.0);
  float r = mix(sizeMin, sizeMax, hash21(id + 7.7));
  vec2 q = (f - c) / r;
  float l2 = dot(q, q);
  if (l2 > 1.0) return vec4(0.0);
  float cover = smoothstep(1.0, 0.7, l2);
  // A bead is a tiny lens: it shows the reflection flipped and squeezed.
  vec2 off = -q * r / cells * vec2(1.0 / uAspect, 1.0) * 1.6;
  // Light from above-left: a bright dot there and a soft dark rim below-right.
  float hi = smoothstep(0.35, 0.0, length(q - vec2(-0.35, 0.4)));
  float rim = smoothstep(0.55, 1.0, l2) * smoothstep(-0.2, 0.6, dot(normalize(q + 1e-4), vec2(0.6, -0.8)));
  return vec4(off, cover, hi - rim * 0.35);
}

vec3 fxMirror(vec2 uv) {
  vec3 sharp = scene(uv);
  vec3 blurred = texture2D(uBlur, uv).rgb;
  float d = fogAt(uv);

  // Fog is never even: soft cloudy variation, plus fine grain from countless tiny droplets.
  vec2 p = vec2(uv.x * uAspect, uv.y);
  float cloud = fbm(p * 4.0 + 3.7);
  float dens = clamp(d * (0.85 + 0.3 * cloud), 0.0, 1.0);
  // Reaches full cover well before the mask is saturated: fog looks heavy quickly.
  dens = smoothstep(0.0, 0.65, dens);
  float grain = hash21(floor(p * uResolution.y / uPixelScale / 1.5)) - 0.5;

  // Fogged glass scatters light: a dense, milky, slightly cool veil. The reflection behind it is
  // only a blurred, washed-out hint (low contrast), so fog reads even against a white wall.
  vec3 milk = vec3(0.86, 0.88, 0.9);
  float l = luma(blurred);
  vec3 washed = mix(vec3(l), blurred, 0.45);          // less colour
  washed = mix(vec3(0.6), washed, 0.4);               // less contrast
  vec3 fogCol = mix(washed, milk * (0.8 + 0.22 * l), 0.75);
  fogCol += grain * 0.04;

  vec3 col = mix(sharp, fogCol, dens * 0.98);

  // Beads: small ones scattered through the fog, bigger ones along cleared edges.
  // Small ones are faint (mostly a glint), so the fog reads as frosted, not dirty.
  vec4 small = beads(uv, 150.0, 0.09, 0.0, 0.1, 0.22);
  vec4 big = beads(uv, 62.0, 0.012, 0.75, 0.18, 0.4);
  for (int i = 0; i < 2; i++) {
    vec4 b = i == 0 ? small : big;
    if (b.z <= 0.0) continue;
    vec3 lens = mix(scene(uv + b.xy), fogCol, 0.25);
    col = mix(col, lens, b.z * (i == 0 ? 0.25 : 0.8));
    col += b.w * b.z * (i == 0 ? 0.3 : 0.24);
  }

  // The glass itself, fogged or not: a faint cool tint and a soft diagonal sheen.
  col *= vec3(0.985, 0.995, 1.005);
  col += smoothstep(0.35, 0.0, abs(uv.x - uv.y * 0.6 - 0.2)) * 0.025;
  return col;
}

// ---------------------------------------------------------------------------------
// 1. Water: a simulated surface over the picture. Hands and pinches disturb it (water.ts);
// here it bends the picture beneath, reflects a soft sky on the slopes, catches the sun on
// the crests, and focuses light into bright lines where it bulges.

uniform sampler2D uWater; // r = height, g/b = slope, a = curvature (see water.surface.glsl)
uniform vec2 uWaterTexel;
uniform vec3 uSkyZenith;
uniform vec3 uSkyHorizon;
uniform vec3 uSunColor;
uniform vec3 uWaterTint;

uniform float uCalmBrightness;

vec3 fxWater(vec2 uv) {
  vec4 surf = texture2D(uWater, uv);
  float h = surf.r;
  vec2 grad = surf.gb;
  float curvature = surf.a;
  // Where the water is disturbed. Calm water leaves the picture untouched (no tint, no
  // lighting, no drift), so the frame stays clean between touches and the ripples stand out.
  float activity = smoothstep(0.0, 0.015, abs(h) + length(grad) * 3.0);

  vec3 n = normalize(vec3(-grad * 7.0, 1.0));

  // Refraction, with a trace of colour fringing on steep slopes.
  vec2 off = -grad * 0.24;
  vec3 col = vec3(
    scene(uv + off * 0.94).r,
    scene(uv + off).g,
    scene(uv + off * 1.07).b
  );
  col *= mix(vec3(1.0), uWaterTint, activity);
  col *= 1.0 + h * 0.6; // troughs a touch darker, crests a touch brighter

  // Light focused by the bulges (positive curvature), like the bright lines on a pool floor.
  float focus = clamp(-curvature * 55.0, -0.25, 1.0);
  col += uSunColor * focus * 0.22 * (0.6 + 0.4 * luma(col));

  // Sky reflection, only where the surface tilts (Fresnel).
  float tilt = 1.0 - n.z;
  float fresnel = clamp(tilt * 9.0, 0.0, 1.0);
  fresnel *= fresnel;
  vec3 sky = mix(uSkyHorizon, uSkyZenith, clamp(0.5 + n.y * 4.0, 0.0, 1.0));
  col = mix(col, sky, fresnel * 0.32);

  // Sun glints on the crests: one tight highlight and one broad sheen.
  vec3 halfway = normalize(normalize(vec3(-0.35, 0.55, 1.0)) + vec3(0.0, 0.0, 1.0));
  float nh = max(dot(n, halfway), 0.0);
  float flat_ = halfway.z;
  float glint = pow(nh, 600.0) - pow(flat_, 600.0);
  float sheen = pow(nh, 60.0) - pow(flat_, 60.0);
  col += uSunColor * (max(glint, 0.0) * 2.2 + max(sheen, 0.0) * 0.35);

  // Calm water sits slightly darker; ripples lift the picture back to full brightness.
  col *= mix(uCalmBrightness, 1.0, activity);
  return col;
}

// 5. Glitch
vec3 fxGlitch(vec2 uv) {
  float k = uIntensity;
  float tick = floor(uTime * 12.0);
  float row = floor(uv.y * mix(8.0, 40.0, hash11(tick)));
  float hit = step(0.92 - 0.4 * k, hash21(vec2(row, tick)));
  vec2 u = uv;
  u.x += (hash21(vec2(row, tick + 1.0)) - 0.5) * (0.05 + 0.3 * k) * hit;
  u.y += step(0.985 - 0.02 * k, hash11(tick + 7.0)) * 0.08; // occasional vertical jump
  float split = 0.003 + 0.02 * k * hash11(tick + 3.0);
  vec3 c = vec3(scene(u + vec2(split, 0.0)).r, scene(u).g, scene(u - vec2(split, 0.0)).b);
  c *= 0.88 + 0.12 * sin(uv.y * uResolution.y / uPixelScale * 3.14159);
  vec2 block = floor(uv * vec2(14.0, 9.0));
  float bh = hash21(block + tick * 0.37);
  if (bh > 1.0 - 0.07 * k) {
    c = mix(c, vec3(hash21(block + 1.0), hash21(block + 2.0), hash21(block + 3.0)), 0.75);
  }
  c += (hash21(uv * uResolution + tick) - 0.5) * 0.08;
  return c;
}

// 6. Pixel art: square blocks (each the average of its area) with brightness cut to a few
// steps, so the picture reads like an old game while skin and colours stay recognisable.
vec3 fxPixel(vec2 uv) {
  float cell = uPixelSize * uPixelScale;
  vec2 id = floor(uv * uResolution / cell);
  vec2 q = cell / uResolution;
  vec2 c0 = id * q;
  vec3 c = (scene(c0 + q * vec2(0.25, 0.25)) + scene(c0 + q * vec2(0.75, 0.25)) +
            scene(c0 + q * vec2(0.25, 0.75)) + scene(c0 + q * vec2(0.75, 0.75))) * 0.25;
  // Brightness snaps to a few steps; hue stays the block's own (cutting each channel
  // separately would turn skin olive and pink).
  float l = max(luma(c), 0.004);
  const float LEVELS = 7.0;
  float lq = floor(l * (LEVELS - 1.0) + 0.5) / (LEVELS - 1.0);
  c = c * (max(lq, 0.04) / l);
  c = mix(vec3(luma(c)), c, 1.2); // a little more colour, like a game palette
  return clamp(c, 0.0, 1.0);
}

// 9. Duotone: a gradient map from a deep shadow colour through a mid tone to a pale
// highlight (the palette changes each time the effect comes round), with a gentle S-curve and
// a little grain, like a magazine cover.
vec3 fxDuotone(vec2 uv) {
  float l = luma(scene(uv));
  l = smoothstep(0.04, 0.96, l);
  l = l * l * (3.0 - 2.0 * l); // S-curve: deeper shadows, cleaner highlights
  vec3 c = l < 0.5 ? mix(uDuo[0], uDuo[1], l * 2.0) : mix(uDuo[1], uDuo[2], l * 2.0 - 1.0);
  vec2 px = uv * uResolution / uPixelScale;
  c += (hash21(floor(px) + fract(uTime) * 61.0) - 0.5) * 0.035;
  return c;
}

// 10. Neon: the picture goes dark and only its outlines glow, cyan to magenta across the
// frame, slowly drifting. A sharp edge pass for the tube, a wide one for the glow.
float edgeAt(vec2 uv, float r) {
  vec2 e = vec2(r * uPixelScale / uResolution.y);
  e.x /= uAspect;
  float tl = luma(scene(uv + vec2(-e.x, e.y)));
  float t = luma(scene(uv + vec2(0.0, e.y)));
  float tr = luma(scene(uv + vec2(e.x, e.y)));
  float l = luma(scene(uv + vec2(-e.x, 0.0)));
  float rr = luma(scene(uv + vec2(e.x, 0.0)));
  float bl = luma(scene(uv + vec2(-e.x, -e.y)));
  float b = luma(scene(uv + vec2(0.0, -e.y)));
  float br = luma(scene(uv + vec2(e.x, -e.y)));
  float gx = (tr + 2.0 * rr + br) - (tl + 2.0 * l + bl);
  float gy = (tl + 2.0 * t + tr) - (bl + 2.0 * b + br);
  return length(vec2(gx, gy));
}

vec3 fxNeon(vec2 uv) {
  float tube = smoothstep(0.18, 0.5, edgeAt(uv, 1.5));
  float glow = smoothstep(0.1, 0.6, edgeAt(uv, 5.0));
  float h = uv.x * 0.6 + uv.y * 0.4 + uTime * 0.05;
  vec3 neon = mix(vec3(0.05, 0.95, 1.0), vec3(1.0, 0.15, 0.85), 0.5 + 0.5 * sin(h * 6.2832));
  vec3 base = scene(uv) * 0.06; // a faint trace of the picture in the dark
  return base + neon * glow * 0.45 + mix(neon, vec3(1.0), 0.55) * tube;
}

// 11. 1-bit: two inks only, the tones made of an ordered (Bayer 8x8) dot pattern on chunky
// 2-CSS-pixel dots, like an old Mac or a 1-bit game.
float bayer2(vec2 a) {
  a = floor(a);
  return fract(dot(a, vec2(0.5, a.y * 0.75)));
}
float bayer4(vec2 a) {
  return bayer2(0.5 * a) * 0.25 + bayer2(a);
}
float bayer8(vec2 a) {
  return bayer4(0.5 * a) * 0.25 + bayer2(a);
}

vec3 fxOneBit(vec2 uv) {
  float size = 2.0 * uPixelScale;
  vec2 cell = floor(uv * uResolution / size);
  vec2 cuv = (cell + 0.5) * size / uResolution;
  float l = luma(scene(cuv));
  l = clamp((l - 0.5) * 1.35 + 0.5, 0.0, 1.0); // a touch more contrast
  float on = step(bayer8(cell), l);
  return mix(vec3(0.09, 0.08, 0.1), vec3(0.91, 0.89, 0.84), on);
}

// 7. Thermal
vec3 thermalRamp(float t) {
  vec3 c = mix(vec3(0.0, 0.0, 0.1), vec3(0.1, 0.0, 0.6), smoothstep(0.0, 0.2, t));
  c = mix(c, vec3(0.7, 0.0, 0.7), smoothstep(0.2, 0.4, t));
  c = mix(c, vec3(1.0, 0.15, 0.1), smoothstep(0.4, 0.6, t));
  c = mix(c, vec3(1.0, 0.75, 0.0), smoothstep(0.6, 0.8, t));
  return mix(c, vec3(1.0, 1.0, 0.9), smoothstep(0.8, 1.0, t));
}

vec3 fxThermal(vec2 uv) {
  vec2 px = 3.0 * uPixelScale / uResolution;
  float l = luma(scene(uv)) * 0.4;
  l += luma(scene(uv + vec2(px.x, 0.0))) * 0.15 + luma(scene(uv - vec2(px.x, 0.0))) * 0.15;
  l += luma(scene(uv + vec2(0.0, px.y))) * 0.15 + luma(scene(uv - vec2(0.0, px.y))) * 0.15;
  l = clamp((l - 0.5) * mix(0.8, 2.2, uIntensity) + 0.5, 0.0, 1.0);
  return thermalRamp(l) + (hash21(uv * uResolution + uTime) - 0.5) * 0.04;
}

// 8. Pencil sketch: the classic dodge trick (the picture divided by a blur of itself leaves
// only its edges, as pencil lines on white), plus diagonal hatching in the darker tones and
// cross-hatching in the darkest, on warm paper with a little grain.
float sketchHatch(vec2 px, float angle, float spacing, float wobble) {
  vec2 d = vec2(cos(angle), sin(angle));
  float t = dot(px, d) / spacing + (vnoise(px * 0.05) - 0.5) * wobble;
  float f = abs(fract(t) - 0.5) * 2.0; // 0 on a line, 1 between lines
  return smoothstep(0.0, 0.4, f);
}

vec3 fxSketch(vec2 uv) {
  vec2 px = uv * uResolution / uPixelScale; // CSS pixels, so lines keep their size
  float l = luma(scene(uv));
  // Blur of the brightness (two rings of taps).
  float blur = l;
  float n = 1.0;
  for (int i = 0; i < 12; i++) {
    float a = float(i) * 2.39996;
    float r = (i < 6 ? 2.5 : 5.0) * uPixelScale / uResolution.y;
    vec2 o = vec2(cos(a) / uAspect, sin(a)) * r;
    blur += luma(scene(uv + o));
    n += 1.0;
  }
  blur /= n;
  float lines = clamp(l / max(blur, 0.02), 0.0, 1.0);
  lines = pow(smoothstep(0.6, 0.98, lines), 1.6); // darker, crisper pencil strokes

  // Tone from a softer look at the picture, so hatching follows the light, not the noise.
  float tone = smoothstep(0.02, 0.6, blur);
  float h1 = mix(sketchHatch(px, 0.8, 5.0, 0.6), 1.0, smoothstep(0.3, 0.5, tone));
  float h2 = mix(sketchHatch(px, -0.75, 6.0, 0.6), 1.0, smoothstep(0.14, 0.28, tone));
  float h3 = mix(sketchHatch(px, 0.15, 4.0, 0.8), 1.0, smoothstep(0.03, 0.12, tone));
  float pencil = lines * mix(1.0, h1 * h2 * h3, 0.6);

  vec3 paper = vec3(0.97, 0.955, 0.92) * (0.96 + 0.06 * vnoise(px * 0.6));
  vec3 graphite = vec3(0.17, 0.17, 0.2);
  return mix(graphite, paper, pencil);
}

vec3 applyFx(int id, vec2 uv) {
  if (id == 5) return fxGlitch(uv);
  if (id == 6) return fxPixel(uv);
  if (id == 7) return fxThermal(uv);
  if (id == 8) return fxSketch(uv);
  if (id == 9) return fxDuotone(uv);
  if (id == 10) return fxNeon(uv);
  if (id == 11) return fxOneBit(uv);
  return scene(uv);
}

// Signed distance to a frame's outline (negative inside), in screen heights. Distance to the
// nearest of its four lines; inside by the even-odd rule, so when two sides cross the inside
// is the two triangles (after Inigo Quilez's sdPolygon). Corners in uv (y up).
float frameDistance(vec2 p, vec2 c0, vec2 c1, vec2 c2, vec2 c3) {
  vec2 A = vec2(uAspect, 1.0);
  vec2 v[4];
  v[0] = c0 * A;
  v[1] = c1 * A;
  v[2] = c2 * A;
  v[3] = c3 * A;
  p *= A;
  float d = dot(p - v[0], p - v[0]);
  float s = 1.0;
  for (int i = 0; i < 4; i++) {
    vec2 vi = v[i];
    vec2 vj = i == 0 ? v[3] : v[i - 1];
    vec2 e = vj - vi;
    vec2 w = p - vi;
    vec2 b = w - e * clamp(dot(w, e) / max(dot(e, e), 1e-9), 0.0, 1.0);
    d = min(d, dot(b, b));
    bvec3 c = bvec3(p.y >= vi.y, p.y < vj.y, e.x * w.y > e.y * w.x);
    if (all(c) || all(not(c))) s = -s;
  }
  return s * sqrt(d);
}

// One frame: its effect inside, then a thin bright outline with a soft glow, like light
// along the edge of a lens.
vec3 drawFrame(vec3 col, vec2 uv, float d, float alpha, int fx) {
  float inside = (1.0 - smoothstep(-0.0015, 0.0015, d)) * alpha;
  if (inside > 0.0) col = mix(col, applyFx(fx, uv), inside);
  float line = exp(-pow(d / 0.0018, 2.0)) * 0.9 + exp(-pow(d / 0.012, 2.0)) * 0.12;
  return mix(col, vec3(1.0, 0.98, 0.94), clamp(line, 0.0, 1.0) * alpha);
}

void main() {
  vec2 uv = vUv;
  vec3 col = uWaterOn > 0.5 ? fxWater(uv) : uMirrorOn > 0.5 ? fxMirror(uv) : scene(uv);

  if (uFrameAlpha > 0.0) {
    float d = frameDistance(vUv, uFrame[0], uFrame[1], uFrame[2], uFrame[3]);
    col = drawFrame(col, uv, d, uFrameAlpha, uFrameFx);
  }
  if (uFrame2Alpha > 0.0) {
    float d = frameDistance(vUv, uFrame2[0], uFrame2[1], uFrame2[2], uFrame2[3]);
    col = drawFrame(col, uv, d, uFrame2Alpha, uFrame2Fx);
  }

  gl_FragColor = vec4(col, 1.0);
}
