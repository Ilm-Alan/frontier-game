// buildRoom: rooms derive from world.ts; recipes add only look and dressing. The shell comes from the
// layout's walls, openings and windows (kit.ts) and its outside from the plated exterior (plating.ts), every PropSlot
// from its PropKind builder (props.ts), then the recipe's landmark, dressing and anchors, and the sun glow. Its decals
// are the layout's routes, the wall stencils, the sun's fading and whatever marks its props and recipe lay. A room's
// asset also draws its links. No two of an asset's solids share a plane its rooms can see (`planesDrawnTwice`:
// buildRoom throws), nor do two rooms' packs (build/build.ts). The station is checked against its collision once all
// nine are drawn (solids.ts).
import { coplanarOverlaps, inside, pieceBodies, type Body } from "../core/coplanar";
import { toMesh } from "../core/manifold";
import { compose, concat, invert, multiply, transform, type AnchorSpec, type AssetDocument, type MeshData, type Paint, type Part } from "../core/mesh";
import { rng } from "../core/random";
import type { StripId } from "../core/trim";
import type { AssetId, Vec3 } from "../core/types";
import type { PackDecal } from "../../src/engine/pack-format";
import { cataloguedPart } from "../core/lights";
import { lookOf, ZONE_PALETTES, type RoomLook } from "../../src/shared/look";
import { recipeOf, type RecipeRef, type StripRecipe } from "../../src/shared/recipes";
import { ALL_LAYOUTS, roomBoxes, WALL_THICKNESS, zoneOfLayout, type LinkId, type RoomId, type RoomLayout, type Side } from "../../src/shared/world";
import { GLASS, lamp, meshPart, PAINTS } from "../core/paint";
import { block, slab } from "../core/primitives";
import { alongOf, archSection, crownOf, planWall, toWall, toWorld, type Arch, type ArcadeSpec, type Bay, type WallPlan } from "./wall-plan";
import { archSurround, band, clearRuns, cupolaGlazing, glazing, leanToe, pilaster, pilasterStrip, roof, transomGlazing, wallShell } from "./kit";
import { routeDecals } from "./rooms/common";
import { stencil } from "./stencils";
import { plating } from "./plating";
import { PROPS } from "./props";

export interface RoomContext {
  layout: RoomLayout; look: RoomLook; rng(key: string): () => number; plans: readonly WallPlan[]; spec: ArcadeSpec;
  /** Sign, screen and door anchors that prop builders and the recipe place. */
  anchors: AnchorSpec[];
  /** Marks that prop builders and the recipe lay on the layout's surfaces (pack-format.ts PackDecal), in the asset's space. */
  decals: PackDecal[];
}
export interface RoomRecipe {
  /** The layout drawn: the asset's room first, then the links drawn with it. */
  layout: RoomId | LinkId;
  wallField: RecipeRef;
  floor: RecipeRef;
  /** Metres above the floor, e.g. kick 0–0.5 and accent 1.5–1.75; each band's height is its strip band's height. */
  bands: readonly { strip: StripId; from: number; to: number; proud: number }[];
  /** Where the pier pilasters stop, metres above the floor: under the ring beam band. */
  structureTop: number;
  /** Pier spacing along the walls, 4–6 m. */
  pilasterEvery: number;
  /** A wall's own pier spacing, where its window span is narrower than `pilasterEvery`'s bays (a bay glazes only inside one). */
  pilasterEveryOn?: Partial<Record<Side, number>>;
  /**
   * The arcade every wall is planned as: piers, arches and their mouldings (kit.ts). A glazed arch is always cut; a
   * blind one only where the recipe's own pieces or a decal stand in its recess (heldBays); a prop holds none.
   */
  arcade: Omit<ArcadeSpec, "every">;
  /**
 * Glazed bays closed by a heat shutter (a lamp-keyed room lets the sun in as one high shaft): a
 * graphite slab behind the bay's mullions in place of its pane, casting the sun's shadow and no sun-glow.
   */
  shuttered?(plan: WallPlan, bay: Bay): boolean;
  /**
   * Glazed bays shaded above this height (metres over the floor) by a brise-soleil outside their panes (`sunshade`):
   * the sun comes in under it alone, as pools by the windows, and the view through the bay's whole height stays.
   */
  sunshade?(plan: WallPlan, bay: Bay): number | undefined;
  /** The person piece that reads from the entrance. */
  landmark(ctx: RoomContext): Part[];
  /** Non-colliding clusters on walkable edges, one every ~6 m. */
  dressing(ctx: RoomContext): Part[];
  /** The recipe's own sign, screen and door anchors, after those its props placed. */
  anchors?(ctx: RoomContext): AnchorSpec[];
}

