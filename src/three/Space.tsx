import { ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { Environment, MapControls, PerformanceMonitor } from "@react-three/drei";
import * as THREE from "three";
import { DEFAULT_AREA, DEFAULT_CENTER, NamedBuilding, ORIGIN, START_VIEW, useAreaStore } from "@/state/areaStore";
import { saveLastView } from "@/state/lastView";
import { useViewStore } from "@/state/viewStore";
import { useLocalStore } from "@/state/localStore";
import { useContribStore } from "@/state/contribStore";
import { LEVELS } from "./tiles/levels";
import { SCENE_COLORS, TileManager } from "./tiles/TileManager";
import { useThemeStore } from "@/state/theme";
import { H_UNIT_M, TRUE_Y, fromScene, makeOrigin, toScene } from "./tiles/geo";
import { fetchOverlayIndex, primeOverlayIndex } from "@/api/overlay";
import { ReviewOverlay } from "./edit/ReviewOverlay";
import { LocalBuildings } from "./edit/LocalBuildings";
import { floorViewPose, keyMove, lookAround } from "./edit/floorView";
import { LocalPins } from "./edit/LocalPins";
import { LocalPodium } from "./edit/LocalPodium";
import { EditLayer } from "./edit/EditLayer";
import { Gizmo } from "./edit/Gizmo";
import { EditInput } from "./edit/EditInput";
import { useEditStore } from "@/state/editStore";


/** One manager for the whole session: tile meshes survive a Canvas remount (antialias change). */
export const tileManager = new TileManager(ORIGIN, LEVELS[useViewStore.getState().level]);
tileManager.setTheme(useThemeStore.getState().dark);
tileManager.onStats = (stats) => useAreaStore.getState().setStats(stats);
tileManager.onProgress = (progress) => useAreaStore.getState().setProgress(progress);
tileManager.onCenter = (center) => useAreaStore.getState().setCenter(center);
tileManager.onNamed = (tiles) => {
  const named: NamedBuilding[] = [];
  for (const t of tiles) {
    const d = t.data;
    if (d?.layer !== "building") continue;
    for (const [index, label, sub] of d.names) named.push({ key: t.key, index, id: d.ids[index], label, sub });
  }
  useAreaStore.getState().setNamed(named);
};
// a tile rebuilt with new edits renumbers its buildings: an open selection there would point at another one
tileManager.onReplaced = (keys) => {
  const view = useViewStore.getState();
  if (view.selected && keys.includes(view.selected.key)) view.select(null);
};

/** changesets drawn over the map while they are reviewed (review queue, My contributions) */
export const reviewOverlay = new ReviewOverlay(tileManager);
/** buildings from local/buildings.json, dev server only (never in a build, never uploaded) */
export const localBuildings = new LocalBuildings(tileManager);
export const localPins = new LocalPins(tileManager, () => localBuildings.groundTop);
export const localPodium = new LocalPodium(tileManager, () => localBuildings.groundTop);
void localBuildings.load().then(() => Promise.all([localPins.load(), localPodium.load()]));
/** Edit mode: the buildings being edited, and the transform handles */
export const editLayer = new EditLayer(tileManager);
export const gizmo = new Gizmo();

/** approved edits: poll the overlay index (changed tiles reload) */
const OVERLAY_POLL_MS = 120_000;
let overlayRev = -1;
let overlayFetching = false;
export async function refreshOverlay() {
  if (overlayFetching) return;
  overlayFetching = true;
  try {
    const index = await fetchOverlayIndex();
    if (!index) {
      // unreachable: keep the edits already shown; before the first index, show the OSM data meanwhile
      if (overlayRev < 0) tileManager.setOverlay({});
      return;
    }
    if (index.rev !== overlayRev) {
      overlayRev = index.rev;
      tileManager.setOverlay(index.tiles);
      primeOverlayIndex(index);
    }
  } finally {
    overlayFetching = false;
  }
}

/**
 * Show a place: fly there, or (more than ~44 km away) rebuild the scene around it and jump, instead of
 * flying across the globe. `distance` is the camera distance in scene units.
 */
export function goToPlace(lat: number, lng: number, distance: number) {
  const view = useViewStore.getState();
  const [x, z] = toScene(tileManager.origin, lat, lng);
  if (Math.hypot(x, z) > REBASE_DISTANCE) {
    view.select(null);
    tileManager.rebase(lat, lng);
    view.flyTo(0, 0, distance, true);
  } else {
    view.flyTo(x, z, distance);
  }
}

const [nex, nez] = toScene(makeOrigin(DEFAULT_CENTER.lat, DEFAULT_CENTER.lng), DEFAULT_AREA.north, DEFAULT_AREA.east);
const DEFAULT_EXTENT = Math.max(Math.abs(nex), Math.abs(nez)) * 2;
/** first view: as the last visit left it (target at the origin, on the ground it was on), else over the default area */
const DEFAULT_TARGET = new THREE.Vector3(0, START_VIEW?.height ?? 0, 0);
const DEFAULT_CAMERA = START_VIEW
  ? new THREE.Vector3(...START_VIEW.offset).add(DEFAULT_TARGET)
  : new THREE.Vector3(0, DEFAULT_EXTENT * 0.55, DEFAULT_EXTENT * 0.6);

/** camera near plane (scene units): the map's, looking out from a floor, and standing on a balcony */
const MAP_NEAR = 1;
const FLOOR_NEAR = 0.3;
const BALCONY_NEAR = 0.05;

/** arrow keys: turn rad/s and walk scene units/s (Shift: x3); slow, for fine placement */
const TURN_RATE = 0.2;
const WALK_SPEED = 10;

/** a standing person's eye above the floor, for the floor picker's view (m) */
const EYE_HEIGHT_M = 1.8;

/** camera kept across Canvas remounts */
const savedView = { position: DEFAULT_CAMERA.clone(), target: DEFAULT_TARGET.clone() };

type Controls = THREE.EventDispatcher<{ start: object; change: object }> & {
  target: THREE.Vector3;
  maxPolarAngle: number;
  update: () => void;
};

/** set while CameraRig eases the camera; ground following waits for it */
let cameraAnimating = false;
/** past this distance from the origin (≈ 44 km) the scene is rebuilt around the camera target */
const REBASE_DISTANCE = 20000;
/** the camera never goes lower than this above the ground (scene units); Edit mode lets it come closer */
const CAMERA_CLEARANCE = 12;
const EDIT_CLEARANCE = 2;
/** standing on a floor: only the ground itself is kept out of the eye (units; the eye is 1.8 m up, ~0.8 units) */
const FLOOR_CLEARANCE = 0.3;

function TileLayer() {
  const { scene, gl, invalidate } = useThree();
  const showRoads = useViewStore((s) => s.showRoads);
  const terrain = useViewStore((s) => s.terrain);
  const groundMap = useViewStore((s) => s.groundMap);
  const streetMap = useViewStore((s) => s.streetMap);
  const level = useViewStore((s) => s.level);

  useEffect(() => {
    tileManager.onChange = () => invalidate();
    tileManager.anisotropy = Math.min(8, gl.capabilities.getMaxAnisotropy());
    scene.fog = new THREE.Fog(tileManager.colors.background, 1000, 2000);
    return () => {
      scene.fog = null;
    };
  }, [scene, gl, invalidate]);

  useEffect(() => {
    refreshOverlay();
    const timer = window.setInterval(refreshOverlay, OVERLAY_POLL_MS);
    const onVisible = () => document.visibilityState === "visible" && refreshOverlay();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  useEffect(() => {
    tileManager.setConfig(LEVELS[level]);
    invalidate();
  }, [level, invalidate]);

  useEffect(() => {
    tileManager.showRoads = showRoads;
    invalidate();
  }, [showRoads, invalidate]);

  useEffect(() => {
    tileManager.setGround(terrain, groundMap, streetMap);
    invalidate();
  }, [terrain, groundMap, streetMap, invalidate]);

  const dark = useThemeStore((s) => s.dark);
  useEffect(() => {
    tileManager.setTheme(dark);
    if (scene.fog) scene.fog.color.set(tileManager.colors.background);
    invalidate();
  }, [dark, scene, invalidate]);

  useFrame((state) => {
    const controls = state.controls as unknown as Controls | null;
    const camera = state.camera as THREE.PerspectiveCamera;
    const target = controls?.target ?? savedView.target;

    // keep coordinates small (float precision, projection accuracy): re-center after long pans
    if (controls && Math.hypot(target.x, target.z) > REBASE_DISTANCE && !cameraAnimating) {
      const ll = fromScene(tileManager.origin, target.x, target.z);
      tileManager.rebase(ll.lat, ll.lng);
      camera.position.x -= target.x;
      camera.position.z -= target.z;
      target.set(0, target.y, 0);
      controls.update();
      useViewStore.getState().select(null);
    }

    tileManager.viewHeight = state.gl.domElement.height;
    tileManager.wideView = useLocalStore.getState().levelView;
    if (tileManager.update(camera, target, state.scene, performance.now())) invalidate();

    // the orbit target rests on the ground (in Edit mode it may stay on what was framed, as in Blender), and the
    // camera stays above the ground
    if (controls && !cameraAnimating) {
      let moved = false;
      const gh = useEditStore.getState().active || useLocalStore.getState().levelView ? null : tileManager.groundHeightAt(target.x, target.z);
      if (gh !== null && Math.abs(gh - target.y) > 0.05) {
        const step = (gh - target.y) * 0.25;
        target.y += step;
        camera.position.y += step;
        moved = true;
      }
      const ch = tileManager.groundHeightAt(camera.position.x, camera.position.z);
      const clearance = useLocalStore.getState().levelView ? FLOOR_CLEARANCE : useEditStore.getState().active ? EDIT_CLEARANCE : CAMERA_CLEARANCE;
      if (ch !== null && camera.position.y < ch + clearance) {
        camera.position.y = ch + clearance;
        moved = true;
      }
      if (moved) {
        controls.update();
        invalidate();
      }
    }
  });

  return <primitive object={tileManager.group} />;
}

/** localhost only: a readout of the camera's height in the top left corner (written to the DOM each frame, no React state) */
const DEBUG_ALTITUDE = typeof location !== "undefined" && (location.hostname === "localhost" || location.hostname === "127.0.0.1");

function AltitudeReadout() {
  const el = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!DEBUG_ALTITUDE) return;
    const div = document.createElement("div");
    div.style.cssText = "position:fixed;top:8px;left:8px;z-index:100;padding:4px 8px;border-radius:6px;background:rgba(0,0,0,.7);color:#fff;font:12px/1.4 ui-monospace,monospace;pointer-events:none;white-space:pre";
    document.body.appendChild(div);
    el.current = div;
    return () => {
      div.remove();
      el.current = null;
    };
  }, []);
  useFrame((state) => {
    if (!el.current) return;
    const y = state.camera.position.y;
    // elevation is drawn at true scale (1 unit = H_UNIT_M m); the project's floors are measured from its ground
    const ground = localBuildings.groundTop;
    el.current.textContent = `camera altitude\n${((y - ground) * H_UNIT_M).toFixed(1)} m above project ground\n${(y * H_UNIT_M).toFixed(1)} m above sea level\ny = ${y.toFixed(2)} units`;
  });
  return null;
}

