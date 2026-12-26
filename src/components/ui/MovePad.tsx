// Phones: arrow buttons to move the camera while a floor is selected (the keyboard's arrow keys do the same on a
// desktop): up / down walk forward / back, left / right turn on the spot. A button works while it is held.

import { css } from "@emotion/react";
import { ChevronDown, ChevronLeft, ChevronRight, ChevronUp } from "lucide-react";
import { useLocalStore, type Pad } from "@/state/localStore";
import { UI, iconSize } from "./styles";

const SIZE = 52;

const pad = css({
  display: "none",
  position: "fixed",
  right: 16,
  bottom: 24,
  zIndex: 30,
  gridTemplateColumns: `repeat(3, ${SIZE}px)`,
  gridTemplateRows: `repeat(2, ${SIZE}px)`,
  gap: 6,
  touchAction: "none",
  userSelect: "none",
  WebkitUserSelect: "none",
  // phones and anything touch-first
  "@media (max-width: 768px), (pointer: coarse)": { display: "grid" },
});

const button = css({
  width: SIZE,
  height: SIZE,
  borderRadius: SIZE / 2,
  border: "none",
  backgroundColor: UI.surface,
  color: UI.text,
  boxShadow: `0 2px 10px ${UI.shadow}`,
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  touchAction: "none",
  WebkitTapHighlightColor: "transparent",
  ":active": { backgroundColor: UI.surfaceHover },
});

function Arrow({ dir, label, area, children }: { dir: keyof Pad; label: string; area: string; children: React.ReactNode }) {
  const setPad = useLocalStore((s) => s.setPad);
  const on = (e: React.PointerEvent) => {
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
    setPad({ [dir]: true });
  };
  const off = () => setPad({ [dir]: false });
  return (
    <button
      css={[button, css({ gridArea: area })]}
      aria-label={label}
      onPointerDown={on}
      onPointerUp={off}
      onPointerCancel={off}
      onLostPointerCapture={off}
      onContextMenu={(e) => e.preventDefault()}
    >
      {children}
    </button>
  );
}

export function MovePad() {
  const levelView = useLocalStore((s) => s.levelView);
  if (!levelView) return null;
  return (
    <div css={[pad, css({ gridTemplateAreas: '". up ." "left down right"' })]}>
      <Arrow dir="up" label="Move forward" area="up">
        <ChevronUp css={iconSize(24)} />
      </Arrow>
      <Arrow dir="left" label="Turn left" area="left">
        <ChevronLeft css={iconSize(24)} />
      </Arrow>
      <Arrow dir="down" label="Move back" area="down">
        <ChevronDown css={iconSize(24)} />
      </Arrow>
      <Arrow dir="right" label="Turn right" area="right">
        <ChevronRight css={iconSize(24)} />
      </Arrow>
    </div>
  );
}
