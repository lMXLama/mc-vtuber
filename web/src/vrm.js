// VRM avatars (VRoid Studio, VRoid Hub, Booth, Open Source Avatars …), driven by the same
// tracking as the Minecraft model: head, body, arms, hands + fingers, eyes, mouth, emotions.
//
// All rotations are worked out as "deltas" in avatar space (y up, avatar faces +z, its
// left hand on +x, T-pose at rest) and then turned into each bone's local rotation, so
// VRM 0.x and 1.0 models behave the same.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { VRMLoaderPlugin, VRMUtils, VRMSpringBoneColliderShapeCapsule, VRMSpringBoneColliderShapeSphere } from '@pixiv/three-vrm';

const MC_HEIGHT = 32;   // the Minecraft model is 32 units tall: scale VRMs to match, so camera/lights fit both
const X = new THREE.Vector3(1, 0, 0), Y = new THREE.Vector3(0, 1, 0), Z = new THREE.Vector3(0, 0, 1);
const FINGERS = ['Thumb', 'Index', 'Middle', 'Ring', 'Little'];
const FINGER_BONES = { Thumb: ['Metacarpal', 'Proximal', 'Distal'], Index: ['Proximal', 'Intermediate', 'Distal'], Middle: ['Proximal', 'Intermediate', 'Distal'], Ring: ['Proximal', 'Intermediate', 'Distal'], Little: ['Proximal', 'Intermediate', 'Distal'] };
const FINGER_LM = { Thumb: [1, 2, 3, 4], Index: [5, 6, 7, 8], Middle: [9, 10, 11, 12], Ring: [13, 14, 15, 16], Little: [17, 18, 19, 20] };
// Rotation that takes the Minecraft arm (hanging down, front +z) to the VRM arm (T-pose).
const REST = { left: new THREE.Quaternion().setFromAxisAngle(Z, -Math.PI / 2), right: new THREE.Quaternion().setFromAxisAngle(Z, Math.PI / 2) };
const REST_INV = { left: REST.left.clone().invert(), right: REST.right.clone().invert() };

const _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _q3 = new THREE.Quaternion(), _qp = new THREE.Quaternion(), _qr = new THREE.Quaternion();
const _e = new THREE.Euler();
const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3(), _d = new THREE.Vector3();
const _m = new THREE.Matrix4(), _m2 = new THREE.Matrix4();
const _box = new THREE.Box3();

export async function loadVrm(url, onProgress) {
  const loader = new GLTFLoader();
  loader.register((parser) => new VRMLoaderPlugin(parser));
  const gltf = await loader.loadAsync(url, (e) => onProgress?.(e.total ? e.loaded / e.total : 0));
  const vrm = gltf.userData.vrm;
  if (!vrm) throw new Error('Die Datei ist kein VRM-Modell');
  VRMUtils.removeUnnecessaryVertices(gltf.scene);
  VRMUtils.combineSkeletons(gltf.scene);
  VRMUtils.rotateVRM0(vrm);   // VRM 0.x faces the other way
  return vrm;
}

/** Hand landmarks -> hand rotation + finger curls, per avatar side, smoothed. */
export class HandSolver {
  constructor() {
    const hand = () => ({ q: new THREE.Quaternion(), w: 0, seen: false, curl: Object.fromEntries(FINGERS.map((f) => [f, [0.15, 0.15, 0.1]])) });
    this.hands = { left: hand(), right: hand() };
  }
  reset() { for (const h of Object.values(this.hands)) { h.w = 0; h.seen = false; } }

