// State of the local buildings (dev server, src/three/edit/LocalBuildings.ts): the floors of local/buildings.json
// for the floor picker, and the request "look straight out from this floor" for the camera.

import { create } from "zustand";

export type FloorOption = { label: string; height: number };
export type FloorGroup = { name: string; floors: FloorOption[] };
/** a flat as numbered on the plan: its marketing label (area in sq ft and the way it faces), and the BHK */
export type UnitOption = { n: number; label: string; bhk: number };
export type UnitGroup = { building: string; units: UnitOption[] };
export type UnitRef = { building: string; n: number };

type LocalStore = {
  /** the floors of the local buildings, empty until they are loaded (and in a build) */
  floors: FloorGroup[];
  units: UnitGroup[];
  /** where the buildings are */
  center: { lat: number; lng: number } | null;
  /** each request bumps `seq`; the camera inside the Canvas applies it once. height: m above the building's ground, null: back to the overview; unit: stand on that flat's balcony at the height instead */
  levelRequest: { seq: number; height: number | null; unit: UnitRef | null };
  /** a floor was chosen: the camera may look level (otherwise it is kept from looking flatter than the map's limit) */
  levelView: boolean;
  setFloors: (floors: FloorGroup[], center: { lat: number; lng: number } | null, units?: UnitGroup[]) => void;
  viewFromFloor: (height: number | null, unit?: UnitRef | null) => void;
};

export const useLocalStore = create<LocalStore>((set) => ({
  floors: [],
  units: [],
  center: null,
  levelRequest: { seq: 0, height: null, unit: null },
  levelView: false,
  setFloors: (floors, center, units = []) => set({ floors, center, units }),
  viewFromFloor: (height, unit = null) => set((s) => ({ levelRequest: { seq: s.levelRequest.seq + 1, height, unit }, levelView: height !== null })),
}));
