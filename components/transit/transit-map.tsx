import maplibregl, {
  type GeoJSONSourceSpecification,
  type Map as MapLibreMap,
} from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";

import { fetchLiveBuses, POLL_MS } from "./buses-live";
import { BusMode, Stats, TransitEngine } from "./engine";
import { START_CENTER, START_ZOOM } from "./geo";
import { detectWebGPU, GpuSwarm } from "./gpu-swarm";
import { MAP_STYLES, StyleId } from "./map-styles";
import { parseRail, RailData, RailGeoJSON } from "./rail";
import { createVehicleLayer } from "./vehicle-layer";
import { LABEL_MIN_ZOOM, VehicleOverlay } from "./vehicle-overlay";

/** Public URL of the Hono Worker (no secrets here — the LTA key lives in the Worker).
 *  Override with NEXT_PUBLIC_TRANSIT_API_URL; set it to "" to force demo mode. */
const API_BASE =
  process.env.NEXT_PUBLIC_TRANSIT_API_URL ??
  "https://sg-transit-api.harryakbaram.workers.dev";

const SPEEDS = [1, 10, 50] as const;
const SWARM_COUNT = 50_000;
const RAIL_SOURCE = "sg-rail";
const VEHICLE_LAYER = "sg-vehicles";

type GpuState = "checking" | "available" | "unavailable";
type LiveState = "off" | "connecting" | "live" | "stale" | "unavailable";

