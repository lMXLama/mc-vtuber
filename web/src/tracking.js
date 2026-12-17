// Webcam + MediaPipe (face, body, hands) -> raw head pose, expressions, landmarks.
import { FaceLandmarker, PoseLandmarker, HandLandmarker, FilesetResolver } from '@mediapipe/tasks-vision';
import * as THREE from 'three';
import { OneEuro, LandmarkSmoother, Hysteresis } from './filters.js';

const WASM = '/vendor/mediapipe/wasm';
// The app's server downloads the models on first use and keeps them.
const FACE_MODEL = '/models/face_landmarker.task';
const POSE_MODEL = (q) => `/models/pose_landmarker_${q}.task`;
const HAND_MODEL = '/models/hand_landmarker.task';

async function create(Task, fileset, opts) {
  try { return await Task.createFromOptions(fileset, { ...opts, baseOptions: { ...opts.baseOptions, delegate: 'GPU' } }); }
  catch (e) {
    console.warn(`${Task.name}: GPU delegate failed, using CPU`, e);
    return Task.createFromOptions(fileset, { ...opts, baseOptions: { ...opts.baseOptions, delegate: 'CPU' } });
  }
}

export class FaceTracker {
  constructor(video) {
    this.video = video;
    this.landmarker = null;
    this.stream = null;
    this.lastVideoTime = -1;
    this.raw = null;          // latest measurement
    this.landmarks = null;    // latest face landmarks (normalised image coords)
    this.lastLandmarks = null;
    this.seq = 0;             // increments for every processed video frame
    this.bodyEvery = 1;       // run the body tracker every Nth frame
    this.faceMs = 0; this.poseMs = 0; this.handMs = 0;   // smoothed cost of each tracker, ms
    this.pose = null;         // body pose landmarker (arms), created on demand
    this.poseQuality = null;
    this.poseImage = null;    // latest pose landmarks, normalised image coords (+ visibility)
    this.poseWorld = null;    // latest pose landmarks, metres, hip-centred (smoothed)
    this.handLm = null;       // hand landmarker, created on demand
    this.hands = { left: null, right: null };   // by the subject's own side: { image, world, t }
    this.smooth = { cutoff: 1.2, beta: 8 };     // landmark smoothing (set from settings)
    this._poseImgS = new LandmarkSmoother();
    this._poseWorldS = new LandmarkSmoother();
    this._handS = { left: new LandmarkSmoother(), right: new LandmarkSmoother() };
    this.lastSeen = 0;
    this.fps = 0;
    this._frames = 0; this._fpsT = performance.now();
    this._m = new THREE.Matrix4();
    this._e = new THREE.Euler();
    this._q = new THREE.Quaternion();
    this._p = new THREE.Vector3();
    this._s = new THREE.Vector3();
  }

  async init() {
    // Preferred: a background thread, so tracking never makes the window stutter.
    try { await this.initWorker(); return; }
    catch (e) { console.warn('Tracking worker unavailable, running on the main thread', e); this.worker?.terminate(); this.worker = null; }
    this.fileset = await FilesetResolver.forVisionTasks(WASM);
    this.landmarker = await create(FaceLandmarker, this.fileset, {
      baseOptions: { modelAssetPath: FACE_MODEL },
      runningMode: 'VIDEO',
      numFaces: 1,
      minFaceDetectionConfidence: 0.5,
      minFacePresenceConfidence: 0.4,   // a bit lower than default: keeps tracking at wider angles
      minTrackingConfidence: 0.4,
      outputFaceBlendshapes: true,
      outputFacialTransformationMatrixes: true,
    });
  }

  initWorker() {
    const w = new Worker('/src/track-worker.js', { type: 'module' });
    this._calls = new Map(); this._callId = 0;
    w.onmessage = ({ data }) => {
      if (data.type === 'result') {
        this._busy = false;
        if (!data.skipped && this.stream) this._result = data;
        return;
      }
      const cb = this._calls.get(data.id);
      if (cb) { this._calls.delete(data.id); data.error ? cb.reject(new Error(data.error)) : cb.resolve(data); }
    };
    w.onerror = (e) => { for (const cb of this._calls.values()) cb.reject(new Error(e.message || 'Worker error')); this._calls.clear(); };
    this.worker = w;
    return this.call('init', { wasm: new URL(WASM, location.href).href, model: new URL(FACE_MODEL, location.href).href })
      .then((r) => { this.fileset = true; this.landmarker = true; this.delegate = r.delegate; });
  }
  call(type, data = {}) {
    const id = ++this._callId;
    return new Promise((resolve, reject) => { this._calls.set(id, { resolve, reject }); this.worker.postMessage({ type, id, ...data }); });
  }

