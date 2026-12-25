// The podium of the Legacy project (public/data/legacy.json `podium`, traced from the landscape plan by
// local/podium-from-plan.mjs): the deck the towers stand on, the roads, lawns, courts, plazas, play areas, ponds,
// gazebos, gates, trees. Flat areas are drawn a few centimetres apart in the order
// of LAYER (with a depth offset, so they do not flicker from far away); a few have a height (steps, cabins, boards).
// Nothing here is uploaded or sent to the API.

import * as THREE from "three";
import { H_UNIT_M, TRUE_Y, toScene } from "../tiles/geo";
import type { TileManager } from "../tiles/TileManager";
import { clearGroup, solidMaterial } from "./solids";

type LngLat = [number, number];
export type PodiumArea = { kind: string; ring: LngLat[]; n?: number; name?: string; h?: number; color?: string };
export type PodiumFile = {
  level: number;
  areas: PodiumArea[];
  gazebos: { at: LngLat; r: number }[];
  portals: { a: LngLat; b: LngLat; h: number }[];
  /** lng, lat, crown radius (m) */
  trees: [number, number, number][];
};

/** colour and drawing order of each kind of area (higher layers are drawn over lower ones) */
export const KINDS: Record<string, { color: string; layer: number }> = {
  deck: { color: "#7da653", layer: 0 },
  lawn: { color: "#5f9d3a", layer: 1 },
  road: { color: "#8e9094", layer: 2 },
  paving: { color: "#cfcac0", layer: 3 },
  plaza: { color: "#ddd5c6", layer: 3 },
  tiles: { color: "#b9b9bd", layer: 3 },
  sand: { color: "#cfb487", layer: 3 },
  drive: { color: "#a7a39b", layer: 3 },
  terracotta: { color: "#b8694a", layer: 3 },
  play: { color: "#f0b43c", layer: 3 },
  garden: { color: "#9cc56a", layer: 3 },
  planting: { color: "#4f8f3a", layer: 3 },
  water: { color: "#46a6dc", layer: 3 },
  rink: { color: "#d4553f", layer: 3 },
  "court-red": { color: "#c2473f", layer: 3 },
  "court-green": { color: "#3d9a55", layer: 4 },
  "court-yellow": { color: "#e8c34e", layer: 3 },
  "court-blue": { color: "#2f66b8", layer: 4 },
  lane: { color: "#c9cbce", layer: 4 },
  path: { color: "#efe9dc", layer: 4 },
  dot: { color: "#e5483b", layer: 5 },
  line: { color: "#f2f2f2", layer: 5 },
  steps: { color: "#a9a39a", layer: 3 },
  board: { color: "#3b3f45", layer: 4 },
  block: { color: "#b9744f", layer: 3 },
  shelter: { color: "#6b4a3a", layer: 4 },
};
/** the height step between layers (m) */
const LAYER_STEP = 0.03;

/** a horizontal size in m as scene units (heights are in m: the group squeezes them to TRUE_Y about the ground) */
const h = (m: number) => m / H_UNIT_M;

const TREE_COLORS = ["#3f7d34", "#4b8c3a", "#35702f", "#5a9a42", "#2f6b3a"];

export class LocalPodium {
  readonly group = new THREE.Group();
  private file: PodiumFile | null = null;
  private built = { originId: -1, ground: NaN, pbr: null as boolean | null };
  private materials = new Map<string, THREE.Material>();

  constructor(
    private tm: TileManager,
    private groundTop: () => number,
  ) {
    this.group.name = "local-podium";
  }

  async load(url = "/data/legacy.json") {
    const res = await fetch(url);
    if (!res.ok) return;
    const file = (await res.json()) as { podium?: PodiumFile };
    if (!file.podium) return;
    this.file = file.podium;
    this.built.originId = -1;
    this.tm.onChange();
  }

  private material(key: string, color: string, layer: number, pbr: boolean) {
    let m = this.materials.get(key);
    if (!m) {
      m = solidMaterial(pbr, { color, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -layer, polygonOffsetUnits: -layer });
      this.materials.set(key, m);
    }
    return m;
  }

  private dispose() {
    clearGroup(this.group);
    for (const m of this.materials.values()) m.dispose();
    this.materials.clear();
  }

  private scene(p: LngLat): [number, number] {
    return toScene(this.tm.origin, p[1], p[0]);
  }

