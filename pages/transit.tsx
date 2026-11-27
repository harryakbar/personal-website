import dynamic from "next/dynamic";

import Layout from "../components/layout";
import { SITE_URL } from "../lib/constants";

// MapLibre, the WebGL layer and the sims only load on this page, client-side.
const TransitMap = dynamic(() => import("../components/transit/transit-map"), {
  ssr: false,
  loading: () => (
    <div className="flex h-[100dvh] items-center justify-center bg-[#0b0f14] font-mono text-sm text-slate-400">
      Loading map…
    </div>
  ),
});

export default function TransitPage() {
  return (
    <Layout
      hideFooter
      meta={{
        title: "Live Singapore transit",
        description:
          "Singapore's MRT, LRT and buses animated on a live street map — every vehicle drawn in one WebGL draw call by a custom MapLibre layer, with an optional WebGPU compute swarm.",
        keywords:
          "Singapore MRT map, live bus map, WebGL, WebGPU, MapLibre custom layer, LTA DataMall, Harry Akbar Ali Munir",
        canonicalUrl: `${SITE_URL}/transit`,
      }}
    >
      <TransitMap />
    </Layout>
  );
}
