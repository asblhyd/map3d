import { css } from "@emotion/react";
import { useEffect } from "react";
import { Loader2 } from "lucide-react";
import { Space, tileManager } from "../three/Space";
import { TopBar } from "@/components/ui/TopBar";
import { BuildingPanel } from "@/components/ui/BuildingPanel";
import { FloorPicker } from "@/components/ui/FloorPicker";
import { MovePad } from "@/components/ui/MovePad";
import { MapContextMenu } from "@/components/ui/MapContextMenu";
import { ModeBar } from "@/components/edit/ModeBar";
import { EditToolbar } from "@/components/edit/EditToolbar";
import { EditPanel } from "@/components/edit/EditPanel";
import { EditDialogs } from "@/components/edit/EditDialogs";
import { ContributionsPanel } from "@/components/ui/ContributionsPanel";
import { Credits } from "@/components/ui/Credits";
import { UI, iconSize, spin } from "@/components/ui/styles";
import { START_VIEW, useAreaStore } from "@/state/areaStore";
import { useViewStore } from "@/state/viewStore";
import { useAuthStore } from "@/state/authStore";
import { useContribStore } from "@/state/contribStore";
import { changedDrafts, useEditStore } from "@/state/editStore";

function StatusPill() {
  const { tiles, loading, failed } = useAreaStore((s) => s.stats);
  const firstLoad = tiles === 0;
  if (!(firstLoad && loading > 0) && !(failed > 0 && loading === 0 && firstLoad)) return null;
  return (
    <div
      role="status"
      css={css({
        position: "fixed",
        left: "50%",
        bottom: 32,
        transform: "translateX(-50%)",
        zIndex: 15,
        display: "flex",
        alignItems: "center",
        gap: 8,
        height: UI.barHeight,
        padding: "0 16px",
        borderRadius: UI.barHeight / 2,
        backgroundColor: UI.surface,
        color: UI.text,
        fontSize: 14,
        fontWeight: 500,
        whiteSpace: "nowrap",
      })}
    >
      {loading > 0 ? (
        <>
          <Loader2 css={[iconSize(15), css({ animation: `${spin} 1s linear infinite` })]} />
          {/* the first visit opens on Central Park; later visits open where the last one left off */}
          {!START_VIEW && tileManager.originId === 0 ? "Loading Central Park…" : "Loading…"}
        </>
      ) : (
        <>
          Could not load map data.
          <button
            onClick={() => tileManager.retryFailed()}
            css={css({ border: "none", background: "none", color: UI.accent, fontWeight: 600, cursor: "pointer", padding: 0, fontSize: 14 })}
          >
            Retry
          </button>
        </>
      )}
    </div>
  );
}

function App() {
  const select = useViewStore((s) => s.select);

  // who is signed in (GitHub, via the map3d API); also reads ?auth=… after coming back from GitHub
  useEffect(() => {
    useAuthStore.getState().init();
  }, []);

  // my proposals (badges, "Edit my proposal") and, for admins, the size of the review queue
  const authStatus = useAuthStore((s) => s.status);
  const isAdmin = useAuthStore((s) => s.user?.isAdmin ?? false);
  useEffect(() => {
    const contrib = useContribStore.getState();
    if (authStatus !== "signedIn") {
      contrib.clear();
      return;
    }
    contrib.loadMine();
    if (!isAdmin) return;
    contrib.loadQueue();
    const timer = window.setInterval(() => useContribStore.getState().loadQueue(), 120_000);
    return () => clearInterval(timer);
  }, [authStatus, isAdmin]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (useEditStore.getState().active) return; // Edit mode steps back on its own (three/edit/EditInput.tsx)
      const contrib = useContribStore.getState();
      contrib.setPanel(null);
      select(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [select]);

  // leaving the page warns about unsent changes of Edit mode
  useEffect(() => {
    const onLeave = (e: BeforeUnloadEvent) => {
      const s = useEditStore.getState();
      if (s.active && changedDrafts(s).length) e.preventDefault();
    };
    window.addEventListener("beforeunload", onLeave);
    return () => window.removeEventListener("beforeunload", onLeave);
  }, []);
  // signing out ends Edit mode (changes stay saved on this device)
  useEffect(() => {
    if (authStatus !== "signedIn" && useEditStore.getState().active) useEditStore.getState().exit(true);
  }, [authStatus]);

  return (
    <div css={css({ position: "fixed", inset: 0 })}>
      <Space />

      <TopBar />
      <BuildingPanel />
      <ContributionsPanel />
      <ModeBar />
      <EditPanel />
      <EditToolbar />
      <EditDialogs />
      <MapContextMenu />
      <StatusPill />
      <FloorPicker />
      <MovePad />

      <Credits />
    </div>
  );
}

export default App;
