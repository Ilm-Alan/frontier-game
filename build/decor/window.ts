// The WINDOW spot's presets, round a porthole: each origin is the middle of the porthole's glass on the wall, its face
// toward +z (the aisle), +x along the wall, +y up. The hull's wall leans in above the porthole (its rod sits `ROD.out`
// off the glass) and the jump seat's back stands `SEAT` below and ahead of it, so nothing reaches there.
// `decor:curtains`: two printed panels on a brass rod, gathered back by tie-backs so the porthole stays clear.
// `decor:window-shelf`: a sill shelf of tiny potted plants under the porthole, a stained-glass suncatcher hanging in it.
import type { Manifold } from "manifold-3d";
import { manifold, toMesh } from "../core/manifold";
import { concat, type MeshData, type Part } from "../core/mesh";
import type { Vec3 } from "../core/types";
import { flat, meshPart, tone } from "../core/paint";
import { block } from "../core/primitives";
import { lathe, metalPart, mixHex, normalize, roundSection, tube, woodPart, type PathPoint } from "./surface";

/** The porthole's glass radius, and the jump seat's back: its top (y) and how far it stands off the wall (z). */
const PORTHOLE = 0.3;
const SEAT = { top: -0.37, from: 0.13 } as const;

// ---- curtains -----------------------------------------------------------------------------------------------------

/** The rod: its height over the porthole's middle, half length, how far off the glass, radius. */
const ROD = { y: 0.42, half: 0.45, out: 0.14, r: 0.008 } as const;
/** A panel: its inner and outer edges at the rod, where the tie-back gathers it, how wide there, and its foot. */
const PANEL = { inner: 0.15, outer: 0.45, tie: -0.06, gathered: 0.1, foot: -0.33, flare: 0.21, folds: 7, depth: 0.026, cell: 0.0065 } as const;

/** A panel's point at (s across its width 0 inner … 1 outer, t down 0 rod … 1 foot), on side ±1. */
function panelAt(side: number, s: number, t: number): Vec3 {
  const y = ROD.y - 0.012 + (PANEL.foot - ROD.y + 0.012) * t, tieT = (ROD.y - 0.012 - PANEL.tie) / (ROD.y - 0.012 - PANEL.foot);
  // Width: full at the rod, narrowing to the gather at the tie-back, flaring a little below it.
  const centre = (PANEL.inner + PANEL.outer) / 2 + 0.06, tieCentre = PANEL.outer - PANEL.gathered / 2 - 0.01;
  let mid: number, width: number;
  if (t <= tieT) {
    const f = Math.sin((t / tieT) * (Math.PI / 2));
    mid = centre + (tieCentre - centre) * f - 0.06 * (1 - f);
    width = (PANEL.outer - PANEL.inner) + (PANEL.gathered - (PANEL.outer - PANEL.inner)) * f ** 1.3;
  } else {
    const f = (t - tieT) / (1 - tieT);
    mid = tieCentre - 0.02 * f;
    width = PANEL.gathered + (PANEL.flare - PANEL.gathered) * Math.sin(f * (Math.PI / 2));
  }
  const x = mid - width / 2 + width * s;
  // Folds: deeper where the cloth is gathered, the edges swinging out from the wall.
  const gather = 1 - width / (PANEL.outer - PANEL.inner);
  const z = ROD.out - 0.004 + PANEL.depth * (0.5 + gather) * Math.sin(s * Math.PI * 2 * PANEL.folds) * 0.5 + 0.012 * gather;
  return [side * x, y, z];
}

/** The print: a dusty rose ground, rows of cream polka dots, an ochre hem band. */
function print(x: number, y: number): string {
  if (y < PANEL.foot + 0.035 && y > PANEL.foot + 0.022) return tone("armour", 0.95);
  if (y < PANEL.foot + 0.02) return tone("ochre", 0.6);
  const step = 0.04, row = Math.round(y / step), dx = x - (Math.round(x / step - (row % 2) * 0.5) + (row % 2) * 0.5) * step, dy = y - row * step;
  return Math.hypot(dx, dy) < 0.0095 ? tone("armour", 0.95) : mixHex(tone("terracotta", 0.66), tone("armour", 0.82), 0.38);
}

