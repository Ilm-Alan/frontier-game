// The ART spot's presets, hung on the cabin wall: each origin is the wall under its middle, its face toward +z (the
// aisle), +x along the wall. A picture is a panel of painted cells (surface.ts mosaic), its colours few and flat, a
// painter's posterised shapes, in a frame proud of the wall.
// `decor:earth-painting`: Earth rising over the curve of the world from Faraday, the Moon beyond, in a gilt frame.
// `decor:star-chart`: a navy chart of the northern constellations in brass lines, in a slim dark frame.
// `decor:postcard-board`: a cork board of photos and postcards from home, pinned at angles.
// `decor:sun-print`: the Silent Telescope's last picture of the sun, its limb and a flare lifting off it, on a cream
// mount in a slim black frame.
import type { Manifold } from "manifold-3d";
import { manifold, toMesh } from "../core/manifold";
import { compose, concat, transform, type MeshData, type Part } from "../core/mesh";
import { frame } from "../core/shapes";
import type { Quat, Vec3 } from "../core/types";
import { meshPart, tone } from "../core/paint";
import { block } from "../core/primitives";
import { FLAT_RANGE } from "../../src/shared/recipes";
import { hash2, mixHex, mosaic, noise2, woodPart } from "./surface";

/** A frame `w` × `h` (outside), `border` wide and `depth` deep, standing on the wall (its back at z 0). */
function picture(w: number, h: number, border: number, depth: number, bevel: number): Manifold {
  return frame({ x: -w / 2, y: -h / 2, w, h }, { x: -w / 2 + border, y: -h / 2 + border, w: w - 2 * border, h: h - 2 * border }, depth, bevel).translate([0, 0, depth / 2]);
}
const parts = (name: string, cells: [string, MeshData][]): Part[] => cells.map(([color, mesh], k) => meshPart(`${name}-${k}`, mesh, { family: "trim", recipe: "matte", tint: "colour", color, range: FLAT_RANGE }));

// ---- Earth from Faraday --------------------------------------------------------------------------------------------

const EARTH = { w: 0.56, h: 0.42, border: 0.034, depth: 0.03, cell: 0.004 } as const;

/** Earthrise in a dozen flat colours: night-blue space, stars, the sunlit limb and its blue air, oceans, land, cloud. */
function earthrise(u: number, v: number): string {
  const space = tone("slate", 0.06), star = tone("armour", 0.95), dim = tone("slate", 0.45);
  const ocean = mixHex(tone("slate", 0.45), tone("cyan", 0.35), 0.55), deep = mixHex(tone("slate", 0.25), tone("cyan", 0.2), 0.4);
  const land = mixHex(tone("sage", 0.5), tone("olive", 0.6), 0.4), desert = tone("ochre", 0.62), cloud = tone("armour", 0.97);
  const air = tone("cyan", 0.85), night = mixHex(tone("slate", 0.12), tone("cyan", 0.15), 0.25), city = tone("ochre", 0.8);
  const moon = tone("chalk", 0.85), mare = tone("chalk", 0.45);
  const x = u * EARTH.w, y = v * EARTH.h;
  // Earth: a great disc low in the frame, lit from the upper right.
  const cx = 0.16, cy = -0.62, R = 0.85, dx = x - cx, dy = y - cy, r = Math.hypot(dx, dy);
  const lit = (dx * 0.62 + dy * 0.78) / R;
  if (r < R) {
    const n = noise2(x * 22, y * 22, 3) * 0.65 + noise2(x * 60, y * 60, 4) * 0.35, c = noise2(x * 14 + y * 30, y * 9, 7);
    if (lit < -0.18) return hash2(Math.floor(x * 140), Math.floor(y * 140), 9) > 0.985 && n > 0.5 ? city : night;
    const clouds = c > 0.62 || (c > 0.55 && noise2(x * 70, y * 40, 8) > 0.5);
    const shade = lit < 0.05;
    if (clouds) return shade ? dim : cloud;
    if (n > 0.56) return shade ? mixHex(land, night, 0.5) : n > 0.66 && y > 0.12 ? desert : land;
    return shade ? deep : r > R - 0.02 ? deep : ocean;
  }
  if (r < R + 0.012 && lit > -0.1) return air;
  // The Moon, small and high.
  const mx = x - 0.43, my = y - 0.33;
  if (Math.hypot(mx, my) < 0.035) return noise2(x * 90, y * 90, 11) > 0.62 ? mare : moon;
  return hash2(Math.floor(x / EARTH.cell), Math.floor(y / EARTH.cell), 5) > 0.986 ? star : space;
}

