// Buildings that are not in the map tiles (the Legacy project): extruded footprints read from public/data/legacy.json,
// e.g. a project that is not built yet. Nothing here is uploaded or sent to the API; the file is a static file of the
// site. Drawn like the review overlay (solids.ts).

import * as THREE from "three";
import { prismToMesh, type MeshData } from "@/contrib/mesh";
import type { LngLat } from "@/contrib/validate";
import localStart from "virtual:local-start";
import { TRUE_Y } from "../tiles/geo";
import { useLocalStore, type FloorGroup, type UnitGroup } from "@/state/localStore";
import type { TileManager } from "../tiles/TileManager";
import { triangulateMesh } from "../meshGeometry";
import { DEPTH, openingSpan, plasterGeometry, recessGeometry, wallFrame, wallLengths, wallOpenings, wallTexture, type Opening, type WallOpening } from "./LocalFacade";
import { clearGroup, frameMatrix, groundUnder, placedY, solidGeometry, solidMaterial } from "./solids";

/** a prism standing on the ground (`height`) or on a level above it (`base` to `top`, m above the ground) */
type Part = {
  name?: string;
  footprint: LngLat[];
  height?: number;
  base?: number;
  top?: number;
  /**
   * "glass": a curtain-wall facade on the walls (slab levels in `floors`, m above `base`), plain roof.
   * "plaster": plaster walls, `floorH` m per floor, with the `openings` (windows, vents, balconies) painted on.
   */
  style?: "glass" | "plaster";
  floors?: number[];
  floorH?: number;
  openings?: Opening[];
  /** target width of a facade bay (m); each wall is divided into a whole number of bays */
  bay?: number;
};
type LocalFile = { /** OSM way ids drawn by the map tiles that the local buildings replace: left out of the map */ hideOsm?: number[]; floors?: FloorGroup[]; units?: UnitGroup[]; buildings: ({ name: string } & (Part | { parts: Part[] }))[] };

/** while a ground tile is missing the shapes stand on y = 0; rebuilt at most this often until it arrives */
const GROUND_RETRY_MS = 400;

type Facade = { kind: "glass" | "plaster"; base: number; total: number; floors: number[]; bay: number; floorH: number; walls: WallOpening[][] };

/** px per m on the facade texture (vertical) and px per bay (horizontal) */
const TEX_PX_PER_M = 40;
const TEX_BAY_PX = 128;

/**
 * One facade bay, all the way up (so the slab levels land where the plan has them): glass in storeys, a darker
 * spandrel band at each slab, thin mullions at the bay edges and a transom about every 1.5 m. Repeats sideways.
 */
function facadeTexture(f: Facade) {
  const w = TEX_BAY_PX;
  const h = Math.max(64, Math.round(f.total * TEX_PX_PER_M));
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const g = canvas.getContext("2d")!;
  const y = (m: number) => h - (m / f.total) * h; // m above the base -> canvas y
  const sky = g.createLinearGradient(0, 0, 0, h);
  sky.addColorStop(0, "#9fd0e6");
  sky.addColorStop(1, "#4d8aa6");
  g.fillStyle = sky;
  g.fillRect(0, 0, w, h);
  // the plinth under the first floor level
  const levels = [...f.floors].sort((a, b) => a - b);
  if (levels.length) {
    g.fillStyle = "#6b7a82";
    g.fillRect(0, y(levels[0]), w, h - y(levels[0]));
  }
  // transoms, storey by storey
  g.strokeStyle = "rgba(235,248,255,0.4)";
  g.lineWidth = 1.2;
  for (let i = 0; i < levels.length; i++) {
    const lo = i === 0 ? 0 : levels[i - 1];
    const hi = levels[i];
    if (i === 0) continue;
    const n = Math.max(1, Math.round((hi - lo) / 1.5));
    for (let k = 1; k < n; k++) {
      const yy = y(lo + ((hi - lo) * k) / n);
      g.beginPath();
      g.moveTo(0, yy);
      g.lineTo(w, yy);
      g.stroke();
    }
  }
  // spandrel (slab edge) bands
  g.fillStyle = "#3a6277";
  for (const l of levels) {
    if (l <= 0.01) continue;
    g.fillRect(0, y(l + 0.25), w, (0.5 / f.total) * h);
  }
  // mullions on the bay edges
  g.fillStyle = "#1d2f38";
  g.fillRect(0, 0, 2, h);
  g.fillRect(w - 2, 0, 2, h);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.anisotropy = 8;
  return tex;
}

