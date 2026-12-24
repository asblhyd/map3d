// Plaster facade with openings for a local building (LocalBuildings.ts): every wall of a prism gets one texture
// strip a floor high (repeated up the wall) with the windows, vents and balconies of that wall painted on it.
// The openings come from the floor plan (local/buildings.json). The texture is see-through where an opening is
// (alpha test) and `recessGeometry` builds what is behind it: window reveals and glass set back from the wall,
// balconies recessed into the building (as deep as the plan says) with side walls, floor, ceiling and a sliding door.

import * as THREE from "three";
import { toLocal, type MeshData } from "@/contrib/mesh";
import type { LngLat } from "@/contrib/validate";
import { triangulateMesh } from "../meshGeometry";
import { placedY } from "./solids";

export type Opening = { p: LngLat; w: number; kind: "window" | "vent" | "balcony"; /** m into the building, from the plan (default: DEPTH[kind]) */ d?: number; /** the flat it belongs to (balconies), as numbered on the plan */ unit?: number };
/** an opening on one wall: `u` m along it (from the wall's first corner), `w` m wide */
export type WallOpening = { u: number; w: number; kind: Opening["kind"]; d?: number; unit?: number };

/** texture px per m */
const PX_PER_M = 48;
const MAX_TEX = 4096;

/** how far each kind of opening is set back from the wall face (m) */
export const DEPTH = { window: 0.2, vent: 0.1, balcony: 2.5 };
/** sill and head of windows and vents (m above the floor level); a balcony is open from its railing up */
const SILL_HEAD = { window: [0.9, 3.0], vent: [1.5, 2.1] };
/** a window's fixed lower panel, above the sill (m), as in the rendering */
const PANEL = 0.55;
const SLAB = 0.18;
const RAILING = 1.2;

/** where an opening sits on a wall of length `len` (m from the wall's first corner), null if it would not fit */
export function openingSpan(o: WallOpening, len: number) {
  const w = Math.min(o.w, len - 0.3);
  if (w < 0.3) return null;
  return { x0: Math.max(0.15, Math.min(len - 0.15 - w, o.u - w / 2)), w };
}

const wall = (mesh: MeshData, k: number) => {
  const n = mesh.verts.length / 3 / 2;
  const j = (k + 1) % n;
  const [ax, az] = [mesh.verts[3 * k], mesh.verts[3 * k + 2]];
  const [bx, bz] = [mesh.verts[3 * j], mesh.verts[3 * j + 2]];
  return { ax, az, bx, bz, len: Math.hypot(bx - ax, bz - az) };
};

/** +1 when the bottom ring runs counter-clockwise in the x-z plane (outward is then to the right of a wall's direction) */
function ringSign(mesh: MeshData) {
  let area = 0;
  for (let k = 0; k < mesh.verts.length / 6; k++) {
    const { ax, az, bx, bz } = wall(mesh, k);
    area += ax * bz - bx * az;
  }
  return area > 0 ? 1 : -1;
}

/** wall k: its first corner (a), unit direction (e), unit outward normal (n), all in the mesh frame (m) */
export function wallFrame(mesh: MeshData, k: number) {
  const { ax, az, bx, bz, len } = wall(mesh, k);
  const ex = (bx - ax) / len;
  const ez = (bz - az) / len;
  const sgn = ringSign(mesh);
  return { ax, az, ex, ez, nx: sgn * ez, nz: -sgn * ex, len };
}

export const wallLengths = (mesh: MeshData) => Array.from({ length: mesh.verts.length / 6 }, (_, k) => wall(mesh, k).len);

