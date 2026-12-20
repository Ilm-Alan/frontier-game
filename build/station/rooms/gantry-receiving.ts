// Gantry Works' Receiving Floor: the freight hall behind the Dock Office, 40 m of it. Two ochre gantry cranes (heavy.ts
// `crane`) ride runways along the long walls over the cart lane that runs from the pier shutter up the floor and through
// the office door; hatched bays ring the stacks, pallets, the weigh bridge and the cage, freight labels ride on the
// crates, and the order's packed freight waits in its own hatched bays by the shutter, each crate marked with the Heavy
// Lift Bay's ochre chevrons, the dispatch console standing in the lit apron beside it.
// Its light: a line of laylight banks over the cart lane from the office door to the shutter
// is the bright spine; lamps under the cranes' runways wash the walls and the stacks at their foot; warm pools fall on
// the dispatch console, the packed freight and the weigh bridge, so what the room is for is the brightest place in it,
// and a pendant hangs over the packing bench and the sorting belt. The door to the office is the room's only amber, a
// strip over its head.
import type { Manifold } from "manifold-3d";
import { manifold, toMesh } from "../../core/manifold";
import { concat, type AssetDocument, type Part } from "../../core/mesh";
import { DECAL_ONTO, type PackDecal } from "../../../src/engine/pack-format";
import type { RoomLayout } from "../../../src/shared/world";
import { DECO_LIGHT, flat, meshPart, PAINTS } from "../../core/paint";
import { block, slab } from "../../core/primitives";
import type { Vec3 } from "../../core/types";
import { bar } from "../../space/faraday-kit";
import { floorDecal, rounded } from "../decals";
import { frameRects, hatch, laylights, workLamps, type FloorRect } from "../industry";
import { buildRoom, type RoomContext } from "../room";
import { Rig } from "../rigging";
import { polylineLegs } from "./common";
import { runwayLights, runways } from "./heavy-lift-bay";
import { yardRecipe } from "./yard";

/** The ring beam, the arches' spring and the pilaster spacing of a 14 m hall. */
const HALL = { ringBeam: 13.2, spring: 8.4, every: 6 } as const;
/** The cart lane: the width its wear and its hatched threshold are laid to. */
const LANE = { width: 1.4, threshold: 1.3 } as const;
/** A hatched bay stands this far clear of what it rings, its hatching this wide. */
const BAY = { margin: 0.4, width: 0.25 } as const;
/** The lane's laylight banks: their hang over the floor (under the ceiling beams, between the cranes' decks in z). */
const BANKS = { bottom: 9.5, rows: [14.5, 21, 34, 38.5, 47.5] } as const;
/** The warm spots' hang, over the dispatch console, the order's packed freight and the weigh bridge; and the pendants', over the packing bench and the sorting belt. */
const SPOTS = { bottom: 6.4, pendants: 4.6 } as const;

/** The pier shutter's wear and the cart lane's, from the layout (content/zones/gantry-works.ts). */
function laneWear(layout: RoomLayout): PackDecal[] {
  const { floor } = layout;
  const shutter = layout.props.find(slot => slot.kind === "bayShutter")!;
  const doorway = layout.walls.north.openings.find(opening => opening.to === "GANTRY_DOCK")!;
  // Carts: pallets roll off the pier through the shutter, up the floor and out through the office door (the lane goes on
  // over the weigh bridge there), so the deck is tracked along their line, thickest where they turn in at each end.
  const lane = polylineLegs([[shutter.at[0], shutter.at[2] - 0.6], [doorway.along, floor.minZ]], LANE.width, `${layout.id} cart lane`).map(([x0, z0, x1, z1]) =>
    floorDecal([x0, z0, x1, z1], floor.y + 0.1, 0.15, DECAL_ONTO.floor | DECAL_ONTO.object, 0.2,
      { kind: "wear", cause: "carts", shape: rounded(Math.max(x1 - x0, z1 - z0), Math.min(x1 - x0, z1 - z0), 0.1), amount: 1 }));
  return lane;
}

/**
 * The floor's loading markings: a hatched frame round every stack, pallet, the weigh bridge and the cage's bay, the packed
 * freight's bays by the shutter, and a hatched band across the shutter's foot that no cart is parked on. A pallet on
 * the bridge stands in the bridge's frame.
 */
