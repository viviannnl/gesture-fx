import { FilesetResolver, HandLandmarker } from '@mediapipe/tasks-vision';
import { CONFIG } from '../config';
import { videoToScreen, viewport } from '../render/viewport';
import { LandmarkSmoother, type Vec3 } from './smoothing';

export type Side = 'left' | 'right';

export interface TrackedHand {
  /** The user's actual hand (not the side of the screen it appears on). */
  side: Side;
  /** 21 smoothed landmarks in mirrored screen space (0..1, y down). */
  landmarks: Vec3[];
}

let fileset: ReturnType<typeof FilesetResolver.forVisionTasks> | null = null;
export function visionFileset() {
  return (fileset ??= FilesetResolver.forVisionTasks(CONFIG.mediapipe.wasmUrl));
}

export class HandTracker {
  private smoothers: Record<Side, LandmarkSmoother>;
  private lastSeen: Record<Side, number> = { left: -1e9, right: -1e9 };
  /** Raw model labels from the last detection, for the debug panel. */
  rawLabels = '';

  private constructor(
    private landmarker: HandLandmarker,
    readonly delegate: 'GPU' | 'CPU',
  ) {
    const s = CONFIG.smoothing;
    this.smoothers = {
      left: new LandmarkSmoother(s.minCutoff, s.beta, s.dCutoff),
      right: new LandmarkSmoother(s.minCutoff, s.beta, s.dCutoff),
    };
  }

  static async create(): Promise<HandTracker> {
    const vision = await visionFileset();
    const make = (delegate: 'GPU' | 'CPU') =>
      HandLandmarker.createFromOptions(vision, {
        baseOptions: { modelAssetPath: CONFIG.mediapipe.handModel, delegate },
        runningMode: 'VIDEO',
        numHands: 2,
        minHandDetectionConfidence: 0.5,
        minHandPresenceConfidence: 0.5,
        minTrackingConfidence: 0.5,
      });
    try {
      return new HandTracker(await make('GPU'), 'GPU');
    } catch (err) {
      console.warn('HandLandmarker: GPU delegate failed, using CPU', err);
      return new HandTracker(await make('CPU'), 'CPU');
    }
  }

  detect(video: HTMLVideoElement, nowMs: number): TrackedHand[] {
    const result = this.landmarker.detectForVideo(video, nowMs);
    const found: { side: Side; score: number; raw: Vec3[] }[] = [];
    this.rawLabels = result.handedness.map((h) => `${h[0]?.categoryName}:${h[0]?.score.toFixed(2)}`).join(' ');
    for (let i = 0; i < result.landmarks.length; i++) {
      const category = result.handedness[i]?.[0];
      let side: Side = category?.categoryName === 'Left' ? 'left' : 'right';
      if (CONFIG.tracking.swapHandedness) side = other(side);
      found.push({ side, score: category?.score ?? 0, raw: result.landmarks[i] });
    }
    // Two hands with the same label: trust the more confident one, flip the other.
    if (found.length === 2 && found[0].side === found[1].side) {
      const weaker = found[0].score < found[1].score ? found[0] : found[1];
      weaker.side = other(weaker.side);
    }

    const tSec = nowMs / 1000;
    return found.map(({ side, raw }) => {
      if (nowMs - this.lastSeen[side] > 300) this.smoothers[side].reset();
      this.lastSeen[side] = nowMs;
      const screen = raw.map((p) => {
        const s = videoToScreen(p.x, p.y);
        return { x: s.x, y: s.y, z: p.z * viewport.scaleX };
      });
      return { side, landmarks: this.smoothers[side].apply(screen, tSec) };
    });
  }
}

function other(side: Side): Side {
  return side === 'left' ? 'right' : 'left';
}