  /** tracked: tracker.hands (by the subject's side). */
  update(tracked, settings, dt) {
    const mirror = settings.tracking.mirror;
    const on = settings.arms.enabled && settings.arms.hands;
    const alpha = 1 - Math.pow(Math.min(0.95, settings.arms.smoothing * 0.8), dt * 60 * 0.5 + 1e-4);
    const vec = (p, out) => out.set(p.x * (mirror ? -1 : 1), -p.y, -p.z);
    for (const side of ['left', 'right']) {
      const h = this.hands[side];
      const src = on ? tracked?.[mirror ? (side === 'left' ? 'right' : 'left') : side] : null;
      h.seen = !!src?.world;
      if (h.seen) {
        const lm = src.world;
        // Measured hand frame: fingers direction, thumb side, palm normal.
        vec(lm[9], _a).sub(vec(lm[0], _d));                  // wrist -> middle knuckle
        vec(lm[5], _b).sub(vec(lm[17], _c));                 // pinky -> index knuckle (thumb side)
        if (_a.lengthSq() > 1e-8 && _b.lengthSq() > 1e-8) {
          _a.normalize();
          _b.addScaledVector(_a, -_b.dot(_a)).normalize();
          const s = side === 'left' ? -1 : 1;
          _c.crossVectors(_b, _a).multiplyScalar(s);
          _m.makeBasis(_a, _b, _c);
          // Same frame for the avatar's hand at rest (T-pose).
          const dir = side === 'left' ? X : _d.set(-1, 0, 0);
          const n = _a.clone().crossVectors(Z, dir).multiplyScalar(s);
          _m2.makeBasis(dir, Z, n).invert();
          _q.setFromRotationMatrix(_m.multiply(_m2));
          if (h.w < 0.01) h.q.copy(_q); else h.q.slerp(_q, alpha);
        }
        // Finger curls from the angles between finger segments.
        for (const f of FINGERS) {
          const ids = FINGER_LM[f];
          const P = [0, ...ids].map((i) => lm[i]);
          const seg = (i) => _a.set(P[i + 1].x - P[i].x, P[i + 1].y - P[i].y, P[i + 1].z - P[i].z);
          const out = h.curl[f];
          for (let j = 0; j < 3; j++) {
            const v1 = seg(j).clone(), v2 = seg(j + 1);
            let ang = v1.lengthSq() > 1e-10 && v2.lengthSq() > 1e-10 ? v1.angleTo(v2) : 0;
            if (f === 'Thumb') ang = j === 0 ? ang * 0.5 : ang * 0.9;
            else ang = Math.max(0, ang - (j === 0 ? 0.12 : 0.05));
            out[j] += (Math.min(1.7, ang) - out[j]) * Math.min(1, alpha * 1.5);
          }
        }
      } else {
        for (const f of FINGERS) for (let j = 0; j < 3; j++) h.curl[f][j] += ((f === 'Thumb' ? 0.2 : 0.18 + j * 0.05) - h.curl[f][j]) * Math.min(1, dt * 3);
      }
      h.w += ((h.seen ? 1 : 0) - h.w) * Math.min(1, dt * (h.seen ? 10 : 3));
    }
    return this.hands;
  }
}

export class VrmAvatar {
  constructor() {
    this.root = new THREE.Group();
    this.vrm = null;
    this.driven = [];        // bone names we set, in parent -> child order
    this.rig = {};           // name -> local quaternion (what OBS gets)
    this.expr = {};
    this.look = [0, 0];
  }

  get loaded() { return !!this.vrm; }
  /** Height of the head (avatar space, at rest) for camera framing. */
  headY() {
    const n = this.vrm?.humanoid.getNormalizedBoneNode('head');
    if (!n) return null;
    n.getWorldPosition(_a);
    this.root.worldToLocal(_a);
    return _a.y + 0.09 * (this.wrap?.scale.x || 1);
  }
  get meta() { return this.vrm?.meta; }

