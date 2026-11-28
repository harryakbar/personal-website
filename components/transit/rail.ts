import { hexToRgb, lngLatToLocal, RGB, VehicleBuffer } from "./geo";

/** Official LTA line colours. */
export const LINE_COLORS = {
  NS: "#D42E12",
  EW: "#009645",
  NE: "#9900AA",
  CC: "#FA9E0D",
  DT: "#005EC4",
  TE: "#9D5B25",
  LRT: "#748477",
} as const;

export type LineCode = keyof typeof LINE_COLORS;

const NAME_TO_CODE: Array<[RegExp, LineCode]> = [
  [/north south/i, "NS"],
  [/east west/i, "EW"],
  [/north east/i, "NE"],
  [/circle/i, "CC"],
  [/downtown/i, "DT"],
  [/thomson/i, "TE"],
  [/lrt/i, "LRT"],
];

/** Station-code prefixes served by each line name (used to place stops). */
const STATION_PREFIXES: Array<[RegExp, string[]]> = [
  [/north south/i, ["NS"]],
  [/east west/i, ["EW", "CG"]],
  [/north east/i, ["NE"]],
  [/circle/i, ["CC", "CE"]],
  [/downtown/i, ["DT"]],
  [/thomson/i, ["TE"]],
  [/bukit panjang/i, ["BP"]],
  [/sengkang/i, ["SE", "SW", "STC"]],
  [/punggol/i, ["PE", "PW", "PTC"]],
];

export function lineCodeFor(name: string): LineCode | null {
  for (const [re, code] of NAME_TO_CODE) if (re.test(name)) return code;
  return null;
}

type Position = number[];
type Geometry =
  | { type: "LineString"; coordinates: Position[] }
  | { type: "MultiLineString"; coordinates: Position[][] }
  | { type: "Point"; coordinates: Position }
  | { type: string; coordinates: unknown };

type Feature = {
  type: "Feature";
  geometry: Geometry;
  properties: Record<string, unknown> | null;
};

export type RailGeoJSON = { type: "FeatureCollection"; features: Feature[] };

export type Station = { name: string; codes: string[]; x: number; y: number };

/** One drivable track: a polyline in local metres plus stops along it. */
type Track = {
  code: LineCode;
  name: string;
  color: RGB;
  xs: Float64Array;
  ys: Float64Array;
  cum: Float64Array;
  length: number;
  loop: boolean;
  stops: number[];
};

/** A leg of the timetable: dwell at a stop or run between two stops. */
type Leg = { t0: number; dur: number; s0: number; s1: number };

type Service = {
  track: Track;
  legs: Leg[];
  period: number;
  trains: number;
  /** +1 forward along the polyline, -1 reverse (for loops). */
  sense: 1 | -1;
};

// Motion model (seconds, metres). Roughly Singapore MRT: 80 km/h cruise,
// ~1 m/s² accel/brake, 30 s dwell, a couple of minutes to turn around.
const CRUISE = { MRT: 22, LRT: 14 };
const ACCEL = 1.0;
const DWELL = 30;
const TURNAROUND = 120;
// Headways (seconds between trains in one direction).
const HEADWAY = { MRT: 210, LRT: 360 };
const TRACK_OFFSET = 18; // metres left/right of centreline per direction

export type RailData = {
  /** GeoJSON with only the track lines, each carrying a `color` property. */
  lines: { type: "FeatureCollection"; features: Feature[] };
  stations: Station[];
  tracks: Track[];
};

export function parseRail(geo: RailGeoJSON): RailData {
  const stations: Station[] = [];
  const lineFeatures: Feature[] = [];
  const tracks: Track[] = [];

  for (const f of geo.features) {
    const p = f.properties ?? {};
    if (
      f.geometry.type === "Point" &&
      p.stop_type === "station" &&
      typeof p.station_codes === "string"
    ) {
      const [lng, lat] = f.geometry.coordinates as Position;
      const [x, y] = lngLatToLocal(lng, lat);
      stations.push({
        name: String(p.name ?? ""),
        codes: p.station_codes.split("-"),
        x,
        y,
      });
    }
  }

  for (const f of geo.features) {
    const g = f.geometry;
    if (g.type !== "LineString" && g.type !== "MultiLineString") continue;
    const name = String(f.properties?.name ?? "");
    const code = lineCodeFor(name);
    if (!code) continue;
    const hex = LINE_COLORS[code];
    lineFeatures.push({
      ...f,
      properties: { ...f.properties, color: hex, code },
    });

    const parts =
      g.type === "LineString"
        ? [g.coordinates as Position[]]
        : (g.coordinates as Position[][]);
    const prefixes = STATION_PREFIXES.find(([re]) => re.test(name))?.[1] ?? [
      code,
    ];
    const lineStations = stations.filter((s) =>
      s.codes.some((c) => prefixes.some((pre) => c.startsWith(pre))),
    );
    for (const part of parts) {
      const t = buildTrack(part, code, name, hexToRgb(hex), lineStations);
      if (t) tracks.push(t);
    }
  }

  return {
    lines: { type: "FeatureCollection", features: lineFeatures },
    stations,
    tracks,
  };
}

