// `space-beacon`: the navigation hardware pack. Its `beacon` root, a place's navigation beacon (shared/space.ts
// SPACE_MODELS.beacon), lies inside a sphere of 5 m about its origin, its mast along +y. Its `gate-ring` root is a race
// or quest course's ring of light: a torus of radius 1 about +y, scaled to each gate's radius where it is drawn.
//
// The look: a pulp nav buoy. A teardrop enamel body banded like a harbour buoy, chrome rings at its
// joints, three swept fins for legs, a ring of warm running lamps round its waist, two whip antennae with ball tips,
// and on a chrome mast the amber lamp in its brass cage that a pilot steers by.
import type { Manifold } from "manifold-3d";
import { manifold, toMesh } from "../core/manifold";
import { glow } from "../core/paint";
import { concat, type AssetDocument, type MeshData, type Paint, type Part } from "../core/mesh";
import { revolve } from "../core/shapes";
import type { Vec2, Vec3 } from "../core/types";
import { flat } from "../core/paint";
import { hullOf } from "../ship/parts";
import { strut } from "./struts";

const PAINT = {
  body: flat("chalk", 0.85),
  band: flat("terracotta", 0.55),
  chrome: { ...flat("slate", 0.9), recipe: "polished" },
  brass: { ...flat("ochre", 0.55), recipe: "polished" },
  fin: flat("terracotta", 0.4),
  running: glow("beaconRunning"),
  lamp: glow("beaconLamp"),
} as const satisfies Readonly<Record<string, Paint>>;

const part = (name: string, mesh: MeshData, paint: Paint, occludes = true): Part => ({ name, mesh, paint, occludes });
/** Segments round every turned part. */
const ROUND = 40;

/** The body's profile (radius, y): a teardrop, round below, drawn up to a collar under the mast. */
const BODY: Vec2[] = [[0, -2.3], [0.55, -2.2], [1.05, -1.85], [1.38, -1.2], [1.5, -0.4], [1.46, 0.3], [1.28, 0.95], [0.98, 1.5], [0.62, 1.9], [0.4, 2.05], [0, 2.05]];
/** The body's radius at height y, along its profile. */
function radiusAt(y: number): number {
  for (let k = 1; k < BODY.length; k++) {
    const [r0, y0] = BODY[k - 1]!, [r1, y1] = BODY[k]!;
    if (y >= y0 && y <= y1) return r0 + ((r1 - r0) * (y - y0)) / (y1 - y0);
  }
  return 0;
}
/** A ring round the body from `y0` to `y1`, `grow` proud of its skin. */
function ring(y0: number, y1: number, grow: number): Manifold {
  const steps = 6, outer: Vec2[] = [], inner: Vec2[] = [];
  for (let k = 0; k <= steps; k++) {
    const y = y0 + ((y1 - y0) * k) / steps;
    outer.push([radiusAt(y) + grow, y]);
    inner.unshift([Math.max(0.05, radiusAt(y) - 0.2), y]);
  }
  return revolve([...outer, ...inner], ROUND);
}

export function generateBeacon(): AssetDocument {
  const { Manifold } = manifold();
  const body = revolve(BODY, ROUND);
  const bands = Manifold.union([ring(-0.75, -0.15, 0.02), ring(0.95, 1.35, 0.02)]);
  const chrome: Manifold[] = [ring(-1.32, -1.18, 0.05), ring(0.42, 0.56, 0.05)];
  // Three swept fins for legs, at 120°.
  const fins: Manifold[] = [];
  for (let k = 0; k < 3; k++) {
    const a = (2 * Math.PI * k) / 3 + Math.PI / 6, [c, s] = [Math.cos(a), Math.sin(a)];
    const at = (r: number, y: number, t: number): Vec3 => [c * r - s * t, y, s * r + c * t];
    fins.push(hullOf([at(0.8, -0.8, -0.09), at(0.8, -0.8, 0.09), at(0.6, -2.0, -0.09), at(0.6, -2.0, 0.09),
      at(2.35, -3.5, -0.05), at(2.35, -3.5, 0.05), at(2.45, -3.0, -0.05), at(2.45, -3.0, 0.05)]));
    chrome.push(Manifold.sphere(0.12, 12).translate(...at(2.4, -3.55, 0)));
  }
  // Warm running lamps round the waist, small domes standing on the skin.
  const running: MeshData[] = [];
  for (let k = 0; k < 8; k++) {
    const a = (2 * Math.PI * k) / 8, r = radiusAt(0.2);
    running.push(toMesh(Manifold.sphere(0.13, 12).scale([0.7, 1, 1]).translate(r, 0.2, 0).rotate([0, (a * 180) / Math.PI, 0])));
  }
  // The mast, the lamp's brass cage, the chrome cap over it; and two whip antennae with ball tips off the shoulder.
  const mast = Manifold.cylinder(1.4, 0.1, 0.07, 16).rotate([-90, 0, 0]).translate(0, 2.0, 0);
  const cage: Manifold[] = [Manifold.cylinder(0.1, 0.42, 0.42, 24).rotate([-90, 0, 0]).translate(0, 3.35, 0)];
  for (let k = 0; k < 4; k++) {
    const a = (Math.PI / 2) * k + Math.PI / 4;
    cage.push(Manifold.cylinder(0.85, 0.035, 0.035, 8).rotate([-90, 0, 0]).translate(Math.cos(a) * 0.34, 3.4, Math.sin(a) * 0.34));
  }
  const cap = revolve([[0, 4.2], [0.46, 4.2], [0.4, 4.32], [0.22, 4.45], [0, 4.5]], 24);
  const lamp = Manifold.sphere(0.27, 20).scale([1, 1.25, 1]).translate(0, 3.8, 0);
  const whips: MeshData[] = [];
  for (const s of [-1, 1]) {
    const foot: Vec3 = [s * 0.85, 1.45, 0], tip: Vec3 = [s * 2.5, 3.0, 0];
    whips.push(strut(foot, tip, 0.03), toMesh(Manifold.sphere(0.1, 12).translate(...tip)));
  }
  return {
    id: "space-beacon", root: "beacon", anchors: [],
    parts: [
      part("body", toMesh(body), PAINT.body),
      part("bands", toMesh(bands), PAINT.band),
      part("fins", toMesh(Manifold.union(fins)), PAINT.fin),
      part("chrome", concat([toMesh(Manifold.union([...chrome, mast, cap])), ...whips], "chrome"), PAINT.chrome),
      part("cage", toMesh(Manifold.union(cage)), PAINT.brass),
      part("running-lights", concat(running, "running-lights"), PAINT.running, false),
      part("lamp", toMesh(lamp), PAINT.lamp, false),
    ],
  };
}

/** The ring's tube radius, of the ring's: thick enough to read as a tube edge-on, thin enough to frame the aperture. */
const RING_TUBE = 0.03;

export function generateGateRing(): AssetDocument {
  const tube: Vec2[] = [];
  for (let k = 0; k < 16; k++) {
    const a = (2 * Math.PI * k) / 16;
    tube.push([1 + RING_TUBE * Math.cos(a), RING_TUBE * Math.sin(a)]);
  }
  return {
    id: "space-beacon", root: "gate-ring", anchors: [],
    parts: [part("ring", toMesh(revolve(tube, 128)), PAINT.lamp, false)],
  };
}

/** The pack's roots: the place beacon and the course ring. */
export function generateBeaconPack(): AssetDocument[] {
  return [generateBeacon(), generateGateRing()];
}