export function earthPainting(): Part[] {
  const { w, h, border, depth, cell } = EARTH, iw = w - 2 * border + 0.004, ih = h - 2 * border + 0.004;
  const canvas = mosaic(iw, ih, Math.round(iw / cell), Math.round(ih / cell), depth * 0.6, earthrise);
  const { Manifold } = manifold();
  return [
    meshPart("earth-frame", toMesh(picture(w, h, border, depth, 0.008)), { family: "trim", recipe: "enamel", tint: "colour", color: mixHex(tone("ochre", 0.55), tone("wood", 0.5), 0.35) }),
    woodPart("earth-backing", toMesh(Manifold.cube([w - 0.01, h - 0.01, depth * 0.6 - 0.002], true).translate([0, 0, depth * 0.3])), tone("wood", 0.3)),
    ...parts("earth-canvas", canvas),
  ];
}

// ---- star chart ---------------------------------------------------------------------------------------------------

const CHART = { w: 0.5, h: 0.38, border: 0.018, depth: 0.022 } as const;
/** Constellations on the chart (its inner area, metres from the middle): stars, and the lines between them. */
const CONSTELLATIONS: readonly { stars: readonly [number, number, number][]; lines: readonly [number, number][] }[] = [
  // The Plough.
  { stars: [[-0.19, 0.09, 1.2], [-0.15, 0.1, 1], [-0.11, 0.085, 1], [-0.075, 0.06, 1.1], [-0.07, 0.015, 1], [-0.025, 0.012, 1.2], [-0.035, 0.065, 1]], lines: [[0, 1], [1, 2], [2, 3], [3, 4], [4, 5], [5, 6], [6, 3]] },
  // Cassiopeia.
  { stars: [[0.06, 0.13, 1], [0.09, 0.1, 1.1], [0.115, 0.13, 1], [0.145, 0.105, 1.2], [0.175, 0.135, 1]], lines: [[0, 1], [1, 2], [2, 3], [3, 4]] },
  // Orion.
  { stars: [[0.07, -0.03, 1.3], [0.15, -0.035, 1], [0.1, -0.07, 0.9], [0.11, -0.074, 0.9], [0.12, -0.078, 0.9], [0.075, -0.13, 1], [0.155, -0.125, 1.3]], lines: [[0, 2], [1, 4], [2, 3], [3, 4], [2, 5], [4, 6]] },
  // Cygnus.
  { stars: [[-0.12, -0.03, 1.1], [-0.12, -0.08, 1], [-0.12, -0.13, 1], [-0.17, -0.07, 0.9], [-0.07, -0.09, 0.9]], lines: [[0, 1], [1, 2], [3, 1], [1, 4]] },
  // Polaris, alone.
  { stars: [[-0.02, 0.135, 1.4]], lines: [] },
];