  async load(url, settings, onProgress) {
    const vrm = await loadVrm(url, onProgress);
    this.dispose();
    this.vrm = vrm;
    vrm.scene.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; o.frustumCulled = false; } });
    this.wrap = new THREE.Group();
    this.wrap.add(vrm.scene);
    this.root.add(this.wrap);
    // Size: match the Minecraft model, feet on the floor.
    vrm.humanoid.resetNormalizedPose();
    vrm.scene.updateMatrixWorld(true);
    _box.setFromObject(vrm.scene);
    const h = Math.max(0.2, _box.max.y - _box.min.y);
    this.baseScale = MC_HEIGHT / h;
    this.floor = _box.min.y;
    this.springInit = new Map();
    for (const j of vrm.springBoneManager?.joints ?? []) this.springInit.set(j, { stiffness: j.settings.stiffness, hitRadius: j.settings.hitRadius });
    for (const c of vrm.springBoneManager?.colliders ?? []) {
      const s = c.shape;
      this.springInit.set(c, { radius: s.radius, tail: s.tail?.clone() });
    }
    // Rest rotation of the normalized bones in avatar space (identity for VRM 1.0).
    const hips = vrm.humanoid.getNormalizedBoneNode('hips');
    this.rest = new THREE.Quaternion();
    hips.getWorldQuaternion(this.rest);
    this.root.getWorldQuaternion(_q).invert();
    this.rest.premultiply(_q);
    const order = ['spine', 'chest', 'upperChest', 'neck', 'head'];
    for (const s of ['left', 'right']) order.push(`${s}UpperArm`, `${s}LowerArm`, `${s}Hand`);
    for (const s of ['left', 'right']) for (const f of FINGERS) for (const b of FINGER_BONES[f]) order.push(`${s}${f}${b}`);
    this.driven = order.filter((n) => vrm.humanoid.getNormalizedBoneNode(n));
    this.hasExpr = new Set((vrm.expressionManager?.expressions ?? []).map((e) => e.expressionName));
    this.applySettings(settings);
    return vrm;
  }

  applySettings(settings) {
    if (!this.vrm) return;
    const v = settings.vrm;
    const scale = this.baseScale * v.scale;
    this.wrap.scale.setScalar(scale);
    this.wrap.position.y = -this.floor * scale;
    // Spring bones (hair, clothes) need their parameters scaled with the model.
    for (const [obj, init] of this.springInit) {
      if ('stiffness' in init) { obj.settings.stiffness = init.stiffness * scale; obj.settings.hitRadius = init.hitRadius * scale; }
      else if (obj.shape instanceof VRMSpringBoneColliderShapeCapsule) { obj.shape.radius = init.radius * scale; obj.shape.tail.copy(init.tail).multiplyScalar(scale); }
      else if (obj.shape instanceof VRMSpringBoneColliderShapeSphere) obj.shape.radius = init.radius * scale;
    }
    this.springsOn = v.springBones;
    this.settings = settings;
  }

  /** Set a bone so that its rotation in avatar space is `delta` (relative to the T-pose). */
  setDelta(name, delta) {
    const node = this.vrm.humanoid.getNormalizedBoneNode(name);
    if (!node) return;
    node.parent.getWorldQuaternion(_qp);
    this.root.getWorldQuaternion(_qr).invert();
    _qp.premultiply(_qr);                       // parent rotation in avatar space
    node.quaternion.copy(_qp.invert()).multiply(_q3.copy(delta).multiply(this.rest));
  }

  /** Drive the model from the tracked pose (control window). */
  update(pose, settings, dt, hands) {
    if (!this.vrm) return;
    const a = settings.animation, tr = settings.tracking, v = settings.vrm;
    const t = pose.t, follow = tr.bodyFollow, talk = pose.talk || 0;
    const breath = Math.sin(t * 1.6) * 0.18 * a.breathing;
    const sway = a.idleSway;

    // Body and head (same split as the Minecraft model).
    const torso = _e.set(breath * 0.03, pose.headYaw * follow, pose.lean + pose.headRoll * 0.15 * follow, 'XYZ');
    const qTorso = new THREE.Quaternion().setFromEuler(torso);
    const head = new THREE.Quaternion().setFromEuler(_e.set(
      pose.headPitch + talk * (0.04 + Math.sin(t * 14) * 0.03) * a.talkBob,
      pose.headYaw * (1 - follow), pose.headRoll * (1 - 0.15 * follow), 'YXZ'));
    this.setDelta('spine', _q.identity().slerp(qTorso, 0.5));
    this.setDelta('chest', qTorso);
    this.setDelta('upperChest', qTorso);
    this.setDelta('neck', _q.copy(qTorso).multiply(_q2.identity().slerp(head, 0.4)));
    this.setDelta('head', _q.copy(qTorso).multiply(head));

    // Arms: the Minecraft arm solution, turned into T-pose terms.
    for (const side of ['left', 'right']) {
      const arm = pose.arms?.[side];
      const sg = side === 'left' ? 1 : -1;
      const down = THREE.MathUtils.degToRad(v.armDown);
      const idle = new THREE.Quaternion().setFromEuler(_e.set(
        (side === 'left' ? -1 : 1) * Math.sin(t * 0.9) * 0.05 * sway, 0,
        -sg * (down + (Math.sin(t * 1.3 + (side === 'left' ? 1 : 0)) * 0.03 + breath * 0.1) * sway)));
      const upper = idle.clone();
      if (arm && arm.w > 0.001) {
        _q.copy(qTorso).invert().multiply(arm.q).multiply(REST[side]);
        upper.slerp(_q, arm.w);
      }
      const qUpper = new THREE.Quaternion().copy(qTorso).multiply(upper);
      this.setDelta(`${side}UpperArm`, qUpper);
      const bend = THREE.MathUtils.degToRad(a.elbowBend) + Math.sin(t * 1.1 + (side === 'left' ? 1 : 0)) * 0.04 * sway;
      const lower = _q2.setFromAxisAngle(X, -bend);
      if (arm && arm.w > 0.001 && arm.qe) lower.slerp(arm.qe, arm.w);
      const qLower = qUpper.clone().multiply(_q.copy(REST_INV[side]).multiply(lower).multiply(REST[side]));
      this.setDelta(`${side}LowerArm`, qLower);
      // Hand: tracked hand rotation, or straight along the forearm.
      const hs = hands?.[side];
      const qHand = qLower.clone();
      if (hs && hs.w > 0.001) qHand.slerp(hs.q, hs.w * Math.min(1, (arm?.w ?? 0) + 0.3));
      this.setDelta(`${side}Hand`, qHand);
      // Fingers: curl towards the palm, joint by joint.
      for (const f of FINGERS) {
        const curl = hs?.curl[f] ?? [0.15, 0.15, 0.1];
        const q = qHand.clone();
        FINGER_BONES[f].forEach((b, j) => {
          const c = curl[j] * (v.fingers ? 1 : 0.4);
          if (f === 'Thumb') q.multiply(_q.setFromAxisAngle(Y, sg * c * 0.8));
          else q.multiply(_q.setFromAxisAngle(Z, -sg * c));
          this.setDelta(`${side}${f}${b}`, q);
        });
      }
    }

    // Face: blinks, mouth shapes, emotions, eyes.
    const ex = this.expr;
    for (const k in ex) ex[k] = 0;
    const has = (n) => this.hasExpr.has(n);
    if (has('blinkLeft') && has('blinkRight') && tr.winks) { ex.blinkLeft = pose.blinkLv; ex.blinkRight = pose.blinkRv; }
    else ex.blink = Math.max(pose.blinkLv, pose.blinkRv) > 0.5 ? Math.max(pose.blinkLv, pose.blinkRv) : (pose.blinkLv + pose.blinkRv) / 2;
    const open = Math.min(1, (pose.mouthOpen || 0) * v.mouthGain);
    const vis = pose.visemes || {};
    const shapes = v.visemes ? { ih: vis.ih, ou: vis.ou, ee: vis.ee, oh: vis.oh } : {};
    let other = 0;
    for (const [k, w] of Object.entries(shapes)) { const val = Math.min(1, (w || 0) * open * 1.4); ex[k] = val; other += val; }
    ex.aa = Math.max(0, open - other * 0.6);
    if (v.emotions > 0 && pose.expr) {
      for (const k of ['happy', 'angry', 'sad', 'surprised']) ex[k] = Math.min(1, (pose.expr[k] || 0) * v.emotions);
      if (ex.happy > 0.3) ex.blink = Math.max(0, (ex.blink || 0) - ex.happy);   // happy usually closes the eyes already
    }
    this.look[0] = v.eyes ? THREE.MathUtils.clamp((pose.gaze?.x || 0) * 30 * v.eyeGain, -25, 25) : 0;
    this.look[1] = v.eyes ? THREE.MathUtils.clamp(-(pose.gaze?.y || 0) * 25 * v.eyeGain, -20, 20) : 0;
    this.applyFace();
    this.tick(dt);
  }

  applyFace() {
    const em = this.vrm.expressionManager;
    if (em) for (const [k, w] of Object.entries(this.expr)) if (this.hasExpr.has(k)) em.setValue(k, w);
    if (this.vrm.lookAt) { this.vrm.lookAt.target = null; this.vrm.lookAt.yaw = this.look[0]; this.vrm.lookAt.pitch = this.look[1]; }
  }

  tick(dt) {
    if (!this.vrm) return;
    if (this.springsOn) {
      // Small steps keep hair physics stable when frames are slow.
      const steps = Math.min(6, Math.max(1, Math.ceil(dt / (1 / 60))));
      for (let i = 0; i < steps; i++) this.vrm.update(dt / steps);
    }
    else { this.vrm.humanoid.update(); this.vrm.lookAt?.update(dt); this.vrm.expressionManager?.update(); this.vrm.nodeConstraintManager?.update(); }
  }

  /** Compact form of the current pose for OBS overlays. */
  packRig() {
    const bones = {};
    for (const n of this.driven) {
      const q = this.vrm.humanoid.getNormalizedBoneNode(n).quaternion;
      bones[n] = [+q.x.toFixed(4), +q.y.toFixed(4), +q.z.toFixed(4), +q.w.toFixed(4)];
    }
    const expr = {};
    for (const [k, w] of Object.entries(this.expr)) if (w > 0.002) expr[k] = +w.toFixed(3);
    return { type: 'rig', bones, expr, look: this.look.map((x) => +x.toFixed(2)) };
  }

  /** OBS overlay: take the pose the control window worked out. */
  applyRig(r, dt) {
    if (!this.vrm) return;
    if (r) {
      for (const [n, q] of Object.entries(r.bones || {})) this.vrm.humanoid.getNormalizedBoneNode(n)?.quaternion.fromArray(q);
      for (const k in this.expr) this.expr[k] = 0;
      Object.assign(this.expr, r.expr || {});
      if (r.look) this.look = r.look;
    }
    this.applyFace();
    this.tick(dt);
  }

  dispose() {
    if (!this.vrm) return;
    this.root.remove(this.wrap);
    VRMUtils.deepDispose(this.vrm.scene);
    this.vrm = null;
  }
}

/** Render a VRM's embedded thumbnail (if it has one) to a data URL. */
export function vrmThumbnail(vrm) {
  const tex = vrm?.meta?.thumbnailImage;
  const img = tex?.image || tex;
  if (!img || !img.width) return null;
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  c.getContext('2d').drawImage(img, 0, 0, 256, 256);
  return c.toDataURL('image/png');
}
