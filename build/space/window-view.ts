// Faraday's ground-only window vistas: dressed neighbouring room modules, their machinery, ring and truss towers.
// These room-local solids never determine the orbital hull or flight collision, and never close a room's apertures.
import type { Manifold } from "manifold-3d";
import { coplanarOverlaps, type Body } from "../core/coplanar";
import { manifold, toMesh, withManifoldScope } from "../core/manifold";
import { glow } from "../core/paint";
import { compose, concat, creaseNormals, transform, type AssetDocument, type MeshData, type Paint, type Part } from "../core/mesh";
import type { Mat4, Quat, Vec2, Vec3 } from "../core/types";
import { revolve, sweep } from "../core/shapes";
import { flat, tone } from "../core/paint";
import { block } from "../core/primitives";
import { WALL } from "../station/wall";
import { hullOf } from "../ship/parts";
import { strut } from "./struts";
import { zoneSun } from "../../src/shared/station-sun";
import { STATION_KIT } from "../../src/shared/standards";
import { cupolaCorners, WALL_THICKNESS, type RoomLayout, type Side } from "../../src/shared/world";

/** The shell's offset outside each layout's walls, roof and deck. */
const SHELL = 0.6;
/** The rooms' own plating stands this far outside each floor edge and over each ceiling, down to the deck slab's underside: the shell's hollow. */
const PLATE = WALL.thickness;
const PAINT = {
  // Darker than the interiors' chalk, so the lit windows and the chalk tanks read against the hull.
  hull: flat("armour", 0.62),
  band: flat("terracotta", 0.62),
  structure: flat("graphite", 0.45),
  // Window rims, lamp housings and ladders: warm metal.
  brass: { ...flat("ochre", 0.3), recipe: "polished" },
  /** Hatch doors and vent caps: a step paler than the hull. */
  door: flat("armour", 0.8),
  /** The plates' seams: the hull's enamel a step darker, a coloured line, never black. */
  seam: flat("armour", 0.1),
  truss: flat("chalk", 0.85),
  tank: flat("chalk", 0.72),
  hazard: flat("ochre", 0.7),
  solar: { family: "trim", recipe: "dark-glass", tint: "colour", color: tone("slate", 0.12) },
  // Lamp-lit rooms seen from outside: warm, a step under the docking lights so the hull still reads.
  window: glow("windowOchre"),
  light: glow("lampLens"),
  /** Warning beacons on the mast and the core's keel. */
  beacon: glow("beaconLens"),
} as const satisfies Readonly<Record<string, Paint>>;

const meshPart = (name: string, mesh: MeshData, paint: Paint, occludes = true): Part => ({ name, mesh, paint, occludes });

/**
 * Every solid the exterior draws, each meshed once and kept as a body of the check that no two share a plane's area
 * facing the same way (generateWindowView): closed, so whatever lies inside one is hidden.
 */
class Solids {
  readonly bodies: Body[] = [];
  /** `solid` meshed, kept as the body `name`. */
  mesh(name: string, solid: Manifold): MeshData {
    return this.keep(name, toMesh(solid));
  }
  /** Each of `solids` meshed and kept, numbered after `name`. */
  each(name: string, solids: readonly Manifold[]): MeshData[] {
    return solids.map((solid, k) => this.mesh(`${name} ${k}`, solid));
  }
  /** A closed mesh made another way (a strut, a sweep, a hull) kept as the body `name`. */
  keep(name: string, mesh: MeshData): MeshData {
    this.bodies.push({ name, mesh, closed: true });
    return mesh;
  }
}

/**
 * A square lattice beam from `a` to `b`, `half` either side of its axis: four chords `chord` thick, and in every bay
 * about `bay` long a frame across it and a diagonal across each face, the diagonals zigzagging from bay to bay. The
 * chords run on past the end frames by their own thickness, so every frame's corners lie inside them (out in the open,
 * two frame bars' faces would lie in one plane where they meet).
 */
