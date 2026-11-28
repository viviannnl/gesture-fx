// Water surface simulation, one step. The texture holds r = height, g = vertical velocity.
// Each cell is pulled toward the average of its four neighbours (the 2D wave equation),
// so disturbances spread out as rings, interfere, and bounce off the screen edges.

#define MAX_DROPS 32
#define PI 3.14159265

varying vec2 vUv;

uniform sampler2D uPrev;
uniform vec2 uTexel;
uniform float uDamping;
uniform float uDampingSmall;
uniform float uBigWave;
uniform float uAspect;
uniform int uDropCount;
uniform vec4 uDrops[MAX_DROPS]; // xy = position (y up), z = radius (screen heights), w = strength

void main() {
  vec4 info = texture2D(uPrev, vUv);
  vec2 t = uTexel;
  // Nine-point average (edges weighted 4, corners 1): rings stay round instead of picking
  // up the grid's diamond shape, and the grid-sized checkerboard wobble cannot build up.
  float edges =
    texture2D(uPrev, vUv + vec2(t.x, 0.0)).r + texture2D(uPrev, vUv - vec2(t.x, 0.0)).r +
    texture2D(uPrev, vUv + vec2(0.0, t.y)).r + texture2D(uPrev, vUv - vec2(0.0, t.y)).r;
  float corners =
    texture2D(uPrev, vUv + t).r + texture2D(uPrev, vUv - t).r +
    texture2D(uPrev, vUv + vec2(t.x, -t.y)).r + texture2D(uPrev, vUv + vec2(-t.x, t.y)).r;
  float avg = (edges * 4.0 + corners) / 20.0;

  info.g += (avg - info.r) * 2.0;
  // Small ripples lose energy faster than big waves (surface tension), so the water goes
  // quiet soon after a touch instead of shimmering on.
  info.g *= mix(uDampingSmall, uDamping, smoothstep(0.0, uBigWave, abs(info.r)));
  info.r += info.g;
  // A little viscosity: the finest, grid-sized ripples die fastest, like real water.
  info.r += (avg - info.r) * 0.08;
  info.r *= 0.997; // settle back to level

  // Drops: a smooth cosine dent (negative strength pushes the water down).
  for (int i = 0; i < MAX_DROPS; i++) {
    if (i >= uDropCount) break;
    vec4 d = uDrops[i];
    vec2 off = vUv - d.xy;
    off.x *= uAspect;
    float k = max(0.0, 1.0 - length(off) / d.z);
    info.r += (0.5 - 0.5 * cos(k * PI)) * d.w;
  }

  gl_FragColor = info;
}
