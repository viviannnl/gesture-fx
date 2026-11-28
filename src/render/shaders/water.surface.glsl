// Water surface for shading, computed once per frame at the simulation's own resolution:
// r = height, g/b = slope (x, y), a = curvature. Upscaling these smooth values gives
// clean shading; taking derivatives of the upscaled height would show the grid.

varying vec2 vUv;
uniform sampler2D uState;
uniform vec2 uTexel;

float h(vec2 o) {
  return texture2D(uState, vUv + o * uTexel).r;
}

void main() {
  float c = h(vec2(0.0));
  float l = h(vec2(-1.0, 0.0));
  float r = h(vec2(1.0, 0.0));
  float d = h(vec2(0.0, -1.0));
  float u = h(vec2(0.0, 1.0));
  float corners = h(vec2(1.0)) + h(vec2(-1.0)) + h(vec2(1.0, -1.0)) + h(vec2(-1.0, 1.0));
  float lap = (4.0 * (l + r + d + u) + corners - 20.0 * c) / 6.0;
  gl_FragColor = vec4(c, r - l, u - d, lap * 2.25);
}
