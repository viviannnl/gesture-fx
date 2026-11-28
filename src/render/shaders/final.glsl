// Final pass: the "lens and film" look over the finished picture.
// glow (bloom + warm halation) -> colour grade -> gentle S-curve -> floating light specks
// -> vignette -> grain. uGradeMix = 0 shows the picture untouched.

varying vec2 vUv;

uniform sampler2D uImage;
uniform sampler2D uBloom;
uniform vec2 uResolution;
uniform float uAspect;
uniform float uTime;
uniform float uGradeMix;

uniform vec3 uLift;
uniform vec3 uGamma;
uniform vec3 uGain;
uniform float uSaturation;
uniform float uContrast;
uniform float uBloomStrength;
uniform float uHalation;
uniform float uVignette;
uniform float uGrain;
uniform float uSpecks;
uniform vec3 uSpeckColor;

// Soft out-of-focus dots drifting slowly upward, like light catching dust over water.
float specks(vec2 uv) {
  float total = 0.0;
  for (int l = 0; l < 2; l++) {
    float fl = float(l);
    float scale = 5.0 + fl * 4.0;
    vec2 p = vec2(uv.x * uAspect, uv.y) * scale + vec2(fl * 11.3, -uTime * (0.025 + fl * 0.02));
    vec2 id = floor(p);
    vec2 f = fract(p);
    float h = hash21(id + fl * 7.0);
    if (h < 0.72) continue;
    vec2 center = 0.25 + 0.5 * hash22(id + 3.0);
    center += 0.12 * vec2(sin(uTime * 0.3 + h * 20.0), cos(uTime * 0.25 + h * 13.0));
    float radius = mix(0.05, 0.16, hash21(id + 5.0)) * (1.0 - fl * 0.35);
    float d = length(f - center);
    float disc = smoothstep(radius, radius * 0.55, d) * (0.65 + 0.35 * smoothstep(radius * 0.4, radius, d));
    float twinkle = 0.45 + 0.55 * sin(uTime * (0.4 + h * 0.9) + h * 30.0);
    total += disc * max(twinkle, 0.0) * (0.55 - fl * 0.2);
  }
  return total;
}

void main() {
  vec3 src = texture2D(uImage, vUv).rgb;
  vec3 c = src;

  vec3 glow = texture2D(uBloom, vUv).rgb;
  c += glow * uBloomStrength;
  c += glow * vec3(1.0, 0.35, 0.18) * uHalation; // warm film halation

  // Lift / gamma / gain, then saturation.
  c = max(c, 0.0);
  c = uGain * (c + uLift * (1.0 - c));
  c = pow(max(c, 0.0), 1.0 / uGamma);
  float l = luma(c);
  c = mix(vec3(l), c, uSaturation);
  // Gentle S-curve that rolls the highlights off instead of clipping them.
  vec3 x = clamp(c, 0.0, 1.0);
  c = mix(c, x * x * (3.0 - 2.0 * x), uContrast);
  c = mix(c, 1.0 - exp(-c * 1.6), 0.25 * smoothstep(0.7, 1.4, max(c.r, max(c.g, c.b))));

  c += uSpeckColor * specks(vUv) * uSpecks * 0.18;

  vec2 v = (vUv - 0.5) * vec2(uAspect, 1.0);
  float vig = smoothstep(1.25, 0.25, length(v) * 1.05);
  c *= mix(1.0, vig, uVignette);

  // Film grain: stronger in the mids, invisible in pure black and white.
  float g = hash21(vUv * uResolution + fract(uTime * 43.0) * 113.0) - 0.5;
  c += g * uGrain * (0.4 + 0.6 * (1.0 - abs(luma(c) * 2.0 - 1.0)));

  gl_FragColor = vec4(mix(src, c, uGradeMix), 1.0);
}
