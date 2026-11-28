import { Hono } from "hono";
import { cors } from "hono/cors";

type Bindings = {
  /** LTA DataMall AccountKey — set with `wrangler secret put LTA_KEY`. */
  LTA_KEY?: string;
  ALLOWED_ORIGINS?: string;
};

export type Bus = {
  service: string;
  lat: number;
  lng: number;
  /** SD single deck, DD double deck, BD bendy. */
  type?: string;
  /** SEA seats available, SDA standing available, LSD limited standing. */
  load?: string;
  /** SBST, SMRT, TTS, GAS. */
  operator?: string;
};

type NextBus = {
  Latitude?: string;
  Longitude?: string;
  Type?: string;
  Load?: string;
};
type ServiceArrival = {
  ServiceNo: string;
  Operator?: string;
  NextBus?: NextBus;
  NextBus2?: NextBus;
  NextBus3?: NextBus;
};
type BusArrivalResponse = { BusStopCode?: string; Services?: ServiceArrival[] };

const LTA_URL =
  "https://datamall2.mytransport.sg/ltaodataservice/v3/BusArrival";
const CACHE_SECONDS = 20;
const MAX_STOPS = 30;
const STOP_RE = /^\d{5}$/;
// Loose Singapore bounding box to drop zero/garbage coordinates.
const SG = { minLat: 1.15, maxLat: 1.48, minLng: 103.6, maxLng: 104.1 };

const BUILT_IN_ORIGINS = [
  "https://harryakbar.dev",
  "https://www.harryakbar.dev",
];
const LOCALHOST_RE = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;

const app = new Hono<{ Bindings: Bindings }>();

app.use(
  "/api/*",
  cors({
    origin: (origin, c) => {
      const extra = (c.env.ALLOWED_ORIGINS ?? "")
        .split(",")
        .map((s: string) => s.trim())
        .filter(Boolean);
      if (
        BUILT_IN_ORIGINS.includes(origin) ||
        extra.includes(origin) ||
        LOCALHOST_RE.test(origin)
      ) {
        return origin;
      }
      return null;
    },
    allowMethods: ["GET", "OPTIONS"],
    maxAge: 86400,
  }),
);

app.get("/", (c) => c.text("sg-transit-api: GET /api/buses?stop=CODE1,CODE2"));

app.get("/api/buses", async (c) => {
  const stops = [
    ...new Set(
      (c.req.query("stop") ?? "")
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean),
    ),
  ].sort();
  if (
    !stops.length ||
    stops.length > MAX_STOPS ||
    !stops.every((s) => STOP_RE.test(s))
  ) {
    return c.json(
      {
        error: `stop must be 1–${MAX_STOPS} comma-separated 5-digit bus stop codes`,
      },
      400,
    );
  }
  const key = c.env.LTA_KEY;
  if (!key) return c.json({ error: "LTA_KEY is not configured" }, 503);

  // Normalised cache key: same stop set → same entry, whatever the order.
  const cacheKey = new Request(
    `https://cache.sg-transit-api/buses?stop=${stops.join(",")}`,
  );
  const cache = caches.default;
  const hit = await cache.match(cacheKey);
  if (hit) {
    // Copy so CORS middleware can set headers on a mutable response.
    const res = new Response(hit.body, hit);
    res.headers.set("X-Cache", "HIT");
    return res;
  }

  const results = await Promise.allSettled(
    stops.map((stop) => fetchStop(stop, key)),
  );
  const ok = results.filter(
    (r): r is PromiseFulfilledResult<Bus[]> => r.status === "fulfilled",
  );
  if (!ok.length) return c.json({ error: "LTA DataMall request failed" }, 502);

  // The same bus shows up at several stops; keep one per service + position.
  const seen = new Set<string>();
  const buses: Bus[] = [];
  for (const r of ok) {
    for (const b of r.value) {
      const id = `${b.service}|${b.lat.toFixed(5)}|${b.lng.toFixed(5)}`;
      if (seen.has(id)) continue;
      seen.add(id);
      buses.push(b);
    }
  }

  const res = new Response(JSON.stringify(buses), {
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": `public, max-age=${CACHE_SECONDS}`,
      Vary: "Origin",
    },
  });
  c.executionCtx.waitUntil(cache.put(cacheKey, res.clone()));
  res.headers.set("X-Cache", "MISS");
  return res;
});

async function fetchStop(stop: string, key: string): Promise<Bus[]> {
  const res = await fetch(`${LTA_URL}?BusStopCode=${stop}`, {
    headers: { AccountKey: key, accept: "application/json" },
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(`LTA ${res.status} for stop ${stop}`);
  const data = (await res.json()) as BusArrivalResponse;
  const out: Bus[] = [];
  for (const svc of data.Services ?? []) {
    for (const nb of [svc.NextBus, svc.NextBus2, svc.NextBus3]) {
      const lat = Number(nb?.Latitude);
      const lng = Number(nb?.Longitude);
      if (
        Number.isFinite(lat) &&
        Number.isFinite(lng) &&
        lat > SG.minLat &&
        lat < SG.maxLat &&
        lng > SG.minLng &&
        lng < SG.maxLng
      ) {
        out.push({
          service: svc.ServiceNo,
          lat,
          lng,
          type: nb?.Type || undefined,
          load: nb?.Load || undefined,
          operator: svc.Operator || undefined,
        });
      }
    }
  }
  return out;
}

export default app;