function buildTrack(
  coords: Position[],
  code: LineCode,
  name: string,
  color: RGB,
  stations: Station[],
): Track | null {
  if (coords.length < 2) return null;
  const n = coords.length;
  const xs = new Float64Array(n);
  const ys = new Float64Array(n);
  const cum = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const [x, y] = lngLatToLocal(coords[i][0], coords[i][1]);
    xs[i] = x;
    ys[i] = y;
    if (i > 0) cum[i] = cum[i - 1] + Math.hypot(x - xs[i - 1], y - ys[i - 1]);
  }
  const length = cum[n - 1];
  if (length < 200) return null;
  const loop = Math.hypot(xs[0] - xs[n - 1], ys[0] - ys[n - 1]) < 60;

  // Project stations onto the polyline; keep the ones that sit on it.
  const stops: number[] = [];
  for (const st of stations) {
    let best = Infinity;
    let bestS = 0;
    for (let i = 1; i < n; i++) {
      const ax = xs[i - 1];
      const ay = ys[i - 1];
      const dx = xs[i] - ax;
      const dy = ys[i] - ay;
      const len2 = dx * dx + dy * dy || 1;
      const u = Math.max(
        0,
        Math.min(1, ((st.x - ax) * dx + (st.y - ay) * dy) / len2),
      );
      const d = Math.hypot(ax + u * dx - st.x, ay + u * dy - st.y);
      if (d < best) {
        best = d;
        bestS = cum[i - 1] + u * (cum[i] - cum[i - 1]);
      }
    }
    if (best < 150) stops.push(bestS);
  }
  stops.sort((a, b) => a - b);
  const merged: number[] = [];
  for (const s of stops) {
    if (!merged.length || s - merged[merged.length - 1] > 150) merged.push(s);
  }
  if (!loop) {
    // Terminals always stop.
    if (!merged.length || merged[0] > 150) merged.unshift(0);
    if (length - merged[merged.length - 1] > 150) merged.push(length);
  }

  return { code, name, color, xs, ys, cum, length, loop, stops: merged };
}

/** Time to run distance d from standstill to standstill (trapezoid profile). */
function runTime(d: number, v: number): number {
  const dAccel = (v * v) / ACCEL; // accel + brake distance
  return d >= dAccel ? d / v + v / ACCEL : 2 * Math.sqrt(d / ACCEL);
}

/** Distance covered after time t within a run of length d. */
function runDistance(t: number, d: number, v: number): number {
  const total = runTime(d, v);
  if (d >= (v * v) / ACCEL) {
    const ta = v / ACCEL;
    if (t < ta) return 0.5 * ACCEL * t * t;
    if (t > total - ta) {
      const r = total - t;
      return d - 0.5 * ACCEL * r * r;
    }
    return 0.5 * ACCEL * ta * ta + v * (t - ta);
  }
  const half = total / 2;
  if (t < half) return 0.5 * ACCEL * t * t;
  const r = total - t;
  return d - 0.5 * ACCEL * r * r;
}

