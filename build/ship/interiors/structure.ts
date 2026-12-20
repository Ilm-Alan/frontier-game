import type { Manifold } from "manifold-3d";
import { manifold } from "../../core/manifold";
import type { Vec2, Vec3 } from "../../core/types";
import type { CabinDoor } from "../../../src/shared/content";
import { OUTWARD, planeOf, type InteriorSpace, type InteriorWindow, type Side } from "../../../src/shared/room-kit";
import type { ShipPaint } from "../parts";
import { box, post, prism, ring, rod, type Glow } from "./solids";
import type { InteriorFinish } from "./styles";

/** A solid and its finish: a ship paint, or a glow. */
export type Piece = [Manifold, ShipPaint | Glow];

/** Walls this thick stand outside each space's box; neighbouring spaces' boxes are two walls apart. */
export const WALL = 0.1;
/**
 * The frames round the doorways and windows: how far each reaches across the wall's face, how far it stands proud,
 * and how far in under a frame's outer edge the walls and their linings stop (a wall cut to the opening alone puts its
 * reveal in the frame's own faces, which z-fight).
 */
export const FRAME = { door: 0.16, window: 0.1, proud: 0.05, buried: 0.05 } as const;
/** How deep the coffers are let up into the ceiling, and the ceiling slab over them. */
const COFFER = { depth: 0.3, slab: 0.12, side: 0.45, beam: 0.12 } as const;
/**
 * How far the walls' detail (ribs, panels, rails, skirting) stands proud of the wall at most, below the sconces: a placed
 * piece's back stands off the wall by more (shared/room-kit.ts WALL_GAP), wherever along it the piece is set.
 */
export const WALL_DETAIL = 0.045;
/** A wall sconce's tulip, m over the deck: over the tallest piece any item makes (2.4 m), so none stands into one. */
export const SCONCE_HEIGHT = 2.63;
/** The frames' pitch down a space, m. */
const PITCH = 1.7;
export const SIDES = ["FORE", "AFT", "PORT", "STARBOARD"] as const;

/** A space's outline on the deck, grown `grow` m outward: an octagon when its corners are cut, its fore end a rounded bow when the space has one. */
export function outline({ box: [x0, z0, x1, z1], bowRadius = 0, chamfer = 0 }: Pick<InteriorSpace, "box" | "bowRadius" | "chamfer">, grow: number): Vec2[] {
  if (chamfer) {
    // The cut corners keep their walls parallel as the outline grows.
    const [a0, b0, a1, b1] = [x0 - grow, z0 - grow, x1 + grow, z1 + grow], c = chamfer + grow * (Math.SQRT2 - 1);
    return [[a0 + c, b0], [a1 - c, b0], [a1, b0 + c], [a1, b1 - c], [a1 - c, b1], [a0 + c, b1], [a0, b1 - c], [a0, b0 + c]];
  }
  if (!bowRadius) return [[x0 - grow, z0 - grow], [x1 + grow, z0 - grow], [x1 + grow, z1 + grow], [x0 - grow, z1 + grow]];
  const r = bowRadius + grow, out: Vec2[] = [[x0 - grow, z0 - grow], [x1 + grow, z0 - grow]];
  for (const [cx, from] of [[x1 - bowRadius, 0], [x0 + bowRadius, 90]] as const)
    for (let k = 0; k <= 32; k++) {
      const a = (from + k * 90 / 32) * Math.PI / 180;
      out.push([cx + r * Math.cos(a), z1 - bowRadius + r * Math.sin(a)]);
    }
  return out;
}

/** A rectangle's outline on the deck (x, z) with its corners rounded `r` m. */
export function roundedRect(x0: number, z0: number, x1: number, z1: number, r: number, segments = 8): Vec2[] {
  const c = Math.min(r, (x1 - x0) / 2 - 0.01, (z1 - z0) / 2 - 0.01), out: Vec2[] = [];
  for (const [cx, cz, from] of [[x1 - c, z0 + c, -90], [x1 - c, z1 - c, 0], [x0 + c, z1 - c, 90], [x0 + c, z0 + c, 180]] as const)
    for (let k = 0; k <= segments; k++) {
      const a = ((from + (90 * k) / segments) * Math.PI) / 180;
      out.push([cx + c * Math.cos(a), cz + c * Math.sin(a)]);
    }
  return out;
}