const slug = (room: RoomId) => room.toLowerCase().replaceAll("_", "-");
/** Mullion and frame profile of every glazed arch. */
const FRAME = { width: 0.3, depth: 0.3, bevel: 0.07 };
/** The pane sits this far into the wall, behind the frames, so the moulded reveal reads in front of it. */
const GLASS_SETBACK = 0.12;
/** A heat shutter's thickness, from the pane's plane outward. */
const SHUTTER_DEPTH = 0.06;
/** Graphite surrounds reach this far past each glazed arch's mouth, standing proud of the face. */
const SURROUND = { reach: 0.14, proud: 0.1, bevel: 0.05 } as const;
/**
 * Pier pilasters: width at most, proud of the face (the player's 0.35 m capsule still clears it), a gap left to each
 * arch surround, and where the light strip starts: a catalogue PILASTER_STRIP, a faint amber wash that leaves focus to a
 * room's lamps and landmark. Each carries a WALL_SCONCE at `sconce` metres (under the spring), on a graphite plate in
 * front of its strip, lighting the wall and the floor along it. Where a prop stands against a pier (a catwalk's brace,
 * a shutter, a rack: a closed solid of it within `against` metres in front of the fitting), the pier carries no sconce
 * and its strip stops, lit only along clear stretches at least `run` long, found every `step` up.
 */
const PILASTER = { width: 0.56, proud: 0.12, margin: 0.06, stripFrom: 0.9, sconce: 2.6, against: 0.15, grain: 0.05, run: 0.3, step: 0.05 } as const;
/**
 * A brise-soleil's blades (RoomRecipe `sunshade`): level graphite blades `depth` deep and `thick`, every `pitch` up
 * from the shade's height, standing `gap` off the hull (inside the windows' dressing shell, build/space/window-view.ts)
 * and `past` beyond the bay's opening. No sun higher than atan((pitch − thick) / depth), about 27°, passes between two
 * of them; the eye, looking level or down, sees the sky between them. The sun comes in under the lowest, which shades
 * the pane down to about a blade's pitch below it.
 */
const BLADES = { pitch: 0.22, thick: 0.04, depth: 0.36, gap: 0.03, past: 0.15 } as const;
/**
 * A brise-soleil over glazed arch `arch` from `from` metres up: its blades (BLADES), a level grille on the hull over
 * the arch's head and `past` beyond its opening every way (a blade cut to the arch would let the sun round its ends),
 * wall-local, the wall's outer face at `w`.
 */
function sunshade(arch: Arch, from: number, w: number): MeshData[] {
  const blades: MeshData[] = [];
  for (let v = from + BLADES.pitch / 2; v < crownOf(arch) + BLADES.past; v += BLADES.pitch)
    blades.push(toMesh(block([arch.from - BLADES.past, v - BLADES.thick / 2, w + BLADES.gap], [arch.to + BLADES.past, v + BLADES.thick / 2, w + BLADES.gap + BLADES.depth], 0.008)));
  return blades;
}

/** A sconce at `u` along a wall, `y` up, on a pilaster's face: a graphite plate just clear of the strip, its opal glass on it. */
function sconceOn(plan: WallPlan, u: number, y: number): { plate: MeshData; glass: MeshData } {
  const face = -PILASTER.proud - 0.012;
  const plate = block([u - 0.11, y - 0.18, face - 0.065], [u + 0.11, y + 0.18, face - 0.005], 0.015);
  const glass = block([u - 0.08, y - 0.12, face - 0.125], [u + 0.08, y + 0.12, face - 0.06], 0.02);
  return { plate: transform(toMesh(plate), plan.frame.matrix), glass: transform(toMesh(glass), plan.frame.matrix) };
}

interface Bounds { lo: Vec3; hi: Vec3 }
function boundsOf(points: ArrayLike<number>): Bounds {
  const lo: Vec3 = [Infinity, Infinity, Infinity], hi: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < points.length; i++) { const k = i % 3; lo[k] = Math.min(lo[k]!, points[i]!); hi[k] = Math.max(hi[k]!, points[i]!); }
  return { lo, hi };
}
/** A mesh with its bounds: a prop's part, and its closed solids (`solids`), found when a fitting first reaches the part. */
interface Solid extends Bounds { mesh: MeshData; solids?: Solid[] }
const solidOf = (mesh: MeshData): Solid => ({ mesh, ...boundsOf(mesh.positions) });
/** What stands in a room: its props' drawn solids, and each solid prop's own space (its footprint). */
interface Stands { solids: readonly Solid[]; spaces: readonly Bounds[] }
/** Overlapping by more than a hair every way. */
const overlaps = (a: Bounds, b: Bounds) => [0, 1, 2].every(k => Math.min(a.hi[k]!, b.hi[k]!) - Math.max(a.lo[k]!, b.lo[k]!) > 0.002);

