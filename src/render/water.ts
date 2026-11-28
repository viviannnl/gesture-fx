// Touchable water: a height-field simulation on the GPU, ping-ponging between two
// half-float textures. Drops queued from the CPU are applied at the next step.

import * as THREE from 'three';
import { CONFIG } from '../config';
import type { Point } from '../tracking/gestures';
import quadVert from './shaders/quad.vert.glsl?raw';
import simFrag from './shaders/water.sim.glsl?raw';
import surfaceFrag from './shaders/water.surface.glsl?raw';

const MAX_DROPS = 32; // must match water.sim.glsl
/** Never run more than this many steps in one frame (after a stall, just slow down). */
const MAX_STEPS_PER_FRAME = 4;

export class WaterSim {
  private targets: [THREE.WebGLRenderTarget, THREE.WebGLRenderTarget];
  private current = 0;
  private material: THREE.ShaderMaterial;
  private surface: THREE.WebGLRenderTarget;
  private surfaceMaterial: THREE.ShaderMaterial;
  private quad: THREE.Mesh;
  private scene = new THREE.Scene();
  private camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private drops: number[][] = [];
  private dropUniform = new Float32Array(MAX_DROPS * 4);
  private accumulator = 0;
  /** 0 until the first resize(), so the stage always sizes the grid once. */
  private aspect = 0;
  /** Storage precision actually in use (shown in the debug panel). */
  readonly precision: 'float32' | 'float16';

  constructor(private renderer: THREE.WebGLRenderer) {
    // Full 32-bit floats where the GPU can render to them and filter them: half floats
    // round the heights coarsely enough that the error grows into a faint grid pattern.
    const ext = renderer.extensions;
    const full = ext.has('EXT_color_buffer_float') && ext.has('OES_texture_float_linear');
    this.precision = full ? 'float32' : 'float16';
    const make = () =>
      new THREE.WebGLRenderTarget(2, 2, {
        type: full ? THREE.FloatType : THREE.HalfFloatType,
        format: THREE.RGBAFormat,
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
        wrapS: THREE.ClampToEdgeWrapping,
        wrapT: THREE.ClampToEdgeWrapping,
        depthBuffer: false,
      });
    this.targets = [make(), make()];
    this.surface = make();
    this.surfaceMaterial = new THREE.ShaderMaterial({
      vertexShader: quadVert,
      fragmentShader: surfaceFrag,
      depthTest: false,
      depthWrite: false,
      uniforms: { uState: { value: null }, uTexel: { value: new THREE.Vector2() } },
    });
    this.material = new THREE.ShaderMaterial({
      vertexShader: quadVert,
      fragmentShader: simFrag,
      depthTest: false,
      depthWrite: false,
      uniforms: {
        uPrev: { value: null },
        uTexel: { value: new THREE.Vector2() },
        uDamping: { value: CONFIG.water.damping },
        uDampingSmall: { value: CONFIG.water.dampingSmall },
        uBigWave: { value: CONFIG.water.bigWave },
        uAspect: { value: 1 },
        uDropCount: { value: 0 },
        uDrops: { value: this.dropUniform },
      },
    });
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.material);
    this.quad.frustumCulled = false;
    this.scene.add(this.quad);
  }

  /** The latest surface for shading: r = height, g/b = slope, a = curvature. */
  get texture(): THREE.Texture {
    return this.surface.texture;
  }

  get texel(): THREE.Vector2 {
    return this.material.uniforms.uTexel.value;
  }

  resize(aspect: number): void {
    this.aspect = aspect;
    const w = CONFIG.water.simWidth;
    const h = Math.max(8, Math.round(w / aspect));
    for (const t of [...this.targets, this.surface]) t.setSize(w, h);
    this.material.uniforms.uTexel.value.set(1 / w, 1 / h);
    this.surfaceMaterial.uniforms.uTexel.value.set(1 / w, 1 / h);
    this.material.uniforms.uAspect.value = aspect;
    this.clear();
  }

  clear(): void {
    const r = this.renderer;
    const prev = r.getRenderTarget();
    const clearColor = r.getClearColor(new THREE.Color());
    const clearAlpha = r.getClearAlpha();
    r.setClearColor(0x000000, 0);
    for (const t of [...this.targets, this.surface]) {
      r.setRenderTarget(t);
      r.clear(true, false, false);
    }
    r.setClearColor(clearColor, clearAlpha);
    r.setRenderTarget(prev);
  }

  /**
   * @param pos screen space (y down)
   * @param radius in screen heights
   * @param strength positive = push the water down (a pebble), small values for wakes
   */
  drop(pos: Point, radius: number, strength: number): void {
    if (this.drops.length >= MAX_DROPS * MAX_STEPS_PER_FRAME) this.drops.shift();
    this.drops.push([pos.x, 1 - pos.y, radius, -strength]);
  }

  step(dt: number): void {
    // Occasional tiny drops so the surface never looks dead.
    if (CONFIG.water.ambientDrops > 0 && Math.random() < CONFIG.water.ambientDrops * dt) {
      this.drop(
        { x: 0.05 + Math.random() * 0.9, y: 0.05 + Math.random() * 0.9 },
        0.008 + Math.random() * 0.01,
        CONFIG.water.ambientStrength * (0.5 + Math.random() * 0.5),
      );
    }

    this.accumulator = Math.min(this.accumulator + dt * CONFIG.water.stepsPerSecond, MAX_STEPS_PER_FRAME);
    const r = this.renderer;
    const prev = r.getRenderTarget();
    const u = this.material.uniforms;
    while (this.accumulator >= 1 || this.drops.length > 0) {
      this.accumulator = Math.max(0, this.accumulator - 1);
      const batch = this.drops.splice(0, MAX_DROPS);
      batch.forEach((d, i) => this.dropUniform.set(d, i * 4));
      u.uDropCount.value = batch.length;
      u.uPrev.value = this.targets[this.current].texture;
      this.current ^= 1;
      r.setRenderTarget(this.targets[this.current]);
      r.render(this.scene, this.camera);
    }
    u.uDropCount.value = 0;

    this.quad.material = this.surfaceMaterial;
    this.surfaceMaterial.uniforms.uState.value = this.targets[this.current].texture;
    r.setRenderTarget(this.surface);
    r.render(this.scene, this.camera);
    this.quad.material = this.material;
    r.setRenderTarget(prev);
  }

  /** Aspect the simulation was sized for. */
  get simAspect(): number {
    return this.aspect;
  }
}