/** layers drawn next to the tiles (never inside tileManager.group: a rebase empties that) */
function OverlayLayers() {
  const invalidate = useThree((s) => s.invalidate);
  // the view renders on demand: every change of the edit session needs a frame
  useEffect(() => useEditStore.subscribe(() => invalidate()), [invalidate]);
  useFrame((state) => {
    reviewOverlay.update();
    localBuildings.update();
    localPodium.update();
    localPins.update(state.camera as THREE.PerspectiveCamera);
    editLayer.update(useEditStore.getState());
  });
  return (
    <>
      <primitive object={reviewOverlay.group} />
      <primitive object={localBuildings.group} />
      <primitive object={localPodium.group} />
      <primitive object={localPins.group} />
      <primitive object={editLayer.group} />
      <primitive object={gizmo.group} />
    </>
  );
}

/**
 * Hover highlight (mouse only), click-to-select and the right-click menu, with ray picking on per-building
 * boxes. A right-button drag rotates the view: the menu opens only for a short right click that did not move
 * (the native contextmenu event fires on press on macOS, so it is not used).
 */
function Picker() {
  const { gl, camera, invalidate } = useThree();
  const controls = useThree((s) => s.controls) as unknown as Controls | null;
  const select = useViewStore((s) => s.select);

  useEffect(() => {
    const el = gl.domElement;
    const raycaster = new THREE.Raycaster();
    const ndc = new THREE.Vector2();
    let down: { x: number; y: number; t: number; button: number; mouse: boolean } | null = null;
    let lastMove = 0;
    let pending: number | null = null;

    const pickAt = (clientX: number, clientY: number) => {
      const r = el.getBoundingClientRect();
      ndc.set(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
      raycaster.setFromCamera(ndc, camera);
      return tileManager.pick(raycaster.ray);
    };
    const hoverAt = (x: number, y: number) => {
      const hit = pickAt(x, y);
      if (tileManager.setHover(hit)) invalidate();
      el.style.cursor = hit ? "pointer" : "";
    };

    // Edit mode has its own picking (EditInput)
    const editing = () => useEditStore.getState().active;
    const onDown = (e: PointerEvent) => {
      if (editing()) return;
      down = { x: e.clientX, y: e.clientY, t: performance.now(), button: e.button, mouse: e.pointerType === "mouse" };
    };
    const openMenu = (clientX: number, clientY: number) => {
      const { openMenu } = useContribStore.getState();
      const hit = pickAt(clientX, clientY);
      if (hit) {
        const info = tileManager.describe(hit.tile.key, hit.index);
        if (!info) return;
        const { lat, lng } = fromScene(tileManager.origin, info.center.x, info.center.z);
        openMenu({ kind: "building", key: info.key, index: info.index, id: info.id, tags: info.tags, lat, lng }, clientX, clientY);
        return;
      }
      const p = tileManager.pickGround(raycaster.ray);
      if (!p) return;
      const { lat, lng } = fromScene(tileManager.origin, p.x, p.z);
      const distance = camera.position.distanceTo(controls?.target ?? p);
      openMenu({ kind: "ground", lat, lng, x: p.x, z: p.z, distance }, clientX, clientY);
    };
    const onUp = (e: PointerEvent) => {
      if (!down || editing()) return;
      const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y);
      const elapsed = performance.now() - down.t;
      const { button, mouse } = down;
      down = null;
      if (button === 2) {
        if (mouse && moved <= 4 && elapsed < 500) openMenu(e.clientX, e.clientY);
        return;
      }
      if (button !== 0 || moved > 6 || elapsed >= 600) return; // that was a drag (pan / rotate)
      const hit = pickAt(e.clientX, e.clientY);
      if (!hit) return;
      const cur = useViewStore.getState().selected;
      if (cur && cur.key === hit.tile.key && cur.index === hit.index) {
        select(null);
        return;
      }
      const info = tileManager.describe(hit.tile.key, hit.index);
      if (info) select({ key: info.key, index: info.index, id: info.id, tags: info.tags });
    };
    // hover: mouse only, not while a button is held (dragging), throttled
    const onMove = (e: PointerEvent) => {
      if (e.pointerType !== "mouse" || e.buttons) return;
      if (editing()) {
        if (tileManager.setHover(null)) invalidate();
        return;
      }
      const now = performance.now();
      if (now - lastMove < 50) {
        if (pending === null) {
          const { clientX, clientY } = e;
          pending = window.setTimeout(() => {
            pending = null;
            lastMove = performance.now();
            hoverAt(clientX, clientY);
          }, 50);
        }
        return;
      }
      lastMove = now;
      hoverAt(e.clientX, e.clientY);
    };
    const onLeave = () => {
      if (tileManager.setHover(null)) invalidate();
      el.style.cursor = "";
    };

    const noNativeMenu = (e: MouseEvent) => e.preventDefault();
    el.addEventListener("contextmenu", noNativeMenu);
    el.addEventListener("pointerdown", onDown);
    el.addEventListener("pointerup", onUp);
    el.addEventListener("pointermove", onMove);
    el.addEventListener("pointerleave", onLeave);
    return () => {
      el.removeEventListener("contextmenu", noNativeMenu);
      el.removeEventListener("pointerdown", onDown);
      el.removeEventListener("pointerup", onUp);
      el.removeEventListener("pointermove", onMove);
      el.removeEventListener("pointerleave", onLeave);
      if (pending !== null) clearTimeout(pending);
    };
  }, [gl, camera, controls, invalidate, select]);

  const selected = useViewStore((s) => s.selected);
  useEffect(() => {
    tileManager.setSelected(selected ? { key: selected.key, index: selected.index } : null);
    invalidate();
  }, [selected, invalidate]);

  return null;
}