/**
 * Whether a prop stands against the fitting at `at` on `plan`'s wall: in it or within PILASTER.against in front of it,
 * a prop's space reaches as high as the fitting does, or a point every PILASTER.grain, edges included, lies inside a
 * closed solid of one.
 */
function against(plan: WallPlan, at: Bounds, { solids, spaces }: Stands): boolean {
  const m = plan.frame.matrix, out = [8, 9, 10].map(k => -m[k]! * PILASTER.against);
  const reach: Bounds = { lo: at.lo.map((c, k) => c + Math.min(0, out[k]!)) as Vec3, hi: at.hi.map((c, k) => c + Math.max(0, out[k]!)) as Vec3 };
  if (spaces.some(space => overlaps(reach, space) && space.hi[1]! >= at.hi[1]! - 1e-6)) return true;
  const near = solids.filter(prop => overlaps(reach, prop))
    .flatMap(prop => (prop.solids ??= pieceBodies("", prop.mesh).filter(piece => piece.closed).map(piece => solidOf(piece.mesh))).filter(solid => overlaps(reach, solid)));
  if (!near.length) return false;
  const counts = [0, 1, 2].map(k => Math.round((reach.hi[k]! - reach.lo[k]!) / PILASTER.grain));
  for (let i = 0; i <= counts[0]!; i++) for (let j = 0; j <= counts[1]!; j++) for (let l = 0; l <= counts[2]!; l++) {
    const point = [i, j, l].map((n, k) => reach.lo[k]! + (reach.hi[k]! - reach.lo[k]!) * (counts[k] ? n / counts[k]! : 0.5)) as Vec3;
    if (near.some(solid => inside(solid.mesh, solid.lo, solid.hi, point))) return true;
  }
  return false;
}

/**
 * The stretches of a pier's `strip` (PILASTER `step`, `run`) no prop stands against, each end a prop cut drawn half a
 * step clear of it, so no end lies in a prop's face.
 */
function stripRuns(plan: WallPlan, strip: Bounds, stands: Stands): [number, number][] {
  const [from, to] = [strip.lo[1], strip.hi[1]], runs: [number, number][] = [];
  for (let y = from; y < to - 1e-6; y += PILASTER.step) {
    const top = Math.min(to, y + PILASTER.step);
    if (against(plan, { lo: [strip.lo[0], y, strip.lo[2]], hi: [strip.hi[0], top, strip.hi[2]] }, stands)) continue;
    const last = runs[runs.length - 1];
    if (last && Math.abs(last[1] - y) < 1e-6) last[1] = top; else runs.push([y, top]);
  }
  const clear = PILASTER.step / 2;
  return runs.map(([a, b]): [number, number] => [a > from + 1e-6 ? a + clear : a, b < to - 1e-6 ? b - clear : b])
    .filter(([a, b]) => b - a >= PILASTER.run);
}

/**
 * Whether a triangle of `parts` reaches into the box from `lo` to `hi` of `plan`'s wall space (u along the wall, v up
 * from the floor, w behind its face), by the triangle's own bounds: a broad flat piece reaches wherever it lies.
 */
function reaches(plan: WallPlan, parts: readonly DrawnPart[], lo: Vec3, hi: Vec3): boolean {
  const local = invert(plan.frame.matrix);
  for (const { mesh: { positions: p, indices }, instances } of parts)
    for (const at of instances ?? [undefined]) {
      const m = at ? multiply(local, at) : local;
      triangles: for (let i = 0; i < indices.length; i += 3) {
        // Depth first: most of a room stands before the face.
        for (const r of [2, 0, 1]) {
          let min = Infinity, max = -Infinity;
          for (let c = 0; c < 3; c++) {
            const k = indices[i + c]! * 3, s = m[r]! * p[k]! + m[4 + r]! * p[k + 1]! + m[8 + r]! * p[k + 2]! + m[12 + r]!;
            min = Math.min(min, s);
            max = Math.max(max, s);
          }
          if (min >= hi[r]! || max <= lo[r]!) continue triangles;
        }
        return true;
      }
    }
  return false;
}

/** A piece holds an arch open from this far behind the wall's face: deeper than a plate or a bracket (0.02) beds into it. */
const HELD = 0.05;

