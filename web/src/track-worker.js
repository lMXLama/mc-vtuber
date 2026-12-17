// Runs the MediaPipe trackers (face, body, hands) in a background thread, so the app's
// window never waits for them. Gets webcam frames as ImageBitmaps, sends results back.
import { FaceLandmarker, PoseLandmarker, HandLandmarker, FilesetResolver } from '/vendor/mediapipe/vision_bundle.mjs';

let fileset = null, face = null, pose = null, hands = null;
// MediaPipe loads its wasm loader once per task and then clears the global it sets. In a
// module worker the loader is an ES module that only runs once, so keep it and set it again.
let moduleFactory = null;
let poseQuality = null;

async function create(Task, opts) {
  if (moduleFactory) self.ModuleFactory = moduleFactory;
  try { return { task: await Task.createFromOptions(fileset, { ...opts, baseOptions: { ...opts.baseOptions, delegate: 'GPU' } }), delegate: 'GPU' }; }
  catch (e) {
    console.warn(`${Task.name}: GPU failed in worker, using CPU`, e);
    if (moduleFactory) self.ModuleFactory = moduleFactory;
    return { task: await Task.createFromOptions(fileset, { ...opts, baseOptions: { ...opts.baseOptions, delegate: 'CPU' } }), delegate: 'CPU' };
  }
}

const handlers = {
  async init({ wasm, model }) {
    fileset = await FilesetResolver.forVisionTasks(wasm, true);   // ES-module loader (works in module workers)
    moduleFactory = (await import(fileset.wasmLoaderPath)).default;
    const r = await create(FaceLandmarker, {
      baseOptions: { modelAssetPath: model },
      runningMode: 'VIDEO',
      numFaces: 1,
      minFaceDetectionConfidence: 0.5,
      minFacePresenceConfidence: 0.4,
      minTrackingConfidence: 0.4,
      outputFaceBlendshapes: true,
      outputFacialTransformationMatrixes: true,
    });
    face = r.task;
    return { delegate: r.delegate };
  },
  async pose({ quality, model }) {
    pose?.close(); pose = null; poseQuality = quality;
    if (!quality) return {};
    const r = await create(PoseLandmarker, {
      baseOptions: { modelAssetPath: model },
      runningMode: 'VIDEO', numPoses: 1,
      minPoseDetectionConfidence: 0.5, minPosePresenceConfidence: 0.5, minTrackingConfidence: 0.5,
    });
    if (poseQuality === quality) pose = r.task; else r.task.close();
    return {};
  },
  async hands({ on, model }) {
    hands?.close(); hands = null;
    if (!on) return {};
    hands = (await create(HandLandmarker, {
      baseOptions: { modelAssetPath: model },
      runningMode: 'VIDEO', numHands: 2,
      minHandDetectionConfidence: 0.5, minHandPresenceConfidence: 0.5, minTrackingConfidence: 0.5,
    })).task;
    return {};
  },
};

let lastTs = 0;
function frame({ bmp, ts, body }) {
  try {
    if (!face) return { skipped: true };
    ts = Math.max(ts, lastTs + 1);   // MediaPipe needs increasing timestamps
    lastTs = ts;
    const out = { ts, ms: {} };
    let t0 = performance.now();
    const fr = face.detectForVideo(bmp, ts);
    out.ms.face = performance.now() - t0;
    const bs = {};
    for (const c of fr.faceBlendshapes?.[0]?.categories ?? []) bs[c.categoryName] = c.score;
    out.face = { landmarks: fr.faceLandmarks?.[0] ?? null, matrix: fr.facialTransformationMatrixes?.[0]?.data ? Array.from(fr.facialTransformationMatrixes[0].data) : null, bs };
    if (body && pose) {
      t0 = performance.now();
      const pr = pose.detectForVideo(bmp, ts);
      out.pose = { landmarks: pr.landmarks?.[0] ?? null, world: pr.worldLandmarks?.[0] ?? null };
      out.ms.pose = performance.now() - t0;
    }
    if (body && hands) {
      t0 = performance.now();
      const hr = hands.detectForVideo(bmp, ts);
      out.hands = { landmarks: hr.landmarks, worldLandmarks: hr.worldLandmarks, handedness: hr.handedness };
      out.ms.hands = performance.now() - t0;
    }
    return out;
  } finally { bmp.close(); }
}

self.onmessage = async ({ data }) => {
  if (data.type === 'frame') { self.postMessage({ type: 'result', ...frame(data) }); return; }
  try {
    const res = await handlers[data.type](data);
    self.postMessage({ type: 'done', id: data.id, ...res });
  } catch (e) {
    self.postMessage({ type: 'done', id: data.id, error: String(e?.message || e) });
  }
};
