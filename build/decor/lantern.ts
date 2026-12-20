// `decor:paper-lantern` (a decor upgrade for the cabin's LIGHT spot): a round paper lantern hanging from the ceiling on a
// cord under a little brass cap, its paper bowed out between thin hoops, glowing the colour of tea. The paper is the
// emitter: one warm local light the engine fits to it (build/core/lights.ts, omni: the hoops and cap must not read as a
// mount it faces away from), set by eye so it pools on the floor and the bench under the cabin's own lamps. Through the
// open bottom shows the hot heart round the bulb. Its origin is the cord's top, on the ceiling; it hangs 0.48 m. The
// light build (a home's fixed decor) has half the hoops and coarser paper, hoops and cap.
import type { Manifold } from "manifold-3d";
import { manifold, toMesh } from "../core/manifold";
import type { Part } from "../core/mesh";
import { revolve } from "../core/shapes";
import type { Vec2 } from "../core/types";
import { glow, lamp, meshPart, tone } from "../core/paint";
import { mixHex } from "./surface";

/** The globe: radius, centre under the ceiling, the paper's bow between hoops and the openings' radii (top, bottom). */
const GLOBE = { radius: 0.165, centre: -0.31, bow: 0.01, top: 0.05, bottom: 0.068, wire: 0.0022 } as const;
/**
 * How finely the lantern is built: its hoops, the paper's latitude steps and segments round, the hoops' segments and
 * profile sides, and the cap's, the rose's and the heart's segments. The light build's steps fall on its hoops' creases.
 */
const DETAIL = {
  full: { hoops: 14, steps: 72, paper: 48, hoop: 40, sides: 8, cap: 40, rose: 28, heart: 24 },
  light: { hoops: 7, steps: 24, paper: 20, hoop: 20, sides: 4, cap: 16, rose: 12, heart: 12 },
} as const;
/** The cord's length into the cap and the cap's height. */
const CORD = { top: 0.06, bottom: -0.135, radius: 0.004 } as const;

/** The paper's latitude at polar angle `phi` (0 at the top): its radius bowed out between `hoops` hoops, and its height. */
function paperAt(phi: number, hoops: number): Vec2 {
  const between = Math.sin(((phi - PHI_TOP) / (PHI_BOTTOM - PHI_TOP)) * Math.PI * (hoops + 1)) ** 2;
  const r = GLOBE.radius * Math.sin(phi) + GLOBE.bow * between * Math.sin(phi);
  return [r, GLOBE.centre + GLOBE.radius * 1.04 * Math.cos(phi)];
}
const PHI_TOP = Math.asin(GLOBE.top / GLOBE.radius), PHI_BOTTOM = Math.PI - Math.asin(GLOBE.bottom / GLOBE.radius);

/** A ring (torus) of tube radius `r` round the axis at radius `at`, height `y`: a `sides`-sided profile in `segments` round. */
function hoop(at: number, y: number, r: number, segments: number, sides: number): Manifold {
  const profile: Vec2[] = Array.from({ length: sides }, (_, k) => [at + r * Math.cos((2 * k * Math.PI) / sides), y + r * Math.sin((2 * k * Math.PI) / sides)]);
  return revolve(profile, segments);
}

export function paperLantern(light = false): Part[] {
  const { Manifold } = manifold();
  const detail = DETAIL[light ? "light" : "full"];
  // The paper: a thin shell, the outer surface bowed between the hoops, the inner a little inside it.
  const steps = detail.steps, outer: Vec2[] = [], inner: Vec2[] = [];
  for (let k = 0; k <= steps; k++) {
    const phi = PHI_TOP + ((PHI_BOTTOM - PHI_TOP) * k) / steps, [r, y] = paperAt(phi, detail.hoops);
    outer.push([r, y]);
    inner.unshift([Math.max(0.001, r - 0.004), y]);
  }
  // Counter-clockwise in (radius, height): down the inside, up the outside.
  const paper = revolve([...inner.reverse(), ...outer.reverse()], detail.paper);
  // The hoops at the creases between the bows, and the wire rings at both openings.
  const hoops: Manifold[] = [];
  for (let k = 1; k <= detail.hoops; k++) {
    const phi = PHI_TOP + ((PHI_BOTTOM - PHI_TOP) * k) / (detail.hoops + 1), [r, y] = paperAt(phi, detail.hoops);
    hoops.push(hoop(r + GLOBE.wire * 0.4, y, GLOBE.wire, detail.hoop, detail.sides));
  }
  const [, topY] = paperAt(PHI_TOP, detail.hoops), [, bottomY] = paperAt(PHI_BOTTOM, detail.hoops);
  const rims = Manifold.union([hoop(GLOBE.top, topY, GLOBE.wire * 1.6, detail.hoop, detail.sides), hoop(GLOBE.bottom, bottomY, GLOBE.wire * 1.8, detail.hoop, detail.sides)]);
  // The brass cap over the top opening, and the cord up into the ceiling.
  const b = CORD.bottom;
  const cap = revolve([[0, b - 0.022], [0.052, b - 0.022], [0.056, b - 0.016], [0.03, b - 0.005], [0.009, b], [0, b]], detail.cap);
  const cord = Manifold.cylinder(CORD.top - CORD.bottom, CORD.radius, CORD.radius, 10, false).rotate([-90, 0, 0]).translate([0, CORD.bottom, 0]);
  const rose = revolve([[0, -0.012], [0.03, -0.012], [0.034, 0], [0.034, 0.03], [0, 0.03]], detail.rose);
  // The heart: the bulb's glow seen up through the bottom opening.
  const heart = revolve([[0, GLOBE.centre - 0.06], [0.03, GLOBE.centre - 0.045], [0.034, GLOBE.centre], [0.02, GLOBE.centre + 0.03], [0, GLOBE.centre + 0.035]], detail.heart);
  return [
    meshPart("lantern-paper", toMesh(paper, 50), glow("lanternPaper"), false),
    lamp("lantern-heart", toMesh(heart), "PAPER_LANTERN"),
    meshPart("lantern-hoops", toMesh(Manifold.union([...hoops, rims])), { family: "trim", recipe: "wood", tint: "colour", color: tone("wood", 0.28) }, false),
    meshPart("lantern-cap", toMesh(Manifold.union([cap, rose])), { family: "trim", recipe: "enamel", tint: "colour", color: mixHex(tone("ochre", 0.45), tone("wood", 0.5), 0.4) }),
    meshPart("lantern-cord", toMesh(cord), { family: "trim", recipe: "cloth", tint: "colour", color: tone("graphite", 0.3) }, false),
  ];
}