  /** Turn body/arm tracking on (quality: 'lite' | 'full' | 'heavy') or off (null). */
  async setPose(quality) {
    if (quality === this.poseQuality) return;
    this.poseQuality = quality;
    this.poseImage = this.poseWorld = null;
    if (this.worker) {
      this.pose = null;
      try { await this.call('pose', { quality, model: quality ? new URL(POSE_MODEL(quality), location.href).href : null }); }
      catch (e) { if (this.poseQuality === quality) this.poseQuality = null; throw e; }
      if (this.poseQuality === quality && quality) this.pose = true;
      return;
    }
    this.pose?.close?.();
    this.pose = null;
    if (!quality) return;
    const pose = await create(PoseLandmarker, this.fileset, {
      baseOptions: { modelAssetPath: POSE_MODEL(quality) },
      runningMode: 'VIDEO',
      numPoses: 1,
      minPoseDetectionConfidence: 0.5,
      minPosePresenceConfidence: 0.5,
      minTrackingConfidence: 0.5,
    });
    if (this.poseQuality === quality) this.pose = pose; else pose.close();   // switched again while loading
  }

  /** Hand + finger tracking on/off. */
  async setHands(on) {
    if (!!on === !!this.handLm || this._handsLoading) return;
    this._handsLoading = true;
    try {
      if (this.worker) {
        await this.call('hands', { on: !!on, model: new URL(HAND_MODEL, location.href).href });
        this.handLm = on ? true : null;
      } else if (!on) { this.handLm.close(); this.handLm = null; }
      else {
        this.handLm = await create(HandLandmarker, this.fileset, {
          baseOptions: { modelAssetPath: HAND_MODEL },
          runningMode: 'VIDEO',
          numHands: 2,
          minHandDetectionConfidence: 0.5,
          minHandPresenceConfidence: 0.5,
          minTrackingConfidence: 0.5,
        });
      }
      if (!on) this.hands = { left: null, right: null };
    } finally { this._handsLoading = false; }
  }

  /** opts: { fps: 30 | 60, res: '480p' | '720p' | '1080p' } */
  async start(deviceId, opts = {}) {
    this.stop();
    const [w, h] = opts.res === '1080p' ? [1920, 1080] : opts.res === '720p' ? [1280, 720] : [640, 480];
    this.stream = await navigator.mediaDevices.getUserMedia({
      video: { deviceId: deviceId ? { exact: deviceId } : undefined, width: { ideal: w }, height: { ideal: h }, frameRate: { ideal: opts.fps || 30 } },
      audio: false,
    });
    this.video.srcObject = this.stream;
    await this.video.play();
    // Windows (or another app) can switch the camera off under us, e.g. when a fullscreen
    // game takes over. Report it so the app can reconnect. (Our own stop() doesn't fire this.)
    const stream = this.stream;
    stream.getVideoTracks()[0]?.addEventListener('ended', () => { if (this.stream === stream) this.onEnded?.(); });
    // Browsers may pause a video nobody can see; the tracker still needs its frames.
    this.video.onpause = () => { if (this.stream === stream) this.video.play().catch(() => {}); };
    // A live video's currentTime keeps advancing between frames, so it can't tell us
    // when a *new* webcam frame arrived. requestVideoFrameCallback can.
    this.newFrame = false;
    if ('requestVideoFrameCallback' in this.video) {
      const onFrame = () => {
        if (this.stream !== stream) return;           // camera restarted/stopped
        this.newFrame = true;
        this.video.requestVideoFrameCallback(onFrame);
      };
      this.video.requestVideoFrameCallback(onFrame);
    }
    this._frames = 0; this._fpsT = performance.now();
  }

