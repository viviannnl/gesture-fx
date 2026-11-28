// One Euro Filter (Casiez et al.): heavy smoothing when slow, low lag when fast.

function alpha(cutoff: number, dt: number): number {
  const tau = 1 / (2 * Math.PI * cutoff);
  return 1 / (1 + tau / dt);
}

export class OneEuroFilter {
  private x: number | null = null;
  private dx = 0;
  private lastT = 0;

  constructor(
    private minCutoff = 1.0,
    private beta = 0.0,
    private dCutoff = 1.0,
  ) {}

  reset(): void {
    this.x = null;
    this.dx = 0;
  }

  /** @param t timestamp in seconds */
  filter(value: number, t: number): number {
    if (this.x === null) {
      this.x = value;
      this.lastT = t;
      return value;
    }
    const dt = Math.max(t - this.lastT, 1e-4);
    this.lastT = t;
    const rawDx = (value - this.x) / dt;
    this.dx += alpha(this.dCutoff, dt) * (rawDx - this.dx);
    const cutoff = this.minCutoff + this.beta * Math.abs(this.dx);
    this.x += alpha(cutoff, dt) * (value - this.x);
    return this.x;
  }
}

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

/** Smooths a full set of 21 hand landmarks. */
export class LandmarkSmoother {
  private filters: OneEuroFilter[] = [];

  constructor(minCutoff: number, beta: number, dCutoff: number, count = 21) {
    for (let i = 0; i < count * 3; i++) this.filters.push(new OneEuroFilter(minCutoff, beta, dCutoff));
  }

  reset(): void {
    for (const f of this.filters) f.reset();
  }

  apply(points: Vec3[], tSec: number): Vec3[] {
    return points.map((p, i) => ({
      x: this.filters[i * 3].filter(p.x, tSec),
      y: this.filters[i * 3 + 1].filter(p.y, tSec),
      z: this.filters[i * 3 + 2].filter(p.z, tSec),
    }));
  }
}
