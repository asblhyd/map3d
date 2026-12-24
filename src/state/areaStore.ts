import { create } from "zustand";
import { BBox } from "@/api/osmSource";
import type { LoadProgress } from "@/three/tiles/TileManager";
import { makeOrigin } from "@/three/tiles/geo";
import localStart from "virtual:local-start";
import { loadLastView, type LastView } from "./lastView";
import { embedStart } from "@/embed/view";

/** First view: the southern half of Central Park (59th to ~79th St) and the blocks beside it. */
export const DEFAULT_AREA: BBox = { south: 40.764, west: -73.981, north: 40.782, east: -73.9645 };

export const DEFAULT_CENTER = { lat: (DEFAULT_AREA.south + DEFAULT_AREA.north) / 2, lng: (DEFAULT_AREA.west + DEFAULT_AREA.east) / 2 };

/** where the session starts: the host's view in an embedded map (src/embed), else where this browser's last
 *  visit left off (null on the first visit) */
export const START_VIEW = embedStart.view ?? localStartView(loadLastView());

/**
 * Dev server with local buildings (local/buildings.json): open over them, unless the last visit was already
 * within 2 km of them (so looking around there is kept). `localStart` is null in a build.
 */
function localStartView(last: LastView | null): LastView | null {
  if (!import.meta.env.DEV || !localStart) return last;
  if (last) {
    const m = 111320;
    const near = Math.hypot((last.lat - localStart.lat) * m, (last.lng - localStart.lng) * m * Math.cos((localStart.lat * Math.PI) / 180)) < 2000;
    if (near) return last;
  }
  // a camera 320 scene units out, looking down at about 40 degrees (goToPlace's framing): the towers (161 m) and the site
  return { lat: localStart.lat, lng: localStart.lng, height: 0, offset: [0, 176, 192] };
}

/** Scene origin (moved only after long travels, see TileManager.rebase): center of the first view. */
export const ORIGIN = makeOrigin(START_VIEW?.lat ?? DEFAULT_CENTER.lat, START_VIEW?.lng ?? DEFAULT_CENTER.lng);

export type NamedBuilding = { key: string; index: number; id: number; label: string; sub: string };

type AreaStore = {
  /** lat/lng under the camera target */
  center: { lat: number; lng: number };
  stats: { tiles: number; buildings: number; loading: number; failed: number };
  /** of the tiles the view needs, how many are drawn (the loading ring) */
  progress: LoadProgress;
  /** named buildings in the loaded tiles (for search) */
  named: NamedBuilding[];

  setCenter: (center: { lat: number; lng: number }) => void;
  setStats: (stats: AreaStore["stats"]) => void;
  setProgress: (progress: LoadProgress) => void;
  setNamed: (named: NamedBuilding[]) => void;
};

export const useAreaStore = create<AreaStore>((set) => ({
  center: { lat: ORIGIN.lat, lng: ORIGIN.lng },
  stats: { tiles: 0, buildings: 0, loading: 0, failed: 0 },
  progress: { done: 0, total: 0 },
  named: [],
  setCenter: (center) => set({ center }),
  setStats: (stats) => set({ stats }),
  setProgress: (progress) => set({ progress }),
  setNamed: (named) => set({ named }),
}));
