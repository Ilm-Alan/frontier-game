// `space-depots`: the independent stations, each its own place, from the shared depot kit
// (depot-kit.ts), by the roots of shared/space.ts SPACE_MODELS.depots, each built in its own file (depot-works.ts,
// depot-ice.ts, depot-freeport.ts, depot-yard.ts). A depot whose rooms are walked is cut along their walls, so its
// rooms' window views draw its outside root rather than a second copy of it.
import { compose, transform, type AssetDocument, type Part } from "../core/mesh";
import type { Mat4, Vec3 } from "../core/types";
import { add, rotate } from "../../src/shared/flight";
import type { Manifold } from "manifold-3d";
import { DEPOT_SHAPES, type DepotModel, type DepotShape } from "../../src/shared/depot-shape";
import { SOL, SPACE_MODELS, stationOfZone } from "../../src/shared/space";
import { exteriorPlacement, yawQuatDegrees } from "../../src/shared/window-dressing";
import { ZONE_LAYOUTS, type RoomLayout } from "../../src/shared/world";
import { CUT_ZONES } from "./cut-zones";
import { WALL } from "../station/wall";
import { STATION_KIT } from "../../src/shared/standards";
import { manifold } from "../core/manifold";
import { Assembly, block } from "./faraday-kit";
import { buildWorks } from "./depot-works";
import { buildIce } from "./depot-ice";
import { buildFreeport } from "./depot-freeport";
import { buildYard, hullInWork, yardRoomModules } from "./depot-yard";
import { buildBeam } from "./depot-beam";
import { buildSundown } from "./depot-sundown";
import { receivingBay } from "./dock-neighbours";

/** Each depot's builder; `lit` takes the lamps whose light flight casts (the Yard's floods). */
/** What only a depot's rooms' window views draw (`:windows`), by model, from the zone's layouts: its neighbours, in the rooms' coordinates. */
const NEIGHBOURS: Readonly<Partial<Record<DepotModel, (rooms: readonly RoomLayout[]) => Part[]>>> = { WORKS: receivingBay, YARD: yardRoomModules };
const BUILD: Readonly<Record<DepotModel, (assembly: Assembly, shape: DepotShape, lit: Assembly) => void>> = { WORKS: buildWorks, ICE: buildIce, FREEPORT: buildFreeport, YARD: buildYard, BEAM: buildBeam, SUNDOWN: buildSundown };

/** A root of the depots' pack; `lamps` keeps its emitters' light (build/core/lights.ts), else they only glow. */
const depotDocument = (root: string, parts: AssetDocument["parts"], lamps = false): AssetDocument =>
  ({ id: "space-depots", root, anchors: [], ...(lamps ? {} : { dark: true as const }), rays: false, parts });

export function generateDepots(): AssetDocument[] {
  const cut = CUT_ZONES.map(zone => [stationOfZone(SOL, zone)?.model, zone] as const);
  return [
    ...(Object.keys(DEPOT_SHAPES) as DepotModel[]).flatMap(model => {
      const zone = cut.find(([of]) => of === model)?.[1];
      if (zone) return cutDepot(zone);
      // A depot no rooms cut: whole. One whose lamps flight casts (its `:floods` root) keeps them apart, as a cut one does.
      const floods = SPACE_MODELS.depots.roots[model].includes(`depot:${model}:floods`);
      const assembly = new Assembly(), lit = floods ? new Assembly() : assembly;
      BUILD[model](assembly, DEPOT_SHAPES[model], lit);
      assembly.check();
      return [depotDocument(`depot:${model}`, assembly.parts), ...(floods ? [depotDocument(`depot:${model}:floods`, lit.parts, true)] : [])];
    }),
  ];
}

/**
 * A zone's walked rooms in its model's axes (where its window dressing stands the model: exteriorPlacement), each grown
 * by its walls, their union to cut by, and `placement`, the zone's axes in the model's (its window neighbours are built
 * in the zone's).
 */
function roomVolumes(zone: string): { model: DepotModel; placement: Mat4; rooms: { min: Vec3; max: Vec3 }[]; hollow: Manifold } {
  const station = stationOfZone(SOL, zone);
  if (!station || station.model === "STATION") throw new Error(`${zone} has no depot for its window exterior`);
  const margin = WALL.thickness + 0.01, { at, yaw } = exteriorPlacement(zone), turn = yawQuatDegrees(-yaw);
  // Back off the placement, then undo its turn.
  const offset = rotate(turn, [-at[0], -at[1], -at[2]]), toModel = (p: Vec3) => add(rotate(turn, p), offset);
  const rooms = ZONE_LAYOUTS[zone]!.map(({ floor, ceiling }): { min: Vec3; max: Vec3 } => {
    const lo: Vec3 = [floor.minX - margin, floor.y - STATION_KIT.slabThickness - 0.01, floor.minZ - margin], hi: Vec3 = [floor.maxX + margin, floor.y + ceiling + margin, floor.maxZ + margin];
    const corners = [lo[0], hi[0]].flatMap(x => [lo[2], hi[2]].flatMap(z => [lo[1], hi[1]].map(y => toModel([x, y, z]))));
    return { min: [0, 1, 2].map(k => Math.min(...corners.map(c => c[k]!))) as Vec3, max: [0, 1, 2].map(k => Math.max(...corners.map(c => c[k]!))) as Vec3 };
  });
  return { model: station.model, placement: compose(offset, turn), rooms, hollow: manifold().Manifold.union(rooms.map(({ min, max }) => block(min, max, 0))) };
}

