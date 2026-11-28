// Shared mapping between the camera image and the screen.
// Screen space: 0..1, origin top-left, already mirrored, video fitted with "cover".

export const viewport = {
  width: 1,
  height: 1,
  videoWidth: 16,
  videoHeight: 9,
  /** screen = (video - 0.5) * scale + 0.5 */
  scaleX: 1,
  scaleY: 1,
  get aspect(): number {
    return this.width / this.height;
  },
};

export function updateViewport(width: number, height: number, videoWidth: number, videoHeight: number): void {
  viewport.width = Math.max(1, width);
  viewport.height = Math.max(1, height);
  viewport.videoWidth = Math.max(1, videoWidth);
  viewport.videoHeight = Math.max(1, videoHeight);
  const ca = viewport.width / viewport.height;
  const va = viewport.videoWidth / viewport.videoHeight;
  if (ca > va) {
    viewport.scaleX = 1;
    viewport.scaleY = ca / va;
  } else {
    viewport.scaleX = va / ca;
    viewport.scaleY = 1;
  }
}

/** Raw (unmirrored) normalized video coordinates -> mirrored screen coordinates. */
export function videoToScreen(x: number, y: number): { x: number; y: number } {
  return {
    x: (1 - x - 0.5) * viewport.scaleX + 0.5,
    y: (y - 0.5) * viewport.scaleY + 0.5,
  };
}
