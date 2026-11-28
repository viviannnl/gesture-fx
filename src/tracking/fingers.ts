// Which fingertips are "in the water". A webcam can't see how far a finger is from the
// screen, so a straightened finger counts as touching the water and a curled one as lifted
// out. Moving the body, or a relaxed half-curled hand, therefore makes no waves.

import { CONFIG } from '../config';
import type { Vec3 } from './smoothing';

/** Fingertip landmark ids in the order thumb, index, middle, ring, pinky. */
export const TIP_IDS = [4, 8, 12, 16, 20] as const;
const KNUCKLE_IDS = [2, 5, 9, 13, 17] as const;
const WRIST = 0;
const THUMB_IP = 3;
const PINKY_MCP = 17;

/**
 * @param lm 21 landmarks in screen space (0..1, y down)
 * @param aspect screen width / height, so distances are isotropic
 * @param prev last frame's result (hysteresis: entering needs a straighter finger than staying)
 * @param pinching index 1..4 of a finger currently pinching the thumb (both are lifted out), or -1
 */
export function fingersInWater(lm: readonly Vec3[], aspect: number, prev: readonly boolean[], pinching = -1): boolean[] {
  const d = (a: number, b: number) => Math.hypot((lm[a].x - lm[b].x) * aspect, lm[a].y - lm[b].y);
  const W = CONFIG.water.fingers;
  return TIP_IDS.map((tip, f) => {
    if (pinching >= 0 && (f === 0 || f === pinching)) return false;
    // Thumb: its tip is clearly further from the pinky base than its middle joint is.
    // Fingers: tip-to-wrist over knuckle-to-wrist, ~1 curled, ~1.8 straight.
    const ratio = f === 0 ? d(tip, PINKY_MCP) / Math.max(d(THUMB_IP, PINKY_MCP), 1e-4) : d(tip, WRIST) / Math.max(d(KNUCKLE_IDS[f], WRIST), 1e-4);
    const [enter, stay] = f === 0 ? W.thumb : W.finger;
    return ratio > (prev[f] ? stay : enter);
  });
}
