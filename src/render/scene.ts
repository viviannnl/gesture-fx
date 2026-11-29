// Three.js stage: full-screen passes.
//   1. composite: the mirrored camera -> render target
//   2. post:      the water (water focus) or the foggy mirror (mirror focus, which first
//                 blurs the scene into the bloom targets), plus the effect inside the hand frame
//   3. bloom:     bright parts, shrunk and blurred (small targets)       } water focus only
//   4. final:     glow + colour grade + vignette + grain -> screen       }

import * as THREE from 'three';
import { CONFIG, FOCUS, type EffectDef, type Look } from '../config';
import type { Point } from '../tracking/gestures';
import { updateViewport, viewport } from './viewport';
import common from './shaders/common.glsl?raw';
import quadVert from './shaders/quad.vert.glsl?raw';
import compositeFrag from './shaders/composite.glsl?raw';
import postFrag from './shaders/post.glsl?raw';
import bloomFrag from './shaders/bloom.glsl?raw';
import finalFrag from './shaders/final.glsl?raw';
import { WaterSim } from './water';
import { FogField } from './fog';

/** Bloom works at this fraction of the screen resolution. */
const BLOOM_SCALE = 0.25;

/** Effect id of the duotone (see applyFx in shaders/post.glsl). */
const DUOTONE = 9;

export interface Layer {
  scene: THREE.Scene;
  camera: THREE.Camera;
}

export class Stage {
  readonly renderer: THREE.WebGLRenderer;
  /** Seconds, advanced by render(). */
  time = 0;
  /** The simulated water covers the picture (water focus). */
  readonly waterOn = FOCUS === 'water';
  readonly water: WaterSim;
  /** The foggy mirror (mirror focus). */
  readonly mirrorOn = FOCUS === 'mirror';
  readonly fog = new FogField();

  private scene = new THREE.Scene();
  private camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private quad: THREE.Mesh;
  private target: THREE.WebGLRenderTarget;
  private composite: THREE.ShaderMaterial;
  private post: THREE.ShaderMaterial;
  private camTexture: THREE.VideoTexture;

  private postTarget: THREE.WebGLRenderTarget;
  private bloomTargets: [THREE.WebGLRenderTarget, THREE.WebGLRenderTarget];
  /** Mirror: the scene at 1/12 size, blurred, for the fog (no ghosting from wide blur taps). */
  private fogTargets: [THREE.WebGLRenderTarget, THREE.WebGLRenderTarget];
  private bloom: THREE.ShaderMaterial;
  private final: THREE.ShaderMaterial;
  private lastTime = 0;

  /** Hand frame: corners (screen space, y down), visibility, and the effect inside it. */
  /** Which duotone palette is showing (the first is used first). */
  private duoPalette = -1;
  private frames = [0, 1].map(() => ({ corners: [] as Point[], alpha: 0, fx: CONFIG.effects[0].id }));

