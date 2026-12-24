// Dev server, local buildings only (src/three/edit/LocalBuildings.ts): pick a floor and the camera goes to its
// height, looking straight out; pick a unit as well and it stands on that flat's balcony on the floor.
// "Overview" goes back over the buildings.

import { css } from "@emotion/react";
import { ChevronsUpDown } from "lucide-react";
import { useState } from "react";
import { useLocalStore } from "@/state/localStore";
import { UI, iconSize } from "./styles";

const NONE = "";

const selectCss = css({
  appearance: "none",
  border: "none",
  background: "transparent",
  color: "inherit",
  font: "inherit",
  fontWeight: 600,
  cursor: "pointer",
  paddingRight: 4,
  ":focus-visible": { outline: `2px solid ${UI.accent}`, outlineOffset: 4, borderRadius: 6 },
  option: { color: "#111", backgroundColor: "#fff" },
});

const pill = css({
  display: "flex",
  alignItems: "center",
  gap: 8,
  height: UI.barHeight,
  borderRadius: UI.barHeight / 2,
  backgroundColor: UI.surface,
  color: UI.text,
  boxShadow: `0 2px 10px ${UI.shadow}`,
  padding: "0 12px 0 16px",
  fontSize: 14,
});

export function FloorPicker() {
  const groups = useLocalStore((s) => s.floors);
  const unitGroups = useLocalStore((s) => s.units);
  const viewFromFloor = useLocalStore((s) => s.viewFromFloor);
  const [floor, setFloor] = useState(NONE); // "group:index"
  const [unit, setUnit] = useState(NONE); // "building|n"
  if (!import.meta.env.DEV || !groups.length) return null;

  // the units are in the towers; their floors are the group with the most floors (clubhouse floors map by number)
  const towers = groups.reduce((a, g) => (g.floors.length > a.floors.length ? g : a));
  const towersIndex = groups.indexOf(towers);

  const go = (floorValue: string, unitValue: string) => {
    if (unitValue !== NONE) {
      const [building, n] = unitValue.split("|");
      const fi = floorValue === NONE ? Math.min(10, towers.floors.length - 1) : Math.min(Number(floorValue.split(":")[1]), towers.floors.length - 1);
      setFloor(`${towersIndex}:${fi}`);
      viewFromFloor(towers.floors[fi].height, { building, n: Number(n) });
    } else if (floorValue !== NONE) {
      const [g, f] = floorValue.split(":").map(Number);
      viewFromFloor(groups[g].floors[f].height);
    } else viewFromFloor(null);
  };

  return (
    <div css={css({ position: "fixed", left: UI.sideLeft, bottom: 44, zIndex: 11, display: "flex", gap: 8, flexWrap: "wrap" })}>
      <label css={pill}>
        <span css={css({ color: UI.placeholder })}>View from</span>
        <select
          aria-label="Floor"
          value={floor}
          onChange={(e) => {
            setFloor(e.target.value);
            e.target.blur(); // the arrow keys steer the camera, not this list
            go(e.target.value, e.target.value === NONE ? NONE : unit);
            if (e.target.value === NONE) setUnit(NONE);
          }}
          css={selectCss}
        >
          <option value={NONE}>Overview</option>
          {groups.map((g, gi) => (
            <optgroup key={g.name} label={g.name}>
              {g.floors.map((f, fi) => (
                <option key={f.label} value={`${gi}:${fi}`}>
                  {f.label} (+{f.height} m)
                </option>
              ))}
            </optgroup>
          ))}
        </select>
        <ChevronsUpDown css={iconSize(14)} />
      </label>
      {unitGroups.length > 0 && (
        <label css={pill}>
          <span css={css({ color: UI.placeholder })}>Balcony of</span>
          <select
            aria-label="Unit"
            value={unit}
            onChange={(e) => {
              setUnit(e.target.value);
              e.target.blur();
              go(floor, e.target.value);
            }}
            css={selectCss}
          >
            <option value={NONE}>Any (outside)</option>
            {unitGroups.map((g) => (
              <optgroup key={g.building} label={g.building}>
                {g.units.map((u) => (
                  <option key={u.n} value={`${g.building}|${u.n}`}>
                    {u.n} · {u.label} · {u.bhk} BHK
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
          <ChevronsUpDown css={iconSize(14)} />
        </label>
      )}
    </div>
  );
}