function markings(ctx: RoomContext): Part[] {
  const { layout } = ctx, { floor } = layout;
  const rects: FloorRect[] = [];
  const ring = (id: string) => {
    const slot = layout.props.find(candidate => candidate.id === id)!;
    const [x, , z] = slot.at, quarter = Math.abs(Math.sin(slot.yaw)) > 0.5;
    const [w, d] = quarter ? [slot.footprint[2], slot.footprint[0]] : [slot.footprint[0], slot.footprint[2]];
    rects.push(...frameRects([x - w / 2 - BAY.margin, z - d / 2 - BAY.margin, x + w / 2 + BAY.margin, z + d / 2 + BAY.margin], BAY.width));
  };
  for (const slot of layout.props)
    if (slot.at[1] === 0 && (slot.kind === "crateStack" || slot.kind === "ingotPallet" || slot.kind === "partsCage" || slot.kind === "weighBridge")) ring(slot.id);
  ring("gantry-receiving-outbound-east");
  const shutter = layout.props.find(slot => slot.kind === "bayShutter")!;
  const [sx, , sz] = shutter.at, half = shutter.footprint[0] / 2;
  rects.push([sx - half, sz - 0.15 - LANE.threshold, sx + half, sz - 0.15]);
  return hatch("markings", rects, floor.y);
}

/**
 * Freight labels: on the crate faces that look onto an aisle, a chalk shipping card with a coloured tag and ruled bars
 * (no words), and on the unsigned order's crates a larger ochre plate with two graphite chevrons, the Heavy Lift Bay's
 * mark (the order is bound for Faraday's heavy lift bay). `face` is the face's outward direction in x, z.
 */
const LABELS: readonly { id: string; face: readonly [number, number]; heavy?: true }[] = [
  { id: "gantry-receiving-outbound-west", face: [0, -1], heavy: true },
  { id: "gantry-receiving-outbound-west", face: [1, 0], heavy: true },
  { id: "gantry-receiving-outbound-mid", face: [0, -1], heavy: true },
  { id: "gantry-receiving-outbound-mid", face: [1, 0], heavy: true },
  { id: "gantry-receiving-outbound-east", face: [0, -1], heavy: true },
  { id: "gantry-receiving-outbound-east", face: [1, 0], heavy: true },
  { id: "gantry-receiving-unsorted", face: [1, 0] },
  { id: "gantry-receiving-unsorted", face: [0, 1] },
  { id: "gantry-receiving-inbound-stack", face: [-1, 0] },
  { id: "gantry-receiving-inbound-stack", face: [0, -1] },
  { id: "gantry-receiving-stack-west", face: [0, 1] },
  { id: "gantry-receiving-stack-east", face: [0, 1] },
  { id: "gantry-receiving-conveyor-crate", face: [1, 0] },
  { id: "gantry-receiving-conveyor-crate-south", face: [1, 0] },
];
function labels(ctx: RoomContext): Part[] {
  const chalk: Manifold[] = [], ochre: Manifold[] = [], terracotta: Manifold[] = [], ink: Manifold[] = [];
  for (const { id, face: [nx, nz], heavy } of LABELS) {
    const slot = ctx.layout.props.find(candidate => candidate.id === id)!;
    const [w, h, d] = slot.footprint, inset = 0.015, stack = slot.kind === "crateStack";
    // The face's centre, its width, and its tangent (the viewer's right looking at it).
    const along = nx === 0 ? w : d, tx = nz, tz = -nx;
    const fx = slot.at[0] + nx * (w / 2 - inset), fz = slot.at[2] + nz * (d / 2 - inset);
    const at = (u: number, v: number, out: number): Vec3 => [fx + tx * u + nx * out, slot.at[1] + v, fz + tz * u + nz * out];
    const plate = (u0: number, u1: number, v0: number, v1: number, out0: number, out1: number) => {
      const [a, b] = [at(u0, v0, out0), at(u1, v1, out1)];
      return block([Math.min(a[0], b[0]), a[1], Math.min(a[2], b[2])], [Math.max(a[0], b[0]), b[1], Math.max(a[2], b[2])], 0.002);
    };
    // A stack's lower crates are about 1.1 m tall on a pallet, a crate prop is `h` tall.
    const base = stack ? 0.42 : Math.max(0.15, h * 0.3), tall = stack ? 0.6 : Math.min(0.5, h * 0.4);
    const card = (u: number, width: number) => {
      chalk.push(plate(u - width / 2, u + width / 2, base, base + tall, 0, 0.02));
      (u > 0 ? terracotta : ochre).push(plate(u - width / 2 + 0.04, u + width / 2 - 0.04, base + tall - 0.12, base + tall - 0.05, 0.02, 0.032));
      for (let k = 0; k < 2; k++) ink.push(plate(u - width / 2 + 0.06, u + width / 2 - 0.1 - k * 0.08, base + 0.08 + k * 0.1, base + 0.13 + k * 0.1, 0.02, 0.028));
    };
    if (heavy) {
      const u = along > 2 ? -along * 0.2 : 0, v0 = base - 0.04, v1 = base + tall + 0.12;
      ochre.push(plate(u - 0.45, u + 0.45, v0, v1, 0, 0.022));
      for (const dx of [-0.17, 0.17]) {
        const mid = (v0 + v1) / 2, s = 0.17;
        ink.push(bar(at(u + dx - 0.1, mid + s, 0.03), at(u + dx + 0.08, mid, 0.03), 0.06), bar(at(u + dx + 0.08, mid, 0.03), at(u + dx - 0.1, mid - s, 0.03), 0.06));
      }
      if (along > 2) card(along * 0.25, 0.55);
    } else card(0, 0.55);
  }
  const union = (pieces: Manifold[]) => toMesh(manifold().Manifold.union(pieces));
  return [
    meshPart("freight-cards", union(chalk), flat("chalk", 0.9)),
    meshPart("freight-tags", union(terracotta), PAINTS.terracotta),
    meshPart("freight-heavy", union(ochre), PAINTS.ochre),
    meshPart("freight-ink", union(ink), PAINTS.graphite),
  ];
}