function lattice(a: Vec3, b: Vec3, half: number, bay: number, chord: number, brace: number): MeshData[] {
  const d: Vec3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], length = Math.hypot(...d);
  const t: Vec3 = [d[0] / length, d[1] / length, d[2] / length];
  const u = normalize(cross(t, Math.abs(t[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0])), v = cross(t, u);
  const SQUARE = [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const;
  const corner = (s: number, k: number): Vec3 => {
    const [su, sv] = SQUARE[k % 4]!;
    return [0, 1, 2].map(i => a[i]! + t[i]! * s + (u[i]! * su + v[i]! * sv) * half) as Vec3;
  };
  const members = [0, 1, 2, 3].map(k => strut(corner(-chord, k), corner(length + chord, k), chord));
  const bays = Math.max(1, Math.round(length / bay));
  for (let i = 0; i <= bays; i++) {
    const s0 = (length * i) / bays, s1 = (length * (i + 1)) / bays;
    for (let k = 0; k < 4; k++) {
      members.push(strut(corner(s0, k), corner(s0, k + 1), brace));
      if (i < bays) members.push(i % 2 ? strut(corner(s0, k), corner(s1, k + 1), brace) : strut(corner(s0, k + 1), corner(s1, k), brace));
    }
  }
  return members;
}
/** A plain box between two corners, for lights and fittings: 12 triangles where a chamfered block costs 44. */
function box(min: Vec3, max: Vec3): MeshData {
  return toMesh(manifold().Manifold.cube([max[0] - min[0], max[1] - min[1], max[2] - min[2]]).translate(min));
}
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
function normalize(a: Vec3): Vec3 {
  const length = Math.hypot(...a);
  return [a[0] / length, a[1] / length, a[2] / length];
}
/** sweep()'s mesh without its UVs, to concatenate with the solids (flat paints project nothing). */
function swept(profile: Vec2[], path: Vec3[], closed: boolean): MeshData {
  const { uvs: _, ...mesh } = sweep(profile, path, closed);
  return creaseNormals(mesh);
}
/** A closed polygon of `sides` points round a circle of `radius`, for sweep() profiles. */
const circle = (radius: number, sides: number, at: Vec2 = [0, 0]): Vec2[] =>
  Array.from({ length: sides }, (_, k) => [at[0] + radius * Math.cos((2 * Math.PI * k) / sides), at[1] + radius * Math.sin((2 * Math.PI * k) / sides)] as Vec2);

/** Corner arcs are drawn with this many steps per quarter turn: under the normals' 30° crease, so they shade round. */
const ARC = 6;
/** A superellipse's coordinate for a circle's `c`: power 2 is the circle, higher powers squarer. */
const squircle = (c: number, power: number) => Math.sign(c) * Math.abs(c) ** (2 / power);
/**
 * A rounded box between two corners: its vertical edges rounded to `rv`, its top and bottom edges to `rh` (≤ rv), each
 * a superellipse of `power`. The convex hull of its corners' arcs, so it is one smooth shell.
 */
export function roundedBox(min: Vec3, max: Vec3, rv: number, rh: number, power: number): Manifold {
  const points: Vec3[] = [];
  for (const [sx, sz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) {
    const cx = sx < 0 ? min[0] + rv : max[0] - rv, cz = sz < 0 ? min[2] + rv : max[2] - rv;
    for (let i = 0; i <= ARC; i++) {
      const theta = ((Math.PI / 2) * i) / ARC, dx = sx * squircle(Math.cos(theta), power), dz = sz * squircle(Math.sin(theta), power);
      for (let j = 0; j <= ARC; j++) {
        const phi = ((Math.PI / 2) * j) / ARC, reach = rv - rh + rh * squircle(Math.cos(phi), power), lift = rh * squircle(Math.sin(phi), power);
        points.push([cx + dx * reach, min[1] + rh - lift, cz + dz * reach], [cx + dx * reach, max[1] - rh + lift, cz + dz * reach]);
      }
    }
  }
  return hullOf(points);
}

/**
 * A module's rounding: its vertical corners and its roof and keel edges, soft squares (superellipses of `power`). The
 * shell stands only 0.4 m outside the rooms' plating, so its corners must stay this square
 * to hold the plating's corners inside them.
 */
const MODULE = { corner: 1.8, edge: 0.8, power: 4 } as const;
/** A layout's shell envelope (walls, roof and deck `SHELL` outside it), rounded, grown `out` metres all round. */
function moduleBox({ floor, ceiling }: RoomLayout, out = 0): Manifold {
  const slab = STATION_KIT.slabThickness, grow = WALL_THICKNESS + SHELL + out;
  return roundedBox(
    [floor.minX - grow, floor.y - slab - SHELL - out, floor.minZ - grow], [floor.maxX + grow, floor.y + ceiling + slab + SHELL + out, floor.maxZ + grow],
    MODULE.corner + out, MODULE.edge + out, MODULE.power,
  );
}
/**
 * Where a layout's own plating stands, grown `grow`: the shell is hollowed to it, so nothing of the shell is drawn in a
 * room or its walls.
 */
function plated({ floor, ceiling }: RoomLayout, grow = 0): Manifold {
  const reach = PLATE + grow;
  return block([floor.minX - reach, floor.y - STATION_KIT.slabThickness - grow, floor.minZ - reach], [floor.maxX + reach, floor.y + ceiling + reach, floor.maxZ + reach], 0.001);
}
/**
 * `solid`, dressing `layout`'s hull, kept to it: cut back at every other module's hull. Run on under a neighbour's, its
 * faces would lie in that hull's planes wherever the two modules' heights line up (Recovery's top speed line on the
 * Transfer Passage's roof).
 */
type OwnHull = (layout: RoomLayout, solid: Manifold) => Manifold;
function ownHulls(layouts: readonly RoomLayout[]): OwnHull {
  const { Manifold } = manifold();
  const boxes = layouts.map(layout => moduleBox(layout));
  const others = new Map(layouts.map((layout, i) => [layout, Manifold.union(boxes.filter((_, j) => j !== i))]));
  return (layout, solid) => solid.subtract(others.get(layout)!);
}

// ---- the shell --------------------------------------------------------------------------------------------------

/** The wall's outer face along `side`: floor edge, plus the wall outside it when the wall is solid. */
function outerFace(layout: RoomLayout, side: Side): number {
  const { floor } = layout, outward = side === "west" || side === "north" ? -1 : 1;
  const edge = side === "west" ? floor.minX : side === "east" ? floor.maxX : side === "north" ? floor.minZ : floor.maxZ;
  return edge + outward * (layout.walls[side].kind === "solid" ? WALL_THICKNESS : 0);
}

/** A box from wall-local (along, up) spans on `side`, `from`–`to` metres out from the wall's outer face. */
function onWall(layout: RoomLayout, side: Side, along: readonly [number, number], up: readonly [number, number], out: readonly [number, number], bevel: number): Manifold {
  const face = outerFace(layout, side), outward = side === "west" || side === "north" ? -1 : 1;
  const [o0, o1] = [face + outward * out[0], face + outward * out[1]].sort((a, b) => a - b) as [number, number];
  const y: Vec2 = [layout.floor.y + up[0], layout.floor.y + up[1]];
  return side === "east" || side === "west"
    ? block([o0, y[0], along[0]], [o1, y[1], along[1]], bevel)
    : block([along[0], y[0], o0], [along[1], y[1], o1], bevel);
}

/**
 * What opens through the shell onto the rooms: every window and space door, through the wall, every cupola (world.ts
 * Cupola) from just behind the rooms' plating out through its hull, and every skylight, through the roof; grown `pad`
 * every way (what wraps the shell stops `pad` short of an opening's reveal), its outer end too: an opening by a
 * neighbouring module runs on into that module's skin.
 */
function openings(layouts: readonly RoomLayout[], pad = 0): Manifold[] {
  const { Manifold } = manifold();
  return layouts.flatMap(layout => {
    const out = [-2 - pad, SHELL + 0.3 + pad] as const;
    const cuts = (Object.keys(layout.walls) as Side[]).flatMap(side => [
      // A window run to the floor opens a little lower, so its reveal's foot lies under the deck run out to its panes.
      ...layout.walls[side].windows.map(({ from, to, sill, head }) =>
        onWall(layout, side, [from - pad, to + pad], [(sill > 0 ? sill : -0.05) - pad, head + pad], out, 0.001)),
      ...layout.walls[side].openings.filter(opening => opening.to === "SPACE").flatMap(opening => {
        const { along, width, height, cupola } = opening, span = [along - width / 2 - pad, along + width / 2 + pad] as const;
        const door = onWall(layout, side, span, [-pad, height + pad], out, 0.001);
        if (!cupola) return [door];
        if (layout.walls[side].kind !== "solid") throw new Error(`${layout.id}: a cupola hangs from a solid wall`);
        // Under the deck, from 5 cm behind its back plate (in the plating's plane, the shell's face there would share it).
        const base = PLATE - 0.05, under = onWall(layout, side, span, [-cupola.drop - pad, pad], [base - WALL_THICKNESS - pad, SHELL + 0.3 + pad], 0.001);
        const { mouth, front } = cupolaCorners(opening, cupola, PLATE), back = cupolaCorners(opening, cupola, base).mouth;
        const { floor } = layout, [x0, x1, z0, z1] = [floor.minX, floor.maxX, floor.minZ, floor.maxZ];
        const world = ([u, v, w]: Vec3): Vec3 => side === "east" ? [x1 + w, floor.y + v, u] : side === "west" ? [x0 - w, floor.y + v, u]
          : side === "south" ? [u, floor.y + v, z1 + w] : [u, floor.y + v, z0 - w];
        const grow = Math.max(pad, 0);
        const hull = Manifold.hull([...back, ...mouth, ...front].flatMap(p => {
          const q = world(p);
          return grow ? [-1, 1].flatMap(dx => [-1, 1].flatMap(dy => [-1, 1].map(dz => [q[0] + dx * grow, q[1] + dy * grow, q[2] + dz * grow] as Vec3))) : [q];
        }));
        return [door, under, hull];
      }),
    ]);
    const light = layout.skylight, top = layout.floor.y + layout.ceiling;
    if (light) cuts.push(block([light.minX - pad, top - pad, light.minZ - pad], [light.maxX + pad, top + 3 + pad, light.maxZ + pad], 0.001));
    return cuts;
  });
}

/**
 * How far inside the rooms' plating the hollow that hides what lies within it stands (a body of the check, never
 * drawn): past the check's tolerance, so it shares no plane with the shell's faces against the plating, and short of the
 * half millimetre in front of a face the check looks at.
 */
const HAIR = 2.5e-4;

function shell(layouts: readonly RoomLayout[], solids: Solids, own: OwnHull): Part[] {
  const { Manifold } = manifold();
  const slab = STATION_KIT.slabThickness;
  const envelope = Manifold.union(layouts.map(layout => moduleBox(layout))).asOriginal();
  const hollow = Manifold.union(layouts.map(layout => plated(layout)));
  const cuts = openings(layouts).map(cut => cut.asOriginal());
  const skin = envelope.subtract(hollow).subtract(Manifold.union(cuts));
  const mesh = skin.getMesh(), stride = mesh.numProp, count = mesh.vertProperties.length / stride;
  const positions = new Float32Array(count * 3);
  for (let v = 0; v < count; v++) for (let c = 0; c < 3; c++) positions[v * 3 + c] = mesh.vertProperties[v * stride + c]!;
  // Keep the envelope's outside and the openings' reveals; the hollow's faces, against the plating, go.
  const outside: number[] = [], reveals: number[] = [];
  const revealIds = new Set(cuts.map(cut => cut.originalID()));
  for (let r = 0; r < mesh.runOriginalID.length; r++) {
    const id = mesh.runOriginalID[r]!, target = id === envelope.originalID() ? outside : revealIds.has(id) ? reveals : null;
    if (target) for (let i = mesh.runIndex[r]!; i < mesh.runIndex[r + 1]!; i++) target.push(mesh.triVerts[i]!);
  }
  const part = (indices: number[]) => creaseNormals({ positions, normals: new Float32Array(count * 3), indices: new Uint32Array(indices) });
  // The skin whole is a body, its faces against the plating too (never drawn): what lies inside it is hidden. So is
  // what lies within the plating: no eye in a room can see a fitting buried in its walls.
  solids.keep("shell", { positions, normals: new Float32Array(count * 3), indices: new Uint32Array(mesh.triVerts) });
  solids.keep("the rooms within their plating", toMesh(Manifold.union(layouts.map(layout => plated(layout, -HAIR)))));

  // Three terracotta speed lines round every module at its window heads' line, and graphite skirts along each deck
  // edge, each following the module's rounding (the hollow takes their middles out).
  const bands: Manifold[] = [], skirts: Manifold[] = [];
  for (const layout of layouts) {
    const { floor, ceiling } = layout;
    const ring = (y0: number, y1: number, out: number) => own(layout, moduleBox(layout, out).intersect(block([-500, floor.y + y0, -500], [500, floor.y + y1, 500], 0.001)));
    for (const k of [0, 1, 2]) bands.push(ring(ceiling * SPEED.at + k * SPEED.pitch, ceiling * SPEED.at + k * SPEED.pitch + SPEED.width, 0.06));
    skirts.push(ring(-slab - SHELL + 0.1, -slab - SHELL + 0.6, 0.08));
  }
  return [
    meshPart("shell", part(outside), PAINT.hull),
    meshPart("shell-reveals", part(reveals), PAINT.structure),
    meshPart("shell-bands", solids.mesh("speed lines", clipToShell(layouts, bands)), PAINT.band),
    meshPart("shell-skirts", solids.mesh("skirts", clipToShell(layouts, skirts)), PAINT.structure),
  ];
}

/** The speed lines: three bands round every module from `at` of its ceiling's height, `pitch` apart, `width` tall. */
const SPEED = { at: 0.78, pitch: 0.34, width: 0.18 } as const;
/**
 * The shell's plates: seams `width` wide standing `proud` of the hull, ringing every module about `every` apart from its
 * skirt to its speed lines (and on to its roof's edge where the wall runs high enough over them), and one up the middle
 * of every bay between the ribs (shellDetail's), standing `bay` proud: under the rings it crosses (as proud, the two
 * faces would lie in one plane there).
 */
const SEAM = { every: 2.4, width: 0.05, proud: 0.025, bay: 0.02 } as const;

/**
 * What wraps the shell stops this far outside the rooms' plating: cut at it, its faces would lie in one plane with the
 * backs of the plating's own panels (build/station/plating.ts), drawn in the room packs behind it.
 */
const PLATING_CLEAR = 0.005;
/** The rooms' plating grown PLATING_CLEAR: what wraps the shell is cut back to it. */
const offPlating = (layouts: readonly RoomLayout[]) => manifold().Manifold.union(layouts.map(layout => plated(layout, PLATING_CLEAR)));

/** `solids` wrapping the shell, off the rooms' plating and stopping short of every opening's reveal. */
function clipToShell(layouts: readonly RoomLayout[], solids: readonly Manifold[]): Manifold {
  const { Manifold } = manifold();
  return Manifold.union(solids).subtract(offPlating(layouts)).subtract(Manifold.union(openings(layouts, 0.03)));
}

/**
 * A window bay's brass rim on the shell round its opening, lapping `lip` over its reveal (flush with it, the two
 * faces would lie in one plane), and the terracotta brow over it.
 */
const BAY = { rim: 0.28, rimProud: 0.1, lip: 0.01, brow: { over: 0.6, from: 0.32, to: 0.62, proud: 0.6 } } as const;

/**
 * Every opening framed as a bay: a brass rim round each window and skylight, and over each window a terracotta brow
 * (it runs on into the speed line it meets), all following the module's rounding.
 */
function windowBays(layouts: readonly RoomLayout[], solids: Solids, own: OwnHull): Part[] {
  const { Manifold } = manifold();
  const rims: Manifold[] = [], brows: Manifold[] = [];
  // A brow stops short of every neighbouring module's dressing, its speed lines standing proud of its hull (Recovery's
  // north-east brow under Observation's lines once its north wall became a cupola).
  const dressed = layouts.map(layout => moduleBox(layout, 0.11));
  for (const layout of layouts) {
    const rim: Manifold[] = [], brow: Manifold[] = [];
    for (const side of Object.keys(layout.walls) as Side[])
      for (const { from, to, sill, head } of layout.walls[side].windows) {
        rim.push(onWall(layout, side, [from - BAY.rim, to + BAY.rim], [sill - BAY.rim, head + BAY.rim], [SHELL - 0.15, SHELL + BAY.rimProud], 0.04));
        const { over, from: b0, to: b1, proud } = BAY.brow;
        brow.push(onWall(layout, side, [from - over, to + over], [head + b0, head + b1], [SHELL - 0.15, SHELL + proud], 0.12));
      }
    if (layout.skylight) {
      const { minX, maxX, minZ, maxZ } = layout.skylight, top = layout.floor.y + layout.ceiling + STATION_KIT.slabThickness + SHELL;
      rim.push(block([minX - BAY.rim, top - 0.15, minZ - BAY.rim], [maxX + BAY.rim, top + BAY.rimProud, maxZ + BAY.rim], 0.04));
    }
    if (rim.length) rims.push(own(layout, Manifold.union(rim).intersect(moduleBox(layout, BAY.rimProud))));
    if (brow.length) brows.push(own(layout, Manifold.union(brow).intersect(moduleBox(layout, BAY.brow.proud)))
      .subtract(Manifold.union(dressed.filter((_, i) => layouts[i] !== layout))));
  }
  const hollow = offPlating(layouts), cut = Manifold.union(openings(layouts, -BAY.lip));
  return [
    meshPart("bay-rims", solids.mesh("window rims", Manifold.union(rims).subtract(hollow).subtract(cut)), PAINT.brass),
    meshPart("bay-brows", solids.mesh("window brows", Manifold.union(brows).subtract(hollow)), PAINT.band),
  ];
}

// ---- the berth's face ------------------------------------------------------------------------------------------

/**
 * The outer bay-door frame: a deep graphite collar lapping BAY.lip over the door's reveal, hazard chevrons down its
 * sides and warm guide lights; its top, just under the clerestory's sill (seen from it, close), is a pale coping with
 * ribs across it and lamps along its outer edge.
 */
function bayFrame(layouts: readonly RoomLayout[], solids: Solids): Part[] {
  const { Manifold } = manifold();
  const layout = layouts.find(candidate => candidate.id === "OBSERVATION")!;
  const bay = layout.walls.east.openings.find(opening => opening.door === "BERTH_BAY")!;
  const [z0, z1] = [bay.along - bay.width / 2, bay.along + bay.width / 2], top = bay.height;
  const sill = Math.min(...layout.walls.east.windows.map(window => window.sill)), crown = Math.min(top + 1.3, sill - 0.25);
  const collar = onWall(layout, "east", [z0 - 1.4, z1 + 1.4], [-1.2, crown], [SHELL - 0.1, SHELL + 1.1], 0.2)
    .subtract(onWall(layout, "east", [z0 + BAY.lip, z1 - BAY.lip], [-2, top - BAY.lip], [-1, SHELL + 2], 0.001));
  const coping = onWall(layout, "east", [z0 - 1.5, z1 + 1.5], [crown - 0.22, crown + 0.05], [SHELL - 0.1, SHELL + 1.25], 0.08);
  const ribs: Manifold[] = [];
  for (let z = z0 - 1.1; z <= z1 + 1.1; z += 1.6) ribs.push(onWall(layout, "east", [z - 0.12, z + 0.12], [crown, crown + 0.2], [SHELL, SHELL + 1.15], 0.04));
  const chevrons: Manifold[] = [];
  const edge = (along: readonly [number, number], up: readonly [number, number]) => onWall(layout, "east", along, up, [SHELL + 1.08, SHELL + 1.16], 0.01);
  for (let y = 0; y < top; y += 0.9) for (const [a, b] of [[z0 - 0.9, z0 - 0.25], [z1 + 0.25, z1 + 0.9]] as const)
    chevrons.push(edge([a, b], [y, y + 0.45]));
  if (crown - top > 1) for (let z = z0 - 0.9; z < z1 + 0.9; z += 0.9) chevrons.push(edge([z, z + 0.45], [top + 0.25, top + 0.9]));
  const lights: Manifold[] = [];
  for (let y = 0.4; y < top; y += 1.1) for (const z of [z0 - 1.2, z1 + 1.2]) lights.push(onWall(layout, "east", [z - 0.09, z + 0.09], [y, y + 0.35], [SHELL + 1.05, SHELL + 1.18], 0.02));
  for (let z = z0 - 0.3; z <= z1 + 0.3; z += 1.6) lights.push(onWall(layout, "east", [z - 0.18, z + 0.18], [crown + 0.05, crown + 0.17], [SHELL + 0.9, SHELL + 1.15], 0.02));
  return [
    meshPart("bay-collar", solids.mesh("bay door collar", Manifold.union([collar, ...ribs])), PAINT.structure),
    meshPart("bay-coping", solids.mesh("bay door coping", coping), PAINT.door),
    meshPart("bay-chevrons", solids.mesh("bay door chevrons", Manifold.union(chevrons)), PAINT.hazard),
    meshPart("bay-lights", concat(solids.each("bay door light", lights), "bay-lights"), PAINT.light, false),
  ];
}

/** The ground vista's ring under the decks, round the rooms: a smooth tube `tube` thick. */
const RING = { center: [-9, -6, 0] as Vec3, radius: 64, bays: 96, tube: 2.2 } as const;
const ringPoint = (angle: number, radial = 0, up = 0): Vec3 =>
  [RING.center[0] + (RING.radius + radial) * Math.cos(angle), RING.center[1] + up, RING.center[2] + (RING.radius + radial) * Math.sin(angle)];

/**
 * The ring: an enamel tube with a terracotta belt round its outer and inner equators, a lit porthole in the outer
 * belt every bay, and six round spokes in to the central core.
 */
function ring(solids: Solids): Part[] {
  const path = (radial: number) => Array.from({ length: RING.bays }, (_, k) => ringPoint((2 * Math.PI * k) / RING.bays, radial, 0));
  const belt = (side: number): Vec2[] => [[side - 0.12, -0.7], [side + 0.12, -0.7], [side + 0.12, 0.7], [side - 0.12, 0.7]];
  const portholes: MeshData[] = [];
  for (let k = 0; k < RING.bays; k++) {
    const a = (2 * Math.PI * (k + 0.5)) / RING.bays;
    portholes.push(solids.keep(`ring porthole ${k}`, strut(ringPoint(a, RING.tube - 0.05, 0), ringPoint(a, RING.tube + 0.18, 0), 0.3)));
  }
  const spokes: MeshData[] = [];
  for (let k = 0; k < 6; k++) {
    const foot = ringPoint((2 * Math.PI * (k + 0.5)) / 6, -RING.tube + 0.3, 0);
    const toward = normalize([foot[0] - CORE.x, 0, foot[2] - CORE.z]);
    spokes.push(solids.keep(`ring spoke ${k}`, swept(circle(0.7, 16), [foot, [CORE.x + toward[0] * (CORE.radius - 0.5), foot[1], CORE.z + toward[2] * (CORE.radius - 0.5)]], false)));
  }
  const tube = solids.keep("ring tube", swept(circle(RING.tube, 20), path(0), true));
  const belts = [RING.tube - 0.08, -RING.tube + 0.08].map((side, k) => solids.keep(`ring belt ${k}`, swept(belt(side), path(0), true)));
  return [
    meshPart("ring", concat([tube, ...spokes], "ring"), PAINT.truss),
    meshPart("ring-belts", concat(belts, "ring-belts"), PAINT.band),
    meshPart("ring-portholes", concat(portholes, "ring-portholes"), PAINT.window, false),
  ];
}

/**
 * The sun the solar wings and the radiator fins are built square to, in the rooms' axes: Faraday's, where it flies
 * (shared/station-sun.ts). Each carries the azimuth in its extras (`sunward`), and a zone's view turns it about its foot
 * to the sun its station sees (view/station.ts `sunTracking`).
 */
const SUN = zoneSun("FARADAY_STATION");
/** Horizontal, at right angles to the sun's bearing: solar booms run along it, radiators face along it. */
const ACROSS_SUN = normalize([SUN[2], 0, -SUN[0]]);

/**
 * The solar wings: the ring's bearings (degrees) their masts stand at, clear of the launch corridor, `lift` over its
 * centre line, up to their booms at `head`; the lattice mast's and boom's half widths, bays, chords and braces.
 */
const SOLAR = {
  feet: [-55, 55, -125, 125], lift: 1.5, head: 30,
  mast: { half: 0.8, bay: 2.6, chord: 0.12, brace: 0.05 }, boom: { half: 0.45, bay: 3.2, chord: 0.08, brace: 0.035 },
} as const;

/**
 * A solar wing in its mast foot's frame (the four are alike, square to the sun, placed by instance): a lattice mast up
 * from the ring, a lattice boom along the top, its panels framed and braced on both faces and split into cells on the
 * sunward one; a running light either side of the mast's middle and a red beacon on its head.
 */
function solarWing(): FittingPiece[] {
  const { Manifold } = manifold();
  const cells: MeshData[] = [], frames: MeshData[] = [];
  const facing = cross(SUN, ACROSS_SUN); // the panel's width direction: square to the sun and to the boom
  const { mast, boom } = SOLAR, head: Vec3 = [0, SOLAR.head - RING.center[1] - SOLAR.lift, 0];
  frames.push(...lattice([0, 0, 0], head, mast.half, mast.bay, mast.chord, mast.brace));
  frames.push(...lattice([-ACROSS_SUN[0] * 38, head[1], -ACROSS_SUN[2] * 38], [ACROSS_SUN[0] * 38, head[1], ACROSS_SUN[2] * 38], boom.half, boom.bay, boom.chord, boom.brace));
  for (const s of [-1, 1]) for (let k = 0; k < 4; k++) {
    const along0 = s * (3 + k * 8.6), along1 = s * (3 + k * 8.6 + 8);
    const quad = (a: number, b: number, w0: number, w1: number, lift: number): Vec3[] => [a, b].flatMap(t => [w0, w1].flatMap(w =>
      [-1, 1].map(n => [0, 1, 2].map(i => head[i]! + ACROSS_SUN[i]! * t + facing[i]! * w + SUN[i]! * (lift + n * 0.05)) as Vec3)));
    // The cells' faces stand clear of the frames' (sharing a plane with one, they fight at some sun angles).
    cells.push(toMesh(hullOf(quad(along0 + s * 0.02, along1 - s * 0.02, -7, 7, 0.12))));
    // A pale frame round each panel and a spar down its middle on both faces, each face's bars one solid; on the
    // sunward face the cells' joints across it in thirds and along it in quarters, one solid, ending inside the frame
    // (at the cells' edges, their ends would lie in the cells').
    const [a0, a1] = [Math.min(along0, along1), Math.max(along0, along1)], third = (a1 - a0) / 3;
    const frame = [[a0, a1, -7.2, -6.8], [a0, a1, 6.8, 7.2], [a0, a0 + 0.35, -7.2, 7.2], [a1 - 0.35, a1, -7.2, 7.2], [a0, a1, -0.2, 0.2]] as const;
    const joints = [[a0 + third - 0.06, a0 + third + 0.06, -6.9, 6.9], [a1 - third - 0.06, a1 - third + 0.06, -6.9, 6.9], [a0 + 0.3, a1 - 0.3, -3.56, -3.44], [a0 + 0.3, a1 - 0.3, 3.44, 3.56]] as const;
    const bars = (set: readonly (readonly [number, number, number, number])[], lift: number) =>
      toMesh(Manifold.union(set.map(([a, b, w0, w1]) => hullOf(quad(a, b, w0, w1, lift)))));
    frames.push(bars(frame, 0.2), bars(frame, 0), bars(joints, 0.17));
  }
  const middle = head[1] / 2;
  return [
    ["cells", cells, PAINT.solar, true],
    ["frames", frames, PAINT.truss, true],
    ["lights", [-1, 1].map(s => box([s * (mast.half + 0.08) - 0.1, middle - 0.2, -0.2], [s * (mast.half + 0.08) + 0.1, middle + 0.2, 0.2])), PAINT.light, false],
    ["beacon", [box([-0.3, head[1] + boom.half, -0.3], [0.3, head[1] + boom.half + 0.6, 0.3])], PAINT.beacon, false],
  ];
}

/**
 * A radiator fin hanging under the ring's far side in its foot's frame (placed by instance), edge-on to the sun, with
 * coolant tubes down both faces ending under the fin's top (at it, their ends would lie in its face).
 */
function radiatorFin(): FittingPiece[] {
  const along = normalize([SUN[0], 0, SUN[2]]);
  const at = (s: number, y: number, n: number): Vec3 => [along[0] * s + ACROSS_SUN[0] * n, y, along[2] * s + ACROSS_SUN[2] * n];
  const corners = (half: number, y0: number, y1: number, thick: number): Vec3[] => [-1, 1].flatMap(s => [y0, y1].flatMap(y => [-1, 1].map(n => at(s * half, y, n * thick))));
  return [["fin", [
    toMesh(hullOf(corners(8, -22, -1.5, 0.12))),
    ...[-6, -12, -18].map(dy => toMesh(hullOf(corners(8.3, dy - 0.25, dy + 0.25, 0.3)))),
    ...[-6.4, -3.2, 0, 3.2, 6.4].flatMap(s => [-1, 1].map(n => strut(at(s, -21.5, n * 0.2), at(s, -2, n * 0.2), 0.09))),
    strut([0, 0, 0], [0, -1.5, 0], 0.4),
  ], PAINT.truss, true]];
}
/** The radiator fins' bearings round the ring (degrees). */
const FINS = [100, 140, 180, 220, 260] as const;

// ---- under the decks -------------------------------------------------------------------------------------------

/** Ribs on the solid outer walls: one every `every` metres where no window or door is. */
const RIB = { every: 5.5, width: 0.7, proud: 0.4, clear: 0.7 } as const;

/** Whether `point` lies inside some module's envelope: a fitting there would be buried in that neighbour. */
function buried(layouts: readonly RoomLayout[], [x, y, z]: Vec3): boolean {
  const slab = STATION_KIT.slabThickness, grow = WALL_THICKNESS + SHELL;
  return layouts.some(({ floor, ceiling }) => x > floor.minX - grow && x < floor.maxX + grow && z > floor.minZ - grow && z < floor.maxZ + grow
    && y > floor.y - slab - SHELL && y < floor.y + ceiling + slab + SHELL);
}

/**
 * The hull's structure, so the modules read as built, not boxed: graphite ribs up every exposed wall from the skirt
 * over the roof's rounded edge, and beams across every roof, all following the module's rounding; and between them the
 * plates' seams (SEAM).
 */
function shellDetail(layouts: readonly RoomLayout[], solids: Solids, own: OwnHull): Part[] {
  const { Manifold } = manifold();
  const slab = STATION_KIT.slabThickness, grow = WALL_THICKNESS + SHELL;
  const bottom = -slab - SHELL, top = (layout: RoomLayout) => layout.ceiling + slab + SHELL;
  const detail: Manifold[] = [], rings: Manifold[] = [], strips: Manifold[] = [];
  for (const layout of layouts) {
    const { floor, ceiling } = layout, up: Vec2 = [bottom - 0.05, top(layout) + 0.1], ribs: Manifold[] = [];
    // The plates ring the module from the skirt's top to the speed lines, and over them on to the roof's edge.
    const skirt = bottom + 0.6, lines = ceiling * SPEED.at, edge = top(layout) - MODULE.edge;
    for (const [y0, y1] of [[skirt, lines], [lines + 2 * SPEED.pitch + SPEED.width, edge]] as const) {
      const count = Math.round((y1 - y0) / SEAM.every);
      for (let k = 1; k < count; k++) {
        const y = floor.y + y0 + ((y1 - y0) * k) / count;
        rings.push(own(layout, moduleBox(layout, SEAM.proud).intersect(block([-500, y - SEAM.width / 2, -500], [500, y + SEAM.width / 2, 500], 0.001))));
      }
    }
    for (const side of Object.keys(layout.walls) as Side[]) {
      const wall = layout.walls[side];
      if (wall.kind !== "solid") continue;
      const [from, to] = side === "north" || side === "south" ? [floor.minX, floor.maxX] : [floor.minZ, floor.maxZ];
      const blocked = (u: number) => wall.windows.some(w => u > w.from - RIB.clear && u < w.to + RIB.clear)
        || wall.openings.some(o => Math.abs(u - o.along) < o.width / 2 + RIB.clear);
      const count = Math.max(1, Math.round((to - from) / RIB.every));
      for (let k = 0; k < count; k++) {
        // Each bay: a seam up its middle, a rib at its start.
        const middle = from + ((to - from) * (k + 0.5)) / count, u = from + ((to - from) * k) / count;
        if (!blocked(middle))
          strips.push(own(layout, onWall(layout, side, [middle - SEAM.width / 2, middle + SEAM.width / 2], [skirt, edge], [SHELL - 0.1, SHELL + SEAM.bay], 0.001)));
        if (k === 0) continue;
        const outside = onWall(layout, side, [u - 0.01, u + 0.01], [top(layout) / 2, top(layout) / 2 + 0.01], [SHELL + 0.3, SHELL + 0.31], 0.001).boundingBox().min as Vec3;
        if (blocked(u) || buried(layouts, outside)) continue;
        ribs.push(onWall(layout, side, [u - RIB.width / 2, u + RIB.width / 2], up, [SHELL - 0.05, SHELL + RIB.proud], 0.12));
      }
    }
    // Roof beams across the short span, so each module reads as a ribbed hall, not a box.
    const [x0, x1, z0, z1] = [floor.minX - grow, floor.maxX + grow, floor.minZ - grow, floor.maxZ + grow], y1 = floor.y + top(layout);
    const alongX = x1 - x0 >= z1 - z0, [a0, a1] = alongX ? [x0, x1] : [z0, z1], beams = Math.max(1, Math.round((a1 - a0) / RIB.every));
    for (let k = 1; k < beams; k++) {
      const a = a0 + ((a1 - a0) * k) / beams, w = RIB.width / 2;
      ribs.push(alongX ? block([a - w, y1 - 2, z0 - 1], [a + w, y1 + 1, z1 + 1], 0.1) : block([x0 - 1, y1 - 2, a - w], [x1 + 1, y1 + 1, a + w], 0.1));
    }
    if (ribs.length) detail.push(own(layout, Manifold.union(ribs).intersect(moduleBox(layout, RIB.proud))));
  }
  // Out of the rooms' plating: the roof beams reach down over the roof's rounding, and the hollow keeps them out of the
  // rooms. Each seam up a bay is clipped alone: unioned with the rings it crosses, every crossing would cut the mesh.
  const hollow = offPlating(layouts), cut = Manifold.union(openings(layouts, 0.03));
  const seams = [clipToShell(layouts, rings), ...strips.map(strip => strip.subtract(hollow).subtract(cut))].filter(seam => !seam.isEmpty());
  return [
    meshPart("shell-ribs", solids.mesh("ribs", Manifold.union(detail).subtract(hollow)), PAINT.structure),
    meshPart("shell-seams", concat(solids.each("seams", seams), "shell-seams"), PAINT.seam),
  ];
}

// ---- the hull's fittings ------------------------------------------------------------------------------------------

/** Each side's way out of its wall. */
const OUTWARD: Readonly<Record<Side, Vec3>> = { east: [1, 0, 0], west: [-1, 0, 0], south: [0, 0, 1], north: [0, 0, -1] };
/** A turn of `angle` about +y: a fitting's +z (out of the surface it stands on) then faces (sin angle, 0, cos angle). */
const turned = (angle: number): Quat => [0, Math.sin(angle / 2), 0, Math.cos(angle / 2)];
/** A keel fitting's turn: its +z faces down. */
const DOWNWARD: Quat = [Math.SQRT1_2, 0, 0, Math.SQRT1_2];

/** The hull's fittings by name. */
type FittingName = "lamp" | "beacon" | "vent" | "roof-hatch" | "antenna" | "radiator" | "wall-hatch" | "ladder" | "louvre" | "bracket" | "saddle" | "rod"
  | "dish" | "flood" | "port" | "solar-wing" | "radiator-fin";
/** The fittings that track the sun (`SUN`): their parts carry the azimuth they were built square to. */
const SUNWARD: readonly FittingName[] = ["solar-wing", "radiator-fin"];
/** One piece of a fitting: its name, its solids (one mesh each, in the fitting's frame), its paint and whether it occludes. */
type FittingPiece = readonly [piece: string, solids: readonly MeshData[], paint: Paint, occludes: boolean];

/**
 * The fittings, each in its own frame (+z out of the surface it stands on, +y up, the origin on that surface; a solar
 * wing's is its mast's foot and a radiator fin's its hanger's top, on the station's axes) and one mesh per paint:
 * placed by instance wherever they stand.
 */
function fittingMeshes(): Readonly<Record<FittingName, readonly FittingPiece[]>> {
  const { Manifold } = manifold();
  const drum = (radius: number, height: number, y = 0) => Manifold.cylinder(height, radius, radius, 16).rotate(-90, 0, 0).translate(0, y, 0);
  const housing = toMesh(block([-0.2, -0.2, -0.05], [0.2, 0.2, 0.28], 0.06)), lens = toMesh(block([-0.13, -0.13, 0.22], [0.13, 0.13, 0.36], 0.03));
  const ladderRails = [-0.26, 0.26].flatMap(x => [strut([x, 0, 0.28], [x, 1, 0.28], 0.035), strut([x, 0.5, -0.05], [x, 0.5, 0.28], 0.025)]);
  // The dish: a parabolic bowl about its axis (+y before it turns `tilt` degrees about x, out of the wall and up), its
  // vertex `reach` out on an arm, a feed horn at its focus on three legs from the rim.
  const dish = { reach: 1, radius: 0.85, depth: 0.26, tilt: 55 } as const, k = dish.depth / dish.radius ** 2;
  const tilted = ([x, y, z]: Vec3): Vec3 => {
    const a = (dish.tilt * Math.PI) / 180;
    return [x, y * Math.cos(a) - z * Math.sin(a) + 0.05, y * Math.sin(a) + z * Math.cos(a) + dish.reach];
  };
  const radii = [0, 0.2, 0.4, 0.6, 0.75, 0.85], back = radii.map(r => [r, k * r * r] as Vec2), face = [...radii].reverse().map(r => [r, k * r * r + 0.04] as Vec2);
  const bowl = revolve([...back, ...face], 24).rotate(dish.tilt, 0, 0).translate(0, 0.05, dish.reach);
  const focus = tilted([0, 1 / (4 * k), 0]);
  const feed = [90, 210, 330].map(degrees => strut(tilted([0.8 * Math.cos((degrees * Math.PI) / 180), k * 0.64, 0.8 * Math.sin((degrees * Math.PI) / 180)]), focus, 0.02));
  // The flood: a lamp box on an arm, turned 35° down at the hull below it.
  const aimed = (min: Vec3, max: Vec3, bevel: number) => toMesh(block(min, max, bevel).rotate(35, 0, 0).translate(0, 0.25, 0.75));
  // The port: a brass collar round a recessed graphite hatch with a cross brace, a terracotta band and six lamps on
  // its face; above it the docking target, an ochre cross (one solid: its bars' faces would lie in one plane where
  // they cross) on a graphite disc on a stalk.
  const portLamps = Array.from({ length: 6 }, (_, n) => {
    const a = ((n + 0.5) * Math.PI) / 3, [x, y] = [1.27 * Math.cos(a), 1.27 * Math.sin(a)];
    return box([x - 0.08, y - 0.08, 0.66], [x + 0.08, y + 0.08, 0.76]);
  });
  return {
    lamp: [["housing", [housing], PAINT.brass, true], ["lens", [lens], PAINT.light, false]],
    beacon: [["housing", [housing], PAINT.brass, true], ["lens", [lens], PAINT.beacon, false]],
    vent: [["stalk", [toMesh(drum(0.32, 0.95))], PAINT.structure, true], ["cap", [toMesh(drum(0.56, 0.18, 0.88))], PAINT.door, true]],
    "roof-hatch": [
      ["coaming", [toMesh(drum(0.85, 0.25))], PAINT.brass, true], ["lid", [toMesh(drum(0.68, 0.38))], PAINT.door, true],
      // The rail's top bar a step thinner than its posts: as thick, their sides would lie in one plane where they meet.
      ["rail", [...[-0.5, 0.5].map(x => strut([x, 0, -1.1], [x, 0.95, -1.1], 0.04)), strut([-0.5, 0.95, -1.1], [0.5, 0.95, -1.1], 0.035)], PAINT.structure, true],
    ],
    antenna: [
      ["mast", [toMesh(block([-0.3, -0.05, -0.3], [0.3, 0.3, 0.3], 0.08)), strut([0, 0, 0], [0, 4.2, 0], 0.06),
        strut([-0.7, 3, 0], [0.7, 3, 0], 0.035), strut([-0.45, 3.7, 0], [0.45, 3.7, 0], 0.035)], PAINT.structure, true],
      ["tip", [toMesh(block([-0.1, 4.15, -0.1], [0.1, 4.45, 0.1], 0.03))], PAINT.light, false],
    ],
    radiator: [
      ["fin", [toMesh(block([-0.06, 0.3, -3.2], [0.06, 1.6, 3.2], 0.02))], PAINT.truss, true],
      // The coolant header runs on past the fin's ends (ending with them, its ends would lie in theirs).
      ["foot", [toMesh(block([-0.2, -0.05, -3.4], [0.2, 0.35, 3.4], 0.05)), strut([0, 1.65, -3.3], [0, 1.65, 3.3], 0.09)], PAINT.structure, true],
    ],
    "wall-hatch": [
      ["frame", [toMesh(block([-0.85, 0, -0.05], [0.85, 2.45, 0.16], 0.07))], PAINT.structure, true],
      ["door", [toMesh(block([-0.65, 0.12, 0.08], [0.65, 2.25, 0.24], 0.05))], PAINT.door, true],
      ["stripe", [toMesh(block([-0.67, 1.05, 0.18], [0.67, 1.25, 0.27], 0.02))], PAINT.hazard, true],
    ],
    ladder: [["rungs", [...ladderRails, strut([-0.26, 0.5, 0.28], [0.26, 0.5, 0.28], 0.03)], PAINT.brass, true]],
    louvre: [
      ["frame", [toMesh(block([-0.9, -0.55, -0.05], [0.9, 0.55, 0.1], 0.03))], PAINT.structure, true],
      ["slats", [-0.33, -0.11, 0.11, 0.33].map(y => toMesh(block([-0.78, y - 0.07, 0.04], [0.78, y + 0.07, 0.16], 0.02))), PAINT.truss, true],
    ],
    bracket: [["arm", [toMesh(block([-0.07, -0.45, -0.05], [0.07, 0.35, 0.8], 0.03))], PAINT.structure, true]],
    saddle: [["cradle", [toMesh(block([-1, -0.42, -0.1], [1, -0.3, 0.1], 0.03))], PAINT.structure, true]],
    rod: [["rod", [-0.85, 0.85].map(x => strut([x, -0.36, 0], [x, 1, 0], 0.04)), PAINT.structure, true]],
    dish: [
      ["mount", [toMesh(block([-0.24, -0.3, -0.05], [0.24, 0.3, 0.14], 0.05)), strut([0, 0, 0.1], [0, 0.05, dish.reach], 0.07),
        toMesh(block([-0.12, -0.07, dish.reach - 0.12], [0.12, 0.17, dish.reach + 0.06], 0.03))], PAINT.structure, true],
      ["bowl", [toMesh(bowl)], PAINT.tank, true],
      ["feed", [...feed, toMesh(block([focus[0] - 0.07, focus[1] - 0.07, focus[2] - 0.07], [focus[0] + 0.07, focus[1] + 0.07, focus[2] + 0.07], 0.02))], PAINT.brass, true],
    ],
    flood: [
      ["arm", [toMesh(block([-0.15, -0.15, -0.05], [0.15, 0.15, 0.12], 0.04)), strut([0, 0, 0.05], [0, 0.22, 0.62], 0.045)], PAINT.structure, true],
      ["housing", [aimed([-0.34, -0.2, -0.24], [0.34, 0.2, 0.1], 0.06)], PAINT.brass, true],
      ["lens", [aimed([-0.28, -0.14, 0.06], [0.28, 0.14, 0.16], 0.02)], PAINT.light, false],
    ],
    port: [
      ["collar", [toMesh(Manifold.cylinder(0.75, 1.55, 1.45, 40).subtract(Manifold.cylinder(1, 1.05, 1.05, 40).translate(0, 0, 0.3)).translate(0, 0, -0.05))], PAINT.brass, true],
      ["hatch", [toMesh(Manifold.union([
        Manifold.cylinder(0.12, 1.06, 1.06, 40).translate(0, 0, 0.25), Manifold.cylinder(0.14, 0.3, 0.26, 24).translate(0, 0, 0.33),
        block([-0.07, -0.9, 0.33], [0.07, 0.9, 0.45], 0.02), block([-0.9, -0.07, 0.33], [0.9, 0.07, 0.45], 0.02),
        Manifold.cylinder(0.06, 0.6, 0.6, 32).translate(0, 2.2, 0.36),
      ]))], PAINT.structure, true],
      ["band", [toMesh(Manifold.cylinder(0.16, 1.62, 1.62, 40).subtract(Manifold.cylinder(1, 1.4, 1.4, 40).translate(0, 0, -0.4)).translate(0, 0, 0.42))], PAINT.band, true],
      ["target", [strut([0, 2.2, 0], [0, 2.2, 0.38], 0.06),
        toMesh(Manifold.union([block([-0.06, 1.75, 0.42], [0.06, 2.65, 0.5], 0.02), block([-0.45, 2.14, 0.42], [0.45, 2.26, 0.5], 0.02)]))], PAINT.hazard, true],
      ["lamps", portLamps, PAINT.light, false],
    ],
    "solar-wing": solarWing(),
    "radiator-fin": radiatorFin(),
  };
}

/** Where every fitting stands, by name. */
type Placements = Partial<Record<FittingName, Mat4[]>>;

/** Room-plating planes in both directions: a fitting must not draw either face's footprint in the same plane. */
function platingFootprint(layouts: readonly RoomLayout[]): Body {
  const mesh = concat(layouts.map(layout => toMesh(plated(layout))), "room plating footprint");
  const indices = new Uint32Array(mesh.indices.length * 2);
  indices.set(mesh.indices);
  for (let t = 0; t < mesh.indices.length; t += 3) {
    const back = mesh.indices.length + t;
    indices[back] = mesh.indices[t]!;
    indices[back + 1] = mesh.indices[t + 2]!;
    indices[back + 2] = mesh.indices[t + 1]!;
  }
  return { name: "room plating footprint", mesh: { ...mesh, indices } };
}

/** Every placed fitting as instanced parts; each of its solids at each placement is a body. */
function fittingParts(layouts: readonly RoomLayout[], placements: Placements, solids: Solids): Part[] {
  const meshesOf = fittingMeshes(), rooms = platingFootprint(layouts);
  return (Object.keys(placements) as FittingName[]).flatMap(name => {
    const piecesOf = meshesOf[name], instances: Mat4[] = [];
    for (const at of placements[name]!) {
      const bodies = piecesOf.flatMap(([piece, meshes]) => meshes.map((mesh, k) => ({
        name: `${name} ${piece} ${k}`, mesh: transform(mesh, at),
      })));
      // Test actual faces, not the box spanning them: the space between solar-wing pieces is not a fitting.
      if (coplanarOverlaps([rooms, ...bodies]).some(({ a, b }) => a === rooms.name || b === rooms.name)) continue;
      for (const body of bodies) solids.keep(`${body.name} @${instances.length}`, body.mesh);
      instances.push(at);
    }
    return piecesOf.map(([piece, pieces, paint, occludes]): Part => ({
      name: `${name}-${piece}`, mesh: concat(pieces, `${name} ${piece}`), paint, occludes, instances,
      ...(SUNWARD.includes(name) ? { extras: { sunward: (Math.atan2(SUN[0], -SUN[2]) * 180) / Math.PI } } : {}),
    }));
  });
}
/** Stands fitting `name` at `at`, turned by `rotation`. */
function place(placements: Placements, name: FittingName, at: Vec3, rotation: Quat = [0, 0, 0, 1], scale: Vec3 = [1, 1, 1]): void {
  (placements[name] ??= []).push(compose(at, rotation, scale));
}
/** The berth's crew docking port: on its south face, which the Berth Link's and Arrivals' windows look onto, its centre `y` up. */
const PORT = { side: "south", y: 3.3 } as const satisfies { side: Side; y: number };
/** The height a wall needs between the top of its vents and its lamps to carry a dish or a pair of floods. */
const UPPER = 2.4;
/** Two vent cowls on one roof bay stand at least this far apart: closer, their caps' faces would lie in one plane. */
const COWLS = 1.2;

/**
 * The hull's fittings: a running light on every exposed corner of every module at its roof line and its deck (red
 * warning beacons on the tallest modules' tops); on every blank wall bay between ribs a louvred vent, every other one
 * a lamp under the speed lines, up a tall wall a dish antenna or a pair of floodlights over the vent, and on each long
 * wall a service hatch with a ladder to the roof and a lamp over it; the berth's crew docking port; a conduit run along
 * each wall's foot on brackets; on the roofs vent cowls, hatches and a whip antenna between the beams, the reactor's
 * radiator banks instead, and the Heavy Lift Bay's cargo hatch.
 */
function hullFittings(layouts: readonly RoomLayout[], placements: Placements, solids: Solids): Part[] {
  const { Manifold } = manifold();
  const slab = STATION_KIT.slabThickness, grow = WALL_THICKNESS + SHELL;
  const put = (name: FittingName, at: Vec3, rotation?: Quat) => place(placements, name, at, rotation);
  const pipes: Record<"main" | "feed", MeshData[]> = { main: [], feed: [] }, cargo: Record<"frame" | "lid" | "stripes", Manifold[]> = { frame: [], lid: [], stripes: [] };
  const mast = layouts.find(layout => layout.id === "ARRIVALS")!;

  for (const layout of layouts) {
    const { floor, ceiling } = layout, top = ceiling + slab + SHELL;
    // The corners: a running light at the roof line and at the deck, on the soft square's diagonal.
    const reach = MODULE.corner * 2 ** (-1 / MODULE.power) - 0.03;
    for (const [sx, sz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) {
      const cx = sx < 0 ? floor.minX - grow + MODULE.corner : floor.maxX + grow - MODULE.corner;
      const cz = sz < 0 ? floor.minZ - grow + MODULE.corner : floor.maxZ + grow - MODULE.corner;
      for (const [y, high] of [[floor.y + top - MODULE.edge - 0.6, true], [floor.y - 0.15, false]] as const) {
        const at: Vec3 = [cx + sx * reach, y, cz + sz * reach];
        if (buried(layouts, [at[0] + sx * 0.3, y, at[2] + sz * 0.3])) continue;
        put(high && ceiling >= 14 ? "beacon" : "lamp", at, turned(Math.atan2(sx, sz)));
      }
    }

    for (const side of Object.keys(layout.walls) as Side[]) {
      const wall = layout.walls[side];
      if (wall.kind !== "solid") continue;
      const out = OUTWARD[side], facing = turned(Math.atan2(out[0], out[2])), alongZ = side === "east" || side === "west";
      const face = (alongZ ? (out[0] > 0 ? floor.maxX : floor.minX) : (out[2] > 0 ? floor.maxZ : floor.minZ)) + (alongZ ? out[0] : out[2]) * grow;
      /** The shell's point over the wall: `u` along it, `y` above the floor, `off` beyond the shell. */
      const on = (u: number, y: number, off = 0): Vec3 => alongZ ? [face + out[0] * off, floor.y + y, u] : [u, floor.y + y, face + out[2] * off];
      const [from, to] = alongZ ? [floor.minZ, floor.maxZ] : [floor.minX, floor.maxX];

      // The conduit run at the wall's foot, wherever the wall is out in the open (a metre clear of any neighbouring
      // module, so two modules' runs never cross in the corner between them) and no space door opens.
      const doors = wall.openings.filter(opening => opening.to === "SPACE");
      const open = (u: number) => [-1, 0, 1].every(s => !buried(layouts, on(u + s, 0, 0.6))) && !doors.some(door => Math.abs(u - door.along) < door.width / 2 + 0.5);
      const runs: [number, number][] = [];
      for (let u = from - grow + MODULE.corner + 0.3; u <= to + grow - MODULE.corner - 0.3; u += 0.25) {
        const last = runs.at(-1);
        if (!open(u)) continue;
        if (last && u - last[1] < 0.3) last[1] = u;
        else runs.push([u, u]);
      }
      for (const [u0, u1] of runs.filter(([u0, u1]) => u1 - u0 >= 2)) {
        pipes.main.push(solids.keep("conduit", swept(circle(0.17, 12), [on(u0, -0.22, 0.62), on(u1, -0.22, 0.62)], false)));
        pipes.feed.push(solids.keep("conduit feed", swept(circle(0.11, 12), [on(u0, 0.1, 0.58), on(u1, 0.1, 0.58)], false)));
        for (let u = u0 + 0.5; u < u1 - 0.3; u += 2.75) put("bracket", on(u, 0, 0), facing);
      }

      // The bays between the ribs.
      const count = Math.max(1, Math.round((to - from) / RIB.every)), bays: number[] = [];
      for (let k = 0; k < count; k++) {
        const [b0, b1] = [from + ((to - from) * k) / count, from + ((to - from) * (k + 1)) / count], c = (b0 + b1) / 2;
        const glazed = wall.windows.some(w => w.from < b1 + 0.3 && w.to > b0 - 0.3) || wall.openings.some(o => Math.abs(c - o.along) < o.width / 2 + (b1 - b0) / 2 + 0.3);
        if (!glazed && b1 - b0 >= 2.5 && !buried(layouts, on(c, 1.5, 0.3)) && !buried(layouts, on(c, top - 1.5, 0.3))) bays.push(c);
      }
      const hatch = layout.kind === "room" && to - from >= 10 && bays.length ? bays[Math.floor(bays.length / 2)]! : null;
      const berth = Object.values(layout.walls).some(other => other.openings.some(opening => opening.door === "BERTH_BAY"));
      const port = berth && side === PORT.side ? bays[0] ?? null : null;
      // Between the vent's top and the lamp, a tall wall has room for a dish or a pair of floods.
      const [low, high] = [ceiling * 0.42 + 0.55, ceiling * SPEED.at - 0.85];
      bays.forEach((c, k) => {
        if (c === hatch) {
          put("wall-hatch", on(c - 0.6, 0.3), facing);
          put("lamp", on(c - 0.6, 3.1), facing);
          for (let y = -0.4; y + 1 <= top - MODULE.edge - 0.2; y++) put("ladder", on(c + 1.3, y), facing);
          return;
        }
        if (c === port) return put("port", on(c, PORT.y), facing);
        put("louvre", on(c, ceiling * 0.42), facing);
        if (k % 2) put("lamp", on(c, ceiling * SPEED.at - 0.6), facing);
        if (high - low < UPPER) return;
        if (k % 2) for (const s of [-1, 1]) put("flood", on(c + s * 1.4, (low + high) / 2), facing);
        else put("dish", on(c, (low + high) / 2 - 0.2), facing);
      });
    }

    // The roof, between its beams (shellDetail's): the module's machinery.
    if (layout.kind !== "room") continue;
    const [x0, x1, z0, z1] = [floor.minX - grow, floor.maxX + grow, floor.minZ - grow, floor.maxZ + grow], roof = floor.y + top;
    const alongX = x1 - x0 >= z1 - z0, [a0, a1] = alongX ? [x0, x1] : [z0, z1], [c0, c1] = alongX ? [z0, z1] : [x0, x1];
    const beams = Math.max(1, Math.round((a1 - a0) / RIB.every)), m = (c0 + c1) / 2, half = (c1 - c0) / 2 - 2.2;
    const at = (a: number, c: number): Vec3 => alongX ? [a, roof, c] : [c, roof, a];
    const along = turned(alongX ? Math.PI / 2 : 0), light = layout.skylight;
    const clear = ([x, , z]: Vec3) => !(light && x > light.minX - 1.5 && x < light.maxX + 1.5 && z > light.minZ - 1.5 && z < light.maxZ + 1.5)
      && !(layout === mast && Math.abs(x - MAST.at[0]) < 3.8 && Math.abs(z - MAST.at[1]) < 3.8);
    const hold = layout.id === "HEAVY_LIFT_BAY" ? Math.floor(beams / 2) : -1;
    for (let k = 0; k < beams; k++) {
      const c = a0 + ((a1 - a0) * (k + 0.5)) / beams;
      if (layout.id === "REACTOR_HEART") {
        // The reactor sheds its heat through two banks of radiator fins, parallel to the beams.
        for (const da of [-1.3, 0, 1.3]) for (const row of [-4.2, 4.2]) put("radiator", at(c + da, m + row), turned(alongX ? 0 : Math.PI / 2));
        continue;
      }
      if (k === hold) {
        // The Heavy Lift Bay's cargo hatch: a graphite coaming round a pale lid with hazard edges.
        const span = (da: number, dc: number, y0: number, y1: number) => block(at(c - da, m - dc).map((v, i) => i === 1 ? roof + y0 : v) as Vec3,
          at(c + da, m + dc).map((v, i) => i === 1 ? roof + y1 : v) as Vec3, 0.05);
        cargo.frame.push(span(2.2, 4.6, -0.1, 0.35).subtract(span(1.75, 4.15, -1, 1)));
        cargo.lid.push(span(1.75, 4.15, -0.1, 0.25));
        for (const s of [-1, 1]) cargo.stripes.push(span(1.75, 0.3, 0.18, 0.32).translate(alongX ? [0, 0, s * 3.75] : [s * 3.75, 0, 0]));
        continue;
      }
      const spots: [FittingName, number][] = k === 0 ? [["antenna", half * 0.85], ["vent", -half * 0.5]]
        : k % 3 === 1 ? [["roof-hatch", -half * 0.45]] : k % 3 === 2 ? [["vent", half * 0.6], ["vent", Math.min(half * 0.25, half * 0.6 - COWLS)]] : [["vent", -half * 0.6]];
      for (const [name, dc] of spots) if (clear(at(c, m + dc))) put(name, at(c, m + dc), along);
    }
  }
  return [
    meshPart("conduits", concat(pipes.main, "conduits"), PAINT.band),
    meshPart("conduit-feeds", concat(pipes.feed, "conduit feeds"), PAINT.truss),
    meshPart("cargo-hatch", solids.mesh("cargo hatch", Manifold.union(cargo.frame)), PAINT.structure),
    meshPart("cargo-hatch-lid", solids.mesh("cargo hatch lid", Manifold.union(cargo.lid)), PAINT.door),
    meshPart("cargo-hatch-stripes", solids.mesh("cargo hatch stripes", Manifold.union(cargo.stripes)), PAINT.hazard),
  ];
}

/**
 * Under the decks: conduit bundles from the core out to the far modules (north along the spine to the reactor, west to
 * Fabrication, south to the Garden), hung from the plinths they pass under on rods and saddles; a keel lamp at each end
 * of every plinth.
 */
const BUNDLE = { y: -5.1, runs: [[[0, -1], 110], [[-1, 0], 28], [[0, 1], 28]] as const, every: 4 } as const;

function underDeck(layouts: readonly RoomLayout[], placements: Placements, solids: Solids): Part[] {
  const slab = STATION_KIT.slabThickness, plinthGrow = WALL_THICKNESS + SHELL - 0.3 - PLINTH.taper;
  const main: MeshData[] = [], feeds: MeshData[] = [];
  const keel = (floor: RoomLayout["floor"]) => floor.y - slab - SHELL + 0.05 - PLINTH.depth;
  const rooms = layouts.filter(layout => layout.kind === "room");
  for (const [[dx, dz], length] of BUNDLE.runs) {
    const across: Vec3 = [Math.abs(dz), 0, Math.abs(dx)], start = CORE.radius - 0.3;
    const point = (t: number, side = 0, lift = 0): Vec3 => [CORE.x + dx * t + across[0] * side, BUNDLE.y + lift, CORE.z + dz * t + across[2] * side];
    main.push(solids.keep("bundle", swept(circle(0.26, 12), [point(start, 0, -0.05), point(length, 0, -0.05)], false)));
    for (const side of [-0.55, 0.55]) feeds.push(solids.keep("bundle feed", swept(circle(0.18, 12), [point(start, side, 0.1), point(length, side, 0.1)], false)));
    for (let t = start + 2; t < length; t += BUNDLE.every) {
      const [x, , z] = point(t), over = rooms.find(({ floor }) =>
        x > floor.minX - plinthGrow && x < floor.maxX + plinthGrow && z > floor.minZ - plinthGrow && z < floor.maxZ + plinthGrow);
      if (!over) continue;
      const turn = turned(dx ? Math.PI / 2 : 0);
      place(placements, "saddle", point(t), turn);
      place(placements, "rod", point(t), turn, [1, keel(over.floor) - BUNDLE.y, 1]);
    }
  }
  for (const { floor } of rooms) {
    const alongX = floor.maxX - floor.minX >= floor.maxZ - floor.minZ, half = (alongX ? floor.maxX - floor.minX : floor.maxZ - floor.minZ) / 2 + plinthGrow - 1.2;
    const [mx, mz] = [(floor.minX + floor.maxX) / 2, (floor.minZ + floor.maxZ) / 2];
    for (const s of [-1, 1]) place(placements, "lamp", alongX ? [mx + s * half, keel(floor), mz] : [mx, keel(floor), mz + s * half], DOWNWARD);
  }
  return [meshPart("bundle", concat(main, "bundle"), PAINT.band), meshPart("bundle-feeds", concat(feeds, "bundle feeds"), PAINT.truss)];
}

/** Under each room's deck: a plinth `depth` deep, tapering `taper` in on every side, banded terracotta at its top. */
const PLINTH = { depth: 3.2, taper: 2.4, band: [0.35, 0.8] as const } as const;

/** The plinths, and their bands, each one solid: neighbouring rooms' overlap, and their faces would fight where they do. */
function plinths(layouts: readonly RoomLayout[], solids: Solids): Part[] {
  const { Manifold } = manifold();
  const slab = STATION_KIT.slabThickness, grow = WALL_THICKNESS + SHELL - 0.3;
  const bodies: Manifold[] = [], bands: Manifold[] = [];
  for (const { kind, floor } of layouts) {
    if (kind !== "room") continue;
    const y0 = floor.y - slab - SHELL + 0.05, y1 = y0 - PLINTH.depth, t = PLINTH.taper;
    const corners: Vec3[] = [];
    for (const [y, inset] of [[y0, 0], [y1, t]] as const)
      for (const x of [floor.minX - grow + inset, floor.maxX + grow - inset]) for (const z of [floor.minZ - grow + inset, floor.maxZ + grow - inset]) corners.push([x, y, z]);
    bodies.push(hullOf(corners));
    const [b0, b1] = PLINTH.band, f = (b: number) => (b / PLINTH.depth) * t;
    bands.push(block([floor.minX - grow + f(b1) - 0.1, y0 - b1, floor.minZ - grow + f(b1) - 0.1], [floor.maxX + grow - f(b0) + 0.1, y0 - b0, floor.maxZ + grow - f(b0) + 0.1], 0.05));
  }
  // A cupola hangs down past the deck's edge, through the plinth's top: cut a little wider than the shell's opening,
  // so the two cuts' faces never share a plane.
  const cut = Manifold.union(openings(layouts, 0.04));
  return [
    meshPart("plinths", solids.mesh("plinths", Manifold.union(bodies).subtract(cut)), PAINT.structure),
    meshPart("plinth-bands", solids.mesh("plinth bands", Manifold.union(bands).subtract(cut)), PAINT.band),
  ];
}

/**
 * The central core under Arrivals, where the spokes meet: a smooth drum with terracotta flanges and two rings of lit
 * portholes, tapering to a keel with docking lights and a beacon.
 */
const CORE = { x: 0, z: 0, radius: 8, top: -3.5, bottom: -24, keel: -31, sides: 48, flanges: [-8.5, -16, -23.2], windows: [-12.2, -19.6], perRow: 24 } as const;

function core(solids: Solids): Part[] {
  const { Manifold } = manifold();
  const { x, z, radius, sides } = CORE;
  const drum = (r0: number, r1: number, y0: number, y1: number) =>
    Manifold.cylinder(y1 - y0, r0, r1, sides).rotate(-90, 0, 0).translate(x, y0, z);
  const body = Manifold.union([drum(radius, radius, CORE.bottom, CORE.top), drum(radius, 3.2, CORE.keel + 3, CORE.bottom), drum(1.6, 1.6, CORE.keel, CORE.keel + 3.2)]);
  const flanges = CORE.flanges.map(y => drum(radius + 0.9, radius + 0.9, y - 0.6, y + 0.6));
  const windows: MeshData[] = [], lights: MeshData[] = [];
  for (const y of CORE.windows)
    for (let k = 0; k < CORE.perRow; k++) {
      // A tall porthole standing a hair proud of the drum, square to it.
      const a = ((k + 0.5) * 2 * Math.PI) / CORE.perRow, [nx, nz] = [Math.cos(a), Math.sin(a)];
      windows.push(solids.keep("core porthole", strut([x + nx * (radius - 0.1), y, z + nz * (radius - 0.1)], [x + nx * (radius + 0.06), y, z + nz * (radius + 0.06)], 0.6)));
    }
  for (let k = 0; k < 8; k++) {
    const a = (k * Math.PI) / 4, r = 4.6;
    lights.push(solids.keep("core light", box([x + r * Math.cos(a) - 0.25, CORE.bottom - 3.6, z + r * Math.sin(a) - 0.25], [x + r * Math.cos(a) + 0.25, CORE.bottom - 3.1, z + r * Math.sin(a) + 0.25])));
  }
  return [
    meshPart("core", solids.mesh("core", body), PAINT.hull),
    meshPart("core-flanges", solids.mesh("core flanges", Manifold.union(flanges)), PAINT.band),
    meshPart("core-windows", concat(windows, "core-windows"), PAINT.window, false),
    meshPart("core-lights", concat(lights, "core-lights"), PAINT.light, false),
    meshPart("core-beacon", solids.keep("core beacon", box([x - 0.45, CORE.keel - 0.9, z - 0.45], [x + 0.45, CORE.keel, z + 0.45])), PAINT.beacon, false),
  ];
}

/**
 * The propellant tank farm slung under the berth: two rows of chalk spheres with terracotta girth bands, hung from
 * graphite beams under the berth's plinth, joined by feed lines that rise into the plinth at the farm's east end.
 */
const TANKS = { radius: 2.5, y: -8, xs: [12.5, 18, 23.5], zs: [-29.4, -22.6], beam: -4.6 } as const;

function tankFarm(solids: Solids): Part[] {
  const { Manifold } = manifold();
  const { radius, y, xs, zs, beam } = TANKS;
  const tanks: Manifold[] = [], bands: Manifold[] = [], frame: MeshData[] = [], pipes: MeshData[] = [];
  for (const z of zs) {
    frame.push(strut([xs[0] - 3, beam, z], [xs[2] + 3, beam, z], 0.35));
    pipes.push(strut([xs[0], y - radius * 0.55, z], [xs[2] + 4, y - radius * 0.55, z], 0.22));
    for (const x of xs) {
      tanks.push(Manifold.sphere(radius, 20).scale([1, 1.12, 1]).translate(x, y, z));
      bands.push(Manifold.cylinder(0.5, radius + 0.08, radius + 0.08, 20, true).rotate(-90, 0, 0).translate(x, y, z));
      frame.push(strut([x, beam, z], [x, y + radius * 1.05, z], 0.25));
      for (const s of [-1, 1]) frame.push(strut([x + s * 2.2, beam, z], [x + s * radius * 0.72, y + 0.25, z], 0.12));
    }
  }
  // The feed lines' manifold across the rows, a step thicker than the lines it takes in (as thick, their faces would
  // lie in one plane where they meet), and its riser up into the plinth.
  pipes.push(strut([xs[2] + 4, y - radius * 0.55, zs[0]], [xs[2] + 4, y - radius * 0.55, zs[1]], 0.26),
    strut([xs[2] + 4, y - radius * 0.55, -26], [xs[2] + 4, beam, -26], 0.3));
  return [
    meshPart("tanks", solids.mesh("tanks", Manifold.union(tanks)), PAINT.tank),
    meshPart("tank-bands", solids.mesh("tank bands", Manifold.union(bands)), PAINT.band),
    meshPart("tank-frame", concat(frame.map((mesh, k) => solids.keep(`tank frame ${k}`, mesh)), "tank-frame"), PAINT.structure),
    meshPart("tank-pipes", concat(pipes.map((mesh, k) => solids.keep(`tank pipe ${k}`, mesh)), "tank-pipes"), PAINT.band),
  ];
}

/** The antenna mast on the hub's roof: a three-legged lattice with two dishes and a beacon at its tip. */
const MAST = { at: [-7, 7] as const, height: 30, spread: 1.1, level: 3, dishes: [[17, 2.4, 40], [25, 1.7, 160]] as const } as const;

function antennaMast(layouts: readonly RoomLayout[], solids: Solids): Part[] {
  const { Manifold } = manifold();
  const hub = layouts.find(layout => layout.id === "ARRIVALS")!;
  const base = hub.floor.y + hub.ceiling + STATION_KIT.slabThickness + SHELL, [mx, mz] = MAST.at, tip = base + MAST.height;
  const legs: Vec3[][] = Array.from({ length: 3 }, (_, k) => {
    const a = (2 * Math.PI * k) / 3;
    return [[mx + MAST.spread * 2 * Math.cos(a), base, mz + MAST.spread * 2 * Math.sin(a)], [mx + MAST.spread * 0.5 * Math.cos(a), tip, mz + MAST.spread * 0.5 * Math.sin(a)]];
  });
  const at = (leg: Vec3[], t: number): Vec3 => [leg[0]![0] + (leg[1]![0] - leg[0]![0]) * t, leg[0]![1] + (leg[1]![1] - leg[0]![1]) * t, leg[0]![2] + (leg[1]![2] - leg[0]![2]) * t];
  const frame: MeshData[] = legs.map(([a, b]) => strut(a!, b!, 0.18));
  const levels = Math.round(MAST.height / MAST.level);
  for (let k = 0; k < levels; k++)
    for (let l = 0; l < 3; l++) frame.push(strut(at(legs[l]!, k / levels), at(legs[(l + 1) % 3]!, (k + 1) / levels), 0.07));
  frame.push(toMesh(block([mx - 3, base - 0.1, mz - 3], [mx + 3, base + 0.6, mz + 3], 0.15)));
  const dishes: Manifold[] = [];
  for (const [height, r, bearing] of MAST.dishes) {
    const b = (bearing * Math.PI) / 180, [dx, dz] = [Math.cos(b), Math.sin(b)];
    // A shallow bowl facing out and a little up, on a short arm from the mast.
    const bowl = Manifold.sphere(r, 16).subtract(Manifold.sphere(r, 16).translate(0, 0, r * 0.35)).intersect(block([-r - 1, -r - 1, -r], [r + 1, r + 1, -r * 0.45], 0.01))
      .rotate(-20, 0, 0).rotate(0, 90 - bearing, 0);
    dishes.push(bowl.translate(mx + dx * (r + 0.8), base + height, mz + dz * (r + 0.8)));
    frame.push(strut([mx, base + height, mz], [mx + dx * 1.2, base + height, mz + dz * 1.2], 0.14));
  }
  return [
    meshPart("mast", concat(frame.map((mesh, k) => solids.keep(`antenna mast ${k}`, mesh)), "mast"), PAINT.truss),
    meshPart("mast-dishes", solids.mesh("antenna mast dishes", Manifold.union(dishes)), PAINT.tank),
    meshPart("mast-beacon", solids.keep("antenna mast beacon", box([mx - 0.35, tip, mz - 0.35], [mx + 0.35, tip + 0.7, mz + 0.35])), PAINT.beacon, false),
  ];
}

/** Room windows see this root alone, without orbital solids or glazing closing their openings. */
export function generateWindowView(layouts: readonly RoomLayout[]): AssetDocument {
  return withManifoldScope(() => {
    const solids = new Solids(), own = ownHulls(layouts), placements: Placements = {};
    for (const degrees of SOLAR.feet) place(placements, "solar-wing", ringPoint((degrees * Math.PI) / 180, 0, SOLAR.lift));
    for (const degrees of FINS) place(placements, "radiator-fin", ringPoint((degrees * Math.PI) / 180, 0, -1.3));
    const parts: Part[] = [
      ...shell(layouts, solids, own),
      ...shellDetail(layouts, solids, own),
      ...windowBays(layouts, solids, own),
      ...hullFittings(layouts, placements, solids),
      ...plinths(layouts, solids),
      ...underDeck(layouts, placements, solids),
      ...fittingParts(layouts, placements, solids),
      ...core(solids),
      ...tankFarm(solids),
      ...antennaMast(layouts, solids),
      ...bayFrame(layouts, solids),
      ...ring(solids),
    ];
    const fights = coplanarOverlaps(solids.bodies);
    if (fights.length)
      throw new Error(`generateWindowView: faces in one plane (z-fighting):\n${fights.map(({ a, b, area, at, normal }) =>
        `  ${a} | ${b}: ${(area * 1e4).toFixed(1)} cm² at ${at.map(c => c.toFixed(3)).join(", ")} facing ${normal.map(c => c.toFixed(2)).join(", ")}`).join("\n")}`);
    return { id: "station-windows", root: "station-window-view", anchors: [], dark: true, rays: false, parts };
  });
}
