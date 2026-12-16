// Adaptive smoothing (the "1€ filter", Casiez et al. 2012): heavy smoothing while you hold
// still (no jitter), light smoothing while you move (no lag). Used for the head and for
// body/hand landmarks.

const alpha = (cutoff, dt) => {
  const tau = 1 / (2 * Math.PI * cutoff);
  return 1 / (1 + tau / Math.max(dt, 1e-4));
};

export class OneEuro {
  /** minCutoff (Hz): smoothing at rest; beta: how fast it opens up with speed. */
  constructor(minCutoff = 1.5, beta = 0.5, dCutoff = 1) {
    this.minCutoff = minCutoff; this.beta = beta; this.dCutoff = dCutoff;
    this.x = null; this.dx = 0;
  }
  reset(v = null) { this.x = v; this.dx = 0; }
  filter(v, dt) {
    if (this.x === null || !Number.isFinite(this.x)) { this.x = v; this.dx = 0; return v; }
    const d = (v - this.x) / Math.max(dt, 1e-4);
    this.dx += (d - this.dx) * alpha(this.dCutoff, dt);
    const cutoff = this.minCutoff + this.beta * Math.abs(this.dx);
    this.x += (v - this.x) * alpha(cutoff, dt);
    return this.x;
  }
}

/** Smooths a list of {x, y, z, visibility?} landmarks, one filter per coordinate. */
export class LandmarkSmoother {
  constructor(minCutoff = 1.2, beta = 8) {
    this.minCutoff = minCutoff; this.beta = beta;
    this.f = [];
    this.lastT = 0;
  }
  reset() { this.f = []; this.lastT = 0; }
  /** t: measurement time in ms. Returns new smoothed landmarks (or null). */
  apply(list, t, minCutoff = this.minCutoff, beta = this.beta) {
    if (!list) { this.reset(); return null; }
    const dt = this.lastT ? Math.min(0.2, Math.max(0.001, (t - this.lastT) / 1000)) : 1 / 30;
    if (this.lastT && t - this.lastT > 400) this.f = [];   // a gap: start fresh instead of sliding
    this.lastT = t;
    const out = new Array(list.length);
    for (let i = 0; i < list.length; i++) {
      const p = list[i];
      let f = this.f[i];
      if (!f) f = this.f[i] = [new OneEuro(), new OneEuro(), new OneEuro()];
      for (const k of f) { k.minCutoff = minCutoff; k.beta = beta; }
      out[i] = { x: f[0].filter(p.x, dt), y: f[1].filter(p.y, dt), z: f[2].filter(p.z, dt), visibility: p.visibility };
    }
    return out;
  }
}

/** Schmitt trigger: switches on above `on`, off below `off` (no flicker at the edge). */
export class Hysteresis {
  constructor() { this.state = false; }
  update(v, on, off) {
    if (this.state && v < off) this.state = false;
    else if (!this.state && v > on) this.state = true;
    return this.state;
  }
}
