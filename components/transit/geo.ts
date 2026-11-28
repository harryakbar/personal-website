/**
 * Local planar coordinates for the simulation.
 *
 * Everything in the sims is measured in metres from ORIGIN (the start view's
 * centre), with x pointing east and y pointing south — the same orientation as
 * Web Mercator. The GPU buffer stores Mercator *offsets* from the same origin,
 * so float32 keeps sub-pixel precision even at street-level zoom.
 */

export const START_CENTER: [number, number] = [103.82, 1.352];
export const START_ZOOM = 10.6;

export function mercatorX(lng: number): number {
  return (180 + lng) / 360;
}

export function mercatorY(lat: number): number {
  const rad = (lat * Math.PI) / 180;
  return (
    (180 - (180 / Math.PI) * Math.log(Math.tan(Math.PI / 4 + rad / 2))) / 360
  );
}

/** Inverse of mercatorX/mercatorY. */
export function mercatorToLngLat(x: number, y: number): [number, number] {
  const lng = x * 360 - 180;
  const y2 = 180 - y * 360;
  const lat = (360 / Math.PI) * Math.atan(Math.exp((y2 * Math.PI) / 180)) - 90;
  return [lng, lat];
}

export const ORIGIN_X = mercatorX(START_CENTER[0]);
export const ORIGIN_Y = mercatorY(START_CENTER[1]);

/** Metres per Mercator unit at Singapore's latitude (scale varies < 0.01% across the island). */
export const METERS_PER_UNIT =
  40075016.686 * Math.cos((START_CENTER[1] * Math.PI) / 180);

export const INV_METERS = 1 / METERS_PER_UNIT;

export function lngLatToLocal(lng: number, lat: number): [number, number] {
  return [
    (mercatorX(lng) - ORIGIN_X) * METERS_PER_UNIT,
    (mercatorY(lat) - ORIGIN_Y) * METERS_PER_UNIT,
  ];
}

/** Floats per vehicle in the interleaved buffer: mercator dx, dy, r, g, b, size. */
export const STRIDE = 6;

export type RGB = [number, number, number];

export function hexToRgb(hex: string): RGB {
  const n = parseInt(hex.replace("#", ""), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

/** A growable Float32Array that every simulation writes its vehicles into. */
export class VehicleBuffer {
  data = new Float32Array(STRIDE * 1024);
  count = 0;

  reserve(vehicles: number) {
    const need = vehicles * STRIDE;
    if (need <= this.data.length) return;
    let size = this.data.length;
    while (size < need) size *= 2;
    const next = new Float32Array(size);
    next.set(this.data.subarray(0, this.count * STRIDE));
    this.data = next;
  }

  /** Append one vehicle given in local metres. */
  push(x: number, y: number, color: RGB, size: number) {
    const o = this.count * STRIDE;
    const d = this.data;
    d[o] = x * INV_METERS;
    d[o + 1] = y * INV_METERS;
    d[o + 2] = color[0];
    d[o + 3] = color[1];
    d[o + 4] = color[2];
    d[o + 5] = size;
    this.count++;
  }
}