  stop() {
    this._result = null;
    if (this.stream) for (const t of this.stream.getTracks()) t.stop();
    this.stream = null;
    this.video.srcObject = null;
    this.raw = null;
    this.landmarks = this.lastLandmarks = null;
    this.poseImage = this.poseWorld = null;
    this.hands = { left: null, right: null };
    this._poseImgS.reset(); this._poseWorldS.reset(); this._handS.left.reset(); this._handS.right.reset();
  }

  get running() { return !!this.stream; }

  /** What the webcam actually delivers (it may ignore what we asked for). */
  get cameraInfo() {
    const s = this.stream?.getVideoTracks()[0]?.getSettings();
    return s ? { fps: s.frameRate, width: s.width, height: s.height } : null;
  }

  static async cameras() {
    const devices = await navigator.mediaDevices.enumerateDevices();
    return devices.filter((d) => d.kind === 'videoinput');
  }

  /** Call every animation frame. Returns true when a new measurement arrived. */
  poll() {
    const v = this.video;
    if (!this.landmarker || !this.stream || v.readyState < 2) return false;
    let fresh;
    if ('requestVideoFrameCallback' in v && !document.hidden) {   // frame callbacks pause while hidden
      fresh = this.newFrame;
      this.newFrame = false;
    } else {
      fresh = v.currentTime !== this.lastVideoTime;
      this.lastVideoTime = v.currentTime;
    }
    if (this.worker) {
      // Hand the newest frame to the tracking thread (skip frames while it's still busy).
      if (fresh && !this._busy) {
        this._busy = true;
        const ts = performance.now(), body = this.bodyTick();
        createImageBitmap(v).then((bmp) => {
          if (!this.stream) { bmp.close(); this._busy = false; return; }
          this.worker.postMessage({ type: 'frame', bmp, ts, body }, [bmp]);
        }, () => { this._busy = false; });
      }
      const r = this._result;
      if (!r) return false;
      this._result = null;
      this.apply(r.face, r.pose, r.hands, r.ts, r.ms);
      return true;
    }
    if (!fresh) return false;
    const ts = performance.now();
    const res = this.landmarker.detectForVideo(v, ts);
    const ms = { face: performance.now() - ts };
    const bs = {};
    for (const c of res.faceBlendshapes?.[0]?.categories ?? []) bs[c.categoryName] = c.score;
    const face = { landmarks: res.faceLandmarks?.[0] ?? null, matrix: res.facialTransformationMatrixes?.[0]?.data ?? null, bs };
    let pose, hands;
    if (this.bodyTick()) {
      let t0 = performance.now();
      if (this.pose) {
        const pr = this.pose.detectForVideo(v, ts);
        pose = { landmarks: pr.landmarks?.[0] ?? null, world: pr.worldLandmarks?.[0] ?? null };
        ms.pose = performance.now() - t0;
      }
      t0 = performance.now();
      if (this.handLm) { hands = this.handLm.detectForVideo(v, ts); ms.hands = performance.now() - t0; }
    }
    this.apply(face, pose, hands, ts, ms);
    return true;
  }

  /** Body + hand trackers only run every Nth frame (performance setting). */
  bodyTick() {
    this._poseTick = (this._poseTick || 0) + 1;
    if (this._poseTick < this.bodyEvery) return false;
    this._poseTick = 0;
    return true;
  }