function heldBays(plan: WallPlan, spec: ArcadeSpec, fittings: readonly DrawnPart[], decals: readonly PackDecal[]): Bay[] {
  return plan.bays.filter(({ arch, window }) => {
    if (window) return false;
    const lo: Vec3 = [arch.from, arch.sill, HELD], hi: Vec3 = [arch.to, crownOf(arch), spec.thickness];
    return reaches(plan, fittings, lo, hi) || decals.some(({ center }) => toWall(plan.frame, center).every((s, r) => s > lo[r]! && s < hi[r]!));
  });
}

/** One asset: the room drawn by `recipes[0]`, then each link drawn by the recipes after it. */
export function buildRoom(recipes: readonly RoomRecipe[]): AssetDocument {
  const room = recipes[0]!.layout;
  const layouts = recipes.map(recipe => {
    const layout = ALL_LAYOUTS.find(candidate => candidate.id === recipe.layout);
    if (!layout) throw new Error(`world.ts has no ${recipe.layout} layout`);
    return layout;
  });
  if (layouts[0]!.kind !== "room" || layouts.slice(1).some(layout => layout.kind !== "link"))
    throw new Error(`${room}: an asset draws one room, then only links`);
  // A pack is keyed by the layouts it draws (build/station/reads.ts): the room's, and each link that names it.
  const named = ALL_LAYOUTS.filter(layout => layout.drawnWith === room).map(layout => layout.id).sort(), drawnLinks = layouts.slice(1).map(layout => layout.id).sort();
  if (named.join() !== drawnLinks.join())
    throw new Error(`${room}: its recipes draw ${drawnLinks.join(", ") || "no links"} but its layouts name ${named.join(", ") || "none"} as drawn with it (RoomLayout.drawnWith)`);
  const id = `room-${slug(room as RoomId)}` as AssetId;
  const look = lookOf(room as RoomId);
  const palette = ZONE_PALETTES[zoneOfLayout(room as RoomId)] ?? [];
  const catalogued = (part: Part): Part => cataloguedPart(part, room, palette);
  const drawn = recipes.map((recipe, i) => {
    const layout = layouts[i]!;
    const { parts, anchors, decals } = layoutParts(id, layout, recipe, look);
    // A link's parts carry its id, so no two parts of the asset share a name.
    return {
      parts: (i ? parts.map(part => ({ ...part, name: `${recipe.layout}:${part.name}` })) : parts).map(catalogued),
      anchors: anchors.map(anchor => (anchor.children ? { ...anchor, children: anchor.children.map(catalogued) } : anchor)),
      decals,
    };
  });
  const parts = drawn.flatMap(entry => entry.parts), anchors = drawn.flatMap(entry => entry.anchors), decals = drawn.flatMap(entry => entry.decals);
  // No plane drawn twice where its rooms can see it, its anchors' children at rest.
  const placed = anchors.flatMap(({ name, position, rotation, children = [] }) => children.map((child): DrawnPart => {
    const at = compose(position, rotation);
    return { ...child, name: `${name}/${child.name}`, ...(child.instances ? { instances: child.instances.map(m => multiply(at, m)) } : { mesh: transform(child.mesh, at) }) };
  }));
  const fights = planesDrawnTwice([{ id, parts: [...parts, ...placed] }], layouts);
  if (fights.length) throw new Error(`buildRoom: ${id} has faces in one plane (z-fighting):\n  ${fights.join("\n  ")}`);
  return { id, parts, anchors, ...(decals.length ? { decals } : {}) };
}

