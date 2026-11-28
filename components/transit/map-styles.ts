import type { StyleSpecification } from "maplibre-gl";

export type StyleId = "osm" | "liberty" | "positron";

const OSM_RASTER: StyleSpecification = {
  version: 8,
  sources: {
    osm: {
      type: "raster",
      tiles: ["https://tile.openstreetmap.org/{z}/{x}/{y}.png"],
      tileSize: 256,
      maxzoom: 19,
      attribution:
        '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors',
    },
  },
  layers: [{ id: "osm", type: "raster", source: "osm" }],
};

export const MAP_STYLES: Record<
  StyleId,
  { label: string; style: string | StyleSpecification }
> = {
  osm: { label: "OSM", style: OSM_RASTER },
  liberty: {
    label: "Liberty",
    style: "https://tiles.openfreemap.org/styles/liberty",
  },
  positron: {
    label: "Positron",
    style: "https://tiles.openfreemap.org/styles/positron",
  },
};
