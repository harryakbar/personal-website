import { readFileSync } from "fs";
import { join } from "path";

import { DemoBuses } from "../components/transit/buses-demo";
import {
  fetchLiveBuses,
  LiveBuses,
  POLL_MS,
} from "../components/transit/buses-live";
import { TransitEngine } from "../components/transit/engine";
import {
  INV_METERS,
  lngLatToLocal,
  STRIDE,
  VehicleBuffer,
} from "../components/transit/geo";
import {
  lineCodeFor,
  parseRail,
  RailGeoJSON,
  TrainSim,
} from "../components/transit/rail";

const geo = JSON.parse(
  readFileSync(join(__dirname, "../public/data/sg-rail.geojson"), "utf8"),
) as RailGeoJSON;

describe("transit simulation", () => {
  const rail = parseRail(geo);

  it("maps line names to official codes", () => {
    expect(lineCodeFor("North South Line")).toBe("NS");
    expect(lineCodeFor("Thomson-East Coast Line")).toBe("TE");
    expect(lineCodeFor("Sengkang LRT (East Loop)")).toBe("LRT");
  });

  it("parses every line with official colours and stations", () => {
    expect(rail.lines.features).toHaveLength(11);
    for (const f of rail.lines.features) {
      expect(f.properties?.color).toMatch(/^#[0-9A-F]{6}$/);
    }
    expect(rail.stations.length).toBeGreaterThan(150);
    expect(rail.tracks.every((t) => t.stops.length >= 2)).toBe(true);
  });

  it("places trains on the island at a realistic fleet size", () => {
    const sim = new TrainSim(rail.tracks);
    expect(sim.count).toBeGreaterThan(100);
    expect(sim.count).toBeLessThan(400);
    const buf = new VehicleBuffer();
    buf.reserve(sim.count);
    sim.write(buf, 12345, 11);
    expect(buf.count).toBe(sim.count);
    for (let i = 0; i < buf.count; i++) {
      // Everything within ~30 km of the start centre.
      expect(Math.abs(buf.data[i * STRIDE]) / INV_METERS).toBeLessThan(30_000);
      expect(Math.abs(buf.data[i * STRIDE + 1]) / INV_METERS).toBeLessThan(
        30_000,
      );
    }
  });

  it("resizes demo buses and keeps them moving", () => {
    const demo = new DemoBuses(rail.stations);
    demo.setCount(10_000);
    expect(demo.count).toBe(10_000);
    const a = new VehicleBuffer();
    a.reserve(demo.count);
    demo.write(a, 7);
    const before = a.data.slice(0, 2);
    demo.step(10);
    const b = new VehicleBuffer();
    b.reserve(demo.count);
    demo.write(b, 7);
    expect(Array.from(b.data.slice(0, 2))).not.toEqual(Array.from(before));
    demo.setCount(0);
    expect(demo.count).toBe(0);
  });

  it("interpolates live buses from old to new positions", () => {
    const live = new LiveBuses();
    live.update([{ service: "10", lat: 1.3, lng: 103.8 }], 0);
    live.update([{ service: "10", lat: 1.301, lng: 103.8 }], 1000);
    const [, y0] = lngLatToLocal(103.8, 1.3);
    const [, y1] = lngLatToLocal(103.8, 1.301);
    const mid = new VehicleBuffer();
    live.write(mid, 1000 + POLL_MS / 2, 7);
    expect(mid.data[1] / INV_METERS).toBeCloseTo((y0 + y1) / 2, 0);
    const end = new VehicleBuffer();
    live.write(end, 1000 + POLL_MS, 7);
    expect(end.data[1] / INV_METERS).toBeCloseTo(y1, 0);
  });
});

describe("vehicle picking and info", () => {
  const rail = parseRail(geo);

  it("keeps a live bus id across polls and describes it", () => {
    const live = new LiveBuses();
    live.update(
      [
        {
          service: "190",
          lat: 1.3,
          lng: 103.83,
          type: "DD",
          load: "SDA",
          operator: "SBST",
        },
      ],
      0,
    );
    const id = live.get(0)?.id;
    live.update([{ service: "190", lat: 1.3005, lng: 103.8302 }], 1000);
    expect(live.get(0)?.id).toBe(id);
  });

  it("picks the nearest bus or train and follows the selection", () => {
    const engine = new TransitEngine();
    engine.setRail(rail);
    engine.busMode = "live";
    engine.live.update(
      [
        {
          service: "36",
          lat: 1.29,
          lng: 103.85,
          type: "DD",
          load: "SEA",
          operator: "SBST",
        },
      ],
      0,
    );
    engine.frame(1);
    const d = engine.buffer.data;
    const i = engine.busStart;
    const sel = engine.pick(d[i * STRIDE], d[i * STRIDE + 1], 1e-6);
    expect(sel).toEqual({ kind: "live", id: engine.live.get(0)?.id });
    const info = sel && engine.describe(sel);
    expect(info?.title).toBe("Bus 36");
    expect(info?.details).toEqual([
      "Double deck",
      "Seats available",
      "SBS Transit",
    ]);

    engine.selection = sel;
    engine.frame(2);
    expect(engine.selectionPosition()).not.toBeNull();
    // Highlighted: white and enlarged.
    expect(engine.buffer.data[i * STRIDE + 2]).toBe(1);

    // Trains are pickable too and named by line.
    const t = engine.busEnd;
    const tSel = engine.pick(d[t * STRIDE], d[t * STRIDE + 1], 1e-6);
    expect(tSel?.kind).toBe("train");
    expect(tSel && engine.describe(tSel)?.subtitle).toBe("Simulated train");

    // Nothing near an empty spot.
    expect(engine.pick(0.5, 0.5, 1e-6)).toBeNull();
  });
});

describe("fetchLiveBuses", () => {
  const realFetch = global.fetch;
  afterEach(() => {
    global.fetch = realFetch;
  });

  it("splits stops into batches of 30 and de-duplicates across them", async () => {
    const urls: string[] = [];
    global.fetch = jest.fn(async (url: string) => {
      urls.push(url);
      const unique = String(urls.length * 100);
      // Every batch reports the same bus once plus one of its own.
      return {
        ok: true,
        json: async () => [
          { service: "10", lat: 1.3, lng: 103.8 },
          { service: unique, lat: 1.31, lng: 103.81 },
        ],
      };
    }) as unknown as typeof fetch;
    const stops = Array.from({ length: 75 }, (_, i) => String(10000 + i));
    const buses = await fetchLiveBuses(
      "https://api.example/",
      undefined,
      stops,
    );
    expect(urls).toHaveLength(3);
    expect(urls[0]).toContain("https://api.example/api/buses?stop=10000,");
    expect(buses).toHaveLength(4); // 1 shared + 3 unique
  });

  it("succeeds if some batches fail, throws if all fail", async () => {
    let n = 0;
    global.fetch = jest.fn(async () =>
      n++ === 0
        ? { ok: false, status: 502, json: async () => ({}) }
        : {
            ok: true,
            json: async () => [{ service: "7", lat: 1.3, lng: 103.8 }],
          },
    ) as unknown as typeof fetch;
    const stops = Array.from({ length: 60 }, (_, i) => String(20000 + i));
    await expect(
      fetchLiveBuses("https://x", undefined, stops),
    ).resolves.toHaveLength(1);

    global.fetch = jest.fn(async () => ({
      ok: false,
      status: 503,
      json: async () => ({}),
    })) as unknown as typeof fetch;
    await expect(fetchLiveBuses("https://x", undefined, stops)).rejects.toThrow(
      "HTTP 503",
    );
  });
});
