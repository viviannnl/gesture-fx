import { CONFIG } from './config';

/** Opens the front camera and resolves once the first frame is available. */
export async function startCamera(): Promise<HTMLVideoElement> {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error('This browser does not expose a camera (needs https or localhost).');
  }
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: false,
    video: {
      facingMode: 'user',
      width: { ideal: CONFIG.camera.width },
      height: { ideal: CONFIG.camera.height },
    },
  });
  const video = makeVideo();
  video.srcObject = stream;
  await playAndWait(video);
  return video;
}

/**
 * Dev helper: use an image or video file instead of the camera (`?src=url`).
 * Lets the pipeline be tested without a webcam.
 */
export async function startTestSource(src: string): Promise<HTMLVideoElement> {
  const video = makeVideo();
  if (/\.(mp4|webm|mov)(\?|$)/i.test(src)) {
    video.crossOrigin = 'anonymous';
    video.loop = true;
    video.src = src;
  } else {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.src = src;
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    const ctx = canvas.getContext('2d')!;
    // Redraw continuously so the captured stream keeps producing frames.
    const draw = () => {
      ctx.drawImage(img, 0, 0);
      requestAnimationFrame(draw);
    };
    draw();
    video.srcObject = canvas.captureStream(30);
  }
  await playAndWait(video);
  return video;
}

function makeVideo(): HTMLVideoElement {
  const video = document.createElement('video');
  video.playsInline = true;
  video.muted = true;
  video.autoplay = true;
  return video;
}

async function playAndWait(video: HTMLVideoElement): Promise<void> {
  await video.play();
  if (video.readyState >= 2 && video.videoWidth > 0) return;
  await new Promise<void>((resolve) => {
    const check = () => {
      if (video.readyState >= 2 && video.videoWidth > 0) resolve();
      else requestAnimationFrame(check);
    };
    check();
  });
}