  /** Take one frame's results (from the worker or the main thread). */
  apply(face, pose, hands, ts, ms) {
    this.faceMs += ((ms.face ?? this.faceMs) - this.faceMs) * 0.1;
    if (ms.pose != null) this.poseMs += (ms.pose - this.poseMs) * 0.1;
    if (ms.hands != null) this.handMs += (ms.hands - this.handMs) * 0.1;
    if (pose && this.pose) {
      const { cutoff, beta } = this.smooth;
      this.poseImage = this._poseImgS.apply(pose.landmarks, ts, cutoff, beta);
      this.poseWorld = this._poseWorldS.apply(pose.world, ts, cutoff, beta);
    }
    if (hands && this.handLm) this.trackHands(hands, ts);
    this._frames++;
    const now = performance.now();
    if (now - this._fpsT > 1000) { this.fps = (this._frames * 1000) / (now - this._fpsT); this._frames = 0; this._fpsT = now; }

    this.seq++;
    this.landmarks = face?.landmarks ?? null;
    if (this.landmarks) this.lastLandmarks = this.landmarks;
    if (!face?.matrix) { this.raw = null; return; }
    this._m.fromArray(face.matrix);
    this._m.decompose(this._p, this._q, this._s);
    this._e.setFromQuaternion(this._q, 'YXZ');
    const bs = face.bs;
    // Looking down makes MediaPipe report half-closed eyes; take a little of that back out,
    // but only for half-closed eyes, so real blinks stay strong.
    const blink = (b, down) => {
      b = b ?? 0;
      const lookDown = Math.max(0, (down ?? 0) - 0.35);
      return Math.max(0, Math.min(1, b - 0.5 * lookDown * Math.max(0, 1 - b * 1.4)));
    };
    this.raw = {
      yaw: this._e.y, pitch: this._e.x, roll: this._e.z,
      x: this._p.x, y: this._p.y, z: this._p.z,            // centimetres-ish, camera space
      blinkL: blink(bs.eyeBlinkLeft, bs.eyeLookDownLeft),   // subject's own left/right
      blinkR: blink(bs.eyeBlinkRight, bs.eyeLookDownRight),
      // Lips pressed together with the jaw open (chewing, "mmm") isn't an open mouth.
      jaw: Math.max(0, (bs.jawOpen ?? 0) - 0.6 * (bs.mouthClose ?? 0)),
      bs,
    };
    this.lastSeen = now;
  }

  /**
   * Match each detected hand to the subject's left/right hand (by the body tracker's
   * wrists when available: MediaPipe's own handedness label is often wrong at angles),
   * smooth it, and give the body tracker the hand's better knuckle positions.
   */
  trackHands(hr, ts) {
    const found = { left: null, right: null };
    const n = hr.landmarks?.length || 0;
    const pi = this.poseImage;
    for (let i = 0; i < n; i++) {
      const img = hr.landmarks[i], world = hr.worldLandmarks[i];
      let side;
      if (pi && (pi[15]?.visibility ?? 0) > 0.3 && (pi[16]?.visibility ?? 0) > 0.3) {
        const d = (a) => Math.hypot(a.x - img[0].x, a.y - img[0].y);
        side = d(pi[15]) < d(pi[16]) ? 'left' : 'right';
      } else {
        // Label assumes a mirrored (selfie) image; webcams deliver the raw image.
        side = hr.handedness?.[i]?.[0]?.categoryName === 'Left' ? 'right' : 'left';
      }
      if (!found[side]) found[side] = { img, world };
    }
    const { cutoff, beta } = this.smooth;
    for (const side of ['left', 'right']) {
      const f = found[side];
      if (!f) { this.hands[side] = null; this._handS[side].reset(); continue; }
      this.hands[side] = { image: f.img, world: this._handS[side].apply(f.world, ts, cutoff * 1.4, beta * 1.5), t: ts };
    }
    // Feed the knuckle line to the arm solver (used for the arm twist).
    const pw = this.poseWorld;
    if (!pw) return;
    const ids = { left: { wrist: 15, pinky: 17, index: 19, thumb: 21 }, right: { wrist: 16, pinky: 18, index: 20, thumb: 22 } };
    for (const side of ['left', 'right']) {
      const h = this.hands[side]?.world;
      if (!h) continue;
      const k = ids[side], w = pw[k.wrist];
      const put = (idx, hi) => { pw[idx] = { x: w.x + h[hi].x - h[0].x, y: w.y + h[hi].y - h[0].y, z: w.z + h[hi].z - h[0].z, visibility: 1 }; };
      put(k.index, 5); put(k.pinky, 17); put(k.thumb, 4);
    }
  }
}

/** Turns raw tracker output into a smoothed avatar pose. */
export class PoseFilter {
  constructor() {
    this.pose = {
      headYaw: 0, headPitch: 0, headRoll: 0, lean: 0, headX: 0, headY: 0,
      blinkL: false, blinkR: false, blinkLv: 0, blinkRv: 0, mouthLevel: 0, mouthOpen: 0, talk: 0, t: 0, lost: false,
      gaze: { x: 0, y: 0 }, expr: { happy: 0, angry: 0, sad: 0, surprised: 0 }, visemes: { ih: 0, ou: 0, ee: 0, oh: 0 },
    };
    this.euro = {};
    for (const k of ['headYaw', 'headPitch', 'headRoll', 'lean', 'headX', 'headY']) this.euro[k] = new OneEuro();
    this.hyst = { L: new Hysteresis(), R: new Hysteresis() };
    this.reset();
  }