/** each opening goes to the wall (an edge k -> k+1 of the bottom ring) it lies on; one further than 1 m from any wall is dropped */
export function wallOpenings(mesh: MeshData, openings: Opening[]): WallOpening[][] {
  const n = mesh.verts.length / 6;
  const walls: WallOpening[][] = Array.from({ length: n }, () => []);
  for (const o of openings) {
    const [px, pz] = toLocal(mesh.anchor, o.p);
    let best = -1;
    let bestD = 1;
    let bestU = 0;
    for (let k = 0; k < n; k++) {
      const { ax, az, bx, bz, len } = wall(mesh, k);
      if (len < 0.3) continue;
      const ex = (bx - ax) / len;
      const ez = (bz - az) / len;
      const t = (px - ax) * ex + (pz - az) * ez;
      const d = Math.abs((px - ax) * ez - (pz - az) * ex);
      if (t < -0.2 || t > len + 0.2 || d >= bestD) continue;
      best = k;
      bestD = d;
      bestU = t;
    }
    if (best >= 0) walls[best].push({ u: bestU, w: o.w, kind: o.kind, d: o.d, unit: o.unit });
  }
  return walls;
}

/** Palette read off the project's rendering (marketing image): warm cream frames and walls, tan side walls, bronze and
 *  brown for railings and soffits, slate glass, near-black navy for the finned strips */
export const PALETTE = {
  cream: "#e4d0b6",
  frame: "#f0e2cb",
  shadow: "#a8957b",
  tan: "#cdaa86",
  bronze: "#6e5b50",
  dark: "#4a403f",
  navy: "#383a46",
  fin: "#8a6a4d",
  slate: "#4c5260",
};

/**
 * How a wall is dressed: "face" has balconies (cream grid with framed openings), "tan" has windows only (the side
 * walls), "fin" has no opening at all (dark vertical fins, the strips down the notch of each tower).
 */
export function wallStyle(ops: WallOpening[]): "face" | "tan" | "fin" {
  if (ops.some((o) => o.kind === "balcony")) return "face";
  return ops.length ? "tan" : "fin";
}

