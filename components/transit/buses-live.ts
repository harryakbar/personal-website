import { BUS_COLOR } from "./buses-demo";
import { lngLatToLocal, VehicleBuffer } from "./geo";

/**
 * Busy mid-route bus stops spread across the island (BusStopCode).
 * Chosen by measuring live DataMall results: interchanges return few
 * positions because most buses there haven't departed (no GPS yet), while
 * these 30 stops together return ~700+ buses on ~150 services. 30 is the
 * Worker's per-request maximum.
 */
export const LIVE_STOPS = [
  "08138",
  "17171",
  "08057",
  "28211",
  "14141",
  "04121",
  "02049",
  "80011",
  "01121",
  "82011",
  "09022",
  "09059",
  "42011",
  "93011",
  "65191",
  "59011",
  "01139",
  "98011",
  "92049",
  "81111",
  "72011",
  "04111",
  "85091",
  "05013",
  "44251",
  "07371",
  "03218",
  "84031",
  "63039",
  "11109",
];

export const POLL_MS = 20_000;
const MATCH_RADIUS = 2000; // metres a bus may plausibly move between polls

export type LiveBus = {
  service: string;
  lat: number;
  lng: number;
  /** DataMall Type: SD single deck, DD double deck, BD bendy. */
  type?: string;
  /** DataMall Load: SEA seats, SDA standing, LSD limited standing. */
  load?: string;
  /** Operator code, e.g. SBST, SMRT, TTS, GAS. */
  operator?: string;
};

export type TrackedBus = {
  /** Stable across polls while the bus can be matched. */
  id: number;
  service: string;
  type?: string;
  load?: string;
  operator?: string;
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
};

function isLiveBus(v: unknown): v is LiveBus {
  if (!v || typeof v !== "object") return false;
  const o = v as Record<string, unknown>;
  return (
    typeof o.service === "string" &&
    typeof o.lat === "number" &&
    typeof o.lng === "number" &&
    Number.isFinite(o.lat) &&
    Number.isFinite(o.lng) &&
    ["type", "load", "operator"].every(
      (k) => o[k] === undefined || typeof o[k] === "string",
    )
  );
}

export async function fetchLiveBuses(
  apiBase: string,
  signal?: AbortSignal,
): Promise<LiveBus[]> {
  const url = `${apiBase.replace(/\/$/, "")}/api/buses?stop=${LIVE_STOPS.join(",")}`;
  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const json: unknown = await res.json();
  if (!Array.isArray(json)) throw new Error("Unexpected response");
  return json.filter(isLiveBus);
}

/**
 * Real buses from LTA DataMall. LTA gives no vehicle IDs, so each poll is
 * matched to the previous one per service by nearest neighbour, and every bus
 * glides from where it is drawn now to its new reported position over one
 * polling interval.
 */
export class LiveBuses {
  private buses: TrackedBus[] = [];
  private t0 = 0;
  private nextId = 1;

  get count() {
    return this.buses.length;
  }

  get(i: number): TrackedBus | undefined {
    return this.buses[i];
  }

  indexOf(id: number): number {
    return this.buses.findIndex((b) => b.id === id);
  }

  update(next: LiveBus[], now: number) {
    const k = this.progress(now);
    const prevByService = new Map<
      string,
      Array<{ x: number; y: number; used: boolean; id: number }>
    >();
    for (const b of this.buses) {
      const list = prevByService.get(b.service) ?? [];
      list.push({
        x: b.fromX + (b.toX - b.fromX) * k,
        y: b.fromY + (b.toY - b.fromY) * k,
        used: false,
        id: b.id,
      });
      prevByService.set(b.service, list);
    }

    this.buses = next.map((b) => {
      const [toX, toY] = lngLatToLocal(b.lng, b.lat);
      let fromX = toX;
      let fromY = toY;
      let best = MATCH_RADIUS;
      let pick: { x: number; y: number; used: boolean; id: number } | null =
        null;
      for (const p of prevByService.get(b.service) ?? []) {
        if (p.used) continue;
        const d = Math.hypot(p.x - toX, p.y - toY);
        if (d < best) {
          best = d;
          pick = p;
        }
      }
      let id = 0;
      if (pick) {
        pick.used = true;
        fromX = pick.x;
        fromY = pick.y;
        id = pick.id;
      }
      return {
        id: id || this.nextId++,
        service: b.service,
        type: b.type,
        load: b.load,
        operator: b.operator,
        fromX,
        fromY,
        toX,
        toY,
      };
    });
    this.t0 = now;
  }

  private progress(now: number) {
    return Math.min(1, Math.max(0, (now - this.t0) / POLL_MS));
  }

  write(buf: VehicleBuffer, now: number, size: number) {
    const k = this.progress(now);
    // Smoothstep so buses ease in/out instead of snapping velocity.
    const e = k * k * (3 - 2 * k);
    for (const b of this.buses) {
      buf.push(
        b.fromX + (b.toX - b.fromX) * e,
        b.fromY + (b.toY - b.fromY) * e,
        BUS_COLOR,
        size,
      );
    }
  }
}
