/// <reference types="@webgpu/types" />
import { INV_METERS, STRIDE } from "./geo";

export async function detectWebGPU(): Promise<GPUAdapter | null> {
  if (
    typeof navigator === "undefined" ||
    !("gpu" in navigator) ||
    !navigator.gpu
  )
    return null;
  try {
    return await navigator.gpu.requestAdapter();
  } catch {
    return null;
  }
}

// Particle: pos (m), dir (unit axis), anchor (m), metres left on this leg, speed (m/s).
const WGSL = /* wgsl */ `
struct P { pos: vec2f, dir: vec2f, anchor: vec2f, left: f32, speed: f32 };
struct U { dt: f32, seed: u32, radius: f32, inv_m: f32 };

@group(0) @binding(0) var<storage, read_write> ps: array<P>;
@group(0) @binding(1) var<storage, read_write> outv: array<f32>;
@group(0) @binding(2) var<uniform> u: U;

fn pcg(v: u32) -> u32 {
  let s = v * 747796405u + 2891336453u;
  let w = ((s >> ((s >> 28u) + 4u)) ^ s) * 277803737u;
  return (w >> 22u) ^ w;
}

const PALETTE = array<vec3f, 4>(
  vec3f(0.98, 0.84, 0.21), // yellow cab
  vec3f(0.16, 0.53, 0.90), // blue cab
  vec3f(0.93, 0.93, 0.93), // white car
  vec3f(0.37, 0.76, 0.27)  // bus green
);

@compute @workgroup_size(256)
fn main(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  if (i >= arrayLength(&ps)) { return; }
  var p = ps[i];
  var move = p.speed * u.dt;
  for (var k = 0u; k < 4u; k++) {
    if (move <= 0.0) { break; }
    let m = min(move, p.left);
    p.pos += p.dir * m;
    p.left -= m;
    move -= m;
    if (p.left > 0.0) { break; }
    let h = pcg(i ^ (u.seed * 9781u + k * 6271u));
    let home = p.anchor - p.pos;
    if (dot(home, home) > u.radius * u.radius) {
      if (abs(home.x) > abs(home.y)) { p.dir = vec2f(sign(home.x), 0.0); }
      else { p.dir = vec2f(0.0, sign(home.y)); }
    } else {
      let r = h % 10u;
      if (r < 3u) { p.dir = vec2f(-p.dir.y, p.dir.x); }
      else if (r < 6u) { p.dir = vec2f(p.dir.y, -p.dir.x); }
    }
    p.left = 100.0 + f32((h >> 8u) % 420u);
  }
  ps[i] = p;
  let o = i * 6u;
  let c = PALETTE[i % 4u];
  outv[o] = p.pos.x * u.inv_m;
  outv[o + 1u] = p.pos.y * u.inv_m;
  outv[o + 2u] = c.x;
  outv[o + 3u] = c.y;
  outv[o + 4u] = c.z;
  outv[o + 5u] = 4.0;
}`;

/**
 * 50k+ vehicles stepped by a WebGPU compute shader. The shader writes straight
 * into the same interleaved [dx, dy, r, g, b, size] layout the WebGL layer
 * draws, so the result is read back (async, double-buffered) and appended to
 * the single WebGL draw call.
 */
export class GpuSwarm {
  readonly count: number;
  /** Latest finished frame, ready to upload. */
  readonly latest: Float32Array;
  ready = false;

  private device: GPUDevice;
  private pipeline: GPUComputePipeline;
  private bind: GPUBindGroup;
  private uniforms: GPUBuffer;
  private out: GPUBuffer;
  private staging: GPUBuffer[];
  private busy = [false, false];
  private flip = 0;
  private pendingDt = 0;
  private seed = 1;
  private destroyed = false;

  private constructor(
    device: GPUDevice,
    anchors: Array<{ x: number; y: number }>,
    count: number,
  ) {
    this.device = device;
    this.count = count;
    this.latest = new Float32Array(count * STRIDE);

    const init = new Float32Array(count * 8);
    for (let i = 0; i < count; i++) {
      const a = anchors[(Math.random() * anchors.length) | 0] ?? { x: 0, y: 0 };
      const o = i * 8;
      init[o] = a.x + (Math.random() - 0.5) * 3000;
      init[o + 1] = a.y + (Math.random() - 0.5) * 3000;
      const d = (Math.random() * 4) | 0;
      init[o + 2] = d === 0 ? 1 : d === 1 ? -1 : 0;
      init[o + 3] = d === 2 ? 1 : d === 3 ? -1 : 0;
      init[o + 4] = a.x;
      init[o + 5] = a.y;
      init[o + 6] = Math.random() * 400;
      init[o + 7] = 7 + Math.random() * 9;
    }
    const particles = device.createBuffer({
      size: init.byteLength,
      usage: GPUBufferUsage.STORAGE,
      mappedAtCreation: true,
    });
    new Float32Array(particles.getMappedRange()).set(init);
    particles.unmap();

    const outBytes = count * STRIDE * 4;
    this.out = device.createBuffer({
      size: outBytes,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC,
    });
    this.staging = [0, 1].map(() =>
      device.createBuffer({
        size: outBytes,
        usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
      }),
    );
    this.uniforms = device.createBuffer({
      size: 16,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });

    this.pipeline = device.createComputePipeline({
      layout: "auto",
      compute: {
        module: device.createShaderModule({ code: WGSL }),
        entryPoint: "main",
      },
    });
    this.bind = device.createBindGroup({
      layout: this.pipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: particles } },
        { binding: 1, resource: { buffer: this.out } },
        { binding: 2, resource: { buffer: this.uniforms } },
      ],
    });
  }

  static async create(
    adapter: GPUAdapter,
    anchors: Array<{ x: number; y: number }>,
    count = 50_000,
  ): Promise<GpuSwarm> {
    const device = await adapter.requestDevice();
    return new GpuSwarm(device, anchors, count);
  }

  /** Queue a compute step for dt simulated seconds; never blocks the frame. */
  step(dt: number) {
    if (this.destroyed) return;
    this.pendingDt += dt;
    const slot = this.flip;
    if (this.busy[slot]) return; // GPU still busy; fold dt into the next dispatch
    this.flip ^= 1;

    const u = new ArrayBuffer(16);
    new Float32Array(u, 0, 1)[0] = this.pendingDt;
    new Uint32Array(u, 4, 1)[0] = this.seed++;
    new Float32Array(u, 8, 2).set([3000, INV_METERS]);
    this.device.queue.writeBuffer(this.uniforms, 0, u);
    this.pendingDt = 0;

    const enc = this.device.createCommandEncoder();
    const pass = enc.beginComputePass();
    pass.setPipeline(this.pipeline);
    pass.setBindGroup(0, this.bind);
    pass.dispatchWorkgroups(Math.ceil(this.count / 256));
    pass.end();
    const staging = this.staging[slot];
    enc.copyBufferToBuffer(this.out, 0, staging, 0, staging.size);
    this.device.queue.submit([enc.finish()]);

    this.busy[slot] = true;
    staging
      .mapAsync(GPUMapMode.READ)
      .then(() => {
        if (this.destroyed) return;
        this.latest.set(new Float32Array(staging.getMappedRange()));
        staging.unmap();
        this.ready = true;
      })
      .catch(() => undefined)
      .finally(() => {
        this.busy[slot] = false;
      });
  }

  destroy() {
    this.destroyed = true;
    this.device.destroy();
  }
}