/** one wall: walls dressed after the rendering, a slab line at the foot of every floor, and its openings (m above the floor level) */
export function wallTexture(len: number, floorH: number, ops: WallOpening[]) {
  const W = Math.max(8, Math.min(MAX_TEX, Math.round(len * PX_PER_M)));
  const H = Math.round(floorH * PX_PER_M);
  const sx = W / len;
  const sy = H / floorH;
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const g = canvas.getContext("2d")!;
  const Y = (m: number) => H - m * sy;
  const style = wallStyle(ops);

  if (style === "fin") {
    // dark navy with bronze fins every 0.3 m
    g.fillStyle = PALETTE.navy;
    g.fillRect(0, 0, W, H);
    g.fillStyle = PALETTE.fin;
    for (let x = 0.12; x < len; x += 0.3) g.fillRect(x * sx, 0, 0.05 * sx, H);
    g.fillStyle = "rgba(0,0,0,0.25)";
    g.fillRect(0, Y(0.18), W, 0.18 * sy);
  } else {
    g.fillStyle = style === "tan" ? PALETTE.tan : PALETTE.cream;
    g.fillRect(0, 0, W, H);
    g.fillStyle = PALETTE.frame; // the slab edge: a light band with a shadow under it
    g.fillRect(0, Y(0.3), W, 0.3 * sy);
    g.fillStyle = PALETTE.shadow;
    g.fillRect(0, Y(0.3), W, 1.5);
  }

  for (const o of ops) {
    const span = openingSpan(o, len);
    if (!span) continue;
    const { x0, w } = span;
    const x = x0 * sx;
    const ww = w * sx;
    const [sill, head] = o.kind === "balcony" ? [RAILING, floorH] : SILL_HEAD[o.kind];
    // a light frame round the opening, like the grid of the rendering
    const fr = (o.kind === "balcony" ? 0.22 : o.kind === "window" ? 0.05 : 0.1) * sx;
    g.fillStyle = PALETTE.frame;
    g.fillRect(x - fr, Y(head) - (o.kind === "balcony" ? 0 : fr), ww + 2 * fr, (head - sill) * sy + (o.kind === "balcony" ? 0 : 2 * fr));
    g.fillStyle = PALETTE.shadow;
    g.fillRect(x - fr, Y(head) - (o.kind === "balcony" ? 0 : fr), 1.5, (head - sill) * sy + (o.kind === "balcony" ? 0 : 2 * fr));
    if (o.kind === "balcony") {
      // railing: horizontal bronze bars with gaps (see-through), a solid upstand at the foot
      g.fillStyle = PALETTE.frame;
      g.fillRect(x, Y(0.42), ww, (0.42 - SLAB) * sy);
      g.fillStyle = PALETTE.bronze;
      for (const [h, t] of [[1.2, 0.07], [0.95, 0.035], [0.72, 0.035]] as const) g.fillRect(x, Y(h), ww, t * sy);
      g.fillStyle = PALETTE.shadow;
      g.fillRect(x, Y(0.42), ww, 1.5);
      g.fillStyle = PALETTE.bronze; // posts
      g.fillRect(x, Y(RAILING), 0.04 * sx, (RAILING - SLAB) * sy);
      g.fillRect(x + ww - 0.04 * sx, Y(RAILING), 0.04 * sx, (RAILING - SLAB) * sy);
      g.clearRect(x, 0, ww, Y(RAILING));
      // the clear gaps between the bars and above the rail: see-through (the recess shows)
      g.clearRect(x + 0.04 * sx, Y(1.2 - 0.07), ww - 0.08 * sx, (1.2 - 0.07 - 0.95 - 0.035) * sy);
      g.clearRect(x + 0.04 * sx, Y(0.95 - 0.035), ww - 0.08 * sx, (0.95 - 0.035 - 0.72 - 0.035) * sy);
      g.clearRect(x + 0.04 * sx, Y(0.72 - 0.035), ww - 0.08 * sx, (0.72 - 0.035 - 0.42) * sy);
    } else {
      g.clearRect(x, Y(head), ww, (head - sill) * sy);
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 8;
  return tex;
}

/**
 * A prism with one group per wall (u 0..1 along it, v = floors up) and a last group for the roof; the ground
 * offset is baked in as in solidGeometry.
 */
export function plasterGeometry(mesh: MeshData, ground: [number, number], total: number, floorH: number) {
  const n = mesh.verts.length / 6;
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  const v = (i: number) => [mesh.verts[3 * i], placedY(mesh.verts[3 * i + 1], ground), mesh.verts[3 * i + 2]];
  const floors = total / floorH;
  const starts: number[] = [];
  for (let k = 0; k < n; k++) {
    const j = (k + 1) % n;
    const a = v(k);
    const b = v(j);
    const base = pos.length / 3;
    starts.push(idx.length);
    pos.push(...a, ...b, b[0], v(n + j)[1], b[2], a[0], v(n + k)[1], a[2]);
    uv.push(0, 0, 1, 0, 1, floors, 0, floors);
    idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  const wallsEnd = idx.length;
  const roofBase = pos.length / 3;
  for (let i = 0; i < n; i++) {
    pos.push(...v(n + i));
    uv.push(0, 0);
  }
  for (const t of triangulateMesh({ verts: mesh.verts, faces: [mesh.faces[1]] })) idx.push(roofBase + (t - n));
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  for (let k = 0; k < n; k++) g.addGroup(starts[k], 6, k);
  g.addGroup(wallsEnd, idx.length - wallsEnd, n);
  g.computeBoundingBox();
  g.computeBoundingSphere();
  return g;
}

type Part = { pos: number[]; col: number[]; idx: number[] };
const newPart = (): Part => ({ pos: [], col: [], idx: [] });
const color = new THREE.Color();

function quad(part: Part, a: number[], b: number[], c: number[], d: number[], hex = "#ffffff") {
  const base = part.pos.length / 3;
  color.set(hex);
  for (const p of [a, b, c, d]) {
    part.pos.push(...p);
    part.col.push(color.r, color.g, color.b);
  }
  part.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
}

/**
 * What is behind the see-through openings of `wallTexture`, for every floor: window and vent reveals with the pane
 * set back, and recessed balconies. Two groups: 0 = plaster (vertex colours), 1 = glass. Null when there is no opening.
 */
export function recessGeometry(mesh: MeshData, ground: [number, number], floorH: number, total: number, walls: WallOpening[][]) {
  const n = mesh.verts.length / 6;
  const floors = Math.round(total / floorH);
  const yb = placedY(mesh.verts[1], ground);
  const A = newPart();
  const B = newPart();
  for (let k = 0; k < n; k++) {
    const ops = walls[k] ?? [];
    if (!ops.length) continue;
    const { ax, az, ex, ez, nx, nz, len } = wallFrame(mesh, k);
    for (const o of ops) {
      const span = openingSpan(o, len);
      if (!span) continue;
      const u0 = span.x0;
      const u1 = span.x0 + span.w;
      const d = o.d && o.d > 0.05 ? o.d : DEPTH[o.kind];
      for (let f = 0; f < floors; f++) {
        const y = yb + f * floorH;
        // u along the wall, h above the floor level, e inward from the wall face
        const P = (u: number, h: number, e: number) => [ax + ex * u - nx * e, y + h, az + ez * u - nz * e];
        const [h0, h1] = o.kind === "balcony" ? [SLAB, floorH] : SILL_HEAD[o.kind];
        if (o.kind === "balcony") {
          quad(A, P(u0, h0, d), P(u1, h0, d), P(u1, h1, d), P(u0, h1, d), "#b99a78"); // back wall
          quad(B, P(u0 + 0.15, h0, d - 0.03), P(u1 - 0.15, h0, d - 0.03), P(u1 - 0.15, 2.5, d - 0.03), P(u0 + 0.15, 2.5, d - 0.03)); // sliding door
          quad(A, P(u0, h0, 0), P(u0, h0, d), P(u0, h1, d), P(u0, h1, 0), "#a98b6b");
          quad(A, P(u1, h0, 0), P(u1, h0, d), P(u1, h1, d), P(u1, h1, 0), "#a98b6b");
          quad(A, P(u0, h0, 0), P(u1, h0, 0), P(u1, h0, d), P(u0, h0, d), "#8a7360"); // floor
          quad(A, P(u0, h1, 0), P(u1, h1, 0), P(u1, h1, d), P(u0, h1, d), "#6e5b50"); // ceiling
        } else {
          quad(o.kind === "window" ? B : A, P(u0, h0, d), P(u1, h0, d), P(u1, h1, d), P(u0, h1, d), "#5a606c"); // pane / louvre
          quad(A, P(u0, h0, 0), P(u0, h0, d), P(u0, h1, d), P(u0, h1, 0), "#d9bf9f");
          quad(A, P(u1, h0, 0), P(u1, h0, d), P(u1, h1, d), P(u1, h1, 0), "#d9bf9f");
          quad(A, P(u0, h0, 0), P(u1, h0, 0), P(u1, h0, d), P(u0, h0, d), "#d9bf9f"); // sill
          quad(A, P(u0, h1, 0), P(u1, h1, 0), P(u1, h1, d), P(u0, h1, d), "#cbb99d");
          if (o.kind === "window") {
            // the rendering's dark bronze frame: a vertical mullion (wide windows) and a transom above the fixed lower panel
            const bar = (ua: number, ub: number, ha: number, hb: number) => quad(A, P(ua, ha, d - 0.03), P(ub, ha, d - 0.03), P(ub, hb, d - 0.03), P(ua, hb, d - 0.03), "#3a302c");
            if (span.w > 1.0) bar((u0 + u1) / 2 - 0.03, (u0 + u1) / 2 + 0.03, h0, h1);
            bar(u0, u1, h0 + PANEL - 0.03, h0 + PANEL + 0.03);
            bar(u0, u0 + 0.05, h0, h1);
            bar(u1 - 0.05, u1, h0, h1);
            bar(u0, u1, h1 - 0.05, h1);
            bar(u0, u1, h0, h0 + 0.05);
          }
        }
      }
    }
  }
  if (!A.pos.length && !B.pos.length) return null;
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute([...A.pos, ...B.pos], 3));
  g.setAttribute("color", new THREE.Float32BufferAttribute([...A.col, ...B.col], 3));
  const off = A.pos.length / 3;
  g.setIndex([...A.idx, ...B.idx.map((i) => i + off)]);
  g.addGroup(0, A.idx.length, 0);
  g.addGroup(A.idx.length, B.idx.length, 1);
  g.computeBoundingBox();
  g.computeBoundingSphere();
  return g;
}