export function starChart(): Part[] {
  const { Manifold } = manifold();
  const { w, h, border, depth } = CHART, iw = w - 2 * border, ih = h - 2 * border, face = depth * 0.55;
  const brass = mixHex(tone("ochre", 0.62), tone("wood", 0.6), 0.25), cream = tone("armour", 0.95), navy = mixHex(tone("slate", 0.12), tone("cyan", 0.1), 0.25);
  const grid = mixHex(navy, tone("cyan", 0.5), 0.22);
  // A thin raised line from a to b (chart metres) at height `lift`, `width` wide.
  const line = (a: readonly number[], b: readonly number[], width: number, lift: number) => {
    const length = Math.hypot(b[0]! - a[0]!, b[1]! - a[1]!), angle = Math.atan2(b[1]! - a[1]!, b[0]! - a[0]!);
    return Manifold.cube([length, width, lift], true).rotate([0, 0, (angle * 180) / Math.PI]).translate([(a[0]! + b[0]!) / 2, (a[1]! + b[1]!) / 2, face + lift / 2]);
  };
  const lines: Manifold[] = [], stars: Manifold[] = [], gridLines: Manifold[] = [];
  for (const { stars: points, lines: links } of CONSTELLATIONS) {
    for (const [x, y, size] of points) stars.push(Manifold.cylinder(0.0012, 0.0042 * size, 0.0042 * size, 12).translate([x, y, face]));
    for (const [a, b] of links) lines.push(line(points[a]!, points[b]!, 0.0016, 0.0007));
  }
  // The faint stars, a graticule of declination circles and hour lines, and a compass rose low in a corner.
  for (let k = 0; k < 70; k++) {
    const x = (hash2(k, 1, 21) - 0.5) * (iw - 0.02), y = (hash2(k, 2, 21) - 0.5) * (ih - 0.02);
    stars.push(Manifold.cylinder(0.001, 0.0018, 0.0018, 8).translate([x, y, face]));
  }
  for (const r of [0.06, 0.12, 0.18]) gridLines.push(Manifold.cylinder(0.0004, r + 0.0008, r + 0.0008, 96).subtract(Manifold.cylinder(0.002, r - 0.0008, r - 0.0008, 96).translate([0, 0, -0.0008])).translate([-0.03, 0.04, face]));
  for (let k = 0; k < 6; k++) {
    const a = (k * Math.PI) / 6;
    gridLines.push(line([-0.03 - Math.cos(a) * 0.18, 0.04 - Math.sin(a) * 0.18], [-0.03 + Math.cos(a) * 0.18, 0.04 + Math.sin(a) * 0.18], 0.0008, 0.0004));
  }
  const rose = Manifold.union(Array.from({ length: 8 }, (_, k) => {
    const long = k % 2 ? 0.018 : 0.034;
    return Manifold.hull([[0, long, 0], [0.006, 0, 0], [-0.006, 0, 0], [0, -0.004, 0], [0, 0, 0.0016]] as Vec3[]).rotate([0, 0, k * 45]);
  })).translate([0.18, -0.12, face]);
  const backing = Manifold.cube([iw + 0.004, ih + 0.004, face], true).translate([0, 0, face / 2]);
  // The ring of the graticule clipped to the chart.
  const clip = (m: Manifold) => m.intersect(Manifold.cube([iw - 0.006, ih - 0.006, 0.05], true));
  return [
    woodPart("chart-frame", toMesh(picture(w, h, border, depth, 0.005)), tone("wood", 0.22)),
    meshPart("chart-paper", toMesh(backing), { family: "trim", recipe: "matte", tint: "colour", color: navy, range: FLAT_RANGE }),
    meshPart("chart-grid", toMesh(clip(Manifold.union(gridLines))), { family: "trim", recipe: "matte", tint: "colour", color: grid, range: FLAT_RANGE }),
    meshPart("chart-lines", toMesh(Manifold.union(lines)), { family: "trim", recipe: "matte", tint: "colour", color: brass, range: FLAT_RANGE }),
    meshPart("chart-stars", toMesh(Manifold.union(stars)), { family: "trim", recipe: "matte", tint: "colour", color: cream, range: FLAT_RANGE }),
    meshPart("chart-rose", toMesh(rose), { family: "trim", recipe: "matte", tint: "colour", color: brass, range: FLAT_RANGE }),
  ];
}

// ---- the Silent Telescope's sun ------------------------------------------------------------------------------------

const SUN = { w: 0.5, h: 0.4, border: 0.014, mount: 0.03, depth: 0.022, cell: 0.004 } as const;

/**
 * The sun through a dark filter, in a handful of flat colours: its limb a great disc low in the frame, darker at the edge,
 * mottled with granules and a few dark spots, and one flare looping up off the limb into black sky.
 */
function sunlight(u: number, v: number): string {
  const sky = tone("graphite", 0.05), core = tone("ochre", 0.95), body = tone("ochre", 0.6), edge = tone("terracotta", 0.55);
  const rim = tone("terracotta", 0.3), spot = tone("crimson", 0.15), flare = tone("terracotta", 0.85), flareCore = tone("ochre", 0.85);
  const iw = SUN.w - 2 * (SUN.border + SUN.mount), ih = SUN.h - 2 * (SUN.border + SUN.mount);
  const x = u * iw, y = v * ih;
  // The limb: a disc larger than the frame, its centre below and left, so it fills half the picture under a diagonal.
  const cx = -0.05, cy = -0.35, R = 0.55, r = Math.hypot(x - cx, y - cy), depth = (R - r) / R;
  if (r < R) {
    const granule = noise2(x * 90, y * 90, 31) * 0.6 + noise2(x * 30, y * 30, 32) * 0.4;
    if (Math.hypot(x - 0.08, y - 0.05) < 0.012 || Math.hypot(x - 0.108, y - 0.036) < 0.007) return spot;
    if (depth < 0.012) return rim;
    if (depth < 0.05) return granule > 0.6 ? body : edge;
    if (depth < 0.16) return granule > 0.55 ? core : body;
    return granule > 0.45 ? core : body;
  }
  // The flare: a loop standing on the limb where it crosses the frame's middle, in the limb's own frame (along `t`,
  // out along `n`), its arc wavering, brightest along its spine.
  const nx = 0.6, ny = 0.8, footX = cx + R * nx, footY = cy + R * ny;
  const a = (x - footX) * ny - (y - footY) * nx, b = (x - footX) * nx + (y - footY) * ny;
  if (b > 0) {
    const ring = Math.hypot(a / 0.085, b / 0.075), wave = 0.07 * noise2(Math.atan2(b, a) * 6, 1, 33), off = Math.abs(ring - 1 - wave);
    if (off < 0.06) return flareCore;
    if (off < 0.16) return flare;
  }
  // A faint glow over the limb, then black.
  return r < R + 0.008 ? edge : sky;
}

