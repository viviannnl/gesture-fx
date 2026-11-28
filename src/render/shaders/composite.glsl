// Pass 1: the camera, mirrored and fitted to the screen ("cover") -> scene texture.
// vUv is screen space with y up.

varying vec2 vUv;

uniform sampler2D uCam;
uniform vec2 uCover; // screen -> video scale

void main() {
  vec2 vuv = (vUv - 0.5) * uCover + 0.5;
  vuv.x = 1.0 - vuv.x; // mirror
  gl_FragColor = vec4(texture2D(uCam, vuv).rgb, 1.0);
}
