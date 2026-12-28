// Keep the model and its runtime on the same origin as the game.
const base = new URL('../vendor/vision',import.meta.url).href;
const model = `${base}/pose_lite.task`;
const options = { runningMode:'VIDEO', numPoses:1, minPoseDetectionConfidence:.36,
  minPosePresenceConfidence:.38, minTrackingConfidence:.4 };

export async function startCamera(video) {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error('unsupported');
  const stream = await navigator.mediaDevices.getUserMedia({
    video:{ facingMode:'user', width:{ideal:640}, height:{ideal:480}, frameRate:{ideal:30} },
    audio:false,
  });
  video.muted = true;
  video.playsInline = true;
  video.srcObject = stream;
  await video.play();
}

export function startPose(video,onResult,onStatus,onFailure) {
  let worker, local, raf, timer, stopped=false, busy=false, fallback=false;
  let lastVideoTime=-1, lastFrame=performance.now(), lastSent=-100, emptySince=0;
  function stop() {
    stopped=true;
    cancelAnimationFrame(raf);
    clearTimeout(timer);
    worker?.terminate();
    local?.close();
  }
  function fail(reason) {
    if (stopped) return;
    stop();
    onFailure(reason);
  }
  async function useCPU() {
    if (stopped || fallback) return;
    fallback=true;
    worker?.terminate();
    worker=null;
    cancelAnimationFrame(raf);
    clearTimeout(timer);
    timer=setTimeout(()=>fail('model'),30000);
    onStatus('인식 방식 전환 중');
    try {
      const vision=await import(`${base}/vision_bundle.mjs`);
      const files=await vision.FilesetResolver.forVisionTasks(`${base}/wasm`);
      const detector=await vision.PoseLandmarker.createFromOptions(files,{
        ...options,baseOptions:{modelAssetPath:model,delegate:'CPU'},
      });
      if (stopped) return detector.close();
      local=detector;
      ready();
    } catch { fail('model'); }
  }
  function ready() {
    clearTimeout(timer);
    busy=false;
    lastFrame=performance.now();
    onStatus('어깨와 한쪽 팔을 보여 주세요');
    raf=requestAnimationFrame(loop);
  }
  async function send(t) {
    busy=true;
    if (worker) {
      timer=setTimeout(useCPU,4500);
      try {
        const bitmap=await createImageBitmap(video);
        if (stopped || !worker) return bitmap.close();
        worker.postMessage({type:'frame',bitmap,t},[bitmap]);
      } catch { useCPU(); }
    } else {
      let result;
      try { result=local.detectForVideo(video,t); }
      catch { return fail('model'); }
      busy=false;
      onResult(result.landmarks[0],result.worldLandmarks[0],t);
    }
  }
  function loop(t) {
    if (stopped) return;
    raf=requestAnimationFrame(loop);
    if (document.hidden) { lastFrame=t; return; }
    if (busy) return;
    if (video.readyState<2 || lastVideoTime===video.currentTime) {
      if (t-lastFrame>5000) fail('video');
      return;
    }
    if (t-lastSent<(local?46:28)) return;
    lastVideoTime=video.currentTime;
    lastFrame=lastSent=t;
    send(t);
  }
  try {
    worker=new Worker(new URL('./pose-worker.js?v=4',import.meta.url));
    timer=setTimeout(useCPU,15000);
    worker.onerror=e=>{ e.preventDefault(); useCPU(); };
    worker.onmessage=({data})=>{
      if (stopped || fallback) return;
      clearTimeout(timer);
      if (data.type==='ready') ready();
      else if (data.type==='result') {
        busy=false;
        // Some mobile GPU paths return empty frames instead of reporting a failure.
        if (data.lm) emptySince=0;
        else if (!emptySince) emptySince=performance.now();
        else if (performance.now()-emptySince>6000) return useCPU();
        onResult(data.lm,data.world,data.t);
      } else useCPU();
    };
    worker.postMessage({type:'init',base,model,options});
  } catch { useCPU(); }
  return stop;
}