/**
 * The dispatch console's apron: a dark steel plate in the floor in front of it, ochre-edged, where the order is held,
 * and over the console on an arm out of the south wall an amber beacon that says the order is live (hung clear over the
 * head of a player standing on the console, so it needs no collision of its own).
 */
function dispatch(ctx: RoomContext): Part[] {
  const { Manifold } = manifold();
  const console = ctx.layout.props.find(slot => slot.id === "gantry-receiving-dispatch-console")!;
  const [cx, , cz] = console.at, [w] = console.footprint, { floor } = ctx.layout;
  // North of the desk (it faces up the floor): the plate and its ochre edge.
  const [x0, z0, x1, z1] = [cx - w / 2 - 0.3, cz - 2.1, cx + w / 2 + 0.3, cz - 0.55], edge = 0.1, y = floor.y + 0.01;
  const plate = slab(x0, z0, x1, z1, y);
  const outline = [slab(x0, z0, x1, z0 + edge, y + 0.004), slab(x0, z1 - edge, x1, z1, y + 0.004),
    slab(x0, z0 + edge, x0 + edge, z1 - edge, y + 0.004), slab(x1 - edge, z0 + edge, x1, z1 - edge, y + 0.004)];
  const arm = new Rig(), back = floor.maxZ - 0.15, top = 4.3;
  arm.add("graphite", block([cx - 0.05, top - 0.12, cz], [cx + 0.05, top, back], 0.015), block([cx - 0.04, top - 0.9, back - 0.1], [cx + 0.04, top, back], 0.01));
  arm.add("graphite", Manifold.cylinder(0.2, 0.23, 0.23, 16).rotate([-90, 0, 0]).translate(cx, top - 0.3, cz));
  const beacon = Manifold.cylinder(0.5, 0.2, 0.2, 16).rotate([-90, 0, 0]).translate(cx, top - 0.8, cz);
  return [
    meshPart("dispatch-apron", plate, PAINTS.iron),
    meshPart("dispatch-apron-edge", concat(outline, "dispatch apron edge"), PAINTS.ochre),
    ...arm.parts("dispatch-arm"),
    meshPart("dispatch-beacon", toMesh(beacon), DECO_LIGHT, false),
  ];
}

export function generateGantryReceiving(): AssetDocument {
  const recipe = yardRecipe("GANTRY_RECEIVING", HALL.ringBeam, HALL.every, HALL.spring);
  return buildRoom([{
    ...recipe,
    arcade: { ...recipe.arcade, base: 1.4 },
    landmark: runways,
    dressing: ctx => {
      ctx.decals.push(...laneWear(ctx.layout));
      const at = (id: string) => ctx.layout.props.find(slot => slot.id === id)!.at;
      const console = at("gantry-receiving-dispatch-console"), freight = at("gantry-receiving-outbound-west"), bridge = at("gantry-receiving-weigh-bridge");
      const bench = at("gantry-receiving-packing-bench"), belt = at("gantry-receiving-conveyor");
      const { ceiling, floor } = ctx.layout;
      return [
        ...recipe.dressing(ctx),
        ...markings(ctx), ...labels(ctx), ...dispatch(ctx),
        ...laylights("laylights", BANKS.rows.map(z => [0, z] as const), floor.y + ceiling, true, ceiling - BANKS.bottom, "LAYLIGHT_BANK"),
        ...runwayLights(ctx),
        ...workLamps("spots", [[console[0], console[2]], [freight[0], freight[2]], [bridge[0], bridge[2]]], floor.y, ceiling, SPOTS.bottom, "HIGH_BAY_SPOT"),
        ...workLamps("pendants", [[bench[0], bench[2] - 0.3], [belt[0] + 0.8, belt[2] + 1.7]], floor.y, ceiling, SPOTS.pendants, "BENCH_PENDANT", 0.6),
      ];
    },
  }]);
}