function panel(side: number): Map<string, MeshData[]> {
  const cols = Math.round(0.26 / PANEL.cell), rows = Math.round((ROD.y - PANEL.foot) / PANEL.cell);
  const out = new Map<string, MeshData[]>();
  for (let i = 0; i < cols; i++)
    for (let j = 0; j < rows; j++) {
      const corner = (a: number, b: number) => panelAt(side, (i + a) / cols, (j + b) / rows);
      const p = [corner(0, 0), corner(1, 0), corner(0, 1), corner(1, 1)];
      const mid = panelAt(side, (i + 0.5) / cols, (j + 0.5) / rows);
      const color = print(mid[0] * side, mid[1]);
      // Both faces of the cloth: its print toward the aisle, the same toward the wall a hair behind.
      const positions: number[] = [], normals: number[] = [];
      const normalAt = (s: number, t: number) => {
        const e = 1e-3, a = panelAt(side, s, t), ds = panelAt(side, s + e, t), dt = panelAt(side, s, t + e);
        let n = normalize(cross3([ds[0] - a[0], ds[1] - a[1], ds[2] - a[2]], [dt[0] - a[0], dt[1] - a[1], dt[2] - a[2]]));
        if (n[2] < 0) n = [-n[0], -n[1], -n[2]];
        return n;
      };
      const ns = [normalAt(i / cols, j / rows), normalAt((i + 1) / cols, j / rows), normalAt(i / cols, (j + 1) / rows), normalAt((i + 1) / cols, (j + 1) / rows)];
      for (let k = 0; k < 4; k++) { positions.push(...p[k]!); normals.push(...ns[k]!); }
      for (let k = 0; k < 4; k++) { positions.push(p[k]![0], p[k]![1], p[k]![2] - 0.0015); normals.push(-ns[k]![0], -ns[k]![1], -ns[k]![2]); }
      // Front faces toward +z, back faces toward −z, whichever way the cell's corners run.
      const face = cross3(sub3(p[1]!, p[0]!), sub3(p[2]!, p[0]!))[2] >= 0;
      const front = face ? [0, 1, 3, 0, 3, 2] : [0, 3, 1, 0, 2, 3], back = (face ? [0, 3, 1, 0, 2, 3] : [0, 1, 3, 0, 3, 2]).map(k => k + 4);
      const list = out.get(color) ?? [];
      list.push({ positions: new Float32Array(positions), normals: new Float32Array(normals), indices: new Uint32Array([...front, ...back]) });
      out.set(color, list);
    }
  return out;
}
const sub3 = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross3 = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

export function curtains(): Part[] {
  const { Manifold } = manifold();
  const rod = Manifold.cylinder(ROD.half * 2, ROD.r, ROD.r, 16, true).rotate([0, 90, 0]).translate([0, ROD.y, ROD.out]);
  const finials = Manifold.union([-1, 1].map(side => Manifold.sphere(0.017, 16).translate([side * (ROD.half + 0.012), ROD.y, ROD.out])));
  const brackets = Manifold.union([-1, 1].map(side => block([side * 0.36 - 0.008, ROD.y - 0.012, 0.02], [side * 0.36 + 0.008, ROD.y + 0.01, ROD.out], 0.003)));
  // Rings on the rod at each panel's folds.
  const rings = Manifold.union([-1, 1].flatMap(side => Array.from({ length: 7 }, (_, k) => {
    const x = panelAt(side, k / 6, 0)[0];
    return Manifold.cylinder(0.006, ROD.r + 0.004, ROD.r + 0.004, 12, true).subtract(Manifold.cylinder(0.01, ROD.r + 0.001, ROD.r + 0.001, 12, true)).rotate([0, 90, 0]).translate([x, ROD.y, ROD.out]);
  })));
  // The tie-backs: a cord round each gather, a tassel hanging from its knot.
  const ties: MeshData[] = [];
  const tassels: Manifold[] = [];
  for (const side of [-1, 1]) {
    const tieT = (ROD.y - 0.012 - PANEL.tie) / (ROD.y - 0.012 - PANEL.foot), a = panelAt(side, 0, tieT), b = panelAt(side, 1, tieT);
    const cx = (a[0] + b[0]) / 2, half = Math.abs(b[0] - a[0]) / 2 + 0.006, cz = ROD.out + 0.004;
    const path: PathPoint[] = Array.from({ length: 24 }, (_, k) => {
      const t = (2 * Math.PI * k) / 24;
      return { at: [cx + Math.cos(t) * half, PANEL.tie + Math.sin(t) * 0.004, cz + Math.sin(t) * 0.03], tangent: normalize([-Math.sin(t) * half, 0, Math.cos(t) * 0.03]), side: normalize([Math.cos(t), 0, Math.sin(t)]) };
    });
    ties.push(tube(path, roundSection(0.0045, 6), () => 1, true));
    tassels.push(lathe([[0, 0], [0.006, 0.004], [0.009, -0.035], [0, -0.042]], 12).translate([cx, PANEL.tie - 0.006, cz + 0.032]));
  }
  const cloth = new Map<string, MeshData[]>();
  for (const side of [-1, 1]) for (const [color, meshes] of panel(side)) cloth.set(color, [...(cloth.get(color) ?? []), ...meshes]);
  return [
    metalPart("curtain-rod", toMesh(Manifold.union([rod, finials, brackets, rings]))),
    ...[...cloth].map(([color, meshes], k) => meshPart(`curtain-cloth-${k}`, concat(meshes, `curtain-cloth-${k}`), { family: "trim", recipe: "cloth", tint: "colour", color })),
    meshPart("curtain-ties", concat([...ties, toMesh(Manifold.union(tassels))], "curtain-ties"), { family: "trim", recipe: "cloth", tint: "colour", color: tone("ochre", 0.6) }),
  ];
}

