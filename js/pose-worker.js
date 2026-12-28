// 관절 인식은 별도 작업자에서 돌려 게임 화면이 끊기지 않게 한다
let landmarker = null;

async function createLandmarker(vision, fileset, model, delegate) {
  return vision.PoseLandmarker.createFromOptions(fileset, {
    baseOptions: { modelAssetPath: model, delegate },
    canvas: typeof OffscreenCanvas === 'function' ? new OffscreenCanvas(1, 1) : undefined,
    runningMode: 'VIDEO',
    numPoses: 1,
    minPoseDetectionConfidence: 0.5,
    minPosePresenceConfidence: 0.5,
    minTrackingConfidence: 0.5,
  });
}

self.onmessage = async ({ data }) => {
  if (data.type === 'init') {
    try {
      const vision = await import(`${data.base}/vision_bundle.mjs`);
      const fileset = await vision.FilesetResolver.forVisionTasks(`${data.base}/wasm`);
      try {
        landmarker = await createLandmarker(vision, fileset, data.model, 'GPU');
      } catch {
        landmarker = await createLandmarker(vision, fileset, data.model, 'CPU');
      }
      self.postMessage({ type: 'ready' });
    } catch (error) {
      self.postMessage({ type: 'error', message: String(error) });
    }
    return;
  }
  if (data.type === 'frame') {
    try {
      const result = landmarker.detectForVideo(data.bitmap, data.t);
      self.postMessage({ type: 'result', t: data.t, lm: result.landmarks[0] || null, world: result.worldLandmarks[0] || null });
    } catch (error) {
      self.postMessage({ type: 'error', message: String(error) });
    } finally {
      data.bitmap.close();
    }
  }
};
