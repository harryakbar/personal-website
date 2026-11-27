import { RGB, VehicleBuffer } from "./geo";

export const BUS_COLOR: RGB = [0.37, 0.76, 0.27]; // LTA "lush green"

const RADIUS = 1600; // metres a bus may wander from its home station
const MIN_LEG = 120;
const MAX_LEG = 520;

/**
 * Demo buses: each one wanders on an axis-aligned street grid around a home
 * rail station, turning at random "junctions" and heading home when it drifts
 * too far. Struct-of-arrays so 10k buses update in well under a millisecond.
 */
export class DemoBuses {
  private n = 0;
  private x = new Float64Array(0);
  private y = new Float64Array(0);
  private dx = new Float64Array(0);
  private dy = new Float64Array(0);
  private left = new Float64Array(0);
  private speed = new Float64Array(0);
  private ax = new Float64Array(0);
  private ay = new Float64Array(0);

  constructor(private anchors: Array<{ x: number; y: number }>) {}

  get count() {
    return this.n;
  }

  setCount(target: number) {
    const n = Math.max(0, Math.floor(target));
    if (n === this.n) return;
    const grow = (a: Float64Array) => {
      const b = new Float64Array(n);
      b.set(a.subarray(0, Math.min(a.length, n)));
      return b;
    };
    const old = this.n;
    this.x = grow(this.x);
    this.y = grow(this.y);
    this.dx = grow(this.dx);
    this.dy = grow(this.dy);
    this.left = grow(this.left);
    this.speed = grow(this.speed);
    this.ax = grow(this.ax);
    this.ay = grow(this.ay);
    this.n = n;
    for (let i = old; i < n; i++) this.spawn(i);
  }

  private spawn(i: number) {
    if (!this.anchors.length) return;
    const a = this.anchors[(Math.random() * this.anchors.length) | 0];
    this.ax[i] = a.x;
    this.ay[i] = a.y;
    this.x[i] = a.x + (Math.random() - 0.5) * RADIUS;
    this.y[i] = a.y + (Math.random() - 0.5) * RADIUS;
    const d = (Math.random() * 4) | 0;
    this.dx[i] = d === 0 ? 1 : d === 1 ? -1 : 0;
    this.dy[i] = d === 2 ? 1 : d === 3 ? -1 : 0;
    this.left[i] = MIN_LEG + Math.random() * (MAX_LEG - MIN_LEG);
    this.speed[i] = 6 + Math.random() * 6; // 22–43 km/h
  }

  /** Advance by dt simulated seconds. */
  step(dt: number) {
    const { x, y, dx, dy, left, speed, ax, ay } = this;
    for (let i = 0; i < this.n; i++) {
      let move = speed[i] * dt;
      // A bus may pass several junctions in one big (50x) step.
      for (let k = 0; k < 4 && move > 0; k++) {
        const m = Math.min(move, left[i]);
        x[i] += dx[i] * m;
        y[i] += dy[i] * m;
        left[i] -= m;
        move -= m;
        if (left[i] > 0) break;
        const hx = ax[i] - x[i];
        const hy = ay[i] - y[i];
        if (hx * hx + hy * hy > RADIUS * RADIUS) {
          // Head home along the dominant axis.
          if (Math.abs(hx) > Math.abs(hy)) {
            dx[i] = Math.sign(hx);
            dy[i] = 0;
          } else {
            dx[i] = 0;
            dy[i] = Math.sign(hy);
          }
        } else {
          const r = Math.random();
          const ox = dx[i];
          if (r < 0.3) {
            dx[i] = -dy[i];
            dy[i] = ox;
          } else if (r < 0.6) {
            dx[i] = dy[i];
            dy[i] = -ox;
          }
        }
        left[i] = MIN_LEG + Math.random() * (MAX_LEG - MIN_LEG);
      }
    }
  }

  write(buf: VehicleBuffer, size: number) {
    for (let i = 0; i < this.n; i++)
      buf.push(this.x[i], this.y[i], BUS_COLOR, size);
  }
}
