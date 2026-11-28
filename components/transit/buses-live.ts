import { BUS_COLOR } from "./buses-demo";
import { lngLatToLocal, VehicleBuffer } from "./geo";

/** Bus interchanges spread across the island (BusStopCode). */
export const LIVE_STOPS = [
  "75009", // Tampines Int
  "84009", // Bedok Int
  "77009", // Pasir Ris Int
  "46009", // Woodlands Int
  "59009", // Yishun Int
  "54009", // Ang Mo Kio Int
  "52009", // Toa Payoh Int
  "53009", // Bishan Int
  "64009", // Hougang Central Int
  "65009", // Sengkang Int
  "66009", // Serangoon Int
  "28009", // Jurong East Int
  "22009", // Boon Lay Int
  "17009", // Clementi Int
  "10009", // Bukit Merah Int
  "14009", // HarbourFront Int
  "43009", // Bukit Batok Int
  "44009", // Choa Chu Kang Int
  "45009", // Bukit Panjang Int
];

export const POLL_MS = 20_000;
const MATCH_RADIUS = 2000; // metres a bus may plausibly move between polls

export type LiveBus = { service: string; lat: number; lng: number };

type Tracked = {
  service: string;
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
    Number.isFinite(o.lng)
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
  private buses: Tracked[] = [];
  private t0 = 0;

  get count() {
    return this.buses.length;
  }

  update(next: LiveBus[], now: number) {
    const k = this.progress(now);
    const prevByService = new Map<
      string,
      Array<{ x: number; y: number; used: boolean }>
    >();
    for (const b of this.buses) {
      const list = prevByService.get(b.service) ?? [];
      list.push({
        x: b.fromX + (b.toX - b.fromX) * k,
        y: b.fromY + (b.toY - b.fromY) * k,
        used: false,
      });
      prevByService.set(b.service, list);
    }

    this.buses = next.map((b) => {
      const [toX, toY] = lngLatToLocal(b.lng, b.lat);
      let fromX = toX;
      let fromY = toY;
      let best = MATCH_RADIUS;
      let pick: { x: number; y: number; used: boolean } | null = null;
      for (const p of prevByService.get(b.service) ?? []) {
        if (p.used) continue;
        const d = Math.hypot(p.x - toX, p.y - toY);
        if (d < best) {
          best = d;
          pick = p;
        }
      }
      if (pick) {
        pick.used = true;
        fromX = pick.x;
        fromY = pick.y;
      }
      return { service: b.service, fromX, fromY, toX, toY };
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
