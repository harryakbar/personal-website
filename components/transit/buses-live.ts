import { BUS_COLOR } from "./buses-demo";
import { lngLatToLocal, VehicleBuffer } from "./geo";

/**
 * 150 bus stops spread across the island (BusStopCode), chosen greedily from a
 * live DataMall scan so each adds the most buses not already seen at the
 * others: together ~1,800 buses vs ~800 for the best 30. Polled as parallel
 * batches of 30 (the Worker's per-request maximum).
 */
// prettier-ignore
export const LIVE_STOPS = [
  "17171", "80051", "59051", "08138", "72019", "14141", "28211", "76051", "04121", "84011",
  "51011", "42051", "80039", "93011", "98011", "11059", "05039", "66039", "65191", "64011",
  "44251", "07211", "81111", "63211", "98019", "92049", "42059", "84219", "57119", "44051",
  "76031", "03218", "52059", "53051", "62059", "01311", "53019", "95019", "83119", "60119",
  "06051", "58211", "28019", "75051", "70011", "64059", "93051", "54181", "15219", "10059",
  "83111", "80219", "16031", "76119", "63011", "21211", "68111", "45111", "61019", "65031",
  "85091", "84059", "70119", "57051", "96019", "55039", "40019", "63039", "59019", "58059",
  "14119", "75319", "60051", "64119", "94051", "50211", "65311", "44119", "14031", "77219",
  "76219", "40219", "99031", "78111", "08111", "13119", "71059", "56059", "10051", "42119",
  "22521", "28031", "19039", "70039", "12031", "84039", "75059", "81119", "91051", "60059",
  "72039", "54019", "40111", "44219", "66051", "92059", "77051", "61011", "52189", "20219",
  "80111", "85051", "45019", "67051", "10011", "21219", "40211", "54311", "95011", "54011",
  "15051", "84211", "76311", "62111", "68119", "67059", "65019", "80011", "59111", "08019",
  "55059", "52031", "21011", "04019", "77019", "61119", "43011", "10111", "81219", "50011",
  "53219", "09111", "60219", "42311", "82119", "02151", "55011", "83319", "58011", "40039",
];

/** Stops per Worker request. */
export const STOPS_PER_REQUEST = 30;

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
  stops: string[] = LIVE_STOPS,
): Promise<LiveBus[]> {
  const base = apiBase.replace(/\/$/, "");
  const batches: string[][] = [];
  for (let i = 0; i < stops.length; i += STOPS_PER_REQUEST) {
    batches.push(stops.slice(i, i + STOPS_PER_REQUEST));
  }
  const results = await Promise.allSettled(
    batches.map(async (batch) => {
      const res = await fetch(`${base}/api/buses?stop=${batch.join(",")}`, {
        signal,
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json: unknown = await res.json();
      if (!Array.isArray(json)) throw new Error("Unexpected response");
      return json.filter(isLiveBus);
    }),
  );
  const ok = results.filter(
    (r): r is PromiseFulfilledResult<LiveBus[]> => r.status === "fulfilled",
  );
  if (!ok.length) {
    const first = results[0];
    throw first?.status === "rejected" ? first.reason : new Error("No data");
  }
  // The same bus is reported by several stops (and batches): keep one.
  const seen = new Set<string>();
  const out: LiveBus[] = [];
  for (const r of ok) {
    for (const b of r.value) {
      const key = `${b.service}|${b.lat.toFixed(5)}|${b.lng.toFixed(5)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(b);
    }
  }
  return out;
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