function buildService(track: Track, sense: 1 | -1, share: number): Service {
  const isLrt = track.code === "LRT";
  const v = isLrt ? CRUISE.LRT : CRUISE.MRT;
  const legs: Leg[] = [];
  let t = 0;
  const pushRun = (s0: number, s1: number) => {
    const d = Math.abs(s1 - s0);
    if (d < 1) return;
    const dur = runTime(d, v);
    legs.push({ t0: t, dur, s0, s1 });
    t += dur;
  };
  const pushDwell = (s: number, dur: number) => {
    legs.push({ t0: t, dur, s0: s, s1: s });
    t += dur;
  };

  const stops = track.stops;
  if (track.loop) {
    const seq = sense === 1 ? stops : [...stops].reverse();
    const L = track.length;
    if (seq.length < 2) {
      pushRun(0, L);
    } else {
      for (let i = 0; i < seq.length; i++) {
        pushDwell(seq[i], DWELL);
        const from = seq[i];
        let to = seq[(i + 1) % seq.length];
        // Unwrap so s keeps increasing (or decreasing) across the seam.
        if (sense === 1 && to <= from) to += L;
        if (sense === -1 && to >= from) to -= L;
        pushRun(from, to);
      }
    }
  } else {
    for (let i = 0; i < stops.length - 1; i++) {
      pushDwell(stops[i], i === 0 ? TURNAROUND : DWELL);
      pushRun(stops[i], stops[i + 1]);
    }
    for (let i = stops.length - 1; i > 0; i--) {
      pushDwell(stops[i], i === stops.length - 1 ? TURNAROUND : DWELL);
      pushRun(stops[i], stops[i - 1]);
    }
  }

  const headway = isLrt ? HEADWAY.LRT : HEADWAY.MRT;
  // Out-and-back services cover both directions with one fleet; loops split
  // the fleet between the two senses.
  const trains = Math.max(1, Math.round((t / headway) * share));
  return { track, legs, period: t, trains, sense };
}

export class TrainSim {
  private services: Service[];

  constructor(tracks: Track[]) {
    this.services = [];
    for (const tr of tracks) {
      if (tr.loop) {
        this.services.push(buildService(tr, 1, 1), buildService(tr, -1, 1));
      } else {
        this.services.push(buildService(tr, 1, 1));
      }
    }
  }

  get count(): number {
    return this.services.reduce((n, s) => n + s.trains, 0);
  }

  /** Line name and code for the i-th train, in write() order. */
  describe(i: number): { name: string; code: LineCode; color: RGB } | null {
    let k = i;
    for (const svc of this.services) {
      if (k < svc.trains) {
        const { name, code, color } = svc.track;
        return { name, code, color };
      }
      k -= svc.trains;
    }
    return null;
  }

  /** Write every train's position at simulation time t (seconds). */
  write(buf: VehicleBuffer, t: number, size: number) {
    for (const svc of this.services) {
      const { track, legs, period, trains } = svc;
      const v = track.code === "LRT" ? CRUISE.LRT : CRUISE.MRT;
      const color = lighten(track.color);
      for (let k = 0; k < trains; k++) {
        const tau = (((t + (k * period) / trains) % period) + period) % period;
        const leg = findLeg(legs, tau);
        const dt = tau - leg.t0;
        const d = Math.abs(leg.s1 - leg.s0);
        const dir = Math.sign(leg.s1 - leg.s0) || (svc.sense as number);
        const s = leg.s0 + dir * (d > 0 ? runDistance(dt, d, v) : 0);
        const [x, y, nx, ny] = pointAt(track, s);
        // Offset to the left of travel so each direction has its own track.
        const off = TRACK_OFFSET * (dir >= 0 ? 1 : -1);
        buf.push(x + nx * off, y + ny * off, color, size);
      }
    }
  }
}

const lightCache = new WeakMap<RGB, RGB>();
function lighten(c: RGB): RGB {
  let out = lightCache.get(c);
  if (!out) {
    out = [c[0] * 0.75 + 0.25, c[1] * 0.75 + 0.25, c[2] * 0.75 + 0.25];
    lightCache.set(c, out);
  }
  return out;
}

function findLeg(legs: Leg[], tau: number): Leg {
  let lo = 0;
  let hi = legs.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (legs[mid].t0 <= tau) lo = mid;
    else hi = mid - 1;
  }
  return legs[lo];
}

/** Point at arc length s plus the left-hand unit normal. */
function pointAt(track: Track, sRaw: number): [number, number, number, number] {
  const { cum, xs, ys, length } = track;
  let s = sRaw;
  if (track.loop) s = ((s % length) + length) % length;
  else s = Math.max(0, Math.min(length, s));
  let lo = 0;
  let hi = cum.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (cum[mid] <= s) lo = mid;
    else hi = mid;
  }
  const seg = cum[hi] - cum[lo] || 1;
  const u = (s - cum[lo]) / seg;
  const dx = xs[hi] - xs[lo];
  const dy = ys[hi] - ys[lo];
  const len = Math.hypot(dx, dy) || 1;
  // y points south, so (dy, -dx) is the left-hand normal of travel.
  return [xs[lo] + u * dx, ys[lo] + u * dy, dy / len, -dx / len];
}