/** A band lining a space's walls from `y0` to `y1`, `proud` m off them (its back buried in them). */
export const lining = (space: InteriorSpace, y0: number, y1: number, proud: number) =>
  prism(outline(space, 0.02), y0, y1).subtract(prism(outline(space, -proud), y0 - 1, y1 + 1));

/** Whether `side`'s wall runs along z (the port and starboard walls). */
export const alongZ = (side: Side) => side === "PORT" || side === "STARBOARD";

/**
 * A box on `side`'s wall of `space`: `u` along the wall (z on the port and starboard walls, x on the fore and aft),
 * `y` up, `w` inward off the wall's face (negative: into the wall).
 */
export function onWall(space: InteriorSpace, side: Side, u: readonly [number, number], y: readonly [number, number], w: readonly [number, number], bevel = 0.01): Manifold {
  const plane = planeOf(space, side), [ox, oz] = OUTWARD[side], n = alongZ(side) ? -ox : -oz;
  const [p, q] = [plane + n * w[0], plane + n * w[1]].sort((a, b) => a - b) as [number, number];
  return alongZ(side) ? box([p, y[0], u[0]], [q, y[1], u[1]], bevel) : box([u[0], y[0], p], [u[1], y[1], q], bevel);
}

/** A window's opening in `space`'s wall (`grow` m bigger all round), from `w0` to `w1` off its wall's face. */
export function opening(space: InteriorSpace, v: InteriorWindow, F: number, grow: number, w0: number, w1: number): Manifold {
  if (!v.round) return onWall(space, v.side, [v.from - grow, v.to + grow], [F + v.sill - grow, F + v.head + grow], [w0, w1], 0.001);
  const r = (v.to - v.from) / 2 + grow, plane = planeOf(space, v.side), [ox, oz] = OUTWARD[v.side], n = alongZ(v.side) ? -ox : -oz;
  const mid = plane + n * (w0 + w1) / 2, u = (v.from + v.to) / 2, y = F + (v.sill + v.head) / 2;
  const disc = manifold().Manifold.cylinder(Math.abs(w1 - w0), r, r, 48, true);
  return alongZ(v.side) ? disc.rotate([0, 90, 0]).translate([mid, y, u]) : disc.translate([u, y, mid]);
}

/** A doorway's box: `half` m either side of its centre across, from `y0` to `y1`, `through` m either side of its wall. */
export function doorway({ at: [x, z], normal }: CabinDoor, half: number, y0: number, y1: number, through: number, bevel = 0.001): Manifold {
  return normal === "Z" ? box([x - half, y0, z - through], [x + half, y1, z + through], bevel) : box([x - through, y0, z - half], [x + through, y1, z + half], bevel);
}

/** The spans along `side`'s wall that its openings (doors and windows, frames and `clear` m round them) take. */
export function taken(space: InteriorSpace, side: Side, doors: readonly CabinDoor[], clear: number): [number, number][] {
  const plane = planeOf(space, side);
  const fromDoors = doors.filter(({ at: [x, z], normal }) => (normal === "X") === alongZ(side) && Math.abs((alongZ(side) ? x : z) - plane) < WALL * 1.5)
    .map(({ at: [x, z], width }): [number, number] => { const u = alongZ(side) ? z : x; return [u - width / 2 - FRAME.door - clear, u + width / 2 + FRAME.door + clear]; });
  const fromWindows = space.windows.filter(v => v.side === side).map((v): [number, number] => [v.from - FRAME.window - clear, v.to + FRAME.window + clear]);
  return [...fromDoors, ...fromWindows].sort((a, b) => a[0] - b[0]);
}

/** Whether [a, b] misses every span. */
const clearOf = (a: number, b: number, spans: readonly (readonly [number, number])[]) => spans.every(([p, q]) => b < p || a > q);

