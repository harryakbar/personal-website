import { DemoBuses } from "./buses-demo";
import { LiveBuses } from "./buses-live";
import { STRIDE, VehicleBuffer } from "./geo";
import type { GpuSwarm } from "./gpu-swarm";
import { RailData, TrainSim } from "./rail";

export type BusMode = "demo" | "live";

export type Stats = {
  fps: number;
  trains: number;
  buses: number;
  swarm: number;
};

const TRAIN_SIZE = 11;
const BUS_SIZE = 7;

/**
 * Owns every simulation and packs them into one VehicleBuffer per frame.
 * The custom layer calls frame() from inside MapLibre's render loop.
 */
export class TransitEngine {
  readonly buffer = new VehicleBuffer();
  readonly live = new LiveBuses();
  trains: TrainSim | null = null;
  demo: DemoBuses | null = null;
  swarm: GpuSwarm | null = null;
  anchors: Array<{ x: number; y: number }> = [];

  speed = 10;
  busMode: BusMode = "demo";
  demoCount = 1500;
  running = true;
  onStats: ((s: Stats) => void) | null = null;

  // Start the clock mid-morning so the fleet is already spread out.
  private simTime = 9 * 3600;
  private lastNow = 0;
  private frames = 0;
  private statsT0 = 0;

  setRail(rail: RailData) {
    this.trains = new TrainSim(rail.tracks);
    this.anchors = rail.stations.map(({ x, y }) => ({ x, y }));
    this.demo = new DemoBuses(this.anchors);
    this.demo.setCount(this.demoCount);
  }

  setDemoCount(n: number) {
    this.demoCount = n;
    this.demo?.setCount(n);
  }

  frame(now: number): { data: Float32Array; count: number } {
    // Clamp dt so a resumed tab doesn't teleport everything.
    const dt = this.lastNow ? Math.min(0.1, (now - this.lastNow) / 1000) : 0;
    this.lastNow = now;
    const sdt = this.running ? dt * this.speed : 0;
    this.simTime += sdt;

    const buf = this.buffer;
    buf.count = 0;
    const busCount =
      this.busMode === "live" ? this.live.count : (this.demo?.count ?? 0);
    const swarmCount = this.swarm?.ready ? this.swarm.count : 0;
    buf.reserve((this.trains?.count ?? 0) + busCount + swarmCount);

    // Buses first so trains are drawn on top of them.
    if (this.busMode === "live") {
      this.live.write(buf, now, BUS_SIZE);
    } else if (this.demo) {
      if (sdt > 0) this.demo.step(sdt);
      this.demo.write(buf, BUS_SIZE);
    }
    if (this.swarm) {
      if (sdt > 0) this.swarm.step(sdt);
      if (this.swarm.ready) {
        // Swarm goes underneath: shift CPU vehicles up and put GPU output first.
        const cpu = buf.count * STRIDE;
        buf.data.copyWithin(this.swarm.count * STRIDE, 0, cpu);
        buf.data.set(this.swarm.latest, 0);
        buf.count += this.swarm.count;
      }
    }
    this.trains?.write(buf, this.simTime, TRAIN_SIZE);

    this.frames++;
    if (!this.statsT0) this.statsT0 = now;
    if (now - this.statsT0 >= 500) {
      this.onStats?.({
        fps: Math.round((this.frames * 1000) / (now - this.statsT0)),
        trains: this.trains?.count ?? 0,
        buses: busCount,
        swarm: swarmCount,
      });
      this.frames = 0;
      this.statsT0 = now;
    }
    return { data: buf.data, count: buf.count };
  }

  /** Called when animation resumes so the FPS window restarts cleanly. */
  resetClock() {
    this.lastNow = 0;
    this.frames = 0;
    this.statsT0 = 0;
  }
}