function layoutParts(id: AssetId, layout: RoomLayout, recipe: RoomRecipe, look: RoomLook): { parts: Part[]; anchors: AnchorSpec[]; decals: PackDecal[] } {
  const spec: ArcadeSpec = { every: recipe.pilasterEvery, ...recipe.arcade };
  const plans = (["north", "south", "west", "east"] as const).map(side => planWall(layout, side, { ...spec, every: recipe.pilasterEveryOn?.[side] ?? spec.every }));
  const walls = plans.filter(plan => !plan.open);
  const ctx: RoomContext = {
    layout, look, rng: key => rng(`${id}:${key}`), plans: walls, spec, anchors: [], decals: [],
  };
  const { floor, ceiling } = layout;
  const parts: Part[] = [];
  // The props and the recipe's own pieces are made before the walls: a pier knows what stands on it, and a wall which
  // of its blind arches hold something.
  const propParts = layout.props.map(slot => {
    const builder = PROPS[slot.kind];
    if (!builder) throw new Error(`${id}: no builder for the ${slot.kind} prop ${slot.id}`);
    return { slot, made: builder(slot, ctx) };
  });
  const dressing = [...recipe.landmark(ctx), ...recipe.dressing(ctx)];
  const anchors = [...ctx.anchors, ...(recipe.anchors?.(ctx) ?? [])];
  /** The recipe's own pieces as drawn, its anchors' children placed; with the props, everything that stands in the room. */
  const fittings: DrawnPart[] = [...dressing, ...anchors.flatMap(({ position, rotation, children = [] }) => {
    const at = compose(position, rotation);
    return children.map(child => ({ ...child, instances: child.instances ? child.instances.map(m => multiply(at, m)) : [at] }));
  })];
  const pieces: DrawnPart[] = [...propParts.flatMap(({ made }) => made), ...fittings];
  /** The walls as cut: each wall's plan with only the arches that open, glazed or holding something (heldBays). */
  const cut = walls.map(plan => {
    const held = heldBays(plan, spec, fittings, ctx.decals);
    return { ...plan, bays: plan.bays.filter(bay => bay.window || held.includes(bay)) };
  });
  /** Whether the `side` wall's band between heights `from` and `to` runs into the corner at its end (or its start). */
  const cornered = (side: Side, atEnd: boolean, from: number, to: number) => {
    const plan = cut.find(candidate => candidate.frame.side === side);
    return !!plan && clearRuns(plan, from, to, spec.bevel)
      .some(([u0, u1]) => u1 - u0 >= spec.pier * 2 && (atEnd ? u1 >= plan.frame.to - 1e-6 : u0 <= plan.frame.from + 1e-6));
  };

  // Shell: the floor to every wall face, on through each door to space, the arcade ring, the ceiling.
  const floorPaint: Paint = { family: "tile", recipe: recipe.floor };
  parts.push(meshPart("floor", slab(floor.minX, floor.minZ, floor.maxX, floor.maxZ, floor.y), floorPaint));
  for (const plan of walls)
    for (const door of plan.doors) {
      if (door.reveal < spec.thickness) continue;
      const [p, q] = [toWorld(plan.frame, [door.from, 0, 0]), toWorld(plan.frame, [door.to, 0, door.reveal])];
      parts.push(meshPart(`floor-${plan.frame.side}-door-${door.from}`,
        slab(Math.min(p[0], q[0]), Math.min(p[2], q[2]), Math.max(p[0], q[0]), Math.max(p[2], q[2]), floor.y), floorPaint));
    }
  // A leaning window's toe: the floor run out under its panes, the jambs' reveals carried out to them (kit.ts leanToe).
  const toes = walls.flatMap(plan => plan.bays.filter(bay => bay.window?.lean)
    .map(bay => ({ side: plan.frame.side, from: bay.arch.from, ...leanToe(plan.frame, bay, spec.thickness - GLASS_SETBACK, spec.thickness) })));
  for (const toe of toes) parts.push(meshPart(`floor-${toe.side}-lean-${toe.from}`, toe.floor, floorPaint));
  parts.push(meshPart("shell", concat([...cut.map(plan => wallShell(plan, spec, ceiling)), ...toes.map(toe => toe.cheeks)], "shell"), { family: "field", recipe: recipe.wallField }));
  parts.push(...roof(layout, spec, { width: 0.35, depth: 0.5, bevel: 0.06 }, PAINTS.ceiling));
  parts.push(...plating(layout, walls, spec.thickness));
  const propSolids = propParts.flatMap(({ made }) => made.flatMap(part => (part.instances ? part.instances.map(at => transform(part.mesh, at)) : [part.mesh]).map(solidOf)));
  // Each solid prop's own space, its footprint turned by its yaw: an open-backed cabinet stands against a pier too.
  const propSpaces = layout.props.filter(slot => slot.collides).map((slot): Bounds => {
    const cos = Math.abs(Math.cos(slot.yaw)), sin = Math.abs(Math.sin(slot.yaw)), [w, h, d] = slot.footprint;
    const x = (cos * w + sin * d) / 2, z = (sin * w + cos * d) / 2;
    return { lo: [slot.at[0] - x, slot.at[1], slot.at[2] - z], hi: [slot.at[0] + x, slot.at[1] + h, slot.at[2] + z] };
  });
  const stands = { solids: propSolids, spaces: propSpaces };
  for (const [k, plan] of walls.entries()) {
    plan.bays.forEach((bay, i) => {
      if (!bay.window) return;
      const { glass, frames } = glazing(plan.frame, bay, spec.thickness - GLASS_SETBACK, FRAME);
      parts.push(recipe.shuttered?.(plan, bay)
        ? meshPart(`shutter-${plan.frame.side}-${i}`,
          transform(toMesh(archSection(bay.arch).extrude(SHUTTER_DEPTH).translate(0, 0, spec.thickness - GLASS_SETBACK)), plan.frame.matrix), PAINTS.graphite)
        : meshPart(`glass-${plan.frame.side}-${i}`, glass, GLASS, false));
      parts.push(meshPart(`mullions-${plan.frame.side}-${i}`, frames, PAINTS.graphite));
      const shade = recipe.sunshade?.(plan, bay);
      if (shade !== undefined)
        parts.push(meshPart(`sunshade-${plan.frame.side}-${i}`, transform(concat(sunshade(bay.arch, shade, spec.thickness), "sunshade"), plan.frame.matrix), PAINTS.graphite));
    });
    plan.doors.forEach((door, i) => {
      if (!door.transom) return;
      const { glass, frames } = transomGlazing(plan.frame, door, spec.thickness - GLASS_SETBACK, FRAME);
      parts.push(meshPart(`transom-glass-${plan.frame.side}-${i}`, glass, GLASS, false));
      parts.push(meshPart(`transom-mullions-${plan.frame.side}-${i}`, frames, PAINTS.graphite));
    });
    plan.doors.forEach((door, i) => {
      if (!door.cupola) return;
      const { glass, frames, roof: top, back, floor: bay } = cupolaGlazing(plan.frame, door, spec.thickness, FRAME);
      parts.push(meshPart(`cupola-glass-${plan.frame.side}-${i}`, glass, GLASS, false));
      parts.push(meshPart(`cupola-frames-${plan.frame.side}-${i}`, frames, PAINTS.graphite));
      parts.push(meshPart(`cupola-roof-${plan.frame.side}-${i}`, top, PAINTS.ceiling));
      if (back) parts.push(meshPart(`cupola-back-${plan.frame.side}-${i}`, back, PAINTS.graphite));
      if (bay) parts.push(meshPart(`cupola-floor-${plan.frame.side}-${i}`, bay, floorPaint));
    });
    // A band runs into its corner on a wall along x; on a wall along z it stops at the other's front, `proud` short,
    // where that one runs into the corner too (both into it, the two would share the corner's square).
    const alongZ = plan.frame.side === "west" || plan.frame.side === "east";
    for (const { strip, from, to, proud } of recipe.bands)
      for (const [u0, u1] of clearRuns(cut[k]!, from, to, spec.bevel)) {
        if (u1 - u0 < spec.pier * 2) continue;
        const corner = [u0 <= plan.frame.from + 1e-6, u1 >= plan.frame.to - 1e-6];
        const stop = (["north", "south"] as const).map((side, k) => alongZ && corner[k] && cornered(side, plan.frame.side === "east", from, to));
        const [a, c] = [stop[0] ? plan.frame.from + proud + (layout.walls.north.kind === "shared" ? WALL_THICKNESS : 0) : u0,
          stop[1] ? plan.frame.to - proud - (layout.walls.south.kind === "shared" ? WALL_THICKNESS : 0) : u1];
        const ref = `strip-${strip}` as const, accent = (recipeOf(ref) as StripRecipe).colouring === "accent";
        parts.push(meshPart(`band-${strip}-${from}-${plan.frame.side}-${u0}`,
          band(plan.frame, strip, a, c, from, to, proud, [!corner[0] || stop[0]!, !corner[1] || stop[1]!]),
          { family: "trim", recipe: ref, ...(accent && { tint: "accent" as const }) }));
      }
    // Engineered structure: a graphite surround on every glazed arch and a graphite pilaster with a deco light strip
    // on every pier between two arches. Neither occludes: a 0.1 m lip would print the shell's lattice as a sawtooth
    // step on the wall. A blind arch carries no light of its own: where it holds something, its recipe hangs a
    // picture light over that (industry.ts `pictureLights`).
    plan.bays.forEach(({ arch, window }, i) => {
      if (window) parts.push(meshPart(`surround-${plan.frame.side}-${i}`, archSurround(plan.frame, arch, spec.bevel, SURROUND.reach, SURROUND.proud, SURROUND.bevel), PAINTS.graphite, false));
    });
    for (let i = 1; i < plan.bays.length; i++) {
      const [left, right] = [plan.bays[i - 1]!, plan.bays[i]!];
      const gap = right.arch.from - left.arch.to;
      if (gap > spec.pier + 1e-6) continue;
      const clear = gap - 2 * spec.bevel - (left.window ? SURROUND.reach : 0) - (right.window ? SURROUND.reach : 0) - PILASTER.margin;
      if (clear < 0.3) continue;
      const u = (left.arch.to + right.arch.from) / 2, strip: [number, number] = [PILASTER.stripFrom, spec.spring - 0.3];
      parts.push(meshPart(`pilaster-${plan.frame.side}-${i}`, pilaster(plan.frame, u, Math.min(PILASTER.width, clear), recipe.structureTop, PILASTER.proud), PAINTS.graphite, false));
      const whole = pilasterStrip(plan.frame, u, PILASTER.proud, ...strip);
      stripRuns(plan, boundsOf(whole.positions), stands).forEach(([from, to], k) => parts.push(lamp(`pilaster-light-${plan.frame.side}-${i}${k ? `-${k}` : ""}`,
        from <= strip[0] + 1e-6 && to >= strip[1] - 1e-6 ? whole : pilasterStrip(plan.frame, u, PILASTER.proud, from, to), "PILASTER_STRIP")));
      const sconce = sconceOn(plan, u, Math.min(PILASTER.sconce, spec.spring - 0.6));
      if (against(plan, boundsOf([...sconce.plate.positions, ...sconce.glass.positions]), stands)) continue;
      parts.push(meshPart(`sconce-plate-${plan.frame.side}-${i}`, sconce.plate, PAINTS.graphite, false));
      parts.push(lamp(`sconce-${plan.frame.side}-${i}`, sconce.glass, "WALL_SCONCE"));
    }
  }

  parts.push(...propParts.flatMap(({ made }) => made));
  parts.push(...dressing);
  return {
    parts, anchors,
    decals: [...routeDecals(layout), ...wallStencils(walls, cut, pieces, spec, recipe.bands), ...ctx.decals],
  };
}

