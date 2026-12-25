// Floating pins for landmarks around the project (public/data/legacy.json `pins`), seen from the
// buildings: a white label card with the landmark's symbol, its name, and its distance and direction from the
// project, and a line down to the ground at the landmark.
//
// A pin is a billboard that keeps the same size on screen at any distance: it is drawn at its direction but no
// farther than 90 % of the camera's far plane (a landmark 4 km away is beyond it in the overview), scaled with the
// distance so the angle it covers does not change. Fog does not touch it.

import * as THREE from "three";
import { toScene } from "../tiles/geo";
import type { TileManager } from "../tiles/TileManager";
import { useLocalStore } from "@/state/localStore";

export type Pin = { id: string; name: string; lat: number; lng: number; kind: "water" | "campus" | "river" | "racing" | "government" | "temple" | "stadium" };

/** where a pin hangs above the buildings' ground (m, 1 vertical unit = 1 m) */
const HEIGHT_M = 300;
/** the card's height as a fraction of its distance (about 3 % of the screen's height at a 60° view) */
const SIZE = 0.035;

const COLORS: Record<Pin["kind"], string> = {
  water: "#1e88e5",
  campus: "#a02c45",
  river: "#00a08a",
  racing: "#7b5ea7",
  government: "#c77800",
  temple: "#e4572e",
  stadium: "#2e7d32",
};

const COMPASS = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];

/** km and compass direction from the project centre to the pin */
function fromProject(pin: Pin, center: { lat: number; lng: number }) {
  const dy = (pin.lat - center.lat) * 111320;
  const dx = (pin.lng - center.lng) * 111320 * Math.cos((center.lat * Math.PI) / 180);
  const brg = ((Math.atan2(dx, dy) * 180) / Math.PI + 360) % 360;
  return `${(Math.hypot(dx, dy) / 1000).toFixed(1)} km ${COMPASS[Math.round(brg / 45) % 8]}`;
}

type Ctx = CanvasRenderingContext2D;

function glyph(g: Ctx, kind: Pin["kind"], cx: number, cy: number, r: number, color: string) {
  g.save();
  g.translate(cx, cy);
  g.strokeStyle = color;
  g.fillStyle = color;
  g.lineWidth = r * 0.16;
  g.lineCap = "round";
  g.lineJoin = "round";
  if (kind === "water") {
    for (const y of [-0.45, 0, 0.45]) {
      g.beginPath();
      for (let i = 0; i <= 20; i++) {
        const x = (i / 20 - 0.5) * 2 * r;
        const yy = y * r + Math.sin((i / 20) * Math.PI * 4) * r * 0.13;
        i ? g.lineTo(x, yy) : g.moveTo(x, yy);
      }
      g.stroke();
    }
  } else if (kind === "campus") {
    g.beginPath();
    g.moveTo(0, -r * 0.7);
    g.lineTo(r, -r * 0.2);
    g.lineTo(0, r * 0.3);
    g.lineTo(-r, -r * 0.2);
    g.closePath();
    g.fill();
    g.beginPath();
    g.moveTo(-r * 0.55, r * 0.05);
    g.lineTo(-r * 0.55, r * 0.55);
    g.quadraticCurveTo(0, r * 0.95, r * 0.55, r * 0.55);
    g.lineTo(r * 0.55, r * 0.05);
    g.stroke();
    g.beginPath();
    g.moveTo(r, -r * 0.2);
    g.lineTo(r, r * 0.45);
    g.stroke();
  } else if (kind === "racing") {
    // a horseshoe, open at the top, with its nail holes
    g.lineWidth = r * 0.3;
    g.beginPath();
    g.arc(0, r * 0.1, r * 0.62, -Math.PI / 2 + 0.7, (3 * Math.PI) / 2 - 0.7);
    g.stroke();
    for (const a of [0.5, 1.0, 1.5, 2.0, 2.5]) {
      const t = Math.PI / 2 + 0.7 + a - 1.2 + 0.0;
      g.beginPath();
      g.arc(Math.cos(t) * r * 0.62, r * 0.1 + Math.sin(t) * r * 0.62, r * 0.06, 0, Math.PI * 2);
      g.fillStyle = "#7b5ea7";
      g.fill();
    }
  } else if (kind === "government") {
    // a pedimented building on columns
    g.beginPath();
    g.moveTo(-r, -r * 0.25);
    g.lineTo(0, -r * 0.85);
    g.lineTo(r, -r * 0.25);
    g.closePath();
    g.fill();
    for (const x of [-0.7, -0.23, 0.23, 0.7]) g.fillRect(x * r - r * 0.09, -r * 0.1, r * 0.18, r * 0.65);
    g.fillRect(-r, r * 0.6, r * 2, r * 0.18);
  } else if (kind === "temple") {
    // a stepped tower (shikhara) on a base
    for (const [w, y, h] of [[0.95, 0.35, 0.3], [0.7, 0.05, 0.3], [0.45, -0.25, 0.3]]) g.fillRect(-w * r, y * r, w * 2 * r, h * r);
    g.beginPath();
    g.moveTo(-r * 0.3, -r * 0.25);
    g.lineTo(0, -r * 0.85);
    g.lineTo(r * 0.3, -r * 0.25);
    g.closePath();
    g.fill();
    g.fillRect(-r, r * 0.65, r * 2, r * 0.16);
  } else if (kind === "stadium") {
    // an oval arena with its pitch
    g.lineWidth = r * 0.2;
    g.beginPath();
    g.ellipse(0, 0, r * 0.95, r * 0.65, 0, 0, Math.PI * 2);
    g.stroke();
    g.beginPath();
    g.ellipse(0, 0, r * 0.45, r * 0.28, 0, 0, Math.PI * 2);
    g.fill();
  } else {
    g.lineWidth = r * 0.3;
    g.beginPath();
    g.moveTo(-r * 0.9, -r * 0.7);
    g.bezierCurveTo(r * 0.9, -r * 0.7, -r * 0.9, r * 0.1, r * 0.6, r * 0.2);
    g.bezierCurveTo(r * 0.9, r * 0.25, r * 0.9, r * 0.55, r * 0.9, r * 0.7);
    g.stroke();
  }
  g.restore();
}