/** Eased camera moves: +/- zoom, fly to a searched building or a downloaded area. Dragging cancels them. */
function CameraRig() {
  const { camera, invalidate } = useThree();
  const gl = useThree((s) => s.gl);
  const controls = useThree((s) => s.controls) as unknown as Controls | null;
  const levelView = useLocalStore((s) => s.levelView);
  const zoomRequest = useViewStore((s) => s.zoomRequest);
  const focusRequest = useViewStore((s) => s.focusRequest);
  const flyRequest = useViewStore((s) => s.flyRequest);
  const viewRequest = useViewStore((s) => s.viewRequest);
  const frameRequest = useViewStore((s) => s.frameRequest);
  const levelRequest = useLocalStore((s) => s.levelRequest);
  const select = useViewStore((s) => s.select);
  const goal = useRef<{ position: THREE.Vector3; target: THREE.Vector3 } | null>(null);

  useEffect(() => {
    if (!controls) return;
    camera.position.copy(savedView.position);
    controls.target.copy(savedView.target);
    controls.update();
    const cancel = () => (goal.current = null);
    controls.addEventListener("start", cancel);
    return () => controls.removeEventListener("start", cancel);
  }, [controls, camera]);

  // Looking from a floor: drag (mouse or one finger) to look around from where the camera stands. A drag is a pan
  // of the camera in the film sense: the view turns, the camera does not move (no truck, no dolly).
  useEffect(() => {
    if (!levelView || !controls) return;
    const el = gl.domElement;
    let drag: { id: number; x: number; y: number } | null = null;
    const down = (e: PointerEvent) => {
      if (drag || (e.pointerType === "mouse" && e.button !== 0 && e.button !== 2)) return;
      drag = { id: e.pointerId, x: e.clientX, y: e.clientY };
      goal.current = null;
    };
    const move = (e: PointerEvent) => {
      if (!drag || e.pointerId !== drag.id) return;
      // the picture follows the pointer: radians per pixel from the field of view
      const rad = THREE.MathUtils.degToRad((camera as THREE.PerspectiveCamera).fov) / el.clientHeight;
      const dx = e.clientX - drag.x;
      const dy = e.clientY - drag.y;
      drag.x = e.clientX;
      drag.y = e.clientY;
      const t = lookAround(camera.position, controls.target, -dx * rad, dy * rad);
      controls.target.set(t.x, t.y, t.z);
      controls.update();
      invalidate();
    };
    const up = (e: PointerEvent) => {
      if (drag && e.pointerId === drag.id) drag = null;
    };
    el.addEventListener("pointerdown", down);
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", up);
    return () => {
      el.removeEventListener("pointerdown", down);
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
      el.removeEventListener("pointercancel", up);
    };
  }, [levelView, controls, camera, gl, invalidate]);

  // Arrow keys: left / right swing the view about the camera's own position, up / down dolly forward / back.
  // Held keys move every frame (Shift: faster); the camera stops where the keys stop.
  const arrows = useRef({ left: false, right: false, up: false, down: false, shift: false });
  useEffect(() => {
    const names: Record<string, keyof typeof arrows.current> = { ArrowLeft: "left", ArrowRight: "right", ArrowUp: "up", ArrowDown: "down" };
    const typing = (el: EventTarget | null) => el instanceof HTMLElement && (el.isContentEditable || ["INPUT", "SELECT", "TEXTAREA"].includes(el.tagName));
    const onKey = (e: KeyboardEvent) => {
      arrows.current.shift = e.shiftKey;
      const k = names[e.key];
      if (!k || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.type === "keydown") {
        if (typing(e.target)) return;
        arrows.current[k] = true;
        goal.current = null; // a held key takes over from an eased move
        e.preventDefault();
        invalidate();
      } else arrows.current[k] = false;
    };
    const release = () => (arrows.current = { left: false, right: false, up: false, down: false, shift: false });
    window.addEventListener("keydown", onKey);
    window.addEventListener("keyup", onKey);
    window.addEventListener("blur", release);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("keyup", onKey);
      window.removeEventListener("blur", release);
    };
  }, [invalidate]);

  // the on-screen pad (phones): a pressed button takes over from an eased move and wakes the frame loop
  useEffect(
    () =>
      useLocalStore.subscribe((s, prev) => {
        if (s.pad === prev.pad) return;
        if (s.pad.left || s.pad.right || s.pad.up || s.pad.down) goal.current = null;
        invalidate();
      }),
    [invalidate],
  );

  // remember the view for the next visit: each second, and when the page is hidden or left. During an eased
  // move that is where it is heading (leaving right after a search still opens the searched place next time).
  // The target and the origin change together (rebase), so reading both here is always consistent.
  useEffect(() => {
    if (!controls) return;
    const save = () => {
      const t = goal.current?.target ?? controls.target;
      const p = goal.current?.position ?? camera.position;
      const ll = fromScene(tileManager.origin, t.x, t.z);
      saveLastView({ lat: ll.lat, lng: ll.lng, height: t.y, offset: [p.x - t.x, p.y - t.y, p.z - t.z] });
    };
    const timer = window.setInterval(save, 1000);
    const onVisibility = () => document.visibilityState === "hidden" && save();
    window.addEventListener("pagehide", save);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      clearInterval(timer);
      window.removeEventListener("pagehide", save);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [controls, camera]);

  const go = (position: THREE.Vector3, target: THREE.Vector3) => {
    goal.current = { position, target };
    invalidate();
  };

  useEffect(() => {
    if (!zoomRequest.seq || !controls || useLocalStore.getState().levelView) return; // no dolly while looking from a floor
    const target = goal.current?.target ?? controls.target.clone();
    const from = goal.current?.position ?? camera.position;
    const offset = from.clone().sub(target).multiplyScalar(zoomRequest.factor);
    const max = LEVELS[useViewStore.getState().level].maxDistance;
    offset.setLength(Math.min(max, Math.max(20, offset.length())));
    go(target.clone().add(offset), target);
  }, [zoomRequest]);

  useEffect(() => {
    if (!focusRequest.seq || !controls || !focusRequest.ref) return;
    const info = tileManager.describe(focusRequest.ref.key, focusRequest.ref.index);
    if (!info) return;
    select({ key: info.key, index: info.index, id: info.id, tags: info.tags });
    const dir = camera.position.clone().sub(controls.target).normalize();
    go(info.center.clone().addScaledVector(dir, Math.max(info.height * 4, 150)), info.center);
  }, [focusRequest]);

  useEffect(() => {
    if (!flyRequest.seq || !controls) return;
    const d = flyRequest.distance;
    const y = tileManager.groundHeightAt(flyRequest.x, flyRequest.z) ?? controls.target.y;
    const target = new THREE.Vector3(flyRequest.x, y, flyRequest.z);
    const position = new THREE.Vector3(flyRequest.x, y + d * 0.55, flyRequest.z + d * 0.6);
    if (flyRequest.instant) {
      goal.current = null;
      camera.position.copy(position);
      controls.target.copy(target);
      controls.update();
      invalidate();
      return;
    }
    go(position, target);
  }, [flyRequest]);

  // Edit mode views (numpad): the same target and distance, seen from one side
  useEffect(() => {
    if (!viewRequest.seq || !controls) return;
    const target = goal.current?.target ?? controls.target.clone();
    const d = (goal.current?.position ?? camera.position).distanceTo(target);
    // never quite level with the ground nor straight down (the controls' limits)
    const dirs: Record<string, THREE.Vector3> = {
      top: new THREE.Vector3(0, 1, 0.001),
      bottom: new THREE.Vector3(0, 1, 0.001),
      front: new THREE.Vector3(0, 0.02, 1),
      back: new THREE.Vector3(0, 0.02, -1),
      right: new THREE.Vector3(1, 0.02, 0),
      left: new THREE.Vector3(-1, 0.02, 0),
    };
    go(target.clone().add(dirs[viewRequest.direction].normalize().multiplyScalar(d)), target);
  }, [viewRequest]);

  // Local buildings, floor picker: the camera at the floor's height (plus eye height), level, looking the way it
  // looked (same place and distance to the target); null: back over the buildings
  useEffect(() => {
    if (!levelRequest.seq || !controls) return;
    const { center } = useLocalStore.getState();
    // standing on a balcony the walls are closer than the usual near plane (1 unit, 2.2 m): they would be cut
    // off. Nearer walls need a finer near plane; the map keeps the usual one.
    const cam = camera as THREE.PerspectiveCamera;
    const near = levelRequest.height === null ? MAP_NEAR : levelRequest.unit ? BALCONY_NEAR : FLOOR_NEAR;
    if (cam.near !== near) {
      cam.near = near;
      cam.updateProjectionMatrix();
    }
    if (levelRequest.height === null) {
      controls.maxPolarAngle = 1.35;
      if (center) goToPlace(center.lat, center.lng, 320);
      return;
    }
    controls.maxPolarAngle = Math.PI;
    if (levelRequest.unit) {
      // a flat's balcony: stand on it, looking straight out
      const pose = localBuildings.balconyPose(levelRequest.unit.building, levelRequest.unit.n, levelRequest.height);
      if (pose) {
        go(pose.position, pose.target);
        return;
      }
    }
    const from = goal.current?.position ?? camera.position;
    const at = goal.current?.target ?? controls.target;
    const ground = localBuildings.groundTop; // the ground the floors are measured from (0 without terrain)
    const y = ground + (levelRequest.height + EYE_HEIGHT_M) * TRUE_Y; // the project is drawn at true proportions
    const pose = floorViewPose(from, at, y);
    go(new THREE.Vector3(pose.position.x, pose.position.y, pose.position.z), new THREE.Vector3(pose.target.x, pose.target.y, pose.target.z));
  }, [levelRequest]);

  useEffect(() => {
    if (!frameRequest.seq || !controls) return;
    const center = new THREE.Vector3(frameRequest.x, frameRequest.y, frameRequest.z);
    const dir = (goal.current?.position ?? camera.position).clone().sub(goal.current?.target ?? controls.target).normalize();
    go(center.clone().addScaledVector(dir, Math.max(frameRequest.radius * 2.6, 25)), center);
  }, [frameRequest]);

  useFrame((_, delta) => {
    const g = goal.current;
    if (g) {
      camera.position.lerp(g.position, 0.15);
      if (controls) {
        controls.target.lerp(g.target, 0.15);
        controls.update();
      }
      if (camera.position.distanceTo(g.position) < 0.5) goal.current = null;
      invalidate();
    }
    const pad = useLocalStore.getState().pad;
    const a = { left: arrows.current.left || pad.left, right: arrows.current.right || pad.right, up: arrows.current.up || pad.up, down: arrows.current.down || pad.down, shift: arrows.current.shift };
    if (controls && (a.left || a.right || a.up || a.down)) {
      const dt = Math.min(delta, 0.1);
      const fast = a.shift ? 3 : 1;
      const m = keyMove(camera.position, controls.target, { turn: ((a.right ? 1 : 0) - (a.left ? 1 : 0)) * TURN_RATE * fast, walk: ((a.up ? 1 : 0) - (a.down ? 1 : 0)) * WALK_SPEED * fast }, dt);
      // never walk into a building (a balcony's own space is open); the way out stays free
      const blocked = a.up !== a.down && localBuildings.blocksWalk(camera.position, new THREE.Vector3(m.position.x, m.position.y, m.position.z));
      if (blocked) {
        // the turn still applies, from where the camera stands
        const t = keyMove(camera.position, controls.target, { turn: ((a.right ? 1 : 0) - (a.left ? 1 : 0)) * TURN_RATE * fast, walk: 0 }, dt);
        controls.target.set(t.target.x, t.target.y, t.target.z);
      } else {
        camera.position.set(m.position.x, m.position.y, m.position.z);
        controls.target.set(m.target.x, m.target.y, m.target.z);
      }
      controls.update();
      invalidate();
    }
    cameraAnimating = goal.current !== null;
    savedView.position.copy(camera.position);
    if (controls) savedView.target.copy(controls.target);
  });

  return null;
}