  /** Forget the held pose (e.g. when the webcam is switched off). */
  reset() {
    this.held = null;       // last good target pose, kept while the face is lost
    this.lostSince = 0;
    this.lastRaw = null; this.lastRawT = 0; this.suspect = 0; this.rejected = false; this.lastSeq = -1;
    for (const f of Object.values(this.euro)) f.reset(null);
  }

  update(raw, settings, dt, now, seq = 0) {
    const tr = settings.tracking;
    const p = this.pose;
    p.t += dt;

    // At extreme angles MediaPipe sometimes returns one or two wildly wrong poses
    // just before losing the face. Ignore sudden jumps unless they persist.
    if (raw && seq !== this.lastSeq) {
      this.lastSeq = seq;
      const prev = this.lastRaw;
      const jump = prev && now - this.lastRawT < 400 &&
        Math.max(Math.abs(raw.yaw - prev.yaw), Math.abs(raw.pitch - prev.pitch), Math.abs(raw.roll - prev.roll)) > 0.6;
      if (jump && this.suspect < 3) { this.suspect++; this.rejected = true; }
      else { this.suspect = 0; this.rejected = false; this.lastRaw = raw; this.lastRawT = now; }
    }
    const good = raw && !this.rejected ? raw : null;
    const n = tr.neutral, m = tr.mirror ? -1 : 1;
    const clamp = (v, a) => Math.max(-a, Math.min(a, v));
    const clamp01 = (v) => Math.max(0, Math.min(1, v));

    let target, returning = false;
    if (good) {
      const k = tr.headSensitivity;
      target = {
        headYaw: clamp((good.yaw - n.yaw) * k * m, 1.3),
        headPitch: clamp((good.pitch - n.pitch) * k * (tr.pitchInvert ? -1 : 1), 0.9),
        headRoll: clamp((good.roll - n.roll) * k * m, 0.8),
        lean: clamp(-(good.x - n.x) * 0.012 * tr.lean * m, 0.35),
        headX: clamp((good.x - n.x) * m, 30), headY: clamp(good.y - (n.y || 0), 30),
      };
      this.held = target;
      this.lostSince = 0;
      p.lost = false;
      // Blinks relative to your calibrated resting eyes, with a little hysteresis so a
      // half-closed eye doesn't flicker. Mirror swaps which avatar eye responds.
      const rel = (v, base) => { base = (base || 0) * 0.7; return clamp01((v - base) / Math.max(0.3, 1 - base)); };
      let vL = rel(good.blinkL, n.blinkL), vR = rel(good.blinkR, n.blinkR);
      if (!tr.winks) vL = vR = (vL + vR) / 2;
      const th = tr.blinkThreshold;
      let L = this.hyst.L.update(vL, th, th - 0.07), R = this.hyst.R.update(vR, th, th - 0.07);
      if (tr.mirror) { [L, R] = [R, L]; [vL, vR] = [vR, vL]; }
      p.blinkL = L; p.blinkR = R;
      // Continuous eye closing for 3D avatars: fully shut a bit past the threshold.
      const shape = (v) => clamp01((v - th * 0.45) / (th * 0.9));
      p.blinkLv += (shape(vL) - p.blinkLv) * Math.min(1, dt * 30);
      p.blinkRv += (shape(vR) - p.blinkRv) * Math.min(1, dt * 30);
      this.expressions(good.bs || {}, tr, dt, m);
    } else {
      // Face lost: stay where we were (optionally drift back to centre after a while).
      if (!this.lostSince) this.lostSince = now;
      p.lost = !!this.held;
      p.blinkL = p.blinkR = false;
      p.blinkLv *= 0.8; p.blinkRv *= 0.8;
      for (const k in p.expr) p.expr[k] *= 0.9;
      for (const k in p.visemes) p.visemes[k] *= 0.8;
      p.gaze.x *= 0.9; p.gaze.y *= 0.9;
      const ret = tr.returnAfter;
      if (this.held && (ret <= 0 || now - this.lostSince < ret * 1000)) target = this.held;
      else { target = { headYaw: 0, headPitch: 0, headRoll: 0, lean: 0, headX: 0, headY: 0 }; returning = !!this.held; }
    }

    // Adaptive smoothing (or the classic fixed smoothing), plus a turn-speed limit so the
    // head can never snap across in a single frame.
    const sm = Math.min(0.97, tr.smoothing);
    const maxStep = tr.maxSpeed * dt;
    const adaptive = tr.filter !== 'classic';
    const minCutoff = 0.25 + Math.pow(1 - sm / 0.97, 1.6) * 6;   // 0.6 -> ~1.4 Hz
    let a = 1 - Math.pow(sm, dt * 60 * 0.5 + 0.0001);
    if (returning) a *= 0.2;
    for (const key of ['headYaw', 'headPitch', 'headRoll', 'lean', 'headX', 'headY']) {
      let next;
      if (adaptive && !returning) {
        const f = this.euro[key];
        f.minCutoff = key.startsWith('headX') || key === 'headY' ? minCutoff * 0.6 : minCutoff;
        f.beta = key === 'headX' || key === 'headY' ? 0.02 : 0.9;
        if (f.x === null) f.reset(p[key]);
        next = f.filter(target[key], dt);
      } else {
        next = p[key] + (target[key] - p[key]) * a;
        this.euro[key].reset(next);
      }
      const isAngle = key.startsWith('head') && key !== 'headX' && key !== 'headY';
      const lim = isAngle ? maxStep : key === 'lean' ? maxStep * 0.5 : Infinity;
      p[key] += Math.max(-lim, Math.min(lim, next - p[key]));
    }
    return p;
  }

