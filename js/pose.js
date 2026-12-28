// 카메라를 켜고 영상 프레임을 인식기에 보낸다
const VERSION = '0.10.14';
const BASE = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision' + '@' + VERSION;
const MODEL = 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task';

function startWorker() {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./pose-worker.js', import.meta.url));
    const timer = setTimeout(() => fail('timeout'), 30000);
    function fail(message) {
      clearTimeout(timer);
      worker.terminate();
      reject(new Error(message));
    }
    worker.onerror = () => fail('worker');
    worker.onmessage = ({ data }) => {
      if (data.type === 'ready') {
        clearTimeout(timer);
        resolve(worker);
      } else if (data.type === 'error') fail(data.message);
    };
    worker.postMessage({ type: 'init', base: BASE, model: MODEL });
  });
}

// 작업자를 못 쓰는 기기를 위한 예비 방식
async function startOnPage() {
  const vision = await import(`${BASE}/vision_bundle.mjs`);
  const fileset = await vision.FilesetResolver.forVisionTasks(`${BASE}/wasm`);
  return vision.PoseLandmarker.createFromOptions(fileset, {
    baseOptions: { modelAssetPath: MODEL, delegate: 'GPU' },
    runningMode: 'VIDEO',
    numPoses: 1,
  });
}

export async function startCamera(video) {
  const stream = await navigator.mediaDevices.getUserMedia({
    video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 60 } },
    audio: false,
  });
  video.srcObject = stream;
  await video.play();
}

export async function startPose(video, onResult) {
  let worker = null;
  let local = null;
  try {
    worker = await startWorker();
  } catch {
    local = await startOnPage();
  }

  let busy = false;
  let lastVideoTime = -1;
  let latestTime = video.currentTime;
  let lastStamp = 0;

  if (worker) {
    worker.onmessage = ({ data }) => {
      busy = false;
      if (data.type === 'result') {
        onResult(data.lm, data.world, data.t);
        // Process the newest frame immediately if it arrived during inference.
        send();
      }
    };
  }

  async function send() {
    if (busy || document.hidden || video.readyState < 2 || latestTime === lastVideoTime) return;
    lastVideoTime = latestTime;
    const t = Math.max(lastStamp + 1, performance.now());
    lastStamp = t;
    busy = true;
    try {
      if (worker) {
        const bitmap = await createImageBitmap(video);
        worker.postMessage({ type: 'frame', bitmap, t }, [bitmap]);
      } else {
        const r = local.detectForVideo(video, t);
        busy = false;
        onResult(r.landmarks[0] || null, r.worldLandmarks[0] || null, t);
      }
    } catch {
      busy = false;
    }
  }

  const next = video.requestVideoFrameCallback?.bind(video) ?? requestAnimationFrame;
  const loop = (_,meta) => {
    latestTime = meta?.mediaTime ?? video.currentTime;
    next(loop);
    if (!document.hidden) send();
  };
  loop();
}