export function sunPrint(): Part[] {
  const { Manifold } = manifold();
  const { w, h, border, mount, depth, cell } = SUN, face = depth * 0.55;
  const mw = w - 2 * border + 0.004, mh = h - 2 * border + 0.004, iw = mw - 2 * mount, ih = mh - 2 * mount;
  const canvas = mosaic(iw, ih, Math.round(iw / cell), Math.round(ih / cell), face + 0.001, sunlight);
  const card = Manifold.cube([mw, mh, face], true).translate([0, 0, face / 2]);
  return [
    meshPart("sun-frame", toMesh(picture(w, h, border, depth, 0.004)), { family: "trim", recipe: "enamel", tint: "colour", color: tone("graphite", 0.12) }),
    meshPart("sun-mount", toMesh(card), { family: "trim", recipe: "matte", tint: "colour", color: tone("armour", 0.92), range: FLAT_RANGE }),
    ...parts("sun-picture", canvas),
  ];
}

// ---- postcard board -------------------------------------------------------------------------------------------------

const BOARD = { w: 0.52, h: 0.38, border: 0.02, depth: 0.024, card: [0.118, 0.084] as const, frame: 0.007 } as const;

/** Each card's little picture (u, v in [0, 1]): a few flat shapes, as a photo reads at a glance. */
const PICTURES: readonly ((u: number, v: number) => string)[] = [
  // A sunset over the sea.
  (u, v) => Math.hypot(u - 0.5, v - 0.42) < 0.16 && v > 0.36 ? tone("ochre", 0.9) : v < 0.36 ? (Math.sin(u * 30 + v * 9) > 0.6 ? tone("ochre", 0.7) : tone("slate", 0.42)) : v < 0.6 ? tone("terracotta", 0.72) : mixHex(tone("terracotta", 0.6), tone("slate", 0.5), 0.5),
  // Biscuit on the grass.
  (u, v) => {
    const head = Math.hypot((u - 0.5) * 1.2, v - 0.55) < 0.25, ear = (Math.abs(u - 0.36) < 0.07 || Math.abs(u - 0.64) < 0.07) && v > 0.7 && v < 0.92 - Math.abs(u - 0.5) * 0.3;
    if (head && Math.hypot(u - 0.5, v - 0.45) < 0.11) return tone("armour", 0.97);
    if (head && Math.hypot(u - 0.5, v - 0.5) < 0.03) return tone("graphite", 0.2);
    if (head || ear) return tone("ochre", 0.6);
    return v < 0.3 ? tone("sage", 0.55) : tone("cyan", 0.75);
  },
  // Mars from orbit.
  (u, v) => Math.hypot(u - 0.48, v - 0.5) < 0.34 ? (noise2(u * 9, v * 9, 3) > 0.55 ? tone("terracotta", 0.4) : tone("terracotta", 0.58)) : tone("slate", 0.1),
  // A pine forest under snow-capped hills.
  (u, v) => v < 0.25 + 0.1 * Math.sin(u * 40) * (Math.abs(((u * 7) % 1) - 0.5) < 0.3 ? 1 : 0) ? tone("olive", 0.35) : v < 0.55 + 0.15 * Math.sin(u * 5) ? (v > 0.47 + 0.15 * Math.sin(u * 5) ? tone("armour", 0.97) : tone("slate", 0.5)) : tone("cyan", 0.82),
  // Faraday's ring over Earth's blue.
  (u, v) => {
    const r = Math.hypot((u - 0.5) * 1.4, v - 0.55);
    if (r < 0.3 && r > 0.22) return tone("armour", 0.9);
    if (r < 0.06) return tone("ochre", 0.75);
    return v < 0.22 ? tone("cyan", 0.55) : tone("slate", 0.15);
  },
  // A child's drawing of the ship: a red rocket.
  (u, v) => {
    if (Math.abs(u - 0.5) < 0.1 && v > 0.2 && v < 0.75) return tone("terracotta", 0.55);
    if (v >= 0.75 && v < 0.9 && Math.abs(u - 0.5) < 0.1 * (0.9 - v) / 0.15) return tone("terracotta", 0.55);
    if (v > 0.15 && v < 0.35 && Math.abs(u - 0.5) < 0.2 - (v - 0.15)) return tone("ochre", 0.7);
    return tone("armour", 0.93);
  },
];
/** Where each card is pinned (metres from the board's middle) and its tilt, degrees. */
const CARDS: readonly [number, number, number][] = [[-0.16, 0.085, -6], [-0.02, 0.095, 4], [0.135, 0.08, -3], [-0.15, -0.075, 3], [0.0, -0.07, -5], [0.15, -0.085, 7]];