/**
 * Wall stencils (stencils.ts STENCIL): a chevron pair STENCILS.beside outside each door's left jamb (facing the wall),
 * pointing at the opening, clear of its surround; and a hatch on the blind bay nearest the middle of each door-free run
 * of the wall at least STENCILS.run long: on its recess back where its arch is cut (`cut`, each of `plans` as cut), on
 * the face where it is plain wall (the plain field either way; a pier carries its pilaster). A plain bay with one of
 * `pieces` at the hatch's place, on the face or within STENCILS.off before it, is passed over for the next nearest.
 * Each stands `height` up, or above the sill or any band in the way, so it lies on the field and not on a band.
 */
const STENCILS = { beside: 0.8, height: 1.5, run: 6, reach: 0.2, clear: 0.25, off: 0.3 } as const;
function wallStencils(plans: readonly WallPlan[], cut: readonly WallPlan[], pieces: readonly DrawnPart[], spec: ArcadeSpec, bands: RoomRecipe["bands"]): PackDecal[] {
  const decals: PackDecal[] = [];
  for (const [index, { bays }] of plans.entries()) {
    const plan = cut[index]!;
    const { frame } = plan, u = alongOf(frame), m = frame.matrix;
    // Facing the wall (outward, w), the viewer's left is up × w: along +u or −u.
    const left = Math.sign(u[0] * m[10] - u[2] * m[8]);
    const right: Vec3 = [-left * u[0], 0, -left * u[2]];
    /** The height a stencil at `at` along the wall's face stands at: STENCILS.height, raised over every band there. */
    const standing = (at: number) => {
      let h: number = STENCILS.height;
      for (const { from, to } of [...bands].sort((a, b) => a.from - b.from)) {
        const runs = clearRuns(plan, from, to, spec.bevel).filter(([u0, u1]) => u1 - u0 >= spec.pier * 2 && u0 <= at && at <= u1);
        if (runs.length && from < h + STENCILS.reach && to > h - STENCILS.reach) h = to + STENCILS.reach + STENCILS.clear;
      }
      return h;
    };
    const inBay = (at: number) => plan.bays.some(({ arch }) => at > arch.from - spec.bevel && at < arch.to + spec.bevel);
    for (const door of plan.doors) {
      const at = (left < 0 ? door.from : door.to) + left * STENCILS.beside;
      if (at < frame.from + STENCILS.beside / 2 || at > frame.to - STENCILS.beside / 2 || inBay(at)) continue;
      decals.push(...stencil("chevrons", toWorld(frame, [at, standing(at), 0]), right));
    }
    const edges = [frame.from, ...plan.doors.flatMap(door => [door.from, door.to]), frame.to];
    for (let k = 0; k + 1 < edges.length; k += 2) {
      const [a, b] = [edges[k]!, edges[k + 1]!], middle = (a + b) / 2;
      if (b - a < STENCILS.run) continue;
      const blind = bays.filter(({ arch, window }) => !window && arch.from >= a && arch.to <= b)
        .sort((p, q) => Math.abs((p.arch.from + p.arch.to) / 2 - middle) - Math.abs((q.arch.from + q.arch.to) / 2 - middle));
      for (const bay of blind) {
        const at = (bay.arch.from + bay.arch.to) / 2;
        if (plan.bays.includes(bay)) {
          const h = Math.max(STENCILS.height, bay.arch.sill + STENCILS.reach + STENCILS.clear);
          if (h + STENCILS.reach < bay.arch.spring) decals.push(...stencil("hatch", toWorld(frame, [at, h, spec.recess]), right));
          break;
        }
        const h = standing(at), near = STENCILS.reach + STENCILS.clear;
        if (reaches(plan, pieces, [at - near, h - near, -STENCILS.off], [at + near, h + near, spec.thickness])) continue;
        decals.push(...stencil("hatch", toWorld(frame, [at, h, 0]), right));
        break;
      }
    }
  }
  return decals;
}