/** What `structure` builds a space from. */
export interface StructureInput {
  space: InteriorSpace;
  F: number;
  doors: readonly CabinDoor[];
  /** The walls' cuts (doorways and windows, out to under their frames). */
  cuts: Manifold;
  /** The wall decor spots' reach on each wall, as spans along it. */
  hung: Readonly<Record<Side, readonly (readonly [number, number])[]>>;
  /** Footprints let down into the deck (a lounge's pit), as deck rectangles. */
  sunk: readonly (readonly [number, number, number, number])[];
  /** The bridge: its coffer over its default helm's stand point (x, z) in place of the bays'. */
  bridge: { helm: readonly [number, number] } | null;
  f: InteriorFinish;
  /** The space's glows: its overhead lamps, its coves and reveals, its practical lamps (sconces, cages). */
  glows: { lamp: Glow; cove: Glow; practical: Glow; guide: Glow };
}

/** A space's walls' and ceiling's construction: pieces, the walls' trim (nothing hung may cross it), the ceiling and deck solids. */
export interface Structure { pieces: Piece[]; trim: Manifold[]; ceilings: Manifold[]; decks: Manifold[] }

export function structure({ space, F, doors, cuts, hung, sunk, bridge, f, glows }: StructureInput): Structure {
  const style = f.build, top = F + space.ceiling, [x0, z0, x1, z1] = space.box, shellOut = WALL - 0.003;
  const pieces: Piece[] = [], trim: Manifold[] = [], ceilings: Manifold[] = [];
  const wallPiece = (solid: Manifold, paint: ShipPaint | Glow) => { pieces.push([solid, paint]); trim.push(solid); };

  // The frames: down the space's length (z) every PITCH m.
  const n = Math.max(2, Math.round((z1 - z0) / PITCH)), frames = Array.from({ length: n - 1 }, (_, k) => z0 + ((k + 1) * (z1 - z0)) / n);
  // Across the fore and aft walls, ribs every about 1.6 m.
  const across = (lo: number, hi: number) => {
    const m = Math.max(2, Math.round((hi - lo) / 1.6));
    return Array.from({ length: m - 1 }, (_, k) => lo + ((k + 1) * (hi - lo)) / m);
  };
  // The straight run of each wall: between an octagon's cut corners.
  const cut = space.chamfer ?? 0, run = (side: Side): [number, number] => alongZ(side) ? [z0 + cut, z1 - cut] : [x0 + cut, x1 - cut];
  const ribsOn = (side: Side) => (alongZ(side) ? frames.filter(z => z > z0 + cut + 0.3 && z < z1 - cut - 0.3) : across(x0 + cut, x1 - cut));
  const busy = (side: Side) => [...taken(space, side, doors, 0.1), ...hung[side]];

  // The skirting: fleet's dark kick, frontier's wood skirting.
  wallPiece(lining(space, F, F + (style === "FRONTIER" ? 0.16 : 0.12), 0.03).subtract(cuts), style === "FRONTIER" ? f.trim : f.dark);
  // The cornice under the ceiling.
  wallPiece(lining(space, top - 0.14, top, style === "FLEET" ? 0.07 : 0.05), f.trim);

  /** A wall to dress: its straight run, what breaks it, its ribs, and a box on it (`u` along, `y` up, `w` inward off its face). */
  interface Run { lo: number; hi: number; spans: (readonly [number, number])[]; ribs: number[]; side?: Side; on(u: readonly [number, number], y: readonly [number, number], w: readonly [number, number], bevel: number): Manifold }
  const runs: Run[] = SIDES.map(side => {
    const [lo, hi] = run(side), spans = busy(side);
    return { lo, hi, spans, side, ribs: ribsOn(side).filter(u => clearOf(u - 0.2, u + 0.2, spans)), on: (u, y, w, bevel) => onWall(space, side, u, y, w, bevel) };
  });
  // An octagon's cut corners are walls too, each measured along itself from its middle and dressed as the straight ones are.
  if (cut) for (const [sx, sz] of [[1, 1], [1, -1], [-1, 1], [-1, -1]] as const) {
    const half = cut * Math.SQRT1_2, cx = (sx > 0 ? x1 : x0) - (sx * cut) / 2, cz = (sz > 0 ? z1 : z0) - (sz * cut) / 2;
    // A box built with +z inward off the wall's face, turned to face the room's middle.
    const turn = (Math.atan2(-sx, -sz) * 180) / Math.PI;
    runs.push({ lo: -half, hi: half, spans: [], ribs: across(-half, half), on: (u, y, w, bevel) => box([u[0], y[0], w[0]], [u[1], y[1], w[1]], bevel).rotate([0, turn, 0]).translate([cx, 0, cz]) });
  }
  for (const { lo, hi, spans, ribs, side, on } of runs) {
    // The ribs: flat to the wall (WALL_DETAIL), so a piece set against any stretch of wall stands clear of them.
    ribs.forEach((u, k) => {
      if (style === "FLEET") {
        wallPiece(on([u - 0.12, u + 0.12], [F + 0.117, top - 0.14], [-0.01, WALL_DETAIL - 0.008], 0.012), f.panel);
        // A frosted diffuser down the rib's face: wide and soft, the light on the rib and the panels doing the rest.
        wallPiece(on([u - 0.05, u + 0.05], [F + 0.6, top - 0.6], [WALL_DETAIL - 0.011, WALL_DETAIL], 0.004), glows.cove);
      } else {
        wallPiece(on([u - 0.07, u + 0.07], [F + 0.16, top - 0.14], [-0.01, WALL_DETAIL - 0.015], 0.008), f.panel);
        if (side && k % 2 === 0) {
          // A brass sconce on every other post, over the tallest piece a room takes: a plate, a short arm, a glowing
          // tulip, light up and down the wall.
          const y = F + SCONCE_HEIGHT;
          wallPiece(on([u - 0.05, u + 0.05], [y - 0.21, y + 0.03], [WALL_DETAIL - 0.015, WALL_DETAIL], 0.006), f.metal);
          const [ox, oz] = OUTWARD[side], at = planeOf(space, side) - (alongZ(side) ? ox : oz) * 0.17;
          const c: Vec3 = alongZ(side) ? [at, y, u] : [u, y, at];
          // A brass cup under a short frosted tulip: the glass glows soft, the cup throws the light up and down the wall.
          wallPiece(post(0.03, c[1] - 0.075, c[1] - 0.02, c[0], c[2], 16, 0.06), f.metal);
          const arm: Vec3 = alongZ(side) ? [planeOf(space, side) - ox * 0.08, c[1] - 0.06, u] : [u, c[1] - 0.06, planeOf(space, side) - oz * 0.08];
          wallPiece(rod(arm, [c[0], c[1] - 0.06, c[2]], 0.012, 8), f.metal);
          wallPiece(post(0.045, c[1] - 0.02, c[1] + 0.07, c[0], c[2], 16, 0.068), glows.practical);
        }
      }
    });
    // Between the ribs: fleet's panels with a lit reveal at the waist; frontier's wainscot under a rail.
    const stops = [lo + 0.05, ...ribs, hi - 0.05];
    for (let k = 0; k + 1 < stops.length; k++) {
      const a = stops[k]! + (k ? 0.14 : 0.04), b = stops[k + 1]! - (k + 2 < stops.length ? 0.14 : 0.04);
      if (b - a < 0.4) continue;
      for (const [p, q] of free(a, b, spans)) {
        if (q - p < 0.4) continue;
        if (style === "FLEET") {
          wallPiece(on([p, q], [F + 0.18, F + 0.86], [-0.01, 0.035], 0.02), f.panel);
          wallPiece(on([p, q], [F + 1.0, top - 0.32], [-0.01, 0.025], 0.02), f.panel);
          wallPiece(on([p + 0.02, q - 0.02], [F + 0.885, F + 0.975], [0.004, 0.014], 0.006), glows.cove);
        } else {
          wallPiece(on([p, q], [F + 0.2, F + 0.96], [-0.01, 0.025], 0.015), f.panel);
          wallPiece(on([p - 0.02, q + 0.02], [F + 0.96, F + 1.01], [-0.01, 0.045], 0.01), f.trim);
        }
      }
    }
  }

  // The ceiling: a slab with a coffer let up into it in each bay between the frames, the beams the ceiling left between
  // them; the bridge's one coffer over the helm. In each coffer the style's lamps.
  const roof = top + COFFER.depth;
  ceilings.push(prism(outline(space, shellOut), top, roof + COFFER.slab));
  const pockets: Vec2[][] = [], lamps: Manifold[] = [];
  if (bridge) {
    // The coffer follows the room: an octagon's inset outline, else a rectangle with rounded corners.
    const inset = (d: number, r: number) => cut ? outline(space, -d) : roundedRect(x0 + d, z0 + d, x1 - d, z1 - d, r);
    const [hx, hz] = bridge.helm, pocket = inset(1.05, 1.6);
    pockets.push(pocket);
    // A halo over the helm hung in the coffer, lit underneath, and a cove round the coffer's foot; a narrow room's halo
    // is smaller, to hang whole inside its coffer.
    const cx = hx, cz = Math.min(z1 - 2.4, hz + 1.4), R = Math.min(1.535, (x1 - x0) / 2 - 1.05 - 0.2);
    pieces.push([ring(R - 0.085, R + 0.085, top + 0.08, top + 0.2, cx, cz, 64), f.trim], [ring(R - 0.035, R + 0.035, top + 0.07, top + 0.08, cx, cz, 64), glows.cove]);
    for (let k = 0; k < 4; k++) {
      const a = (k * Math.PI) / 2 + Math.PI / 4;
      pieces.push([rod([cx + R * Math.cos(a), top + 0.2, cz + R * Math.sin(a)], [cx + R * Math.cos(a), roof + 0.01, cz + R * Math.sin(a)], 0.02, 8), f.metal]);
    }
    pieces.push([prism(pocket, top - 0.012, top + 0.05).subtract(prism(inset(1.17, 1.48), top - 1, top + 1)), f.trim]);
    pieces.push([prism(inset(1.07, 1.58), top + 0.05, top + 0.07).subtract(prism(inset(1.12, 1.53), top, top + 1)), glows.cove]);
    const beside = Math.min(0.75, R - 0.3);
    for (const s of [-1, 1]) lamps.push(box([cx + s * beside - 0.15, roof - 0.012, cz - 0.9], [cx + s * beside + 0.15, roof + 0.02, cz + 0.9], 0.004));
    // Fleet rooms are lit bright and even by a strip across each bay; its bridge takes the same strips across its coffer
    // aft of the halo, about a bay apart, so a doorway between them opens on the same light.
    if (style === "FLEET") {
      const from = z0 + 1.8, to = cz - R - 0.085 - 0.5, mid = (x0 + x1) / 2;
      // A strip's half length at `z`: inside the coffer, whose corners an octagon cuts.
      const half = (z: number) => (x1 - x0) / 2 - 1.17 - 0.35 - Math.max(0, cut ? cut - 1.17 * (Math.SQRT2 - 1) - Math.min(z - z0, z1 - z) + 1.17 : 0);
      const count = Math.max(1, Math.round((to - from) / PITCH) + 1);
      for (let k = 0; k < count; k++) {
        const z = count === 1 ? (from + to) / 2 : from + ((to - from) * k) / (count - 1);
        lamps.push(box([mid - half(z), roof - 0.012, z - 0.06], [mid + half(z), roof + 0.02, z + 0.06], 0.004));
      }
    }
  } else {
    if (cut) throw new Error(`structure: ${space.id} is an octagon, and only a helm's one coffer follows cut corners`);
    const edges = [z0, ...frames, z1];
    for (let k = 0; k + 1 < edges.length; k++) {
      const a = edges[k]! + (k ? COFFER.beam : COFFER.side), b = edges[k + 1]! - (k + 2 < edges.length ? COFFER.beam : COFFER.side);
      const pocket: Vec2[] = [[x0 + COFFER.side, a], [x1 - COFFER.side, a], [x1 - COFFER.side, b], [x0 + COFFER.side, b]];
      pockets.push(pocket);
      const mid = (a + b) / 2, half = (x1 - x0) / 2 - COFFER.side - 0.35, cx = (x0 + x1) / 2;
      if (style === "FLEET") lamps.push(box([cx - half, roof - 0.012, mid - 0.06], [cx + half, roof + 0.02, mid + 0.06], 0.004));
      else for (const s of [-1, 1]) {
        const x = cx + s * Math.min(1.5, half * 0.6);
        lamps.push(post(0.1, roof - 0.012, roof + 0.02, x, mid, 24));
        pieces.push([ring(0.1, 0.16, roof - 0.02, roof + 0.01, x, mid, 24), f.metal]);
      }
      // Frontier's coffers are framed in wood.
      if (style === "FRONTIER") pieces.push([prism(pocket, top - 0.012, top + 0.04).subtract(prism([[x0 + COFFER.side + 0.08, a + 0.08], [x1 - COFFER.side - 0.08, a + 0.08], [x1 - COFFER.side - 0.08, b - 0.08], [x0 + COFFER.side + 0.08, b - 0.08]], top - 1, top + 1)), f.trim]);
    }
  }
  ceilings[0] = ceilings[0]!.subtract(manifold().Manifold.union(pockets.map(p => prism(p, top - 0.01, roof))));
  for (const lamp of lamps) pieces.push([lamp, glows.lamp]);

  // The deck: fleet's grating along the walls (fleet's with a guide light at its inner edge), clear
  // of the doorways; any sunken footprint let down 0.32 m.
  const decks: Manifold[] = [];
  let deck = prism(outline(space, shellOut), F - 0.12, F);
  for (const [a, b, c, d] of sunk) {
    deck = deck.subtract(box([a, F - 1, b], [c, F + 1, d], 0.001));
    decks.push(box([a - 0.05, F - 0.44, b - 0.05], [c + 0.05, F - 0.32, d + 0.05], 0.001));
  }
  decks.unshift(deck);
  if (style !== "FRONTIER") {
    const band = 0.3;
    if (space.bowRadius || cut) {
      const { Manifold } = manifold();
      const border = (outer: number, inner: number, y0: number, y1: number) =>
        prism(outline(space, -outer), y0, y1).subtract(prism(outline(space, -inner), y0 - 1, y1 + 1));
      const passages = (clear: number) => Manifold.union(doors.map(door =>
        doorway(door, door.width / 2 + FRAME.door + clear, F - 0.1, F + 0.1, band + WALL + 0.05)));
      // The grating and its light share the wall's offset outline, rather than clipping straight runs at the bow.
      const path = outline(space, -band / 2), slots: Manifold[] = [];
      const slot = box([-0.011, F - 0.02, -band / 2 + 0.04], [0.011, F + 0.01, band / 2 - 0.04], 0.001);
      let along = 0.051;
      for (let i = 0; i < path.length; i++) {
        const [ax, az] = path[i]!, [bx, bz] = path[(i + 1) % path.length]!;
        const dx = bx - ax, dz = bz - az, length = Math.hypot(dx, dz);
        const turned = slot.rotate([0, -Math.atan2(dz, dx) * 180 / Math.PI, 0]);
        for (; along < length; along += 0.06)
          slots.push(turned.translate([ax + dx * along / length, 0, az + dz * along / length]));
        along -= length;
      }
      pieces.push([border(0.001, band, F - 0.03, F + 0.003).subtract(Manifold.union(slots)).subtract(passages(0.05)), f.dark]);
      if (style === "FLEET")
        pieces.push([border(band + 0.012, band + 0.032, F - 0.01, F + 0.005).subtract(passages(0.1)), glows.guide]);
    } else for (const side of SIDES) {
      const [lo, hi] = alongZ(side) ? [z0, z1] : [x0, x1], doorSpans = taken({ ...space, windows: [] }, side, doors, 0.05);
      for (const [p, q] of free(lo + (alongZ(side) ? 0 : band), hi - (alongZ(side) ? 0 : band), doorSpans)) {
        let grate = onWall(space, side, [p, q], [F - 0.03, F + 0.003], [0, band], 0.002);
        for (let u = p + 0.04; u < q - 0.03; u += 0.06) grate = grate.subtract(onWall(space, side, [u, u + 0.022], [F - 0.02, F + 0.01], [0.04, band - 0.04], 0.001));
        pieces.push([grate, f.dark]);
        if (style === "FLEET") {
          const guide = onWall(space, side, [p + 0.05, q - 0.05], [F - 0.01, F + 0.005], [band + 0.012, band + 0.032], 0.003);
          pieces.push([guide, glows.guide]);
        }
      }
    }
  }
  return { pieces, trim, ceilings, decks };
}

/** [a, b] less every span: the pieces between them. */
function free(a: number, b: number, spans: readonly (readonly [number, number])[]): [number, number][] {
  const out: [number, number][] = [];
  let start = a;
  for (const [p, q] of [...spans].sort((s, t) => s[0] - t[0])) {
    if (q < start || p > b) continue;
    if (p > start) out.push([start, Math.min(p, b)]);
    start = Math.max(start, q);
  }
  if (b > start) out.push([start, b]);
  return out;
}