export function postcardBoard(): Part[] {
  const { Manifold } = manifold();
  const { w, h, border, depth, card } = BOARD, face = depth * 0.6;
  const cork = mosaic(w - 2 * border + 0.004, h - 2 * border + 0.004, 64, 46, face, (u, v) => {
    const n = hash2(Math.floor(u * 64), Math.floor(v * 46), 31);
    return n > 0.82 ? mixHex(tone("wood", 0.55), tone("soil", 0.5), 0.5) : n < 0.18 ? mixHex(tone("wood", 0.85), tone("ochre", 0.7), 0.3) : mixHex(tone("wood", 0.72), tone("ochre", 0.6), 0.25);
  });
  const cells: [string, MeshData][] = [];
  const cardBodies: Manifold[] = [], pins: [Manifold, string][] = [];
  const pinColors = [tone("terracotta", 0.55), tone("ochre", 0.75), tone("cyan", 0.6), tone("sage", 0.6)];
  CARDS.forEach(([x, y, tilt], k) => {
    const lift = face + 0.0015 + k * 0.0004, turn: Quat = [0, 0, Math.sin((tilt * Math.PI) / 360), Math.cos((tilt * Math.PI) / 360)];
    cardBodies.push(block([-card[0] / 2, -card[1] / 2, -0.0008], [card[0] / 2, card[1] / 2, 0.0008], 0.0004).rotate([0, 0, tilt]).translate([x, y, lift]));
    const place = compose([x, y, 0], turn);
    for (const [color, mesh] of mosaic(card[0] - 2 * BOARD.frame, card[1] - 2 * BOARD.frame, 22, 15, lift + 0.0009, PICTURES[k]!)) cells.push([color, transform(mesh, place)]);
    const corner: Vec3 = [x - Math.sin((tilt * Math.PI) / 180) * card[1] * 0.38, y + Math.cos((tilt * Math.PI) / 180) * card[1] * 0.38, lift + 0.003];
    pins.push([Manifold.union([Manifold.sphere(0.0055, 14).scale([1, 1, 0.7]).translate(corner), Manifold.cylinder(0.003, 0.0015, 0.0015, 6).translate([corner[0], corner[1], corner[2] - 0.003])]), pinColors[k % pinColors.length]!]);
  });
  const byColor = new Map<string, MeshData[]>();
  for (const [color, mesh] of cells) byColor.set(color, [...(byColor.get(color) ?? []), mesh]);
  const pinParts = pinColors.map((color, k) => {
    const mine = pins.filter(([, c]) => c === color).map(([m]) => m);
    return mine.length ? meshPart(`board-pins-${k}`, toMesh(Manifold.union(mine)), { family: "trim", recipe: "enamel", tint: "colour", color }) : null;
  }).filter((part): part is Part => !!part);
  return [
    woodPart("board-frame", toMesh(picture(w, h, border, depth, 0.006)), tone("wood", 0.6)),
    ...parts("board-cork", cork),
    meshPart("board-cards", toMesh(Manifold.union(cardBodies)), { family: "trim", recipe: "matte", tint: "colour", color: tone("armour", 0.97), range: FLAT_RANGE }),
    ...[...byColor].map(([color, meshes], k) => meshPart(`board-photo-${k}`, concat(meshes, "board-photo"), { family: "trim", recipe: "enamel", tint: "colour", color })),
    ...pinParts,
  ];
}
