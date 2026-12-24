// The floor picker's camera (src/components/ui/FloorPicker.tsx): where the camera stands and what it looks at to
// look straight out from a floor, from where the camera is now.

type P = { x: number; y: number; z: number };

/**
 * The camera stays where it is horizontally and goes to height `y`; it looks level the way it was looking
 * (the target is as far ahead as it was, at least `minReach`, and at the same height). Straight above or below
 * the target there is no way to look: it looks toward -z (north).
 */
export function floorViewPose(from: P, target: P, y: number, minReach = 20): { position: P; target: P } {
  let dx = target.x - from.x;
  let dz = target.z - from.z;
  const run = Math.hypot(dx, dz);
  if (run < 1e-3) [dx, dz] = [0, -1];
  else [dx, dz] = [dx / run, dz / run];
  const reach = Math.max(minReach, run);
  return { position: { x: from.x, y, z: from.z }, target: { x: from.x + dx * reach, y, z: from.z + dz * reach } };
}

/**
 * Arrow-key movement. `turn` (-1 left, 1 right, rad/s when 1) swings the view about the camera's own position,
 * so the camera stays on the same coordinate; `walk` (1 forward, -1 back, units/s) moves camera and target
 * together along the heading (level, whatever the pitch).
 */
export function keyMove(from: P, target: P, input: { turn: number; walk: number }, dt: number): { position: P; target: P } {
  let tx = target.x - from.x;
  let tz = target.z - from.z;
  const a = input.turn * dt;
  if (a) [tx, tz] = [tx * Math.cos(a) - tz * Math.sin(a), tx * Math.sin(a) + tz * Math.cos(a)];
  const run = Math.hypot(tx, tz);
  const [hx, hz] = run < 1e-6 ? [0, -1] : [tx / run, tz / run];
  const step = input.walk * dt;
  const position = { x: from.x + hx * step, y: from.y, z: from.z + hz * step };
  return { position, target: { x: position.x + tx, y: target.y, z: position.z + tz } };
}

const MAX_PITCH = (80 * Math.PI) / 180;

/**
 * Looking around from a fixed spot (drag): the target swings about the camera. `yaw` turns right (rad, positive
 * clockwise seen from above), `pitch` tilts up; the distance to the target stays, the tilt stops short of
 * straight up or down.
 */
export function lookAround(from: P, target: P, yaw: number, pitch: number): P {
  const tx = target.x - from.x;
  const ty = target.y - from.y;
  const tz = target.z - from.z;
  const length = Math.hypot(tx, ty, tz);
  const run = Math.hypot(tx, tz);
  const cur = Math.atan2(ty, run);
  const next = Math.max(-MAX_PITCH, Math.min(MAX_PITCH, cur + pitch));
  const [hx, hz] = run < 1e-6 ? [0, -1] : [tx / run, tz / run];
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  const [rx, rz] = [hx * c - hz * s, hx * s + hz * c];
  return { x: from.x + rx * Math.cos(next) * length, y: from.y + Math.sin(next) * length, z: from.z + rz * Math.cos(next) * length };
}