// ---- window shelf -------------------------------------------------------------------------------------------------

/** The shelf: its top (y), half length, depth off the wall and thickness. */
const SHELF = { y: SEAT.top + 0.02, half: 0.22, depth: 0.115, t: 0.016 } as const;

/** A suncatcher's petals round its middle, in turn: amber, rose, teal, gold. */
const GLASS = [tone("ochre", 0.75), mixHex(tone("terracotta", 0.72), tone("armour", 0.9), 0.3), mixHex(tone("cyan", 0.6), tone("sage", 0.6), 0.3), tone("ochre", 0.9)];

export function windowShelf(): Part[] {
  const { Manifold } = manifold();
  const top = SHELF.y + SHELF.t;
  const board = block([-SHELF.half, SHELF.y, 0], [SHELF.half, top, SHELF.depth], 0.004);
  const brackets = Manifold.union([-1, 1].map(side => Manifold.hull([[side * 0.16 - 0.007, SHELF.y, 0.005], [side * 0.16 + 0.007, SHELF.y, 0.005], [side * 0.16 - 0.007, SHELF.y, 0.085], [side * 0.16 + 0.007, SHELF.y, 0.085], [side * 0.16 - 0.007, SHELF.y - 0.07, 0.005], [side * 0.16 + 0.007, SHELF.y - 0.07, 0.005]] as Vec3[])));
  // Two tiny pots: a round cactus in flower, and a string-of-pearls trailing its beads over the shelf's edge.
  const potA = lathe([[0, 0], [0.024, 0], [0.03, 0.048], [0.034, 0.05], [0.034, 0.056], [0, 0.056]], 24).translate([-0.12, top, 0.055]);
  const potB = lathe([[0, 0], [0.022, 0], [0.028, 0.044], [0.031, 0.046], [0.031, 0.052], [0, 0.052]], 24).translate([0.11, top, 0.055]);
  const cactus = Manifold.union(Array.from({ length: 9 }, (_, k) => Manifold.sphere(1, 10).scale([0.009, 0.026, 0.017]).translate([0, 0.024, 0.01]).rotate([0, k * 40, 0]))).translate([-0.12, top + 0.05, 0.055]);
  const bloom = Manifold.union(Array.from({ length: 5 }, (_, k) => Manifold.sphere(1, 8).scale([0.005, 0.003, 0.009]).translate([0, 0, 0.006]).rotate([-30, k * 72, 0]))).translate([-0.12, top + 0.1, 0.055]);
  const pearls: Manifold[] = [];
  for (let s = 0; s < 4; s++) {
    const a = -0.7 + s * 0.45;
    for (let k = 0; k < 9; k++) {
      // Out over the pot's lip toward the aisle, then down past the shelf's front edge.
      const out = Math.min(0.065, 0.012 + k * 0.012), down = Math.max(0, k * 0.012 - 0.03) ** 1.2 * 1.6;
      pearls.push(Manifold.sphere(0.0052, 8).translate([0.11 + Math.sin(a) * out * 0.6, top + 0.055 - down, 0.055 + Math.cos(a) * out]));
    }
  }
  // The suncatcher: a disc of glass petals in lead, on a thread from the porthole's rim.
  const r = 0.085, cy = 0.04, z = 0.03, petals: Map<string, Manifold[]> = new Map();
  for (let k = 0; k < 12; k++) {
    const a0 = (k * Math.PI) / 6, a1 = a0 + Math.PI / 6;
    for (const [r0, r1, shift] of [[0.018, 0.05, 0], [0.05, r, 1]] as const) {
      const color = GLASS[(k + shift * 2) % GLASS.length]!;
      const piece = Manifold.hull([0, 1].flatMap(e => [[Math.cos(a0) * r0, Math.sin(a0) * r0, e * 0.003], [Math.cos(a1) * r0, Math.sin(a1) * r0, e * 0.003], [Math.cos(a1) * r1, Math.sin(a1) * r1, e * 0.003], [Math.cos(a0) * r1, Math.sin(a0) * r1, e * 0.003]]) as Vec3[]);
      petals.set(color, [...(petals.get(color) ?? []), piece]);
    }
  }
  const leadRing = (radius: number) => Manifold.cylinder(0.005, radius + 0.0018, radius + 0.0018, 48, true).subtract(Manifold.cylinder(0.01, radius - 0.0018, radius - 0.0018, 48, true));
  const lead = Manifold.union([leadRing(r), leadRing(0.05), leadRing(0.018), Manifold.cylinder(0.005, 0.0185, 0.0185, 24, true).scale([0.5, 0.5, 1]),
    ...Array.from({ length: 12 }, (_, k) => Manifold.cube([r - 0.018, 0.0028, 0.005], true).translate([(r + 0.018) / 2, 0, 0]).rotate([0, 0, k * 30]))]).translate([0, 0, 0.0015]);
  const thread = Manifold.cylinder(PORTHOLE - 0.02 - cy - r, 0.0008, 0.0008, 6).rotate([-90, 0, 0]).translate([0, cy + r, z]);
  const at = (m: Manifold) => m.translate([0, cy, z]);
  return [
    woodPart("sill-board", toMesh(Manifold.union([board, brackets])), tone("wood", 0.58)),
    meshPart("sill-pot-a", toMesh(potA), flat("terracotta", 0.62)),
    meshPart("sill-pot-b", toMesh(potB), { family: "trim", recipe: "enamel", tint: "colour", color: mixHex(tone("slate", 0.7), tone("cyan", 0.45), 0.3) }),
    meshPart("sill-soil", toMesh(Manifold.union([Manifold.cylinder(0.004, 0.028, 0.028, 16).rotate([-90, 0, 0]).translate([-0.12, top + 0.05, 0.055]), Manifold.cylinder(0.004, 0.026, 0.026, 16).rotate([-90, 0, 0]).translate([0.11, top + 0.046, 0.055])])), flat("soil", 0.3)),
    meshPart("sill-cactus", toMesh(cactus), { family: "trim", recipe: "leaf", tint: "colour", color: mixHex(tone("sage", 0.5), tone("olive", 0.5), 0.4) }),
    meshPart("sill-bloom", toMesh(bloom), { family: "trim", recipe: "leaf", tint: "colour", color: mixHex(tone("terracotta", 0.75), tone("armour", 0.9), 0.35) }),
    meshPart("sill-pearls", toMesh(Manifold.union(pearls)), { family: "trim", recipe: "leaf", tint: "colour", color: mixHex(tone("sage", 0.7), tone("olive", 0.6), 0.3) }),
    ...[...petals].map(([color, pieces], k) => meshPart(`sill-glass-${k}`, toMesh(at(Manifold.union(pieces))), { family: "trim", recipe: "dark-glass", tint: "colour", color })),
    meshPart("sill-lead", toMesh(at(lead)), { family: "trim", recipe: "metal", tint: "colour", color: tone("graphite", 0.3) }),
    meshPart("sill-thread", toMesh(thread), { family: "trim", recipe: "cloth", tint: "colour", color: tone("armour", 0.9) }, false),
  ];
}