/**
 * A prism (prismToMesh) with its walls textured: group 0 the walls (u = bays along the wall, v = height / total),
 * group 1 the roof. Ground offset baked in, as solidGeometry does.
 */
function facadeGeometry(mesh: MeshData, ground: [number, number], f: Facade) {
  const n = mesh.verts.length / 3 / 2;
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  const v = (i: number) => [mesh.verts[3 * i], placedY(mesh.verts[3 * i + 1], ground), mesh.verts[3 * i + 2]];
  for (let k = 0; k < n; k++) {
    const j = (k + 1) % n;
    const a = v(k);
    const b = v(j);
    const len = Math.hypot(b[0] - a[0], b[2] - a[2]);
    const bays = Math.max(1, Math.round(len / f.bay));
    const base = pos.length / 3;
    pos.push(...a, ...b, b[0], v(n + j)[1], b[2], a[0], v(n + k)[1], a[2]);
    uv.push(0, 0, bays, 0, bays, 1, 0, 1);
    idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  const wallCount = idx.length;
  // roof: the top face (the second face of a prism), over its own copies of the ring
  const top = mesh.faces[1];
  const roofBase = pos.length / 3;
  for (let i = 0; i < n; i++) {
    const t = v(n + i);
    pos.push(...t);
    uv.push(0, 0);
  }
  const tri = triangulateMesh({ verts: mesh.verts, faces: [top] });
  for (const t of tri) idx.push(roofBase + (t - n));
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.addGroup(0, wallCount, 0);
  g.addGroup(wallCount, idx.length - wallCount, 1);
  g.computeBoundingBox();
  g.computeBoundingSphere();
  return g;
}

function facadeOf(p: Part, mesh: MeshData): Facade | null {
  if (!p.style) return null;
  const base = p.base ?? 0;
  const total = (p.top ?? p.height ?? 0) - base;
  return { kind: p.style, base, total, floors: p.floors ?? [], bay: p.bay ?? 2, floorH: p.floorH ?? 3, walls: p.style === "plaster" ? wallOpenings(mesh, p.openings ?? []) : [] };
}

/** the part as a mesh in meters; one above the ground is lifted by `base` (the ground rule of solids.ts lifts it with the rest) */
function partMesh(p: Part): MeshData {
  const base = p.base ?? 0;
  const mesh = prismToMesh(p.footprint, (p.top ?? p.height ?? 0) - base);
  if (base) for (let i = 1; i < mesh.verts.length; i += 3) mesh.verts[i] += base;
  return mesh;
}

export class LocalBuildings {
  readonly group = new THREE.Group();
  /** `building`: the parts of one building share the ground under its first part, so stacked parts stay joined on a slope */
  private shapes: { name: string; owner: string; building: number; mesh: MeshData; facade: Facade | null }[] = [];
  private dirty = false;
  /** the highest ground under the buildings (scene y; 0 without terrain): their floors are measured up from it */
  groundTop = 0;
  /** [lowest, highest] ground under each building (by name), as of the last build */
  private groundOf = new Map<string, [number, number]>();
  private recess: THREE.Material[] | null = null;
  private built = { originId: -1, terrain: false, ground: true, at: 0 };
  private materials: { solid: THREE.Material; edges: THREE.LineBasicMaterial } | null = null;
  /** facade materials per glass part: [walls with the curtain-wall texture, roof] */
  private glass = new Map<Facade, THREE.Material[]>();
  private pbr: boolean | null = null;
  private colors: unknown = null;

  constructor(private tm: TileManager) {
    this.group.name = "local-buildings";
  }

  async load(url = "/data/legacy.json") {
    const res = await fetch(url);
    if (!res.ok) return;
    const file = (await res.json()) as LocalFile;
    this.tm.setMasked(file.hideOsm ?? [], "local");
    useLocalStore.getState().setFloors(file.floors ?? [], localStart, file.units ?? []);
    this.shapes = file.buildings.flatMap((b, i) => ("parts" in b ? b.parts : [b]).map((p) => {
      const mesh = partMesh(p);
      return { name: p.name ?? b.name, owner: b.name, building: i, mesh, facade: facadeOf(p, mesh) };
    }));
    this.dirty = true;
    this.tm.onChange();
  }

  /** one material per wall (its own texture strip) and a roof material. Every material of these buildings is double-sided: with the camera inside one (a balcony, a lift-off through a wall) the walls show their inside instead of being see-through */
  private plasterMaterials(f: Facade, mesh: MeshData, pbr: boolean) {
    let m = this.glass.get(f);
    if (!m) {
      const lens = wallLengths(mesh);
      m = [...lens.map((len, k) => solidMaterial(pbr, { map: wallTexture(len, f.floorH, f.walls[k] ?? []), alphaTest: 0.5, side: THREE.DoubleSide })), solidMaterial(pbr, { color: "#b9ab97", side: THREE.DoubleSide })];
      this.glass.set(f, m);
    }
    return m;
  }

  /** behind the openings of the plaster walls: [plaster with vertex colours, glass] */
  private recessMaterials(pbr: boolean) {
    if (!this.recess) {
      const reveal = solidMaterial(pbr, { vertexColors: true, side: THREE.DoubleSide });
      // real glass: a light sky-blue tint with a little reflection (not near-black), so rooms read as lit behind it
      const pane = solidMaterial(pbr, { color: "#a9cfe3", side: THREE.DoubleSide, transparent: true, opacity: 0.85 });
      if (pane instanceof THREE.MeshStandardMaterial) {
        pane.metalness = 0.1;
        pane.roughness = 0.08;
        pane.emissive = new THREE.Color("#35546a");
      } else if (pane instanceof THREE.MeshLambertMaterial) pane.emissive = new THREE.Color("#35546a");
      this.recess = [reveal, pane];
    }
    return this.recess;
  }

  private glassMaterials(f: Facade, pbr: boolean) {
    let m = this.glass.get(f);
    if (!m) {
      const wall = solidMaterial(pbr, { map: facadeTexture(f), side: THREE.DoubleSide });
      if (wall instanceof THREE.MeshStandardMaterial) {
        // glass: smooth and reflective, so the city environment shows in it
        wall.metalness = 0.55;
        wall.roughness = 0.16;
      }
      m = [wall, solidMaterial(pbr, { color: "#8d9499", side: THREE.DoubleSide })];
      this.glass.set(f, m);
    }
    return m;
  }

  private disposeGlass() {
    for (const m of this.glass.values()) {
      for (const x of m) {
        (x as THREE.MeshStandardMaterial).map?.dispose();
        x.dispose();
      }
    }
    this.glass.clear();
    this.recess?.forEach((m) => m.dispose());
    this.recess = null;
  }

  /**
   * Where the camera stands to look out from a flat's balcony: on it, just behind the railing, at `height` m above
   * the building's ground floor datum plus the eye height, looking straight out (scene coordinates). Null when
   * that building has no balcony with that unit number.
   */
  balconyPose(building: string, unit: number, height: number, eye = 1.8, behindRailing = 0.8, reach = 100) {
    for (const s of this.shapes) {
      if (s.owner !== building || s.facade?.kind !== "plaster") continue;
      for (let k = 0; k < s.facade.walls.length; k++) {
        const o = s.facade.walls[k].find((x) => x.kind === "balcony" && x.unit === unit);
        if (!o) continue;
        const f = wallFrame(s.mesh, k);
        const span = openingSpan(o, f.len);
        if (!span) continue;
        const u = span.x0 + span.w / 2;
        const inset = Math.min(behindRailing, (o.d ?? DEPTH.balcony) - 0.3);
        const y = (this.groundOf.get(building)?.[1] ?? 0) + (height + eye) * TRUE_Y;
        const at = (back: number) => new THREE.Vector3(f.ax + f.ex * u - f.nx * back, y, f.az + f.ez * u - f.nz * back).applyMatrix4(frameMatrix(this.tm.origin, s.mesh.anchor));
        return { position: at(inset), target: at(-reach) };
      }
    }
    return null;
  }

  /**
   * Would a walk from `from` to `to` (scene points) take the camera into a building? True when `to` is inside a
   * footprint, below its roof, and `from` was not (so a camera that already is inside is never stuck). The open
   * balcony recesses are not solid: a camera on a balcony can walk about it, but not through the back wall.
   */
  blocksWalk(from: THREE.Vector3, to: THREE.Vector3) {
    return this.insideSolid(to) && !this.insideSolid(from);
  }

  private insideSolid(p: THREE.Vector3) {
    for (const s of this.shapes) {
      const m = frameMatrix(this.tm.origin, s.mesh.anchor);
      const x = (p.x - m.elements[12]) / m.elements[0];
      const z = (p.z - m.elements[14]) / m.elements[10];
      const n = s.mesh.verts.length / 6;
      let top = 0;
      for (let i = 0; i < s.mesh.verts.length; i += 3) top = Math.max(top, s.mesh.verts[i + 1]);
      const ground = this.groundOf.get(s.owner)?.[0] ?? 0;
      if (p.y > ground + top * TRUE_Y) continue;
      let inside = false;
      for (let i = 0, j = n - 1; i < n; j = i++) {
        const [xi, zi, xj, zj] = [s.mesh.verts[3 * i], s.mesh.verts[3 * i + 2], s.mesh.verts[3 * j], s.mesh.verts[3 * j + 2]];
        if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
      }
      if (!inside) continue;
      if (s.facade?.kind === "plaster" && s.facade.walls.some((w, k) => this.inRecess(s.mesh, w, k, x, z))) continue;
      return true;
    }
    return false;
  }

  /** is (x, z), mesh frame, in the open space of a balcony of wall k */
  private inRecess(mesh: MeshData, ops: WallOpening[], k: number, x: number, z: number) {
    const f = wallFrame(mesh, k);
    const u = (x - f.ax) * f.ex + (z - f.az) * f.ez;
    const v = (x - f.ax) * f.nx + (z - f.az) * f.nz; // outward: positive
    for (const o of ops) {
      if (o.kind !== "balcony") continue;
      const span = openingSpan(o, f.len);
      if (!span) continue;
      if (u > span.x0 + 0.1 && u < span.x0 + span.w - 0.1 && v < 0.1 && v > -((o.d ?? DEPTH.balcony) - 0.25)) return true;
    }
    return false;
  }

  update(now = performance.now()) {
    if (!this.shapes.length) return;
    const pbr = this.tm.config.pbr;
    if (this.pbr !== pbr || this.colors !== this.tm.colors || !this.materials) {
      if (this.materials) {
        this.materials.solid.dispose();
        this.materials.edges.dispose();
      }
      this.disposeGlass();
      const c = this.tm.colors;
      this.materials = { solid: solidMaterial(pbr, { color: c.building, side: THREE.DoubleSide }), edges: new THREE.LineBasicMaterial({ color: c.review }) };
      this.pbr = pbr;
      this.colors = this.tm.colors;
      this.dirty = true;
    }
    const b = this.built;
    const stale = b.originId !== this.tm.originId || b.terrain !== this.tm.terrain || (!b.ground && now - b.at > GROUND_RETRY_MS);
    if (!this.dirty && !stale) return;
    this.dirty = false;
    clearGroup(this.group);
    let groundReady = true;
    let top = -Infinity;
    const grounds = new Map<number, [number, number] | null>();
    for (const { building, owner, mesh, facade } of this.shapes) {
      const matrix = frameMatrix(this.tm.origin, mesh.anchor);
      if (!grounds.has(building)) {
        const g = groundUnder(this.tm, mesh.verts, matrix);
        if (!g) groundReady = false;
        else top = Math.max(top, g[1]);
        grounds.set(building, g);
        if (g) this.groundOf.set(owner, g);
      }
      const ground = grounds.get(building) ?? null;
      if (facade) {
        const wall =
          facade.kind === "plaster"
            ? new THREE.Mesh(plasterGeometry(mesh, ground ?? [0, 0], facade.total, facade.floorH), this.plasterMaterials(facade, mesh, pbr))
            : new THREE.Mesh(facadeGeometry(mesh, ground ?? [0, 0], facade), this.glassMaterials(facade, pbr));
        wall.matrixAutoUpdate = false;
        wall.matrix.copy(matrix);
        this.group.add(wall);
        const recess = facade.kind === "plaster" ? recessGeometry(mesh, ground ?? [0, 0], facade.floorH, facade.total, facade.walls) : null;
        if (recess) {
          const behind = new THREE.Mesh(recess, this.recessMaterials(pbr));
          behind.matrixAutoUpdate = false;
          behind.matrix.copy(matrix);
          this.group.add(behind);
        }
        continue;
      }
      const geometry = solidGeometry(mesh, ground ?? [0, 0]);
      const solid = new THREE.Mesh(geometry, this.materials.solid);
      solid.matrixAutoUpdate = false;
      solid.matrix.copy(matrix);
      const lines = new THREE.LineSegments(new THREE.EdgesGeometry(geometry, 20), this.materials.edges);
      lines.matrixAutoUpdate = false;
      lines.matrix.copy(matrix);
      this.group.add(solid, lines);
    }
    if (groundReady) this.groundTop = Number.isFinite(top) ? top : 0;
    // true proportions: heights (meshes are baked in m above the ground) are squeezed to TRUE_Y about the ground
    this.group.scale.y = TRUE_Y;
    this.group.position.y = this.groundTop * (1 - TRUE_Y);
    this.built = { originId: this.tm.originId, terrain: this.tm.terrain, ground: groundReady, at: now };
  }
}