  private build(file: PodiumFile, ground: number, pbr: boolean) {
    this.dispose();
    const top = ground + file.level;
    this.group.scale.y = TRUE_Y;
    this.group.position.y = ground * (1 - TRUE_Y);
    for (const a of file.areas) {
      const kind = KINDS[a.kind] ?? { color: "#cccccc", layer: 3 };
      const pts = a.ring.map((p) => this.scene(p));
      const shape = new THREE.Shape(pts.map(([x, z]) => new THREE.Vector2(x, -z)));
      const deck = a.kind === "deck";
      const height = deck ? file.level : (a.h ?? 0);
      const geometry = height > 0 ? new THREE.ExtrudeGeometry(shape, { depth: height, bevelEnabled: false }) : new THREE.ShapeGeometry(shape);
      geometry.rotateX(-Math.PI / 2); // shape (x, -z) in the XY plane -> the ground; extrusion -> up
      const color = a.color ?? kind.color;
      const mesh = new THREE.Mesh(geometry, this.material(`${a.kind}|${color}`, color, kind.layer, pbr));
      mesh.position.y = deck ? ground : top + kind.layer * LAYER_STEP;
      mesh.name = a.name ? `${a.n ?? ""} ${a.name}`.trim() : a.kind;
      this.group.add(mesh);
    }
    this.addGazebos(file, top, pbr);
    this.addPortals(file, top, pbr);
    this.addTrees(file, top, pbr);
  }

  private addGazebos(file: PodiumFile, top: number, pbr: boolean) {
    const wood = this.material("wood", "#8a5a3c", 0, pbr);
    const roof = this.material("roof", "#c9573f", 0, pbr);
    const floor = this.material("gazebo-floor", "#e2dccf", 1, pbr);
    for (const g of file.gazebos) {
      const [x, z] = this.scene(g.at);
      const base = new THREE.Mesh(new THREE.CylinderGeometry(h(g.r), h(g.r), 0.25, 6), floor);
      base.position.set(x, top + 0.12, z);
      this.group.add(base);
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2;
        const post = new THREE.Mesh(new THREE.CylinderGeometry(h(0.12), h(0.12), 2.8, 6), wood);
        post.position.set(x + Math.cos(a) * h(g.r) * 0.85, top + 1.65, z + Math.sin(a) * h(g.r) * 0.85);
        this.group.add(post);
      }
      const cap = new THREE.Mesh(new THREE.ConeGeometry(h(g.r) * 1.15, 1.4, 6), roof);
      cap.position.set(x, top + 2.8 + 0.7, z);
      this.group.add(cap);
    }
  }

  /** a gate: two pillars and a beam across */
  private addPortals(file: PodiumFile, top: number, pbr: boolean) {
    const stone = this.material("gate", "#d8d2c4", 0, pbr);
    for (const p of file.portals) {
      const [ax, az] = this.scene(p.a);
      const [bx, bz] = this.scene(p.b);
      for (const [x, z] of [[ax, az], [bx, bz]]) {
        const pillar = new THREE.Mesh(new THREE.BoxGeometry(h(0.7), p.h, h(0.7)), stone);
        pillar.position.set(x, top + p.h / 2, z);
        this.group.add(pillar);
      }
      const len = Math.hypot(bx - ax, bz - az);
      const beam = new THREE.Mesh(new THREE.BoxGeometry(len, 0.6, h(0.6)), stone);
      beam.position.set((ax + bx) / 2, top + p.h - 0.3, (az + bz) / 2);
      beam.rotation.y = -Math.atan2(bz - az, bx - ax);
      this.group.add(beam);
    }
  }

  private addTrees(file: PodiumFile, top: number, pbr: boolean) {
    const n = file.trees.length;
    if (!n) return;
    const crown = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 1), solidMaterial(pbr, { color: "#ffffff" }), n);
    const trunk = new THREE.InstancedMesh(new THREE.CylinderGeometry(h(0.18), h(0.25), 1, 6), this.material("trunk", "#6b4e37", 0, pbr), n);
    this.materials.set("crown", crown.material as THREE.Material);
    const m = new THREE.Matrix4();
    const color = new THREE.Color();
    file.trees.forEach(([lng, lat, r], i) => {
      const [x, z] = toScene(this.tm.origin, lat, lng);
      const trunkH = r * 0.9;
      m.compose(new THREE.Vector3(x, top + trunkH / 2, z), new THREE.Quaternion(), new THREE.Vector3(1, trunkH, 1));
      trunk.setMatrixAt(i, m);
      m.compose(new THREE.Vector3(x, top + trunkH + r * 0.7, z), new THREE.Quaternion(), new THREE.Vector3(h(r), r * 0.85, h(r)));
      crown.setMatrixAt(i, m);
      crown.setColorAt(i, color.set(TREE_COLORS[i % TREE_COLORS.length]));
    });
    crown.instanceMatrix.needsUpdate = true;
    if (crown.instanceColor) crown.instanceColor.needsUpdate = true;
    this.group.add(trunk, crown);
  }

  /** each frame: rebuild when the scene origin or the ground moved */
  update() {
    const file = this.file;
    if (!file) return;
    const ground = this.groundTop();
    const pbr = this.tm.config.pbr;
    const b = this.built;
    if (b.originId !== this.tm.originId || b.ground !== ground || b.pbr !== pbr) {
      this.build(file, ground, pbr);
      this.built = { originId: this.tm.originId, ground, pbr };
    }
  }
}