export default function TransitMap() {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const labelRootRef = useRef<HTMLDivElement>(null);
  const overlayRef = useRef<VehicleOverlay | null>(null);
  const railRef = useRef<RailData | null>(null);
  const engineRef = useRef<TransitEngine | null>(null);
  if (!engineRef.current) engineRef.current = new TransitEngine();
  const engine = engineRef.current;
  const adapterRef = useRef<GPUAdapter | null>(null);
  const styleReadyRef = useRef(false);

  const [styleId, setStyleId] = useState<StyleId>("osm");
  const [speed, setSpeed] = useState<number>(engine.speed);
  const [busCount, setBusCount] = useState(engine.demoCount);
  const [busMode, setBusMode] = useState<BusMode>(API_BASE ? "live" : "demo");
  const [live, setLive] = useState<LiveState>(API_BASE ? "connecting" : "off");
  const [gpu, setGpu] = useState<GpuState>("checking");
  const [swarmOn, setSwarmOn] = useState(false);
  const [swarmError, setSwarmError] = useState<string | null>(null);
  const [stats, setStats] = useState<Stats>({
    fps: 0,
    trains: 0,
    buses: 0,
    swarm: 0,
  });
  const [loaded, setLoaded] = useState(false);
  // Start collapsed on phones so the map gets the screen.
  const [panelOpen, setPanelOpen] = useState(
    () => typeof window === "undefined" || window.innerWidth >= 640,
  );
  const [pageVisible, setPageVisible] = useState(true);
  const [onScreen, setOnScreen] = useState(true);

  const running = pageVisible && onScreen;

  // ---- map + overlays -------------------------------------------------------
  const addOverlays = useCallback(() => {
    const map = mapRef.current;
    const rail = railRef.current;
    if (!map || !rail || !styleReadyRef.current) return;
    if (!map.getSource(RAIL_SOURCE)) {
      const source: GeoJSONSourceSpecification = {
        type: "geojson",
        // Cast: our parsed collection is structurally GeoJSON.
        data: rail.lines as unknown as GeoJSONSourceSpecification["data"],
      };
      map.addSource(RAIL_SOURCE, source);
    }
    if (!map.getLayer("sg-rail-casing")) {
      map.addLayer({
        id: "sg-rail-casing",
        type: "line",
        source: RAIL_SOURCE,
        layout: { "line-join": "round", "line-cap": "round" },
        paint: {
          "line-color": "#0b0f14",
          "line-opacity": 0.55,
          "line-width": [
            "interpolate",
            ["linear"],
            ["zoom"],
            10,
            3.5,
            14,
            7,
            17,
            12,
          ],
        },
      });
    }
    if (!map.getLayer("sg-rail")) {
      map.addLayer({
        id: "sg-rail",
        type: "line",
        source: RAIL_SOURCE,
        layout: { "line-join": "round", "line-cap": "round" },
        paint: {
          "line-color": ["get", "color"],
          "line-width": [
            "interpolate",
            ["linear"],
            ["zoom"],
            10,
            2,
            14,
            4.5,
            17,
            8,
          ],
        },
      });
    }
    if (!map.getLayer(VEHICLE_LAYER)) {
      map.addLayer(
        createVehicleLayer({
          id: VEHICLE_LAYER,
          source: (now) => engine.frame(now),
          onFrame: () => {
            overlayRef.current?.update();
            return engine.running;
          },
        }),
      );
    }
  }, [engine]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const map = new maplibregl.Map({
      container,
      style: MAP_STYLES.osm.style,
      center: START_CENTER,
      zoom: START_ZOOM,
      attributionControl: { compact: true },
      maxPitch: 60,
    });
    mapRef.current = map;
    map.addControl(
      new maplibregl.NavigationControl({ visualizePitch: true }),
      "top-right",
    );
    map.addControl(
      new maplibregl.GeolocateControl({
        positionOptions: { enableHighAccuracy: true },
        trackUserLocation: true,
      }),
      "top-right",
    );
    // Fires for the initial style and after every setStyle().
    map.on("style.load", () => {
      styleReadyRef.current = true;
      addOverlays();
    });

    const ctrl = new AbortController();
    fetch("/data/sg-rail.geojson", { signal: ctrl.signal })
      .then((r) => r.json() as Promise<RailGeoJSON>)
      .then((geo) => {
        const rail = parseRail(geo);
        railRef.current = rail;
        engine.setRail(rail);
        setLoaded(true);
        addOverlays();
      })
      .catch(() => undefined);

    engine.onStats = setStats;
    if (labelRootRef.current) {
      overlayRef.current = new VehicleOverlay(
        map,
        engine,
        labelRootRef.current,
      );
    }
    return () => {
      ctrl.abort();
      engine.onStats = null;
      overlayRef.current?.destroy();
      overlayRef.current = null;
      map.remove();
      mapRef.current = null;
    };
  }, [addOverlays, engine]);

  const changeStyle = (id: StyleId) => {
    setStyleId(id);
    styleReadyRef.current = false;
    // diff:false → full reload, so style.load fires and overlays are re-added.
    mapRef.current?.setStyle(MAP_STYLES[id].style, { diff: false });
    if (id !== "osm") {
      // If a vector style can't load (offline, blocked), fall back to OSM raster.
      window.setTimeout(() => {
        if (!styleReadyRef.current && mapRef.current) changeStyle("osm");
      }, 10_000);
    }
  };

  // ---- pause when hidden / off-screen ---------------------------------------
  useEffect(() => {
    const onVis = () => setPageVisible(document.visibilityState === "visible");
    onVis();
    document.addEventListener("visibilitychange", onVis);
    const io = new IntersectionObserver(([e]) => setOnScreen(e.isIntersecting));
    if (containerRef.current) io.observe(containerRef.current);
    return () => {
      document.removeEventListener("visibilitychange", onVis);
      io.disconnect();
    };
  }, []);

  useEffect(() => {
    engine.running = running;
    if (running) {
      engine.resetClock();
      mapRef.current?.triggerRepaint();
    }
  }, [engine, running]);

  // ---- controls → engine ----------------------------------------------------
  useEffect(() => {
    engine.speed = speed;
  }, [engine, speed]);

  useEffect(() => {
    engine.setDemoCount(busCount);
  }, [engine, busCount]);

  useEffect(() => {
    engine.busMode = busMode;
    mapRef.current?.triggerRepaint();
  }, [engine, busMode]);

  // ---- real buses: poll the Worker every 20 s -------------------------------
  useEffect(() => {
    if (busMode !== "live" || !API_BASE || !running) return;
    let first = engine.live.count === 0;
    let ctrl: AbortController | null = null;
    const poll = async () => {
      ctrl?.abort();
      ctrl = new AbortController();
      try {
        const buses = await fetchLiveBuses(API_BASE, ctrl.signal);
        engine.live.update(buses, performance.now());
        setLive("live");
        first = false;
      } catch (err) {
        if ((err as Error).name === "AbortError") return;
        if (first) {
          // API down or not deployed: fall back to simulated buses.
          setLive("unavailable");
          setBusMode("demo");
        } else {
          setLive("stale");
        }
      }
    };
    void poll();
    const id = window.setInterval(poll, POLL_MS);
    return () => {
      window.clearInterval(id);
      ctrl?.abort();
    };
  }, [busMode, engine, running]);

  // ---- WebGPU ---------------------------------------------------------------
  useEffect(() => {
    let cancelled = false;
    void detectWebGPU().then((adapter) => {
      if (cancelled) return;
      adapterRef.current = adapter;
      setGpu(adapter ? "available" : "unavailable");
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const adapter = adapterRef.current;
    if (!swarmOn || !adapter || !loaded) return;
    let swarm: GpuSwarm | null = null;
    let cancelled = false;
    GpuSwarm.create(adapter, engine.anchors, SWARM_COUNT)
      .then((s) => {
        if (cancelled) {
          s.destroy();
          return;
        }
        swarm = s;
        engine.swarm = s;
        mapRef.current?.triggerRepaint();
      })
      .catch((e: unknown) => {
        setSwarmError(e instanceof Error ? e.message : "WebGPU device failed");
        setSwarmOn(false);
      });
    return () => {
      cancelled = true;
      if (engine.swarm === swarm) engine.swarm = null;
      swarm?.destroy();
    };
  }, [engine, loaded, swarmOn]);

  // ---- UI -------------------------------------------------------------------
  const busLabel =
    busMode === "live"
      ? live === "live"
        ? "Buses: live · LTA DataMall"
        : live === "stale"
          ? "Buses: live (stale, retrying)"
          : "Buses: connecting…"
      : "Buses: simulated";

  return (
    <div className="relative h-[100dvh] w-full overflow-hidden bg-[#0b0f14] text-slate-100">
      {/* MapLibre forces position:relative on its container, so size it via a wrapper. */}
      <div className="absolute inset-0">
        <div
          ref={containerRef}
          className="h-full w-full"
          aria-label="Map of Singapore transit"
        />
      </div>
      {/* Bus-number tags, positioned each frame by VehicleOverlay. */}
      <div
        ref={labelRootRef}
        className="pointer-events-none absolute inset-0 overflow-hidden"
        aria-hidden="true"
      />

      <section
        className="absolute left-3 top-3 z-10 w-[min(20rem,calc(100vw-5.5rem))] rounded-xl border border-white/10 bg-[#0b0f14]/85 p-3 text-[13px] shadow-2xl backdrop-blur-md"
        aria-label="Transit controls"
      >
        <div className="flex items-start justify-between gap-2">
          <div>
            <h1 className="text-[15px] font-semibold leading-tight">
              Live Singapore transit
            </h1>
            <p className="mt-0.5 font-mono text-[11px] text-slate-400">
              WebGL custom layer · WebGPU{" "}
              {gpu === "checking"
                ? "…"
                : gpu === "available"
                  ? "available"
                  : "not available"}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setPanelOpen((o) => !o)}
            className="-mr-1 rounded-md px-2 py-1 text-slate-300 hover:bg-white/10"
            aria-expanded={panelOpen}
            aria-label={panelOpen ? "Collapse panel" : "Expand panel"}
          >
            {panelOpen ? "–" : "+"}
          </button>
        </div>

        <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 font-mono text-[11px] text-slate-300">
          <span>
            <b className="text-emerald-300">{stats.fps}</b> fps
          </span>
          <span>{stats.trains} trains</span>
          <span>{stats.buses.toLocaleString()} buses</span>
          {stats.swarm > 0 && <span>{stats.swarm.toLocaleString()} GPU</span>}
          {!running && <span className="text-amber-300">paused</span>}
          {!loaded && <span>loading rail…</span>}
        </div>

        {panelOpen && (
          <div className="mt-3 space-y-3">
            <div className="space-y-1 rounded-lg bg-white/5 p-2 text-[12px]">
              <div className="flex items-center gap-2">
                <span className="h-2 w-2 rounded-full bg-amber-400" />
                Trains: simulated (LTA publishes no live positions)
              </div>
              <div className="flex items-center gap-2">
                <span
                  className={`h-2 w-2 rounded-full ${
                    busMode === "live" && live === "live"
                      ? "bg-emerald-400"
                      : "bg-amber-400"
                  }`}
                />
                {busLabel}
              </div>
              {live === "unavailable" && (
                <div className="text-[11px] text-slate-400">
                  Live API unavailable, showing demo.
                </div>
              )}
              <div className="pt-1 text-[11px] text-slate-400">
                Tap a vehicle for details
                {busMode === "live" &&
                  ` · zoom in (≥${LABEL_MIN_ZOOM}) for bus numbers`}
              </div>
            </div>

            <Segmented
              label="Buses"
              value={busMode}
              options={[
                { value: "demo", label: "Demo" },
                { value: "live", label: "Live", disabled: !API_BASE },
              ]}
              onChange={(v) => {
                if (v === "live") setLive("connecting");
                setBusMode(v);
              }}
            />

            <label className="block">
              <span className="flex justify-between text-slate-300">
                <span>Demo buses</span>
                <span className="font-mono">{busCount.toLocaleString()}</span>
              </span>
              <input
                type="range"
                min={0}
                max={10_000}
                step={100}
                value={busCount}
                disabled={busMode !== "demo"}
                onChange={(e) => setBusCount(Number(e.target.value))}
                className="mt-1 w-full accent-emerald-400 disabled:opacity-40"
              />
            </label>

            <Segmented
              label="Speed"
              value={speed}
              options={SPEEDS.map((s) => ({ value: s, label: `${s}x` }))}
              onChange={setSpeed}
            />

            <Segmented
              label="Map"
              value={styleId}
              options={(Object.keys(MAP_STYLES) as StyleId[]).map((id) => ({
                value: id,
                label: MAP_STYLES[id].label,
              }))}
              onChange={changeStyle}
            />

            {gpu === "available" && (
              <label className="flex items-center justify-between gap-2">
                <span className="text-slate-300">
                  WebGPU compute swarm
                  <span className="block text-[11px] text-slate-500">
                    {SWARM_COUNT.toLocaleString()} vehicles stepped in a compute
                    shader
                  </span>
                </span>
                <input
                  type="checkbox"
                  checked={swarmOn}
                  onChange={(e) => {
                    setSwarmError(null);
                    setSwarmOn(e.target.checked);
                  }}
                  className="h-4 w-4 accent-emerald-400"
                />
              </label>
            )}
            {swarmError && (
              <p className="text-[11px] text-rose-300">{swarmError}</p>
            )}

            <Link
              href="/"
              className="inline-block text-[12px] text-slate-400 underline-offset-2 hover:underline"
            >
              ← harryakbar.dev
            </Link>
          </div>
        )}
      </section>
    </div>
  );
}

type Option<T> = { value: T; label: string; disabled?: boolean };

function Segmented<T extends string | number>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: Option<T>[];
  onChange: (v: T) => void;
}) {
  return (
    <div className="flex items-center justify-between gap-2">
      <span className="text-slate-300">{label}</span>
      <div
        role="group"
        aria-label={label}
        className="flex rounded-lg bg-white/5 p-0.5"
      >
        {options.map((o) => (
          <button
            key={String(o.value)}
            type="button"
            disabled={o.disabled}
            aria-pressed={o.value === value}
            onClick={() => onChange(o.value)}
            className={`min-w-[3rem] rounded-md px-2 py-1.5 text-[12px] transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
              o.value === value
                ? "bg-emerald-400 font-semibold text-slate-900"
                : "text-slate-200 hover:bg-white/10"
            }`}
          >
            {o.label}
          </button>
        ))}
      </div>
    </div>
  );
}
