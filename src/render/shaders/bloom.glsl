// Bloom helpers. MODE 0: pick out the bright parts (soft knee) while shrinking the image.
// MODE 1: one direction of a 9-tap Gaussian blur. MODE 2: plain 4-tap shrink (no threshold).

varying vec2 vUv;
uniform sampler2D uSource;
uniform vec2 uTexel; // source texel size
uniform vec2 uDirection;
uniform float uThreshold;
uniform int uMode;

void main() {
  if (uMode != 1) {
    vec2 o = uTexel;
    vec3 c = (
      texture2D(uSource, vUv + vec2(-o.x, -o.y)).rgb + texture2D(uSource, vUv + vec2(o.x, -o.y)).rgb +
      texture2D(uSource, vUv + vec2(-o.x, o.y)).rgb + texture2D(uSource, vUv + vec2(o.x, o.y)).rgb
    ) * 0.25;
    if (uMode == 2) {
      gl_FragColor = vec4(c, 1.0);
      return;
    }
    float l = max(c.r, max(c.g, c.b));
    float knee = 0.2;
    float soft = clamp(l - uThreshold + knee, 0.0, 2.0 * knee);
    soft = soft * soft / (4.0 * knee + 1e-4);
    float w = max(soft, l - uThreshold) / max(l, 1e-4);
    gl_FragColor = vec4(c * w, 1.0);
    return;
  }
  vec2 d = uDirection * uTexel;
  vec3 c = texture2D(uSource, vUv).rgb * 0.2270270;
  c += (texture2D(uSource, vUv + d * 1.3846154).rgb + texture2D(uSource, vUv - d * 1.3846154).rgb) * 0.3162162;
  c += (texture2D(uSource, vUv + d * 3.2307692).rgb + texture2D(uSource, vUv - d * 3.2307692).rgb) * 0.0702703;
  gl_FragColor = vec4(c, 1.0);
}
