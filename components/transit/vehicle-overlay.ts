import maplibregl, {
  type Map as MapLibreMap,
  type MapMouseEvent,
} from "maplibre-gl";

import type { TransitEngine } from "./engine";
import {
  mercatorToLngLat,
  mercatorX,
  mercatorY,
  ORIGIN_X,
  ORIGIN_Y,
  STRIDE,
} from "./geo";

/** Zoom at which live buses get their service number drawn next to them. */
export const LABEL_MIN_ZOOM = 14;
const MAX_LABELS = 250;
const PICK_RADIUS_PX = 22;

/**
 * DOM layer on top of the WebGL vehicles:
 * - tap a vehicle → popup with its service number / line, following it
 * - zoomed in → small service-number tags on live buses
 *
 * Positions come straight from the engine's vehicle buffer, so the overlay
 * always agrees with what the GPU just drew.
 */
export class VehicleOverlay {
  private popup: maplibregl.Popup;
  private labels: HTMLSpanElement[] = [];
  private used = 0;

  constructor(
    private map: MapLibreMap,
    private engine: TransitEngine,
    private labelRoot: HTMLElement,
  ) {
    this.popup = new maplibregl.Popup({
      closeButton: true,
      closeOnClick: false,
      offset: 14,
      maxWidth: "240px",
      className: "transit-popup",
    });
    this.popup.on("close", () => {
      this.engine.selection = null;
      this.map.triggerRepaint();
    });
    map.on("click", this.onClick);
  }

  destroy() {
    this.map.off("click", this.onClick);
    this.popup.remove();
    this.labelRoot.replaceChildren();
  }

  private onClick = (e: MapMouseEvent) => {
    const x = mercatorX(e.lngLat.lng) - ORIGIN_X;
    const y = mercatorY(e.lngLat.lat) - ORIGIN_Y;
    const worldSize = 512 * Math.pow(2, this.map.getZoom());
    const sel = this.engine.pick(x, y, PICK_RADIUS_PX / worldSize);
    if (!sel) {
      this.popup.remove();
      return;
    }
    const info = this.engine.describe(sel);
    if (!info) return;
    this.engine.selection = sel;
    this.popup.setDOMContent(renderInfo(info)).setLngLat(e.lngLat);
    if (!this.popup.isOpen()) this.popup.addTo(this.map);
    this.map.triggerRepaint();
  };

  /** Call once per rendered frame, after the engine filled its buffer. */
  update() {
    this.followSelection();
    this.updateLabels();
  }

  private followSelection() {
    if (!this.engine.selection || !this.popup.isOpen()) return;
    const pos = this.engine.selectionPosition();
    if (!pos) {
      // Bus dropped out of the feed (or mode changed).
      this.popup.remove();
      return;
    }
    this.popup.setLngLat(
      mercatorToLngLat(ORIGIN_X + pos[0], ORIGIN_Y + pos[1]),
    );
  }

  private updateLabels() {
    const { engine, map } = this;
    let n = 0;
    if (engine.busMode === "live" && map.getZoom() >= LABEL_MIN_ZOOM) {
      const d = engine.buffer.data;
      const b = map.getBounds();
      const minX = mercatorX(b.getWest()) - ORIGIN_X;
      const maxX = mercatorX(b.getEast()) - ORIGIN_X;
      const minY = mercatorY(b.getNorth()) - ORIGIN_Y;
      const maxY = mercatorY(b.getSouth()) - ORIGIN_Y;
      for (let i = engine.busStart; i < engine.busEnd && n < MAX_LABELS; i++) {
        const x = d[i * STRIDE];
        const y = d[i * STRIDE + 1];
        if (x < minX || x > maxX || y < minY || y > maxY) continue;
        const bus = engine.live.get(i - engine.busStart);
        if (!bus) continue;
        const p = map.project(mercatorToLngLat(ORIGIN_X + x, ORIGIN_Y + y));
        const el = this.label(n++);
        if (el.textContent !== bus.service) el.textContent = bus.service;
        el.style.transform = `translate(${Math.round(p.x + 7)}px, ${Math.round(p.y - 9)}px)`;
        el.style.display = "";
      }
    }
    for (let i = n; i < this.used; i++) this.labels[i].style.display = "none";
    this.used = n;
  }

  private label(i: number): HTMLSpanElement {
    let el = this.labels[i];
    if (!el) {
      el = document.createElement("span");
      el.className =
        "absolute left-0 top-0 rounded bg-[#0b0f14]/85 px-1 font-mono text-[10px] font-semibold leading-4 text-emerald-300 ring-1 ring-white/10";
      this.labelRoot.appendChild(el);
      this.labels[i] = el;
    }
    return el;
  }
}

/** Popup body built with textContent (service numbers come from an API). */
function renderInfo(info: {
  title: string;
  subtitle: string;
  details: string[];
  color: string;
  live: boolean;
}): HTMLElement {
  const root = document.createElement("div");
  root.className = "font-sans text-[13px] leading-snug text-slate-900";

  const head = document.createElement("div");
  head.className = "flex items-center gap-2";
  const swatch = document.createElement("span");
  swatch.className = "inline-block h-3 w-3 shrink-0 rounded-sm";
  swatch.style.background = info.color;
  const title = document.createElement("strong");
  title.className = "text-[15px]";
  title.textContent = info.title;
  head.append(swatch, title);

  const sub = document.createElement("div");
  sub.className = `mt-0.5 text-[11px] ${info.live ? "text-emerald-700" : "text-amber-700"}`;
  sub.textContent = info.subtitle;

  root.append(head, sub);
  if (info.details.length) {
    const ul = document.createElement("ul");
    ul.className = "mt-1.5 space-y-0.5 text-[12px] text-slate-600";
    for (const d of info.details) {
      const li = document.createElement("li");
      li.textContent = d;
      ul.appendChild(li);
    }
    root.appendChild(ul);
  }
  return root;
}
