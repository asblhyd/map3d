import { describe, expect, it } from "vitest";
import { floorViewPose } from "./floorView";

describe("floorViewPose", () => {
  it("looks level the way it was looking, at the floor's height, from the same spot", () => {
    const { position, target } = floorViewPose({ x: 10, y: 176, z: 192 }, { x: 10, y: 0, z: 0 }, 81.6);
    expect(position).toEqual({ x: 10, y: 81.6, z: 192 });
    expect(target.y).toBe(81.6);
    expect(target.x).toBeCloseTo(10);
    expect(target.z).toBeCloseTo(0); // as far ahead as before (192), same direction
  });

  it("keeps a diagonal heading and distance", () => {
    const { position, target } = floorViewPose({ x: 0, y: 100, z: 0 }, { x: 30, y: 0, z: 40 }, 20);
    expect(Math.hypot(target.x - position.x, target.z - position.z)).toBeCloseTo(50);
    expect((target.x - position.x) / 50).toBeCloseTo(0.6);
    expect((target.z - position.z) / 50).toBeCloseTo(0.8);
    expect(target.y - position.y).toBe(0); // level
  });

  it("never looks at something closer than minReach, and has a heading when straight above", () => {
    const near = floorViewPose({ x: 0, y: 50, z: 0 }, { x: 3, y: 0, z: 4 }, 10);
    expect(Math.hypot(near.target.x, near.target.z)).toBeCloseTo(20);
    const above = floorViewPose({ x: 5, y: 50, z: 5 }, { x: 5, y: 0, z: 5 }, 10);
    expect(above.target).toEqual({ x: 5, y: 10, z: -15 });
  });
});

import { keyMove } from "./floorView";

describe("keyMove", () => {
  const from = { x: 5, y: 50, z: 5 };
  const target = { x: 5, y: 20, z: -95 }; // looking north (-z), 100 ahead

  it("turns about the camera: it stays where it is, the target swings round it", () => {
    const left = keyMove(from, target, { turn: -1, walk: 0 }, Math.PI / 2);
    expect(left.position).toEqual(from);
    expect(left.target.x).toBeCloseTo(5 - 100); // north -> west is a left turn
    expect(left.target.z).toBeCloseTo(5);
    expect(left.target.y).toBe(20);
    const right = keyMove(from, target, { turn: 1, walk: 0 }, Math.PI / 2);
    expect(right.target.x).toBeCloseTo(105);
  });

  it("walks along the heading, level, keeping the view", () => {
    const m = keyMove(from, target, { turn: 0, walk: 1 }, 2);
    expect(m.position.x).toBeCloseTo(5);
    expect(m.position.z).toBeCloseTo(3);
    expect(m.position.y).toBe(50);
    expect(m.target.z - m.position.z).toBeCloseTo(-100);
    expect(keyMove(from, target, { turn: 0, walk: -1 }, 2).position.z).toBeCloseTo(7);
  });

  it("keeps the distance to the target while turning", () => {
    const m = keyMove(from, { x: 35, y: 0, z: 45 }, { turn: 1, walk: 0 }, 0.7);
    expect(Math.hypot(m.target.x - m.position.x, m.target.z - m.position.z)).toBeCloseTo(50);
  });
});

import { lookAround } from "./floorView";

describe("lookAround", () => {
  const from = { x: 0, y: 50, z: 0 };
  const north = { x: 0, y: 50, z: -100 };

  it("turns about the camera and keeps the distance", () => {
    const t = lookAround(from, north, Math.PI / 2, 0);
    expect(t.x).toBeCloseTo(100); // a right turn from north is east
    expect(t.z).toBeCloseTo(0);
    expect(t.y).toBeCloseTo(50);
  });

  it("tilts up and down, never to straight up", () => {
    const up = lookAround(from, north, 0, 0.3);
    expect(up.y).toBeGreaterThan(50);
    expect(Math.hypot(up.x, up.y - 50, up.z)).toBeCloseTo(100);
    const way = lookAround(from, north, 0, 10);
    expect(way.y - 50).toBeLessThan(100);
    expect(way.y - 50).toBeCloseTo(100 * Math.sin((80 * Math.PI) / 180));
    expect(lookAround(from, north, 0, -10).y).toBeLessThan(50);
  });

  it("heads north, tilted 80 degrees, when the target is straight above", () => {
    const t = lookAround(from, { x: 0, y: 150, z: 0 }, 0, 0);
    expect(t.z).toBeLessThan(0);
    expect(t.y - 50).toBeCloseTo(100 * Math.sin((80 * Math.PI) / 180));
  });
});
