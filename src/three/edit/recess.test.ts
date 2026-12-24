import { describe, expect, it } from "vitest";
import { prismToMesh } from "@/contrib/mesh";
import { DEPTH, openingSpan, recessGeometry, wallLengths, type WallOpening } from "./LocalFacade";

const ring = (lng: number, lat: number, dx: number, dz: number): [number, number][] => {
  const kx = 111320 * Math.cos((lat * Math.PI) / 180);
  const pts: [number, number][] = [[0, 0], [dx, 0], [dx, dz], [0, dz]].map(([x, z]) => [lng + x / kx, lat + z / 111320]);
  return pts;
};

describe("recessGeometry", () => {
  for (const reversed of [false, true]) {
    it(`stays inside the building and goes in by the opening's depth (${reversed ? "clockwise" : "counter-clockwise"} footprint)`, () => {
      const pts = ring(78.5, 17.4, 40, 20);
      const mesh = prismToMesh(reversed ? [...pts].reverse() : pts, 9.45);
      const lens = wallLengths(mesh);
      const walls: WallOpening[][] = lens.map(() => []);
      walls[0] = [{ u: lens[0] / 2, w: 3, kind: "balcony", d: 2.6 }];
      walls[1] = [{ u: lens[1] / 2, w: 1.5, kind: "window" }];
      const g = recessGeometry(mesh, [0, 0], 3.15, 9.45, walls)!;
      expect(g).not.toBeNull();
      const pos = g.getAttribute("position");
      // the footprint box in the mesh frame
      const xs = Array.from({ length: mesh.verts.length / 3 }, (_, i) => mesh.verts[3 * i]);
      const zs = Array.from({ length: mesh.verts.length / 3 }, (_, i) => mesh.verts[3 * i + 2]);
      const [x0, x1, z0, z1] = [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)];
      for (let i = 0; i < pos.count; i++) {
        const [x, z] = [pos.getX(i), pos.getZ(i)];
        expect(x).toBeGreaterThan(x0 - 1e-4);
        expect(x).toBeLessThan(x1 + 1e-4);
        expect(z).toBeGreaterThan(z0 - 1e-4);
        expect(z).toBeLessThan(z1 + 1e-4);
        expect(pos.getY(i)).toBeGreaterThanOrEqual(-1e-6);
        expect(pos.getY(i)).toBeLessThanOrEqual(9.45 + 1e-6);
      }
      // 3 floors x (balcony 6 quads + window 8: pane, 4 reveals, mullion, 2 transoms)
      expect(pos.count / 4).toBe(3 * 17);
      expect(g.groups).toHaveLength(2);
      // the balcony goes in by its own depth: the deepest point is 2.6 m behind the wall it is on
      const inset = Array.from({ length: pos.count }, (_, i) => Math.min(pos.getX(i) - x0, x1 - pos.getX(i), pos.getZ(i) - z0, z1 - pos.getZ(i)));
      expect(Math.max(...inset)).toBeCloseTo(2.6, 3);
      expect(DEPTH.balcony).toBeGreaterThan(DEPTH.window);
    });
  }

  it("keeps an opening inside its wall", () => {
    expect(openingSpan({ u: 0.1, w: 2, kind: "window" }, 10)).toEqual({ x0: 0.15, w: 2 });
    expect(openingSpan({ u: 9.9, w: 2, kind: "window" }, 10)!.x0).toBeCloseTo(7.85);
    expect(openingSpan({ u: 1, w: 2, kind: "window" }, 0.4)).toBeNull();
  });
});