  constructor(
    readonly canvas: HTMLCanvasElement,
    private video: HTMLVideoElement,
  ) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false, powerPreference: 'high-performance' });
    // Shaders work directly in display colours; skip three's colour management.
    this.renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
    this.renderer.autoClear = false;

    // VideoTexture uploads the current frame by itself whenever the video advances.
    this.camTexture = new THREE.VideoTexture(video);

    const targetOptions = { minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false };
    this.target = new THREE.WebGLRenderTarget(2, 2, targetOptions);
    this.postTarget = new THREE.WebGLRenderTarget(2, 2, targetOptions);
    this.bloomTargets = [
      new THREE.WebGLRenderTarget(2, 2, { ...targetOptions, type: THREE.HalfFloatType }),
      new THREE.WebGLRenderTarget(2, 2, { ...targetOptions, type: THREE.HalfFloatType }),
    ];
    this.fogTargets = [
      new THREE.WebGLRenderTarget(2, 2, { ...targetOptions, type: THREE.HalfFloatType }),
      new THREE.WebGLRenderTarget(2, 2, { ...targetOptions, type: THREE.HalfFloatType }),
    ];
    this.water = new WaterSim(this.renderer);

    this.composite = new THREE.ShaderMaterial({
      vertexShader: quadVert,
      fragmentShader: compositeFrag,
      depthTest: false,
      depthWrite: false,
      uniforms: {
        uCam: { value: this.camTexture },
        uCover: { value: new THREE.Vector2(1, 1) },
      },
    });

    this.post = new THREE.ShaderMaterial({
      vertexShader: quadVert,
      fragmentShader: common + postFrag,
      depthTest: false,
      depthWrite: false,
      uniforms: {
        uScene: { value: this.target.texture },
        uResolution: { value: new THREE.Vector2(1, 1) },
        uPixelScale: { value: 1 },
        uAspect: { value: 1 },
        uTime: { value: 0 },
        uIntensity: { value: 0.5 },
        uWaterOn: { value: this.waterOn ? 1 : 0 },
        uFrame: { value: [0, 1, 2, 3].map(() => new THREE.Vector2()) },
        uFrameAlpha: { value: 0 },
        uFrameFx: { value: CONFIG.effects[0].id },
        uFrame2: { value: [0, 1, 2, 3].map(() => new THREE.Vector2()) },
        uFrame2Alpha: { value: 0 },
        uFrame2Fx: { value: CONFIG.effects[0].id },
        uPixelSize: { value: CONFIG.frame.pixelSize },
        uDuo: { value: CONFIG.frame.duotone[0].map((c) => new THREE.Color(...c)) },
        uWater: { value: this.water.texture },
        uWaterTexel: { value: new THREE.Vector2(1 / 256, 1 / 256) },
        uSkyZenith: { value: new THREE.Color() },
        uSkyHorizon: { value: new THREE.Color() },
        uSunColor: { value: new THREE.Color() },
        uWaterTint: { value: new THREE.Color() },
        uCalmBrightness: { value: CONFIG.water.calmBrightness },
        uMirrorOn: { value: this.mirrorOn ? 1 : 0 },
        uFog: { value: this.fog.texture },
        uFogTexel: { value: new THREE.Vector2(1 / 512, 1 / 512) },
        uBlur: { value: this.fogTargets[0].texture },
      },
    });

    this.bloom = new THREE.ShaderMaterial({
      vertexShader: quadVert,
      fragmentShader: bloomFrag,
      depthTest: false,
      depthWrite: false,
      uniforms: {
        uSource: { value: null },
        uTexel: { value: new THREE.Vector2() },
        uDirection: { value: new THREE.Vector2() },
        uThreshold: { value: 0.6 },
        uMode: { value: 0 },
      },
    });

    this.final = new THREE.ShaderMaterial({
      vertexShader: quadVert,
      fragmentShader: common + finalFrag,
      depthTest: false,
      depthWrite: false,
      uniforms: {
        uImage: { value: this.postTarget.texture },
        uBloom: { value: this.bloomTargets[0].texture },
        uResolution: { value: new THREE.Vector2(1, 1) },
        uAspect: { value: 1 },
        uTime: { value: 0 },
        uGradeMix: { value: 1 },
        uLift: { value: new THREE.Vector3() },
        uGamma: { value: new THREE.Vector3(1, 1, 1) },
        uGain: { value: new THREE.Vector3(1, 1, 1) },
        uSaturation: { value: 1 },
        uContrast: { value: 0 },
        uBloomStrength: { value: 0 },
        uHalation: { value: 0 },
        uVignette: { value: 0 },
        uGrain: { value: 0 },
        uSpecks: { value: 0 },
        uSpeckColor: { value: new THREE.Color() },
      },
    });
    this.setLook(CONFIG.water.looks[0]);

    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.composite);
    this.quad.frustumCulled = false;
    this.scene.add(this.quad);
  }

  resize(pixelRatio: number): void {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.renderer.setPixelRatio(pixelRatio);
    this.renderer.setSize(w, h, false);
    const size = this.renderer.getDrawingBufferSize(new THREE.Vector2());
    this.target.setSize(size.x, size.y);
    this.postTarget.setSize(size.x, size.y);
    const bw = Math.max(2, Math.round(size.x * BLOOM_SCALE));
    const bh = Math.max(2, Math.round(size.y * BLOOM_SCALE));
    for (const t of this.bloomTargets) t.setSize(bw, bh);
    for (const t of this.fogTargets) t.setSize(Math.max(2, Math.round(size.x / 12)), Math.max(2, Math.round(size.y / 12)));
    this.final.uniforms.uResolution.value.copy(size);
    updateViewport(w, h, this.video.videoWidth, this.video.videoHeight);
    this.composite.uniforms.uCover.value.set(1 / viewport.scaleX, 1 / viewport.scaleY);
    this.post.uniforms.uAspect.value = viewport.aspect;
    this.post.uniforms.uResolution.value.copy(size);
    this.post.uniforms.uPixelScale.value = pixelRatio;
    this.final.uniforms.uAspect.value = viewport.aspect;
    if (this.mirrorOn) {
      this.fog.resize(viewport.aspect);
      this.post.uniforms.uFogTexel.value.set(1 / this.fog.canvas.width, 1 / this.fog.canvas.height);
    }
    if (this.waterOn && Math.abs(this.water.simAspect - viewport.aspect) > 0.01) {
      this.water.resize(viewport.aspect);
      this.post.uniforms.uWaterTexel.value.copy(this.water.texel);
    }
  }

  /** Apply a colour grade and the sky the water reflects. */
  setLook(look: Look): void {
    const f = this.final.uniforms;
    f.uLift.value.set(...look.lift);
    f.uGamma.value.set(...look.gamma);
    f.uGain.value.set(...look.gain);
    f.uSaturation.value = look.saturation;
    f.uContrast.value = look.contrast;
    f.uBloomStrength.value = look.bloom;
    f.uHalation.value = look.halation;
    f.uVignette.value = look.vignette;
    f.uGrain.value = look.grain;
    f.uSpecks.value = look.specks;
    f.uSpeckColor.value.setRGB(...look.sky.sun);
    this.bloom.uniforms.uThreshold.value = look.bloomThreshold;
    const p = this.post.uniforms;
    p.uSkyZenith.value.setRGB(...look.sky.zenith);
    p.uSkyHorizon.value.setRGB(...look.sky.horizon);
    p.uSunColor.value.setRGB(...look.sky.sun);
    p.uWaterTint.value.setRGB(...look.waterTint);
  }

  /**
   * Disturb the water (water focus only).
   * @param pos screen space (y down) · radius in screen heights · strength: pinch ~0.9, wake ~0.1
   */
  waterDrop(pos: Point, radius: number, strength: number): void {
    if (this.waterOn) this.water.drop(pos, radius, strength);
  }

  /**
   * A hand frame for this frame (0 = index-middle, 1 = middle-ring): four corners (screen
   * space, y down) and 0..1 visibility.
   */
  setFrame(which: 0 | 1, corners: Point[], alpha: number): void {
    const f = this.frames[which];
    if (corners.length === 4) f.corners = corners;
    f.alpha = f.corners.length === 4 ? alpha : 0;
  }

  /** Switch the effect inside a frame (straight away, no crossfade). */
  setFrameEffect(fx: EffectDef, which: 0 | 1 = 0): void {
    if (fx.id === DUOTONE && this.frames[which].fx !== DUOTONE) {
      // A new palette each time the duotone comes round.
      const palettes = CONFIG.frame.duotone;
      this.duoPalette = (this.duoPalette + 1) % palettes.length;
      (this.post.uniforms.uDuo.value as THREE.Color[]).forEach((c, i) => c.setRGB(...palettes[this.duoPalette][i]));
    }
    this.frames[which].fx = fx.id;
  }

  render(nowSec: number, state: { intensity: number }, layers: Layer[] = []): void {
    this.time = nowSec;
    const r = this.renderer;

    this.quad.material = this.composite;
    r.setRenderTarget(this.target);
    r.render(this.scene, this.camera);

    const dt = Math.min(0.1, Math.max(0, nowSec - this.lastTime));
    this.lastTime = nowSec;
    if (this.waterOn) this.water.step(dt);

    if (this.mirrorOn) {
      this.fog.sync();
      this.renderBlur();
    }

    const pu = this.post.uniforms;
    pu.uWater.value = this.water.texture;
    pu.uTime.value = nowSec;
    pu.uIntensity.value = state.intensity;
    this.updateFrameUniforms();
    this.quad.material = this.post;
    // The film look belongs to the water; everything else goes straight to the screen.
    r.setRenderTarget(this.waterOn ? this.postTarget : null);
    r.render(this.scene, this.camera);

    if (this.waterOn) {
      this.renderBloom();
      this.final.uniforms.uTime.value = nowSec;
      this.quad.material = this.final;
      r.setRenderTarget(null);
      r.render(this.scene, this.camera);
    }

    for (const layer of layers) r.render(layer.scene, layer.camera);
  }

  private updateFrameUniforms(): void {
    const pu = this.post.uniforms;
    this.frames.forEach((f, k) => {
      const n = k === 0 ? '' : '2';
      pu[`uFrame${n}Alpha`].value = f.alpha;
      pu[`uFrame${n}Fx`].value = f.fx;
      if (f.alpha > 0) (pu[`uFrame${n}`].value as THREE.Vector2[]).forEach((v, i) => v.set(f.corners[i].x, 1 - f.corners[i].y));
    });
  }

  /** The scene, shrunk and blurred wide, into fogTargets[0] (for the fog). */
  private renderBlur(): void {
    const r = this.renderer;
    const b = this.bloom.uniforms;
    const [a, c] = this.bloomTargets;
    this.quad.material = this.bloom;
    const pass = (source: THREE.WebGLRenderTarget, target: THREE.WebGLRenderTarget, mode: number, dx: number, dy: number) => {
      b.uSource.value = source.texture;
      b.uTexel.value.set(1 / source.width, 1 / source.height);
      b.uMode.value = mode;
      b.uDirection.value.set(dx, dy);
      r.setRenderTarget(target);
      r.render(this.scene, this.camera);
    };
    // Shrink in steps (full -> 1/4 -> 1/12), blurring a little at each size: small, dense blur
    // taps at low resolution give a wide, smooth blur without ghost copies.
    const [f0, f1] = this.fogTargets;
    pass(this.target, a, 2, 0, 0);
    pass(a, c, 1, 1, 0);
    pass(c, a, 1, 0, 1);
    pass(a, f0, 2, 0, 0);
    pass(f0, f1, 1, 1, 0);
    pass(f1, f0, 1, 0, 1);
    pass(f0, f1, 1, 1.5, 0);
    pass(f1, f0, 1, 0, 1.5);
  }

  private renderBloom(): void {
    const r = this.renderer;
    const b = this.bloom.uniforms;
    const [a, c] = this.bloomTargets;
    this.quad.material = this.bloom;
    const pass = (source: THREE.WebGLRenderTarget, target: THREE.WebGLRenderTarget, mode: number, dx: number, dy: number) => {
      b.uSource.value = source.texture;
      b.uTexel.value.set(1 / source.width, 1 / source.height);
      b.uMode.value = mode;
      b.uDirection.value.set(dx, dy);
      r.setRenderTarget(target);
      r.render(this.scene, this.camera);
    };
    pass(this.postTarget, a, 0, 0, 0);
    // Two rounds of blur, the second wider, for a soft, large glow.
    pass(a, c, 1, 1, 0);
    pass(c, a, 1, 0, 1);
    pass(a, c, 1, 2.2, 0);
    pass(c, a, 1, 0, 2.2);
  }
}