// ---- no plane drawn twice -----------------------------------------------------------------------

/** The way out of a room through each of its walls. */
const OUTWARD: Readonly<Record<Side, Vec3>> = { north: [0, 0, -1], south: [0, 0, 1], west: [-1, 0, 0], east: [1, 0, 0] };
/** How squarely a face turns into a wall, out of a window or down onto a deck for it to hide the face. */
const TURNED = 0.7;

/**
 * Where no eye reaches in `layouts` (coplanarOverlaps' `hidden`): in a wall's or a window's half on its room's side,
 * from a face turned out through it, away from the room (a squinch's legs, a louvre's back: only space sees in through
 * a window, and the rooms are not drawn there), and inside a deck, from a face turned down onto it (a crate's and its
 * straps' bottoms). A face in a blind arch's recess or a door's mouth turns to its room, so it is still seen; so is
 * anything in a doorway, and in a wall's far half, where a neighbour's recess may open onto its own room.
 */
function outOfSight(layouts: readonly RoomLayout[]): (p: Vec3, n: Vec3) => boolean {
  const hiders = layouts.flatMap(layout => roomBoxes({ ...layout, props: [] }).flatMap(({ id, kind, center: c, size: s }) => {
    const lo = c.map((x, k) => x - s[k]! / 2), hi = c.map((x, k) => x + s[k]! / 2);
    if (kind === "FLOOR") return [{ into: [0, -1, 0], lo, hi }];
    const side = (Object.keys(OUTWARD) as Side[]).find(wall => id.startsWith(`${layout.boxPrefix}-${wall}-`));
    if ((kind !== "WALL" && kind !== "GLASS") || !side) return [];
    const into = OUTWARD[side], k = into[0] ? 0 : 2;
    if (into[k]! > 0) hi[k] = lo[k]! + WALL_THICKNESS / 2; else lo[k] = hi[k]! - WALL_THICKNESS / 2;
    return [{ into, lo, hi }];
  }));
  return (p, n) => hiders.some(({ into, lo, hi }) => n[0] * into[0]! + n[1] * into[1]! + n[2] * into[2]! > TURNED
    && p.every((x, k) => x >= lo[k]! && x <= hi[k]!));
}