/**
 * Boolean cuts add artificial caps on the room boundary. They are not hardware: keep only the original surfaces,
 * otherwise different finishes acquire coincident caps and cover the rooms' own plating; then the coplanar gate.
 */
function openCaps(assembly: Assembly, rooms: readonly { min: Vec3; max: Vec3 }[]): void {
  for (let p = assembly.parts.length - 1; p >= 0; p--) {
    const part = assembly.parts[p]!, body = assembly.bodies[p]!, mesh = part.mesh, kept: number[] = [];
    for (let t = 0; t < mesh.indices.length; t += 3) {
      const vertices = [mesh.indices[t]!, mesh.indices[t + 1]!, mesh.indices[t + 2]!];
      const cap = rooms.some(({ min, max }) => {
        for (let axis = 0; axis < 3; axis++) for (const plane of [min[axis]!, max[axis]!]) {
          if (vertices.every(v => Math.abs(mesh.positions[v * 3 + axis]! - plane) < 1e-4
            && [0, 1, 2].every(k => mesh.positions[v * 3 + k]! >= min[k]! - 1e-4 && mesh.positions[v * 3 + k]! <= max[k]! + 1e-4))) return true;
        }
        return false;
      });
      if (!cap) kept.push(...vertices);
    }
    if (!kept.length) {
      assembly.parts.splice(p, 1);
      assembly.bodies.splice(p, 1);
    } else if (kept.length !== mesh.indices.length) {
      part.mesh = body.mesh = { ...mesh, indices: new Uint32Array(kept) };
      body.closed = false;
    }
  }
  assembly.check();
}

/**
 * A depot cut along its zone's walked rooms: `depot:<model>`, everything outside them (flight's and the rooms'
 * window views' both), `:rooms`, what flight draws where the rooms stand (a depot whose rooms stand clear of its hull,
 * the Yard's, lists none: its hull cut there is an authoring error), `:windows`, the neighbours only the window views
 * draw, in the station's axes, and `:floods`, flight's lamps that cast their light (the depots' other emitters stand for
 * lit rooms and cast none).
 */
function cutDepot(zone: string): AssetDocument[] {
  const { model, placement, rooms, hollow } = roomVolumes(zone);
  const outside = new Assembly(), inside = new Assembly(), lit = new Assembly();
  const add = outside.add.bind(outside);
  // The builder's own passes over its parts (glass set non-occluding as each finish lands) read the outside's.
  outside.add = (name, solid, paint, map, periods) => {
    try {
      add(name, solid.subtract(hollow), paint, map, periods);
      inside.add(name, solid.intersect(hollow), paint, map, periods);
    } finally {
      solid.delete();
    }
  };
  try {
    BUILD[model](outside, DEPOT_SHAPES[model], lit);
    for (const part of inside.parts) if (part.paint.family === "glass") part.occludes = false;
    openCaps(outside, rooms);
    openCaps(inside, rooms);
  } finally {
    hollow.delete();
  }
  const drawsRooms = SPACE_MODELS.depots.roots[model].includes(`depot:${model}:rooms`);
  if (!drawsRooms && inside.parts.length)
    throw new Error(`depot:${model}'s rooms stand clear of its hull, but ${inside.parts.map(part => part.name).slice(0, 6).join(", ")} reach into them`);
  const neighbours = NEIGHBOURS[model]?.(ZONE_LAYOUTS[zone]!) ?? [];
  return [
    depotDocument(`depot:${model}`, model === "YARD" ? [...outside.parts, ...hullInWork()] : outside.parts),
    ...(drawsRooms ? [depotDocument(`depot:${model}:rooms`, inside.parts)] : []),
    ...(neighbours.length ? [depotDocument(`depot:${model}:windows`, neighbours.map(part => ({ ...part, mesh: transform(part.mesh, placement) })))] : []),
    ...(lit.parts.length ? [depotDocument(`depot:${model}:floods`, lit.parts, true)] : []),
  ];
}