function roundRect(g: Ctx, x: number, y: number, w: number, h: number, r: number) {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}

/** the card: a badge with the symbol, the name and the distance; the tail's tip is the bottom edge of the canvas */
export function drawCard(pin: Pin, sub: string) {
  const canvas = document.createElement("canvas");
  canvas.width = 620;
  canvas.height = 190;
  const g = canvas.getContext("2d")!;
  g.shadowColor = "rgba(0,0,0,0.3)";
  g.shadowBlur = 12;
  g.shadowOffsetY = 4;
  g.fillStyle = "#fff";
  roundRect(g, 10, 8, 600, 140, 36);
  g.fill();
  g.beginPath();
  g.moveTo(285, 146);
  g.lineTo(310, 188);
  g.lineTo(335, 146);
  g.closePath();
  g.fill();
  g.shadowColor = "transparent";
  g.fillStyle = COLORS[pin.kind];
  g.beginPath();
  g.arc(84, 78, 52, 0, Math.PI * 2);
  g.fill();
  glyph(g, pin.kind, 84, 78, 29, "#fff");
  g.textAlign = "left";
  g.textBaseline = "alphabetic";
  g.fillStyle = "#141820";
  let size = 62; // the name as large as fits beside the badge
  do g.font = `800 ${size--}px system-ui, sans-serif`;
  while (g.measureText(pin.name).width > 420 && size > 30);
  g.fillText(pin.name, 158, 88);
  g.fillStyle = "#6b7280";
  g.font = "600 40px system-ui, sans-serif";
  g.fillText(sub, 158, 130);
  return canvas;
}

export class LocalPins {
  readonly group = new THREE.Group();
  private pins: { pin: Pin; card: THREE.Sprite; line: THREE.Mesh; dot: THREE.Sprite }[] = [];
  private _up = new THREE.Vector3();
  private _v = new THREE.Vector3();

  constructor(
    private tm: TileManager,
    private groundTop: () => number,
  ) {
    this.group.name = "local-pins";
  }

  async load(url = "/data/legacy.json") {
    const res = await fetch(url);
    if (!res.ok) return;
    const file = (await res.json()) as { pins?: Pin[] };
    const center = useLocalStore.getState().center ?? { lat: 17.4036, lng: 78.5028 };
    const dotTexture = this.dot();
    for (const pin of file.pins ?? []) {
      const tex = new THREE.CanvasTexture(drawCard(pin, fromProject(pin, center)));
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = 4;
      const card = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, fog: false, toneMapped: false }));
      card.renderOrder = 10;
      // a line down to the ground at the landmark, and a dot where it lands
      const color = new THREE.Color(COLORS[pin.kind]);
      const line = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.9, depthWrite: false, fog: false, side: THREE.DoubleSide, toneMapped: false }));
      line.renderOrder = 9;
      const dot = new THREE.Sprite(new THREE.SpriteMaterial({ map: dotTexture, color, transparent: true, depthWrite: false, fog: false, toneMapped: false }));
      dot.renderOrder = 9;
      this.group.add(card, line, dot);
      this.pins.push({ pin, card, line, dot });
    }
    this.tm.onChange();
  }

  /** a soft round dot (tinted by the material colour) */
  private dot() {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 64;
    const g = canvas.getContext("2d")!;
    const grad = g.createRadialGradient(32, 32, 4, 32, 32, 30);
    grad.addColorStop(0, "rgba(255,255,255,1)");
    grad.addColorStop(0.55, "rgba(255,255,255,1)");
    grad.addColorStop(0.7, "rgba(255,255,255,0.45)");
    grad.addColorStop(1, "rgba(255,255,255,0)");
    g.fillStyle = grad;
    g.fillRect(0, 0, 64, 64);
    return new THREE.CanvasTexture(canvas);
  }

  /** each frame: every card at its direction, at a distance the far plane allows, scaled to a fixed angle */
  update(camera: THREE.PerspectiveCamera) {
    if (!this.pins.length) return;
    camera.updateMatrixWorld();
    const up = this._up.setFromMatrixColumn(camera.matrixWorld, 1);
    const ground = this.groundTop();
    for (const { pin, card, line, dot } of this.pins) {
      const [x, z] = toScene(this.tm.origin, pin.lat, pin.lng);
      this._v.set(x, ground + HEIGHT_M, z).sub(camera.position);
      const dist = this._v.length();
      const d = Math.min(dist, camera.far * 0.9);
      const k = d / dist; // the same pull toward the camera for the card and for the ground below it
      this._v.multiplyScalar(k).add(camera.position);
      const h = d * SIZE;
      card.scale.set((h * 620) / 190, h, 1);
      card.position.copy(this._v);
      // from the card's tip (the bottom edge, along the camera's down) straight down to the ground
      const gy = camera.position.y + (ground - camera.position.y) * k;
      const topY = this._v.y - (h / 2) * up.y;
      const len = Math.max(0, topY - gy);
      line.visible = len > 0;
      line.scale.set(d * 0.0015, len, 1);
      line.position.set(this._v.x, (topY + gy) / 2, this._v.z);
      line.rotation.y = Math.atan2(camera.position.x - this._v.x, camera.position.z - this._v.z);
      dot.scale.setScalar(d * 0.008);
      dot.position.set(this._v.x, gy, this._v.z);
    }
  }
}
