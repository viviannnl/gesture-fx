// Where the mouth is, for the foggy mirror: breath fogs the glass in front of it.
// MediaPipe FaceDetector (BlazeFace, short range) is small and fast and already gives a mouth
// keypoint, so no face mesh is needed. Keypoints: 0 right eye, 1 left eye, 2 nose tip, 3 mouth,
// 4 right ear, 5 left ear (normalised video coordinates).

import { FaceDetector } from '@mediapipe/tasks-vision';
import { CONFIG } from '../config';
import { videoToScreen } from '../render/viewport';
import type { Point } from './gestures';
import { visionFileset } from './hands';

export interface Mouth {
  /** Mirrored screen space (0..1, y down), smoothed. */
  pos: Point;
  /** Face height (eyes to mouth, times ~3) in screen heights: how close the face is. */
  faceSize: number;
  /** When it was last seen (ms). */
  seenAt: number;
}

export class MouthTracker {
  /** Last known mouth, or null if no face was seen yet. */
  mouth: Mouth | null = null;

  private constructor(private detector: FaceDetector) {}

  static async create(): Promise<MouthTracker> {
    const vision = await visionFileset();
    const make = (delegate: 'GPU' | 'CPU') =>
      FaceDetector.createFromOptions(vision, {
        baseOptions: { modelAssetPath: CONFIG.mediapipe.faceModel, delegate },
        runningMode: 'VIDEO',
        minDetectionConfidence: 0.5,
      });
    try {
      return new MouthTracker(await make('GPU'));
    } catch (err) {
      console.warn('FaceDetector: GPU delegate failed, using CPU', err);
      return new MouthTracker(await make('CPU'));
    }
  }

  detect(video: HTMLVideoElement, nowMs: number): void {
    const result = this.detector.detectForVideo(video, nowMs);
    // The biggest face is the one breathing on the mirror.
    let best: (typeof result.detections)[number] | null = null;
    for (const d of result.detections) {
      if (!best || (d.boundingBox?.height ?? 0) > (best.boundingBox?.height ?? 0)) best = d;
    }
    const kp = best?.keypoints;
    if (!kp || kp.length < 4) return;
    const mouth = videoToScreen(kp[3].x, kp[3].y);
    const eyes = videoToScreen((kp[0].x + kp[1].x) / 2, (kp[0].y + kp[1].y) / 2);
    const faceSize = Math.abs(mouth.y - eyes.y) * 3;
    if (!this.mouth || nowMs - this.mouth.seenAt > 500) {
      this.mouth = { pos: mouth, faceSize, seenAt: nowMs };
      return;
    }
    // Light smoothing: the fog patch should follow the face, not jitter with it.
    const k = 0.35;
    const m = this.mouth;
    m.pos = { x: m.pos.x + (mouth.x - m.pos.x) * k, y: m.pos.y + (mouth.y - m.pos.y) * k };
    m.faceSize += (faceSize - m.faceSize) * k;
    m.seenAt = nowMs;
  }
}