  /** Face blendshapes -> eye gaze, mouth shapes and emotions (for 3D avatars). */
  expressions(bs, tr, dt, m) {
    const p = this.pose, k = Math.min(1, dt * 18);
    const g = (n) => bs[n] ?? 0;
    const clamp01 = (v) => Math.max(0, Math.min(1, v));
    // Gaze: + x = towards the avatar's left when mirrored like a mirror.
    const gx = ((g('eyeLookOutLeft') - g('eyeLookInLeft')) - (g('eyeLookOutRight') - g('eyeLookInRight'))) / 2;
    const gy = ((g('eyeLookUpLeft') + g('eyeLookUpRight')) - (g('eyeLookDownLeft') + g('eyeLookDownRight'))) / 2;
    p.gaze.x += (gx * m - p.gaze.x) * k * 0.7;
    p.gaze.y += (gy - p.gaze.y) * k * 0.7;
    const jaw = clamp01(g('jawOpen') - 0.6 * g('mouthClose'));
    const funnel = g('mouthFunnel'), pucker = g('mouthPucker');
    const smile = (g('mouthSmileLeft') + g('mouthSmileRight')) / 2;
    const stretch = (g('mouthStretchLeft') + g('mouthStretchRight')) / 2;
    const v = p.visemes;
    const set = (o, key, val) => { o[key] += (clamp01(val) - o[key]) * k; };
    set(v, 'ou', (pucker * 1.2 + funnel * 0.4) * (0.4 + jaw));
    set(v, 'oh', funnel * 1.4 * Math.min(1, jaw * 3));
    set(v, 'ih', (stretch * 1.5 + smile * 0.4) * Math.min(1, jaw * 4) * 0.8);
    set(v, 'ee', (stretch + smile) * 0.8 * Math.min(1, jaw * 4) * 0.6);
    const e = p.expr, brow = (g('browDownLeft') + g('browDownRight')) / 2;
    set(e, 'happy', (smile - 0.25) * 1.6);
    set(e, 'angry', (brow - 0.3) * 1.8);
    set(e, 'sad', (((g('mouthFrownLeft') + g('mouthFrownRight')) / 2) - 0.15) * 2 + g('browInnerUp') * 0.3 - smile);
    set(e, 'surprised', (g('browInnerUp') + (g('browOuterUpLeft') + g('browOuterUpRight')) / 2 - 0.7) * 1.4 + Math.max(0, (g('eyeWideLeft') + g('eyeWideRight')) / 2 - 0.4));
  }
}
