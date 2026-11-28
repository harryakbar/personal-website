import { DemoBuses } from "./buses-demo";
import { LiveBuses } from "./buses-live";
import { STRIDE, VehicleBuffer } from "./geo";
import type { GpuSwarm } from "./gpu-swarm";
import { LINE_COLORS, RailData, TrainSim } from "./rail";

export type BusMode = "demo" | "live";

export type Stats = {
  fps: number;
  trains: number;
  buses: number;
  swarm: number;
};

const TRAIN_SIZE = 11;
const BUS_SIZE = 7;
const HIGHLIGHT_SCALE = 1.8;

/** A tapped vehicle. Live buses are tracked by id so they survive re-polls. */
export type Selection =
  | { kind: "live"; id: number }
  | { kind: "demo"; index: number }
  | { kind: "train"; index: number };

export type VehicleInfo = {
  title: string;
  subtitle: string;
  details: string[];
  color: string;
  live: boolean;
};

const BUS_TYPES: Record<string, string> = {
  SD: "Single deck",
  DD: "Double deck",
  BD: "Bendy bus",
};
const BUS_LOADS: Record<string, string> = {
  SEA: "Seats available",
  SDA: "Standing available",
  LSD: "Limited standing",
};
const OPERATORS: Record<string, string> = {
  SBST: "SBS Transit",
  SMRT: "SMRT Buses",
  TTS: "Tower Transit",
  GAS: "Go-Ahead Singapore",
};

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
  selection: Selection | null = null;

  /** Where each group landed in the buffer on the last frame. */
  busStart = 0;
  busEnd = 0;
  private trainStart = 0;
  private trainEnd = 0;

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
    this.busStart = swarmCount;
    this.busEnd = swarmCount + busCount;
    this.trainStart = buf.count;
    this.trains?.write(buf, this.simTime, TRAIN_SIZE);
    this.trainEnd = buf.count;

    const sel = this.selectionIndex();
    if (sel >= 0) {
      // Highlight the tapped vehicle: white and bigger.
      const o = sel * STRIDE;
      buf.data[o + 2] = 1;
      buf.data[o + 3] = 1;
      buf.data[o + 4] = 1;
      buf.data[o + 5] *= HIGHLIGHT_SCALE;
    }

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

  /** Buffer index of the selected vehicle on the last frame, or -1. */
  selectionIndex(): number {
    const sel = this.selection;
    if (!sel) return -1;
    if (sel.kind === "train") {
      const i = this.trainStart + sel.index;
      return i < this.trainEnd ? i : -1;
    }
    if (sel.kind === "live") {
      if (this.busMode !== "live") return -1;
      const k = this.live.indexOf(sel.id);
      return k < 0 ? -1 : this.busStart + k;
    }
    if (this.busMode !== "demo") return -1;
    const i = this.busStart + sel.index;
    return i < this.busEnd ? i : -1;
  }

  /** Mercator offset of the selected vehicle, or null if it's gone. */
  selectionPosition(): [number, number] | null {
    const i = this.selectionIndex();
    if (i < 0) return null;
    return [this.buffer.data[i * STRIDE], this.buffer.data[i * STRIDE + 1]];
  }

  /**
   * Nearest bus or train to a point (Mercator offset), within radius
   * (Mercator units). The GPU swarm is not pickable.
   */
  pick(x: number, y: number, radius: number): Selection | null {
    const d = this.buffer.data;
    let best = radius * radius;
    let hit = -1;
    const scan = (from: number, to: number) => {
      for (let i = from; i < to; i++) {
        const dx = d[i * STRIDE] - x;
        const dy = d[i * STRIDE + 1] - y;
        const dd = dx * dx + dy * dy;
        if (dd < best) {
          best = dd;
          hit = i;
        }
      }
    };
    scan(this.busStart, this.busEnd);
    scan(this.trainStart, this.trainEnd);
    if (hit < 0) return null;
    if (hit >= this.trainStart)
      return { kind: "train", index: hit - this.trainStart };
    const k = hit - this.busStart;
    if (this.busMode === "live") {
      const bus = this.live.get(k);
      return bus ? { kind: "live", id: bus.id } : null;
    }
    return { kind: "demo", index: k };
  }

  describe(sel: Selection): VehicleInfo | null {
    if (sel.kind === "train") {
      const t = this.trains?.describe(sel.index);
      if (!t) return null;
      return {
        title: t.code === "LRT" ? t.name : `${t.code} · ${t.name}`,
        subtitle: "Simulated train",
        details: ["LTA publishes no live train positions"],
        color: LINE_COLORS[t.code],
        live: false,
      };
    }
    if (sel.kind === "demo") {
      return {
        title: "Bus",
        subtitle: "Simulated bus",
        details: ["Switch to Live for real bus numbers"],
        color: "#5EC245",
        live: false,
      };
    }
    const k = this.live.indexOf(sel.id);
    const bus = k < 0 ? undefined : this.live.get(k);
    if (!bus) return null;
    const details = [
      bus.type && BUS_TYPES[bus.type],
      bus.load && BUS_LOADS[bus.load],
      bus.operator && (OPERATORS[bus.operator] ?? bus.operator),
    ].filter((v): v is string => Boolean(v));
    return {
      title: `Bus ${bus.service}`,
      subtitle: "Live · LTA DataMall",
      details,
      color: "#5EC245",
      live: true,
    };
  }

  /** Called when animation resumes so the FPS window restarts cleanly. */
  resetClock() {
    this.lastNow = 0;
    this.frames = 0;
    this.statsT0 = 0;
  }
}