/** dev only: lets the benchmark script drive the camera and read tile stats */
function DevHook() {
  const get = useThree((s) => s.get);
  useEffect(() => {
    if (import.meta.env.DEV) Object.assign(window as any, { __r3f: { get }, __tiles: tileManager, __areaStore: useAreaStore, __viewStore: useViewStore, __goToPlace: goToPlace, __editStore: useEditStore, __editLayer: editLayer, __reviewOverlay: reviewOverlay, __localBuildings: localBuildings, __localStore: useLocalStore });
  }, [get]);
  return null;
}

/** `children` are drawn inside the Canvas, with the tiles (the embedded map's host overlays, src/embed) */
export function Space({ children }: { children?: ReactNode } = {}) {
  const level = useViewStore((s) => s.level);
  const editing = useEditStore((s) => s.active);
  const levelView = useLocalStore((s) => s.levelView);
  const dark = useThemeStore((s) => s.dark);
  const background = SCENE_COLORS[dark ? "dark" : "light"].background;
  // a night scene: dimmer lights, so dark materials stay dark under the bright city environment
  const light = dark ? SCENE_COLORS.dark.light : 1;
  const cfg = LEVELS[level];
  const maxDpr = Math.min(cfg.dpr, window.devicePixelRatio || 1);
  const [dpr, setDpr] = useState(maxDpr);
  useEffect(() => setDpr(maxDpr), [maxDpr]);
  const glOptions = useMemo(() => ({ antialias: cfg.antialias, powerPreference: "high-performance" as const }), [cfg.antialias]);

  return (
    <Canvas
      // a new WebGL context is needed to switch antialiasing
      key={cfg.antialias ? "aa" : "no-aa"}
      frameloop="demand"
      dpr={dpr}
      gl={glOptions}
      camera={{ fov: 60, near: MAP_NEAR, far: 6000, position: DEFAULT_CAMERA.toArray() }}
    >
      {/* adaptive resolution: lower the pixel ratio while frames are slow, restore it when they recover */}
      <PerformanceMonitor
        onDecline={() => setDpr((d) => Math.max(1, +(d * 0.75).toFixed(2)))}
        onIncline={() => setDpr((d) => Math.min(maxDpr, +(d * 1.25).toFixed(2)))}
      />
      <color attach="background" args={[background]} />
      <ambientLight intensity={(Math.PI / 2) * light} />
      <spotLight position={[10, 10, 10]} angle={0.15} penumbra={1} decay={0} intensity={Math.PI * light} />
      <pointLight position={[-10, -10, -10]} decay={0} intensity={Math.PI * light} />
      {!cfg.pbr && <directionalLight position={[300, 800, 400]} intensity={1.2 * light} />}
      <MapControls
        makeDefault
        enableDamping
        dampingFactor={0.12}
        screenSpacePanning={false}
        maxPolarAngle={editing ? Math.PI / 2 - 0.01 : levelView ? Math.PI : 1.35}
        // looking from a floor: dragging looks around from where the camera stands (CameraRig), nothing moves it
        enableRotate={!levelView || editing}
        enablePan={!levelView || editing}
        enableZoom={!levelView || editing}
        minDistance={editing ? 3 : 20}
        maxDistance={cfg.maxDistance}
      />
      <TileLayer />
      <OverlayLayers />
      <AltitudeReadout />
      {children}
      <Picker />
      <EditInput />
      <CameraRig />
      <DevHook />
      {cfg.pbr && <Environment preset="city" environmentIntensity={light} />}
    </Canvas>
  );
}