/** What a drawn part is to the checks: its name, mesh, paint and instances. */
export type DrawnPart = Pick<Part, "name" | "mesh" | "paint" | "instances">;

/**
 * Every solid of `parts` as its own body (coplanar.ts `pieceBodies`), an instanced part's at each instance, named
 * `prefix` and its part's.
 */
function drawnBodies(parts: readonly DrawnPart[], prefix: string): Body[] {
  return parts.flatMap(({ name, mesh, instances }) => {
    const pieces = pieceBodies(`${prefix}${name}`, mesh);
    return instances ? instances.flatMap((at, i) => pieces.map(body => ({ ...body, name: `${body.name}@${i}`, mesh: transform(body.mesh, at) }))) : pieces;
  });
}

/**
 * No plane drawn twice: every two solids of `assets` (each its parts as drawn,
 * anchored ones placed) sharing a plane where `layouts`' rooms can see it; with `across`, only two of different assets
 * (the station's check across its packs: each pack's own are its generator's). One line each: the two, the area, a
 * point in it and the way it faces.
 */
export function planesDrawnTwice(assets: readonly { id: string; parts: readonly DrawnPart[] }[], layouts: readonly RoomLayout[], across = false): string[] {
  const bodies = assets.flatMap(({ id, parts }) => drawnBodies(parts, across ? `${id}:` : ""));
  return coplanarOverlaps(bodies, { hidden: outOfSight(layouts) })
    .filter(({ a, b }) => !across || a.slice(0, a.indexOf(":")) !== b.slice(0, b.indexOf(":")))
    .map(({ a, b, area, at, normal }) => `${a} | ${b}: ${(area * 1e4).toFixed(1)} cm² at ${at.map(c => c.toFixed(3)).join(", ")} facing ${normal.map(c => c.toFixed(2)).join(", ")}`);
}
